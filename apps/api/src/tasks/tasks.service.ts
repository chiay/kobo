import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { FilterQuery, Model } from 'mongoose';
import {
  CreateTaskSchema,
  ListTasksQuerySchema,
  UpdateTaskSchema,
  computeSubtaskRollup,
  isTerminalTaskStatus,
  type CreateTaskInput,
  type ListTasksQuery,
  type Task,
  type TaskActivity,
  type TaskDetail,
  type UpdateTaskInput,
} from '@kobo/shared';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { ProjectsService } from '../projects/projects.service';
import { TaskModel, type TaskDocument } from './task.schema';
import { TaskActivityModel, type TaskActivityDocument } from './task-activity.schema';

export function toTaskDto(doc: TaskDocument): Task {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId,
    parentTaskId: doc.parentTaskId ?? null,
    title: doc.title,
    description: doc.description ?? '',
    status: doc.status,
    priority: doc.priority,
    tags: doc.tags ?? [],
    requiredCapabilities: doc.requiredCapabilities ?? [],
    blockedBy: doc.blockedBy ?? [],
    scheduledAt: doc.scheduledAt ? doc.scheduledAt.toISOString() : null,
    requireReview: Boolean(doc.requireReview),
    assigneeId: doc.assigneeId ?? null,
    leaseDurationSeconds: doc.leaseDurationSeconds ?? 900,
    leaseExpiresAt: doc.leaseExpiresAt ? doc.leaseExpiresAt.toISOString() : null,
    retryCount: doc.retryCount ?? 0,
    maxRetries: doc.maxRetries ?? 3,
    result: doc.result ?? null,
    failureReason: doc.failureReason ?? null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function toActivityDto(doc: TaskActivityDocument): TaskActivity {
  return {
    id: doc._id.toString(),
    taskId: doc.taskId,
    actorType: doc.actorType,
    actorId: doc.actorId,
    kind: doc.kind,
    message: doc.message,
    fromStatus: doc.fromStatus ?? null,
    toStatus: doc.toStatus ?? null,
    metadata: doc.metadata,
    createdAt: doc.createdAt.toISOString(),
  };
}

@Injectable()
export class TasksService {
  constructor(
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(TaskActivityModel.name)
    private readonly activityModel: Model<TaskActivityDocument>,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
    @Inject(CLOCK_TOKEN)
    private readonly clock: Clock,
  ) {}

  async assertNoDependencyCycle(taskId: string | null, blockedBy: string[]): Promise<void> {
    if (blockedBy.length === 0) return;
    if (taskId && blockedBy.includes(taskId)) {
      throw new BadRequestException('Task cannot depend on itself in blockedBy');
    }
    if (!taskId) return;

    const visited = new Set<string>();
    const queue = [...blockedBy];
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === taskId) {
        throw new BadRequestException('Circular blockedBy dependency detected');
      }
      if (visited.has(current)) continue;
      visited.add(current);
      const doc = await this.taskModel.findById(current).select('blockedBy').catch(() => null);
      if (doc?.blockedBy?.length) {
        for (const dep of doc.blockedBy) {
          queue.push(dep);
        }
      }
    }
  }

  async areDependenciesSatisfied(blockedBy: string[]): Promise<boolean> {
    if (!blockedBy.length) return true;
    const completedCount = await this.taskModel
      .countDocuments({ _id: { $in: blockedBy }, status: 'completed' })
      .exec();
    return completedCount === blockedBy.length;
  }

  async createTask(
    raw: CreateTaskInput,
    actor: { actorType: 'artisan' | 'foreman' | 'system'; actorId: string } = {
      actorType: 'foreman',
      actorId: 'foreman',
    },
  ): Promise<Task> {
    const parsed = CreateTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.flatten());
    }
    const data = parsed.data;
    const projectId = await this.projectsService.resolveProjectId(data.projectId);
    const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    const isScheduledFuture = scheduledAt !== null && scheduledAt.getTime() > this.clock.now().getTime();
    const depsSatisfied = await this.areDependenciesSatisfied(data.blockedBy);
    const status = isScheduledFuture || !depsSatisfied ? 'pending' : 'ready';

    const doc = await this.taskModel.create({
      projectId,
      parentTaskId: data.parentTaskId ?? null,
      title: data.title,
      description: data.description,
      status,
      priority: data.priority,
      tags: data.tags,
      requiredCapabilities: data.requiredCapabilities,
      blockedBy: data.blockedBy,
      scheduledAt,
      requireReview: data.requireReview,
      leaseDurationSeconds: data.leaseDurationSeconds,
      maxRetries: data.maxRetries,
      assigneeId: null,
      leaseExpiresAt: null,
      retryCount: 0,
      result: null,
      failureReason: null,
    });

    await this.activityModel.create({
      taskId: doc._id.toString(),
      actorType: actor.actorType,
      actorId: actor.actorId,
      kind: 'created',
      message: `Task "${doc.title}" created`,
      fromStatus: null,
      toStatus: status,
    });

    return toTaskDto(doc);
  }

  async listTasks(rawQuery: ListTasksQuery = {}): Promise<Task[]> {
    const parsed = ListTasksQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.flatten());
    }
    const q = parsed.data;
    const filter: FilterQuery<TaskDocument> = {};
    if (q.projectId) {
      filter.projectId = await this.projectsService.resolveProjectId(q.projectId);
    }
    if (q.status) filter.status = q.status;
    if (q.assigneeId) filter.assigneeId = q.assigneeId;
    if (q.parentTaskId) filter.parentTaskId = q.parentTaskId;
    if (q.tag) filter.tags = q.tag;
    if (q.capability) filter.requiredCapabilities = q.capability;
    if (q.search) {
      filter.$or = [
        { title: { $regex: q.search, $options: 'i' } },
        { description: { $regex: q.search, $options: 'i' } },
      ];
    }

    const docs = await this.taskModel
      .find(filter)
      .sort({ priority: -1, createdAt: 1 })
      .exec();
    return docs.map(toTaskDto);
  }

  async getTask(taskId: string): Promise<TaskDetail> {
    const doc = await this.taskModel.findById(taskId).catch(() => null);
    if (!doc) {
      throw new NotFoundException(`Task "${taskId}" not found`);
    }
    const [subtaskDocs, activityDocs] = await Promise.all([
      this.taskModel.find({ parentTaskId: doc._id.toString() }).sort({ createdAt: 1 }).exec(),
      this.activityModel.find({ taskId: doc._id.toString() }).sort({ createdAt: 1 }).exec(),
    ]);
    const subtasks = subtaskDocs.map(toTaskDto);
    return {
      ...toTaskDto(doc),
      subtasks,
      subtaskRollup: computeSubtaskRollup(subtasks.map((s) => s.status)),
      activities: activityDocs.map(toActivityDto),
    };
  }

  async updateTask(taskId: string, raw: UpdateTaskInput): Promise<Task> {
    const parsed = UpdateTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.flatten());
    }
    const doc = await this.taskModel.findById(taskId).catch(() => null);
    if (!doc) {
      throw new NotFoundException(`Task "${taskId}" not found`);
    }
    if (isTerminalTaskStatus(doc.status)) {
      throw new BadRequestException(`Cannot edit task in terminal status "${doc.status}"`);
    }
    const data = parsed.data;
    if (data.title !== undefined) doc.title = data.title;
    if (data.description !== undefined) doc.description = data.description;
    if (data.priority !== undefined) doc.priority = data.priority;
    if (data.tags !== undefined) doc.tags = data.tags;
    if (data.requiredCapabilities !== undefined) doc.requiredCapabilities = data.requiredCapabilities;
    if (data.blockedBy !== undefined) {
      await this.assertNoDependencyCycle(doc._id.toString(), data.blockedBy);
      doc.blockedBy = data.blockedBy;
    }
    if (data.parentTaskId !== undefined) {
      if (data.parentTaskId === doc._id.toString()) {
        throw new BadRequestException('Task cannot be its own parent');
      }
      doc.parentTaskId = data.parentTaskId;
    }
    if (data.scheduledAt !== undefined) {
      doc.scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    }
    if (data.requireReview !== undefined) doc.requireReview = data.requireReview;
    if (data.leaseDurationSeconds !== undefined) doc.leaseDurationSeconds = data.leaseDurationSeconds;
    if (data.maxRetries !== undefined) doc.maxRetries = data.maxRetries;

    if (doc.status === 'pending' || doc.status === 'ready') {
      const isFuture = doc.scheduledAt !== null && doc.scheduledAt.getTime() > this.clock.now().getTime();
      const depsOk = await this.areDependenciesSatisfied(doc.blockedBy);
      doc.status = isFuture || !depsOk ? 'pending' : 'ready';
    }

    await doc.save();
    return toTaskDto(doc);
  }
}
