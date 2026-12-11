import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Types, type Model } from 'mongoose';
import {
  createEmptyUsageRollup,
  type ModelUsageRollup,
  type ProjectTelemetrySummary,
  type UsageMetrics,
  type UsageRollup,
} from '@kobo/shared';
import { ArtisanModel, type ArtisanDocument } from '../artisans/artisan.schema';
import { TaskModel, type TaskDocument } from './task.schema';
import { TaskActivityModel, type TaskActivityDocument } from './task-activity.schema';
import { toTaskDto } from './task.mapper';

interface ModelRate {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
}

const DEFAULT_MODEL_RATES: Record<string, ModelRate> = {
  'claude-sonnet-4-6': { inputPerMillion: 3, outputPerMillion: 15, cacheReadPerMillion: 0.3 },
  'claude-opus-4-6': { inputPerMillion: 15, outputPerMillion: 75, cacheReadPerMillion: 1.5 },
  'gemini-2.5-pro': { inputPerMillion: 1.25, outputPerMillion: 10, cacheReadPerMillion: 0.31 },
  'gemini-2.5-flash': { inputPerMillion: 0.15, outputPerMillion: 0.6, cacheReadPerMillion: 0.0375 },
};

/** Keys that must never be used as plain-object rollup keys (M1). */
const RESERVED_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

export function sanitizeModelKey(model: string): string {
  const cleaned = model.trim().replace(/[.$]/g, '_') || 'unknown';
  // Reserved names are namespaced so they can neither pollute
  // Object.prototype nor resolve through it (e.g. rates['toString']).
  return RESERVED_KEYS.has(cleaned) ? `m_${cleaned}` : cleaned;
}

function finiteNonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export interface PreparedUsage {
  resolvedUsage: UsageMetrics;
  costUsd: number;
  incPayload: Record<string, number>;
}

@Injectable()
export class TelemetryService {
  private readonly rates: Map<string, ModelRate>;

  constructor(
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(ArtisanModel.name)
    private readonly artisanModel: Model<ArtisanDocument>,
    @InjectModel(TaskActivityModel.name)
    private readonly activityModel: Model<TaskActivityDocument>,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.rates = new Map(Object.entries(DEFAULT_MODEL_RATES));
    if (process.env.KOBO_MODEL_PRICING_JSON) {
      try {
        const custom = JSON.parse(process.env.KOBO_MODEL_PRICING_JSON) as Record<string, ModelRate>;
        for (const [model, rate] of Object.entries(custom)) {
          if (
            rate &&
            Number.isFinite(rate.inputPerMillion) &&
            Number.isFinite(rate.outputPerMillion)
          ) {
            this.rates.set(model, rate);
          }
        }
      } catch {
        // Ignore malformed env override; fall back to defaults
      }
    }
  }

  estimateCostUsd(usage: UsageMetrics): number {
    if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd)) {
      return usage.costUsd;
    }
    // Map lookup: 'toString'/'constructor' models get no rate, never a
    // prototype member that turns the estimate into NaN (M1).
    const rate = this.rates.get(usage.model);
    if (!rate) return 0;
    const input = (finiteNonNegative(usage.inputTokens) / 1_000_000) * rate.inputPerMillion;
    const output = (finiteNonNegative(usage.outputTokens) / 1_000_000) * rate.outputPerMillion;
    const cacheRead =
      (finiteNonNegative(usage.cacheReadTokens) / 1_000_000) *
      finiteNonNegative(rate.cacheReadPerMillion);
    const cacheWrite =
      (finiteNonNegative(usage.cacheWriteTokens) / 1_000_000) *
      finiteNonNegative(rate.cacheWritePerMillion);
    const total = input + output + cacheRead + cacheWrite;
    return Number.isFinite(total) ? Number(total.toFixed(6)) : 0;
  }

  /** Resolve cost and build the $inc payload without writing anything. */
  prepareUsage(usage: UsageMetrics): PreparedUsage {
    const costUsd = this.estimateCostUsd(usage);
    const resolvedUsage: UsageMetrics = {
      ...usage,
      inputTokens: finiteNonNegative(usage.inputTokens),
      outputTokens: finiteNonNegative(usage.outputTokens),
      cacheReadTokens: finiteNonNegative(usage.cacheReadTokens),
      cacheWriteTokens: finiteNonNegative(usage.cacheWriteTokens),
      durationMs: usage.durationMs === undefined ? undefined : finiteNonNegative(usage.durationMs),
      costUsd,
    };
    const modelKey = sanitizeModelKey(resolvedUsage.model);
    const incPayload: Record<string, number> = {
      'usageTotals.totalInputTokens': resolvedUsage.inputTokens,
      'usageTotals.totalOutputTokens': resolvedUsage.outputTokens,
      'usageTotals.totalCacheReadTokens': resolvedUsage.cacheReadTokens ?? 0,
      'usageTotals.totalCacheWriteTokens': resolvedUsage.cacheWriteTokens ?? 0,
      'usageTotals.totalCostUsd': costUsd,
      'usageTotals.totalDurationMs': resolvedUsage.durationMs ?? 0,
      [`usageTotals.byModel.${modelKey}.inputTokens`]: resolvedUsage.inputTokens,
      [`usageTotals.byModel.${modelKey}.outputTokens`]: resolvedUsage.outputTokens,
      [`usageTotals.byModel.${modelKey}.cacheReadTokens`]: resolvedUsage.cacheReadTokens ?? 0,
      [`usageTotals.byModel.${modelKey}.cacheWriteTokens`]: resolvedUsage.cacheWriteTokens ?? 0,
      [`usageTotals.byModel.${modelKey}.costUsd`]: costUsd,
      [`usageTotals.byModel.${modelKey}.durationMs`]: resolvedUsage.durationMs ?? 0,
      [`usageTotals.byModel.${modelKey}.calls`]: 1,
    };
    return { resolvedUsage, costUsd, incPayload };
  }

  async applyArtisanUsage(
    artisanHandleOrId: string | null,
    prepared: PreparedUsage,
  ): Promise<void> {
    if (!artisanHandleOrId) return;
    const byHandle = await this.artisanModel
      .updateOne({ handle: { $eq: artisanHandleOrId } }, { $inc: prepared.incPayload })
      .exec();
    if (byHandle.matchedCount === 0 && Types.ObjectId.isValid(artisanHandleOrId)) {
      await this.artisanModel
        .updateOne(
          { _id: { $eq: new Types.ObjectId(artisanHandleOrId) } },
          { $inc: prepared.incPayload },
        )
        .exec();
    }
  }

  /**
   * Emit task.budget_exceeded exactly when this increment crosses the
   * budget. `previousCostUsd` must come from the atomic update's
   * before-image so concurrent increments cannot duplicate the event (M2).
   */
  emitBudgetCrossing(task: TaskDocument, previousCostUsd: number, costUsd: number): void {
    const budget = task.budgetUsd;
    if (budget === null || budget === undefined) return;
    const newCost = previousCostUsd + costUsd;
    if (previousCostUsd < budget && newCost >= budget) {
      this.eventEmitter.emit('workshop.event', {
        type: 'task.budget_exceeded',
        projectId: task.projectId,
        payload: {
          task: toTaskDto(task),
          budgetUsd: budget,
          totalCostUsd: Number(newCost.toFixed(6)),
        },
      });
    }
  }

  isOverBudget(task: Pick<TaskDocument, 'budgetUsd' | 'usageTotals'>): boolean {
    return (
      task.budgetUsd !== null &&
      task.budgetUsd !== undefined &&
      (task.usageTotals?.totalCostUsd ?? 0) >= task.budgetUsd
    );
  }

  /**
   * Standalone usage recording (no lifecycle transition). The $inc and the
   * idempotency-key claim happen in one atomic update; a resubmitted
   * idempotencyKey records nothing twice (M2).
   */
  async recordUsage(
    task: TaskDocument,
    artisanHandleOrId: string | null,
    usage?: UsageMetrics,
  ): Promise<{ resolvedUsage?: UsageMetrics; updatedTask: TaskDocument; duplicate?: boolean }> {
    if (!usage) return { updatedTask: task };
    const prepared = this.prepareUsage(usage);
    const key = usage.idempotencyKey;
    const filter: Record<string, unknown> = { _id: task._id };
    const update: Record<string, unknown> = { $inc: prepared.incPayload };
    if (key) {
      filter.usageIdempotencyKeys = { $nin: [`status:${key}`, key] };
      update.$addToSet = { usageIdempotencyKeys: `status:${key}` };
    }
    const before = await this.taskModel.findOneAndUpdate(filter, update, {
      returnDocument: 'before',
    });
    if (!before) {
      // Lost the idempotency race / duplicate submission.
      const fresh = (await this.taskModel.findById(task._id).exec()) ?? task;
      return { resolvedUsage: prepared.resolvedUsage, updatedTask: fresh, duplicate: true };
    }
    await this.applyArtisanUsage(artisanHandleOrId, prepared);
    const updatedTask = (await this.taskModel.findById(task._id).exec()) ?? before;
    this.emitBudgetCrossing(updatedTask, before.usageTotals?.totalCostUsd ?? 0, prepared.costUsd);
    return { resolvedUsage: prepared.resolvedUsage, updatedTask };
  }

  async getProjectTelemetry(projectId: string): Promise<ProjectTelemetrySummary> {
    const tasks = await this.taskModel.find({ projectId: { $eq: projectId } }).exec();
    const rollup: UsageRollup = createEmptyUsageRollup();
    // Maps throughout: model/actor names like '__proto__' stay data (M1).
    const byModel = new Map<string, ModelUsageRollup>();
    const byArtisanMap = new Map<
      string,
      { handle: string; costUsd: number; completedTasks: number; failedTasks: number }
    >();
    const budgetExceededTaskIds: string[] = [];
    const taskCounts = { total: tasks.length, completed: 0, failed: 0, inProgress: 0 };
    let totalRetries = 0;

    const artisanEntry = (handle: string) => {
      let entry = byArtisanMap.get(handle);
      if (!entry) {
        entry = { handle, costUsd: 0, completedTasks: 0, failedTasks: 0 };
        byArtisanMap.set(handle, entry);
      }
      return entry;
    };

    for (const task of tasks) {
      if (task.status === 'completed') taskCounts.completed++;
      else if (task.status === 'failed') taskCounts.failed++;
      else if (task.status === 'in_progress') taskCounts.inProgress++;
      totalRetries += task.retryCount ?? 0;

      const u = task.usageTotals;
      if (u) {
        rollup.totalInputTokens += finiteNonNegative(u.totalInputTokens);
        rollup.totalOutputTokens += finiteNonNegative(u.totalOutputTokens);
        rollup.totalCacheReadTokens += finiteNonNegative(u.totalCacheReadTokens);
        rollup.totalCacheWriteTokens += finiteNonNegative(u.totalCacheWriteTokens);
        rollup.totalCostUsd = Number(
          (rollup.totalCostUsd + finiteNonNegative(u.totalCostUsd)).toFixed(6),
        );
        rollup.totalDurationMs += finiteNonNegative(u.totalDurationMs);

        for (const [model, stats] of Object.entries(u.byModel ?? {})) {
          let cur = byModel.get(model);
          if (!cur) {
            cur = {
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              costUsd: 0,
              durationMs: 0,
              calls: 0,
            };
            byModel.set(model, cur);
          }
          cur.inputTokens += finiteNonNegative(stats?.inputTokens);
          cur.outputTokens += finiteNonNegative(stats?.outputTokens);
          cur.cacheReadTokens += finiteNonNegative(stats?.cacheReadTokens);
          cur.cacheWriteTokens += finiteNonNegative(stats?.cacheWriteTokens);
          cur.costUsd = Number((cur.costUsd + finiteNonNegative(stats?.costUsd)).toFixed(6));
          cur.durationMs += finiteNonNegative(stats?.durationMs);
          cur.calls += finiteNonNegative(stats?.calls);
        }
      }

      if (this.isOverBudget(task)) {
        budgetExceededTaskIds.push(task._id.toString());
      }

      // Completed/failed counts stay with the assignee of record; cost is
      // attributed from usage activities below (M3).
      if (task.assigneeId && (task.status === 'completed' || task.status === 'failed')) {
        const entry = artisanEntry(task.assigneeId);
        if (task.status === 'completed') entry.completedTasks++;
        else entry.failedTasks++;
      }
    }

    // M3: attribute spend to whoever recorded each usage activity, so a
    // failed attempt's cost stays with its Artisan across retries and the
    // breakdown sums to the project total.
    const taskIds = tasks.map((t) => t._id.toString());
    let activityCost = 0;
    if (taskIds.length) {
      const activities = await this.activityModel
        .find({ taskId: { $in: taskIds }, usage: { $exists: true, $ne: null } })
        .select('actorId usage')
        .exec();
      for (const activity of activities) {
        const cost = finiteNonNegative(activity.usage?.costUsd);
        activityCost = Number((activityCost + cost).toFixed(6));
        const entry = artisanEntry(activity.actorId);
        entry.costUsd = Number((entry.costUsd + cost).toFixed(6));
      }
    }
    // Legacy usage recorded before activities carried it: surface the
    // remainder explicitly instead of silently misattributing it.
    const remainder = Number((rollup.totalCostUsd - activityCost).toFixed(6));
    if (remainder > 0) {
      const entry = artisanEntry('unattributed');
      entry.costUsd = Number((entry.costUsd + remainder).toFixed(6));
    }

    rollup.byModel = Object.fromEntries(byModel);
    return {
      projectId,
      usage: rollup,
      taskCounts,
      totalRetries,
      budgetExceededTaskIds,
      byArtisan: Object.fromEntries(byArtisanMap),
    };
  }
}
