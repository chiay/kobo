import crypto from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import {
  RegisterArtisanSchema,
  UpdateArtisanSchema,
  createEmptyUsageRollup,
  type Artisan,
  type ArtisanPresence,
  type HeartbeatArtisanResult,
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
  if ((doc.activeTaskIds?.length ?? 0) > 0 || doc.currentTaskId) {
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
    maxConcurrentTasks: doc.maxConcurrentTasks ?? 1,
    activeTaskIds: doc.activeTaskIds ?? (doc.currentTaskId ? [doc.currentTaskId] : []),
    currentTaskId: doc.activeTaskIds?.[0] ?? doc.currentTaskId ?? null,
    usageTotals: doc.usageTotals ?? createEmptyUsageRollup(),
    hasApiKey: Boolean(doc.apiKeyHash),
    lastSeenAt: doc.lastSeenAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

@Injectable()
export class ArtisansService implements OnModuleInit {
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

  async onModuleInit(): Promise<void> {
    // Idempotent backfill for pre-concurrency documents.
    const legacy = await this.artisanModel
      .find({
        $or: [{ activeTaskIds: { $exists: false } }, { maxConcurrentTasks: { $exists: false } }],
      })
      .exec()
      .catch(() => []);
    for (const doc of legacy) {
      if (!doc.activeTaskIds) doc.activeTaskIds = doc.currentTaskId ? [doc.currentTaskId] : [];
      if (!doc.maxConcurrentTasks) doc.maxConcurrentTasks = 1;
      if (!doc.usageTotals) doc.usageTotals = createEmptyUsageRollup();
      await doc.save().catch(() => {});
    }
  }

  private async clearUnroutableFlags(): Promise<void> {
    await this.taskModel
      .updateMany(
        { status: 'ready', unroutableNotifiedAt: { $ne: null } },
        { $set: { unroutableNotifiedAt: null } },
      )
      .exec()
      .catch(() => {});
  }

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
    if ((raw as { maxConcurrentTasks?: number }).maxConcurrentTasks !== undefined) {
      update.maxConcurrentTasks = data.maxConcurrentTasks;
    }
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
          ...(update.maxConcurrentTasks === undefined
            ? { maxConcurrentTasks: data.maxConcurrentTasks ?? 1 }
            : {}),
          activeTaskIds: [],
          usageTotals: createEmptyUsageRollup(),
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
    await this.clearUnroutableFlags();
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
    if (parsed.data.maxConcurrentTasks !== undefined)
      doc.maxConcurrentTasks = parsed.data.maxConcurrentTasks;
    if (parsed.data.spriteConfig !== undefined) doc.spriteConfig = parsed.data.spriteConfig;
    await doc.save();
    if (parsed.data.capabilities !== undefined) await this.clearUnroutableFlags();

    const dto = toArtisanDto(doc, this.clock.now());
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: dto },
    });
    return dto;
  }

  async heartbeat(idOrHandle: string): Promise<HeartbeatArtisanResult & Artisan> {
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    const now = this.clock.now();
    doc.lastSeenAt = now;
    if (!doc.activeTaskIds?.length && doc.currentTaskId) doc.activeTaskIds = [doc.currentTaskId];
    await doc.save();

    const renewedTaskIds: string[] = [];
    for (const taskId of doc.activeTaskIds ?? []) {
      const activeTask = await this.taskModel.findById(taskId).catch(() => null);
      if (activeTask && activeTask.status === 'in_progress') {
        const leaseSeconds = activeTask.leaseDurationSeconds ?? 900;
        activeTask.leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);
        await activeTask.save();
        renewedTaskIds.push(taskId);
      }
    }

    const dto = toArtisanDto(doc, now);
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: dto },
    });
    // Spread dto for backward compatibility with clients expecting an Artisan.
    return { ...dto, artisan: dto, renewedTaskIds };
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

  async tryReserveTaskSlot(
    idOrHandle: string,
    taskId: string,
  ): Promise<{
    reserved: boolean;
    activeCount: number;
    maxConcurrentTasks: number;
    alreadyReserved?: boolean;
  }> {
    const existing = await this.findByIdOrHandle(idOrHandle);
    if (!existing) return { reserved: false, activeCount: 0, maxConcurrentTasks: 1 };
    const max = existing.maxConcurrentTasks ?? 1;
    if ((existing.activeTaskIds ?? []).includes(taskId)) {
      // Already held (possibly by a parallel claim for this Artisan). Do not
      // report a fresh reservation: the caller must not roll this slot back.
      return {
        reserved: false,
        activeCount: existing.activeTaskIds.length,
        maxConcurrentTasks: max,
        alreadyReserved: true,
      };
    }
    const updated = await this.artisanModel.findOneAndUpdate(
      {
        _id: existing._id,
        activeTaskIds: { $ne: taskId },
        $expr: {
          $lt: [
            { $size: { $ifNull: ['$activeTaskIds', []] } },
            { $ifNull: ['$maxConcurrentTasks', 1] },
          ],
        },
      },
      [
        {
          $set: {
            activeTaskIds: {
              $setUnion: [{ $ifNull: ['$activeTaskIds', []] }, [taskId]],
            },
            presenceStatus: 'working',
            lastSeenAt: this.clock.now(),
          },
        },
        {
          $set: {
            currentTaskId: { $arrayElemAt: ['$activeTaskIds', 0] },
          },
        },
      ],
      { returnDocument: 'after' },
    );
    if (!updated) {
      const fresh = await this.findByIdOrHandle(idOrHandle);
      return {
        reserved: false,
        activeCount: fresh?.activeTaskIds?.length ?? 0,
        maxConcurrentTasks: fresh?.maxConcurrentTasks ?? max,
        // A parallel claim-next for the same Artisan reserved this exact
        // task first; that is not a cap rejection — try the next candidate.
        alreadyReserved: (fresh?.activeTaskIds ?? []).includes(taskId),
      };
    }
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: toArtisanDto(updated, this.clock.now()) },
    });
    return {
      reserved: true,
      activeCount: updated.activeTaskIds.length,
      maxConcurrentTasks: updated.maxConcurrentTasks ?? max,
    };
  }

  async releaseTaskSlot(idOrHandle: string | null, taskId: string): Promise<void> {
    if (!idOrHandle) return;
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) return;
    const now = this.clock.now();
    const updated = await this.artisanModel.findOneAndUpdate(
      { _id: doc._id },
      [
        {
          $set: {
            activeTaskIds: {
              $filter: {
                input: { $ifNull: ['$activeTaskIds', []] },
                as: 'activeId',
                cond: { $ne: ['$$activeId', taskId] },
              },
            },
            lastSeenAt: now,
          },
        },
        {
          $set: {
            currentTaskId: {
              $cond: [
                { $gt: [{ $size: '$activeTaskIds' }, 0] },
                { $arrayElemAt: ['$activeTaskIds', 0] },
                null,
              ],
            },
            presenceStatus: {
              $cond: [{ $gt: [{ $size: '$activeTaskIds' }, 0] }, 'working', 'idle'],
            },
          },
        },
      ],
      { returnDocument: 'after' },
    );
    const target = updated ?? doc;
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: toArtisanDto(target, now) },
    });
  }

  async listOnlineCapabilitySets(): Promise<string[][]> {
    const cutoff = new Date(this.clock.now().getTime() - PRESENCE_STALE_MS);
    const docs = await this.artisanModel.find({ lastSeenAt: { $gte: cutoff } }).exec();
    return docs.map((d) => d.capabilities ?? []);
  }

  /** @deprecated Use tryReserveTaskSlot / releaseTaskSlot. Kept for internal compat. */
  async setWorkingTask(idOrHandle: string | null, taskId: string | null): Promise<void> {
    if (!idOrHandle) return;
    if (taskId) {
      await this.tryReserveTaskSlot(idOrHandle, taskId);
      return;
    }
    const doc = await this.findByIdOrHandle(idOrHandle);
    if (!doc) return;
    for (const activeId of [...(doc.activeTaskIds ?? [])]) {
      await this.releaseTaskSlot(idOrHandle, activeId);
    }
    if (doc.currentTaskId && !(doc.activeTaskIds ?? []).includes(doc.currentTaskId)) {
      doc.currentTaskId = null;
      doc.presenceStatus = 'idle';
      await doc.save();
    }
  }
}
