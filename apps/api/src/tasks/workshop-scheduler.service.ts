import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { getMissingCapabilities, type UnblockedTaskSummary } from '@kobo/shared';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { ArtisansService } from '../artisans/artisans.service';
import { TaskModel, type TaskDocument } from './task.schema';
import { TaskActivityModel, type TaskActivityDocument } from './task-activity.schema';
import { toTaskDto } from './task.mapper';
import {
  SCHEDULE_TRIGGER,
  type ScheduleTrigger,
  type ScheduleTriggerCounts,
} from '../schedules/schedule-trigger';

@Injectable()
export class WorkshopSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkshopSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;
  private tickCount = 0;
  /** M8: a slow tick must not stack overlapping ticks behind it. */
  private tickInProgress = false;

  constructor(
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(TaskActivityModel.name)
    private readonly activityModel: Model<TaskActivityDocument>,
    @Inject(ArtisansService)
    private readonly artisansService: ArtisansService,
    @Inject(CLOCK_TOKEN)
    private readonly clock: Clock,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
    @Inject(ModuleRef)
    private readonly moduleRef: ModuleRef,
  ) {}

  onModuleInit(): void {
    const intervalMs = Number(process.env.KOBO_SCHEDULER_INTERVAL_MS || 5000);
    if (intervalMs > 0 && process.env.NODE_ENV !== 'test') {
      this.timer = setInterval(() => {
        void this.tick();
      }, intervalMs);
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async areDependenciesSatisfied(blockedBy: string[]): Promise<boolean> {
    // Dedupe first: duplicate ids must not make the count unreachable.
    const unique = [...new Set(blockedBy ?? [])];
    if (unique.length === 0) return true;
    const completedCount = await this.taskModel
      .countDocuments({ _id: { $in: unique }, status: 'completed' })
      .exec();
    return completedCount === unique.length;
  }

  async promoteReadyTasks(candidateIds?: string[]): Promise<number> {
    const promoted = await this.promoteReadyTasksDetailed(candidateIds);
    return promoted.length;
  }

  async promoteReadyTasksDetailed(candidateIds?: string[]): Promise<UnblockedTaskSummary[]> {
    const now = this.clock.now();
    const filter: Record<string, unknown> = {
      status: 'pending',
      archivedAt: null,
      $or: [{ scheduledAt: null }, { scheduledAt: { $lte: now } }],
    };
    if (candidateIds && candidateIds.length > 0) {
      filter._id = { $in: candidateIds };
    }

    const pendingTasks = await this.taskModel.find(filter).exec();
    const promoted: UnblockedTaskSummary[] = [];

    for (const task of pendingTasks) {
      const satisfied = await this.areDependenciesSatisfied(task.blockedBy);
      if (!satisfied) continue;

      const updated = await this.taskModel.findOneAndUpdate(
        { _id: task._id, status: 'pending', archivedAt: null },
        { $set: { status: 'ready' }, $inc: { stateVersion: 1 } },
        { returnDocument: 'after' },
      );
      if (!updated) continue;

      promoted.push({
        id: updated._id.toString(),
        title: updated.title,
        status: 'ready' as const,
        projectId: updated.projectId,
      });
      await this.activityModel.create({
        taskId: updated._id.toString(),
        actorType: 'system',
        actorId: 'scheduler',
        kind: 'state_change',
        message: 'Scheduling constraints satisfied; task promoted to ready',
        fromStatus: 'pending',
        toStatus: 'ready',
      });
      this.eventEmitter.emit('workshop.event', {
        type: 'task.ready',
        projectId: updated.projectId,
        payload: { task: toTaskDto(updated) },
      });
    }

    return promoted;
  }

  async sweepExpiredLeases(): Promise<number> {
    const now = this.clock.now();
    const expiredTasks = await this.taskModel
      .find({
        status: 'in_progress',
        archivedAt: null,
        leaseExpiresAt: { $ne: null, $lte: now },
      })
      .exec();

    let expiredCount = 0;
    for (const task of expiredTasks) {
      const nextRetryCount = (task.retryCount ?? 0) + 1;
      const overBudget =
        task.budgetUsd !== null &&
        task.budgetUsd !== undefined &&
        (task.usageTotals?.totalCostUsd ?? 0) >= task.budgetUsd;
      const exhausted = overBudget || nextRetryCount > (task.maxRetries ?? 3);
      const nextStatus = exhausted ? 'failed' : 'ready';
      const previousAssignee = task.assigneeId;

      const updated = await this.taskModel.findOneAndUpdate(
        {
          _id: task._id,
          status: 'in_progress',
          archivedAt: null,
          leaseExpiresAt: task.leaseExpiresAt,
        },
        {
          $inc: { stateVersion: 1 },
          $set: {
            status: nextStatus,
            assigneeId: null,
            leaseExpiresAt: null,
            retryCount: nextRetryCount,
            ...(nextStatus === 'ready' ? { unroutableNotifiedAt: null } : {}),
            ...(exhausted
              ? {
                  failureReason: overBudget
                    ? 'Task budget exceeded during lease retry'
                    : 'Max claim lease retries exceeded',
                }
              : {}),
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) continue;

      expiredCount++;
      await this.artisansService.releaseTaskSlot(previousAssignee, updated._id.toString());

      await this.activityModel.create({
        taskId: updated._id.toString(),
        actorType: 'system',
        actorId: 'scheduler',
        kind: 'lease_expired',
        message: exhausted
          ? `Claim lease expired (retry ${nextRetryCount}/${updated.maxRetries}); task failed`
          : `Claim lease expired (retry ${nextRetryCount}/${updated.maxRetries}); returned to ready`,
        fromStatus: 'in_progress',
        toStatus: nextStatus,
      });

      this.eventEmitter.emit('workshop.event', {
        type: exhausted ? 'task.failed' : 'task.ready',
        projectId: updated.projectId,
        payload: { task: toTaskDto(updated) },
      });
    }
    return expiredCount;
  }

  async detectUnroutableTasks(): Promise<number> {
    const now = this.clock.now();
    // Clear stale flags for Tasks an online Artisan can now route (M4),
    // instead of leaving the badge up and suppressing future notification.
    const flagged = await this.taskModel
      .find({ status: 'ready', archivedAt: null, unroutableNotifiedAt: { $ne: null } })
      .exec();
    if (flagged.length) {
      const onlineSets = await this.artisansService.listOnlineCapabilitySets();
      for (const task of flagged) {
        const hasMatch = onlineSets.some(
          (caps) => getMissingCapabilities(task.requiredCapabilities ?? [], caps).length === 0,
        );
        if (hasMatch) {
          await this.taskModel.updateOne(
            { _id: task._id, status: 'ready', unroutableNotifiedAt: { $ne: null } },
            { $set: { unroutableNotifiedAt: null } },
          );
        }
      }
    }
    const candidates = await this.taskModel
      .find({
        status: 'ready',
        archivedAt: null,
        routingMode: { $ne: 'prefer_match' },
        unroutableNotifiedAt: null,
        requiredCapabilities: { $exists: true, $ne: [] },
      })
      .exec();
    if (candidates.length === 0) return 0;
    const onlineSets = await this.artisansService.listOnlineCapabilitySets();
    let count = 0;
    for (const task of candidates) {
      const hasMatch = onlineSets.some(
        (caps) => getMissingCapabilities(task.requiredCapabilities ?? [], caps).length === 0,
      );
      if (hasMatch) continue;
      const updated = await this.taskModel.findOneAndUpdate(
        { _id: task._id, status: 'ready', unroutableNotifiedAt: null },
        { $set: { unroutableNotifiedAt: now } },
        { returnDocument: 'after' },
      );
      if (!updated) continue;
      count++;
      await this.activityModel.create({
        taskId: updated._id.toString(),
        actorType: 'system',
        actorId: 'scheduler',
        kind: 'state_change',
        message: `No online Artisan matches required capabilities: ${(updated.requiredCapabilities ?? []).join(', ')}`,
        fromStatus: 'ready',
        toStatus: 'ready',
      });
      this.eventEmitter.emit('workshop.event', {
        type: 'task.unroutable',
        projectId: updated.projectId,
        payload: { task: toTaskDto(updated) },
      });
    }
    return count;
  }

  /**
   * M5: budget guardrail beyond lease expiry. An in_progress Task already
   * over budget is failed promptly (heartbeat also stops renewing it), its
   * slot released, instead of spending until its lease happens to lapse.
   * Ready over-budget Tasks are left claim-blocked (see claim paths) so a
   * Foreman can raise budgetUsd and let work resume.
   */
  async enforceOverBudgetTasks(): Promise<number> {
    const candidates = await this.taskModel
      .find({
        status: 'in_progress',
        archivedAt: null,
        budgetUsd: { $ne: null },
        $expr: {
          $gte: [{ $ifNull: ['$usageTotals.totalCostUsd', 0] }, '$budgetUsd'],
        },
      })
      .exec();
    let failed = 0;
    for (const task of candidates) {
      const previousAssignee = task.assigneeId;
      const updated = await this.taskModel.findOneAndUpdate(
        { _id: task._id, status: 'in_progress', assigneeId: previousAssignee, archivedAt: null },
        {
          $inc: { stateVersion: 1 },
          $set: {
            status: 'failed',
            leaseExpiresAt: null,
            failureReason: 'Task budget exceeded',
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) continue;
      failed++;
      await this.artisansService.releaseTaskSlot(previousAssignee, updated._id.toString());
      await this.activityModel.create({
        taskId: updated._id.toString(),
        actorType: 'system',
        actorId: 'scheduler',
        kind: 'state_change',
        message: `Task budget exceeded ($${(updated.usageTotals?.totalCostUsd ?? 0).toFixed(6)} >= $${updated.budgetUsd}); task failed`,
        fromStatus: 'in_progress',
        toStatus: 'failed',
      });
      this.eventEmitter.emit('workshop.event', {
        type: 'task.failed',
        projectId: updated.projectId,
        payload: { task: toTaskDto(updated) },
      });
    }
    return failed;
  }

  /**
   * Fire due Recurring Schedules (docs/plans/dag-blueprints-cron.md).
   * Delegates to SchedulesService through the SCHEDULE_TRIGGER token,
   * resolved lazily via ModuleRef: a constructor dependency would
   * cycle Scheduler -> Schedules -> Tasks -> Scheduler. Absent the
   * schedules feature this is a no-op returning zero counts.
   */
  async triggerDueSchedules(): Promise<ScheduleTriggerCounts> {
    let trigger: ScheduleTrigger;
    try {
      trigger = this.moduleRef.get<ScheduleTrigger>(SCHEDULE_TRIGGER, { strict: false });
    } catch {
      return { triggered: 0, skipped: 0, failed: 0 };
    }
    return trigger.triggerDueSchedules(this.clock.now());
  }

  async tick(): Promise<{
    promoted: number;
    expired: number;
    unroutable: number;
    budgetFailed: number;
    schedulesTriggered: number;
    schedulesSkipped: number;
    schedulesFailed: number;
  }> {
    if (this.tickInProgress) {
      return {
        promoted: 0,
        expired: 0,
        unroutable: 0,
        budgetFailed: 0,
        schedulesTriggered: 0,
        schedulesSkipped: 0,
        schedulesFailed: 0,
      };
    }
    this.tickInProgress = true;
    try {
      return await this.tickOnce();
    } finally {
      this.tickInProgress = false;
    }
  }

  private async tickOnce(): Promise<{
    promoted: number;
    expired: number;
    unroutable: number;
    budgetFailed: number;
    schedulesTriggered: number;
    schedulesSkipped: number;
    schedulesFailed: number;
  }> {
    this.tickCount++;
    const budgetFailed = await this.enforceOverBudgetTasks();
    const [promoted, expired] = await Promise.all([
      this.promoteReadyTasks(),
      this.sweepExpiredLeases(),
    ]);
    let scheduleCounts: ScheduleTriggerCounts = { triggered: 0, skipped: 0, failed: 0 };
    try {
      scheduleCounts = await this.triggerDueSchedules();
    } catch (err) {
      // Schedule firing must never stall lease/readiness scheduling.
      this.logger.error(`triggerDueSchedules failed: ${String(err)}`);
      scheduleCounts = { triggered: 0, skipped: 0, failed: 1 };
    }
    const unroutable = this.tickCount % 6 === 0 ? await this.detectUnroutableTasks() : 0;
    return {
      promoted,
      expired,
      unroutable,
      budgetFailed,
      schedulesTriggered: scheduleCounts.triggered,
      schedulesSkipped: scheduleCounts.skipped,
      schedulesFailed: scheduleCounts.failed,
    };
  }
}
