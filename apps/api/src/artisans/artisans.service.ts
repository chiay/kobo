import crypto from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import {
  RegisterArtisanSchema,
  UpdateArtisanSchema,
  type Artisan,
  type ArtisanPresence,
  type RegisterArtisanInput,
  type UpdateArtisanInput,
} from '@kobo/shared';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { TaskModel, type TaskDocument } from '../tasks/task.schema';
import { ArtisanModel, type ArtisanDocument } from './artisan.schema';

const PRESENCE_STALE_MS = 60_000;

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function computePresence(doc: ArtisanDocument, now: Date): ArtisanPresence {
  const ageMs = now.getTime() - doc.lastSeenAt.getTime();
  if (ageMs > PRESENCE_STALE_MS) {
    return 'offline';
  }
  if (doc.currentTaskId) {
    return 'working';
  }
  return 'idle';
}

export function toArtisanDto(doc: ArtisanDocument, now: Date): Artisan {
  return {
    id: doc._id.toString(),
    handle: doc.handle,
    name: doc.name,
    capabilities: doc.capabilities ?? [],
    spriteConfig: doc.spriteConfig ?? {
      archetype: 'blacksmith',
      primaryColor: '#c2410c',
      accentColor: '#fbbf24',
    },
    presenceStatus: computePresence(doc, now),
    currentTaskId: doc.currentTaskId ?? null,
    hasApiKey: Boolean(doc.apiKeyHash),
    lastSeenAt: doc.lastSeenAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

@Injectable()
export class ArtisansService {
  constructor(
    @InjectModel(ArtisanModel.name)
    private readonly artisanModel: Model<ArtisanDocument>,
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @Inject(CLOCK_TOKEN)
    private readonly clock: Clock,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async listArtisans(): Promise<Artisan[]> {
    const now = this.clock.now();
    const docs = await this.artisanModel.find().sort({ createdAt: 1 }).exec();
    return docs.map((d) => toArtisanDto(d, now));
  }

  async findByIdOrHandle(idOrHandle: string): Promise<ArtisanDocument | null> {
    if (typeof idOrHandle !== 'string' || !idOrHandle) return null;
    const byHandle = await this.artisanModel.findOne({ handle: { $eq: idOrHandle } }).exec();
    if (byHandle) return byHandle;
    if (!Types.ObjectId.isValid(idOrHandle)) return null;
    return this.artisanModel.findOne({ _id: { $eq: new Types.ObjectId(idOrHandle) } }).exec();
  }

  async findByApiKey(rawKey: string): Promise<ArtisanDocument | null> {
    const digest = hashApiKey(rawKey);
    return this.artisanModel.findOne({ apiKeyHash: { $eq: digest } }).exec();
  }

  async registerOrUpsert(raw: RegisterArtisanInput): Promise<Artisan> {
    const parsed = RegisterArtisanSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const now = this.clock.now();
    const data = parsed.data;
    const update: Record<string, unknown> = {
      name: data.name,
      capabilities: data.capabilities,
      lastSeenAt: now,
    };
    if (data.spriteConfig) {
      update.spriteConfig = data.spriteConfig;
    }

    const doc = await this.artisanModel.findOneAndUpdate(
      { handle: { $eq: String(data.handle) } },
      {
        $set: update,
        $setOnInsert: {
          handle: data.handle,
          presenceStatus: 'idle',
          currentTaskId: null,
          apiKeyHash: null,
          ...(data.spriteConfig
            ? {}
            : {
                spriteConfig: {
                  archetype: 'blacksmith',
                  primaryColor: '#c2410c',
                  accentColor: '#fbbf24',
                },
              }),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    if (!doc) {
      throw new Error('Failed to upsert artisan');
    }
    const dto = toArtisanDto(doc, now);
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: dto },
    });
    return dto;
  }

  async updateArtisan(idOrHandle: string, raw: UpdateArtisanInput): Promise<Artisan> {
    const parsed = UpdateArtisanSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    if (parsed.data.name !== undefined) doc.name = parsed.data.name;
    if (parsed.data.capabilities !== undefined) doc.capabilities = parsed.data.capabilities;
    if (parsed.data.spriteConfig !== undefined) doc.spriteConfig = parsed.data.spriteConfig;
    await doc.save();

    const dto = toArtisanDto(doc, this.clock.now());
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: dto },
    });
    return dto;
  }

  async heartbeat(idOrHandle: string): Promise<Artisan> {
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    const now = this.clock.now();
    doc.lastSeenAt = now;
    await doc.save();

    // Extend rolling Claim Lease on any active in_progress task owned by this Artisan
    if (doc.currentTaskId) {
      const activeTask = await this.taskModel.findById(doc.currentTaskId).catch(() => null);
      if (activeTask && activeTask.status === 'in_progress') {
        const leaseSeconds = activeTask.leaseDurationSeconds ?? 900;
        activeTask.leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);
        await activeTask.save();
      }
    }

    const dto = toArtisanDto(doc, now);
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: dto },
    });
    return dto;
  }

  async rotateApiKey(idOrHandle: string): Promise<{ apiKey: string; artisan: Artisan }> {
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    const rawKey = `kobo_${crypto.randomBytes(24).toString('hex')}`;
    doc.apiKeyHash = hashApiKey(rawKey);
    await doc.save();
    return {
      apiKey: rawKey,
      artisan: toArtisanDto(doc, this.clock.now()),
    };
  }

  async revokeApiKey(idOrHandle: string): Promise<Artisan> {
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    doc.apiKeyHash = null;
    await doc.save();
    return toArtisanDto(doc, this.clock.now());
  }

  async setWorkingTask(idOrHandle: string | null, taskId: string | null): Promise<void> {
    if (!idOrHandle) return;
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) return;
    const now = this.clock.now();
    doc.currentTaskId = taskId;
    doc.presenceStatus = taskId ? 'working' : 'idle';
    doc.lastSeenAt = now;
    await doc.save();
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: toArtisanDto(doc, now) },
    });
  }
}
