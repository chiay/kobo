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
  getMissingCapabilities,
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

/**
 * How long a slot reservation for a not-yet-claimed Task is trusted.
 * Reservation and the atomic claim are consecutive database operations, so
 * a fresh reservation must never be pruned as "stale" merely because its
 * Task is still ready/pending (or awaiting_review during request_changes
 * re-reservation) — a parallel claim-next pruning it bypasses the
 * concurrency cap. A reservation older than this whose Task never became
 * in_progress under the Artisan is a leak (crash/failure between the
 * transition to ready and slot release) and is reclaimed.
 */
const SLOT_RESERVATION_GRACE_MS = 60_000;

const TERMINAL_TASK_STATUSES = new Set(['completed', 'failed', 'cancelled']);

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
    // Idempotent backfill for pre-concurrency documents. Read/write the raw
    // collection: Mongoose schema defaults hydrate activeTaskIds=[] and
    // maxConcurrentTasks=1 before application code can see they were absent,
    // which made a document-level check a no-op (H2).
    const legacy = await this.artisanModel.collection
      .find({
        $or: [
          { activeTaskIds: { $exists: false } },
          { maxConcurrentTasks: { $exists: false } },
          { usageTotals: { $exists: false } },
          // Also repair rows a previous no-op backfill already "saved" with
          // an empty slot list while a legacy currentTaskId was mid-task.
          { currentTaskId: { $ne: null }, activeTaskIds: { $size: 0 } },
        ],
      })
      .toArray();
    for (const doc of legacy) {
      const activeTaskIds =
        Array.isArray(doc.activeTaskIds) && doc.activeTaskIds.length > 0
          ? doc.activeTaskIds
          : doc.currentTaskId
            ? [doc.currentTaskId]
            : [];
      await this.artisanModel.collection.updateOne(
        { _id: doc._id },
        {
          $set: {
            activeTaskIds,
            maxConcurrentTasks:
              typeof doc.maxConcurrentTasks === 'number' ? doc.maxConcurrentTasks : 1,
            usageTotals: doc.usageTotals ?? createEmptyUsageRollup(),
            slotReservedAt:
              doc.slotReservedAt ??
              (activeTaskIds[0] ? { [activeTaskIds[0]]: this.clock.now() } : {}),
            currentTaskId: activeTaskIds[0] ?? null,
          },
        },
      );
    }
  }

  /**
   * Clear unroutable flags only for ready Tasks this capability set can
   * actually route (M4). Clearing every flag on any registration made the
   * scheduler re-emit task.unroutable for still-unmatched Tasks forever.
   */
  async clearUnroutableFlagsFor(capabilities: string[]): Promise<void> {
    if (!capabilities.length) return;
    const flagged = await this.taskModel
      .find({ status: 'ready', archivedAt: null, unroutableNotifiedAt: { $ne: null } })
      .select('_id requiredCapabilities')
      .exec();
    const matchedIds = flagged
      .filter(
        (t) => getMissingCapabilities(t.requiredCapabilities ?? [], capabilities).length === 0,
      )
      .map((t) => t._id);
    if (!matchedIds.length) return;
    await this.taskModel
      .updateMany(
        { _id: { $in: matchedIds }, status: 'ready', unroutableNotifiedAt: { $ne: null } },
        { $set: { unroutableNotifiedAt: null } },
      )
      .exec();
  }

  /** Seed activeTaskIds from a legacy currentTaskId if the slot list is empty. */
  private async seedLegacySlot(doc: ArtisanDocument): Promise<void> {
    if ((doc.activeTaskIds?.length ?? 0) > 0 || !doc.currentTaskId) return;
    const now = this.clock.now();
    await this.artisanModel.updateOne(
      { _id: doc._id, $expr: { $eq: [{ $size: { $ifNull: ['$activeTaskIds', []] } }, 0] } },
      {
        $set: {
          activeTaskIds: [doc.currentTaskId],
          ...(Types.ObjectId.isValid(doc.currentTaskId)
            ? { [`slotReservedAt.${doc.currentTaskId}`]: now }
            : {}),
        },
      },
    );
    doc.activeTaskIds = [doc.currentTaskId];
    doc.slotReservedAt = { ...(doc.slotReservedAt ?? {}), [doc.currentTaskId]: now };
  }

  /**
   * Drop slot ids that can no longer become (or remain) work held by this
   * Artisan (H3 slot-leak repair). Returns the surviving ids.
   *
   * A slot is reserved *before* the atomic claim flips its Task to
   * in_progress, so ready/pending (claim in flight) and awaiting_review
   * under this Artisan (request_changes re-reservation in flight) are
   * indistinguishable from a leaked slot by status alone. Those are only
   * pruned once the reservation is older than SLOT_RESERVATION_GRACE_MS;
   * pruning a fresh one lets parallel claim-next bypass the cap and drops
   * a held Task from heartbeat lease renewal. States from which this
   * Artisan's claim can no longer succeed — Task missing or terminal, or
   * in_progress/awaiting_review under someone else (or nobody) — are
   * pruned immediately, as is a missing reservation stamp (pre-stamp rows
   * have no in-flight claim to protect).
   */
  async pruneStaleSlots(doc: ArtisanDocument): Promise<string[]> {
    await this.seedLegacySlot(doc);
    const ids = [...(doc.activeTaskIds ?? [])];
    if (!ids.length) return ids;
    const tasks = await this.taskModel
      .find({ _id: { $in: ids.filter((id) => Types.ObjectId.isValid(id)) } })
      .select('_id status assigneeId')
      .exec();
    const byId = new Map(tasks.map((t) => [t._id.toString(), t]));
    const nowMs = this.clock.now().getTime();
    const stale = ids.filter((id) => {
      const task = byId.get(id);
      if (!task || TERMINAL_TASK_STATUSES.has(task.status)) return true;
      const mine = task.assigneeId === doc.handle || task.assigneeId === doc._id.toString();
      if (task.status === 'in_progress') return !mine;
      if (task.status === 'awaiting_review' && !mine) return true;
      // ready / pending / awaiting_review under this Artisan: possibly a
      // reservation whose claim has not landed yet — trust it briefly.
      const reservedAt = doc.slotReservedAt?.[id];
      const reservedMs = reservedAt ? new Date(reservedAt).getTime() : NaN;
      return !Number.isFinite(reservedMs) || nowMs - reservedMs >= SLOT_RESERVATION_GRACE_MS;
    });
    if (stale.length) {
      const unsetStamps = Object.fromEntries(
        stale.filter((id) => Types.ObjectId.isValid(id)).map((id) => [`slotReservedAt.${id}`, '']),
      );
      await this.artisanModel.updateOne(
        { _id: doc._id },
        {
          $pull: { activeTaskIds: { $in: stale } },
          ...(Object.keys(unsetStamps).length ? { $unset: unsetStamps } : {}),
        },
      );
      doc.activeTaskIds = ids.filter((id) => !stale.includes(id));
      for (const id of stale) delete doc.slotReservedAt?.[id];
      await this.syncDerivedSlotFields(doc);
    }
    return doc.activeTaskIds ?? [];
  }

  private async syncDerivedSlotFields(doc: ArtisanDocument): Promise<ArtisanDocument> {
    const updated = await this.artisanModel.findOneAndUpdate(
      { _id: doc._id },
      [
        {
          $set: {
            currentTaskId: {
              $cond: [
                { $gt: [{ $size: { $ifNull: ['$activeTaskIds', []] } }, 0] },
                { $arrayElemAt: ['$activeTaskIds', 0] },
                null,
              ],
            },
            presenceStatus: {
              $cond: [
                { $gt: [{ $size: { $ifNull: ['$activeTaskIds', []] } }, 0] },
                'working',
                'idle',
              ],
            },
          },
        },
      ],
      { returnDocument: 'after' },
    );
    return updated ?? doc;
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
          slotReservedAt: {},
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
    await this.clearUnroutableFlagsFor(doc.capabilities ?? []);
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
    if (parsed.data.capabilities !== undefined)
      await this.clearUnroutableFlagsFor(doc.capabilities ?? []);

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
    // Prune slots for Tasks no longer in_progress under this Artisan (H3),
    // seeding a legacy currentTaskId first (H2).
    const activeIds = await this.pruneStaleSlots(doc);

    const renewedTaskIds: string[] = [];
    for (const taskId of activeIds) {
      const activeTask = await this.taskModel.findById(taskId).catch(() => null);
      if (!activeTask || activeTask.status !== 'in_progress') continue;
      // M5: do not keep renewing an over-budget Task; the scheduler fails it.
      const overBudget =
        activeTask.budgetUsd !== null &&
        activeTask.budgetUsd !== undefined &&
        (activeTask.usageTotals?.totalCostUsd ?? 0) >= activeTask.budgetUsd;
      if (overBudget) continue;
      const leaseSeconds = activeTask.leaseDurationSeconds ?? 900;
      const renewed = await this.taskModel.findOneAndUpdate(
        { _id: activeTask._id, status: 'in_progress', assigneeId: activeTask.assigneeId },
        { $set: { leaseExpiresAt: new Date(now.getTime() + leaseSeconds * 1000) } },
        { returnDocument: 'after' },
      );
      if (renewed) renewedTaskIds.push(taskId);
    }

    const updated = await this.artisanModel.findOneAndUpdate(
      { _id: doc._id },
      { $set: { lastSeenAt: now } },
      { returnDocument: 'after' },
    );
    const synced = await this.syncDerivedSlotFields(updated ?? doc);
    // A returning Artisan may now route flagged Tasks (M4).
    await this.clearUnroutableFlagsFor(synced.capabilities ?? []);

    const dto = toArtisanDto(synced, now);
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
    await this.pruneStaleSlots(existing);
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
            // Stamp the reservation in the same atomic update that takes
            // the slot: a separate write would leave a window where
            // pruning sees an unstamped ready Task and pulls the slot.
            slotReservedAt: {
              $mergeObjects: [
                { $ifNull: ['$slotReservedAt', {}] },
                { $arrayToObject: [[{ k: taskId, v: { $literal: this.clock.now() } }]] },
              ],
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
    // M6: only act (and emit presence) when the slot was actually held, and
    // never touch lastSeenAt — releasing a slot is not a heartbeat and must
    // not resurrect an offline Artisan as online.
    const updated = await this.artisanModel.findOneAndUpdate(
      { _id: doc._id, activeTaskIds: taskId },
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
            slotReservedAt: {
              $arrayToObject: {
                $filter: {
                  input: { $objectToArray: { $ifNull: ['$slotReservedAt', {}] } },
                  as: 'entry',
                  cond: { $ne: ['$$entry.k', taskId] },
                },
              },
            },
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
    if (!updated) return;
    this.eventEmitter.emit('workshop.event', {
      type: 'artisan.presence',
      projectId: null,
      payload: { artisan: toArtisanDto(updated, this.clock.now()) },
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
