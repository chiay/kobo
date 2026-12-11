import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Types, type Model } from 'mongoose';
import {
  createEmptyUsageRollup,
  type ProjectTelemetrySummary,
  type UsageMetrics,
  type UsageRollup,
} from '@kobo/shared';
import { ArtisanModel, type ArtisanDocument } from '../artisans/artisan.schema';
import { TaskModel, type TaskDocument } from './task.schema';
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

function sanitizeModelKey(model: string): string {
  return model.trim().replace(/[.$]/g, '_') || 'unknown';
}

@Injectable()
export class TelemetryService {
  private readonly rates: Record<string, ModelRate>;

  constructor(
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(ArtisanModel.name)
    private readonly artisanModel: Model<ArtisanDocument>,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
  ) {
    let customRates: Record<string, ModelRate> = {};
    if (process.env.KOBO_MODEL_PRICING_JSON) {
      try {
        customRates = JSON.parse(process.env.KOBO_MODEL_PRICING_JSON) as Record<string, ModelRate>;
      } catch {
        // Ignore malformed env override; fall back to defaults
      }
    }
    this.rates = { ...DEFAULT_MODEL_RATES, ...customRates };
  }

  estimateCostUsd(usage: UsageMetrics): number {
    if (typeof usage.costUsd === 'number') return usage.costUsd;
    const rate = this.rates[usage.model];
    if (!rate) return 0;
    const input = (usage.inputTokens / 1_000_000) * rate.inputPerMillion;
    const output = (usage.outputTokens / 1_000_000) * rate.outputPerMillion;
    const cacheRead = ((usage.cacheReadTokens ?? 0) / 1_000_000) * (rate.cacheReadPerMillion ?? 0);
    const cacheWrite =
      ((usage.cacheWriteTokens ?? 0) / 1_000_000) * (rate.cacheWritePerMillion ?? 0);
    return Number((input + output + cacheRead + cacheWrite).toFixed(6));
  }

  async recordUsage(
    task: TaskDocument,
    artisanHandleOrId: string | null,
    usage?: UsageMetrics,
  ): Promise<{ resolvedUsage?: UsageMetrics; updatedTask: TaskDocument }> {
    if (!usage) return { updatedTask: task };

    const costUsd = this.estimateCostUsd(usage);
    const resolvedUsage: UsageMetrics = {
      ...usage,
      cacheReadTokens: usage.cacheReadTokens ?? 0,
      cacheWriteTokens: usage.cacheWriteTokens ?? 0,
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

    const previousCost = task.usageTotals?.totalCostUsd ?? 0;
    const updatedTask =
      (await this.taskModel.findByIdAndUpdate(
        task._id,
        { $inc: incPayload },
        { returnDocument: 'after' },
      )) ?? task;

    if (artisanHandleOrId) {
      const byHandle = await this.artisanModel
        .updateOne({ handle: { $eq: artisanHandleOrId } }, { $inc: incPayload })
        .exec();
      if (byHandle.matchedCount === 0 && Types.ObjectId.isValid(artisanHandleOrId)) {
        await this.artisanModel
          .updateOne({ _id: { $eq: new Types.ObjectId(artisanHandleOrId) } }, { $inc: incPayload })
          .exec();
      }
    }

    const newCost = updatedTask.usageTotals?.totalCostUsd ?? previousCost + costUsd;
    if (
      updatedTask.budgetUsd !== null &&
      updatedTask.budgetUsd !== undefined &&
      previousCost < updatedTask.budgetUsd &&
      newCost >= updatedTask.budgetUsd
    ) {
      this.eventEmitter.emit('workshop.event', {
        type: 'task.budget_exceeded',
        projectId: updatedTask.projectId,
        payload: {
          task: toTaskDto(updatedTask),
          budgetUsd: updatedTask.budgetUsd,
          totalCostUsd: newCost,
        },
      });
    }

    return { resolvedUsage, updatedTask };
  }

  async getProjectTelemetry(projectId: string): Promise<ProjectTelemetrySummary> {
    const tasks = await this.taskModel.find({ projectId: { $eq: projectId } }).exec();
    const rollup: UsageRollup = createEmptyUsageRollup();
    const byArtisan: ProjectTelemetrySummary['byArtisan'] = {};
    const budgetExceededTaskIds: string[] = [];
    const taskCounts = { total: tasks.length, completed: 0, failed: 0, inProgress: 0 };
    let totalRetries = 0;

    for (const task of tasks) {
      if (task.status === 'completed') taskCounts.completed++;
      else if (task.status === 'failed') taskCounts.failed++;
      else if (task.status === 'in_progress') taskCounts.inProgress++;
      totalRetries += task.retryCount ?? 0;

      const u = task.usageTotals;
      if (u) {
        rollup.totalInputTokens += u.totalInputTokens ?? 0;
        rollup.totalOutputTokens += u.totalOutputTokens ?? 0;
        rollup.totalCacheReadTokens += u.totalCacheReadTokens ?? 0;
        rollup.totalCacheWriteTokens += u.totalCacheWriteTokens ?? 0;
        rollup.totalCostUsd = Number((rollup.totalCostUsd + (u.totalCostUsd ?? 0)).toFixed(6));
        rollup.totalDurationMs += u.totalDurationMs ?? 0;

        for (const [model, stats] of Object.entries(u.byModel ?? {})) {
          const cur = (rollup.byModel[model] ??= {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            costUsd: 0,
            durationMs: 0,
            calls: 0,
          });
          cur.inputTokens += stats.inputTokens ?? 0;
          cur.outputTokens += stats.outputTokens ?? 0;
          cur.cacheReadTokens += stats.cacheReadTokens ?? 0;
          cur.cacheWriteTokens += stats.cacheWriteTokens ?? 0;
          cur.costUsd = Number((cur.costUsd + (stats.costUsd ?? 0)).toFixed(6));
          cur.durationMs += stats.durationMs ?? 0;
          cur.calls += stats.calls ?? 0;
        }
      }

      if (
        task.budgetUsd !== null &&
        task.budgetUsd !== undefined &&
        (u?.totalCostUsd ?? 0) >= task.budgetUsd
      ) {
        budgetExceededTaskIds.push(task._id.toString());
      }

      if (task.assigneeId) {
        const entry = (byArtisan[task.assigneeId] ??= {
          handle: task.assigneeId,
          costUsd: 0,
          completedTasks: 0,
          failedTasks: 0,
        });
        entry.costUsd = Number((entry.costUsd + (u?.totalCostUsd ?? 0)).toFixed(6));
        if (task.status === 'completed') entry.completedTasks++;
        if (task.status === 'failed') entry.failedTasks++;
      }
    }

    return {
      projectId,
      usage: rollup,
      taskCounts,
      totalRetries,
      budgetExceededTaskIds,
      byArtisan,
    };
  }
}
