import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { UnblockedTaskSummary } from '@kobo/shared';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { ArtisansService } from '../artisans/artisans.service';
import { TaskModel, type TaskDocument } from './task.schema';
import { TaskActivityModel, type TaskActivityDocument } from './task-activity.schema';
import { toTaskDto } from './task.mapper';

@Injectable()
export class WorkshopSchedulerService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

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
    if (!blockedBy || blockedBy.length === 0) return true;
    const completedCount = await this.taskModel
      .countDocuments({ _id: { $in: blockedBy }, status: 'completed' })
      .exec();
    return completedCount === blockedBy.length;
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
        { $set: { status: 'ready' } },
        { returnDocument: 'after' },
      );
      if (!updated) continue;

      promoted.push({
        id: updated._id.toString(),
        title: updated.title,
        status: 'ready' as const,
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
      const exhausted = nextRetryCount > (task.maxRetries ?? 3);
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
          $set: {
            status: nextStatus,
            assigneeId: null,
            leaseExpiresAt: null,
            retryCount: nextRetryCount,
            ...(exhausted ? { failureReason: 'Max claim lease retries exceeded' } : {}),
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) continue;

      expiredCount++;
      await this.artisansService.setWorkingTask(previousAssignee, null);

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

  async tick(): Promise<{ promoted: number; expired: number }> {
    const [promoted, expired] = await Promise.all([
      this.promoteReadyTasks(),
      this.sweepExpiredLeases(),
    ]);
    return { promoted, expired };
  }
}
