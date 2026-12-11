import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Types, type FilterQuery, type Model } from 'mongoose';
import { z } from 'zod';
import {
  ARCHIVABLE_TASK_STATUSES,
  ArchiveCompletedTasksSchema,
  AssignTaskSchema,
  ClaimNextTaskSchema,
  ClaimTaskSchema,
  CompleteTaskSchema,
  CreateTaskSchema,
  FailTaskSchema,
  GetTaskQuerySchema,
  ListTasksQuerySchema,
  PostTaskStatusSchema,
  ReleaseTaskSchema,
  RequestReviewSchema,
  ResolveReviewSchema,
  UpdateTaskSchema,
  canTransitionTask,
  computeSubtaskRollup,
  evaluateClearShelf,
  getMissingCapabilities,
  matchesCapability,
  isArchivableTaskStatus,
  isTerminalTaskStatus,
  type ArchiveCompletedResult,
  type ClaimNextTaskResult,
  type ArchiveTaskResult,
  type CreateTaskInput,
  type GetTaskQuery,
  type ListTasksQuery,
  type PostTaskStatusResponse,
  type Task,
  type TaskCompletionResult,
  type TaskDetail,
  type TaskStatus,
  type TaskSummary,
  type UnarchiveTaskResult,
  type UnblockedTaskSummary,
  type UpdateTaskInput,
} from '@kobo/shared';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { ProjectsService } from '../projects/projects.service';
import { ArtisansService } from '../artisans/artisans.service';
import { TaskModel, type TaskDocument } from './task.schema';
import { TaskActivityModel, type TaskActivityDocument } from './task-activity.schema';
import { toActivityDto, toSubtaskSummaryDto, toTaskDto, toTaskSummaryDto } from './task.mapper';
import { WorkshopSchedulerService } from './workshop-scheduler.service';
import { TelemetryService } from './telemetry.service';

export { toActivityDto, toSubtaskSummaryDto, toTaskDto, toTaskSummaryDto };

function normalizeBooleanQuery(value: unknown): unknown {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return value;
}

function normalizeNumberQuery(value: unknown): unknown {
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toValidObjectId(id: unknown): Types.ObjectId | null {
  if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
    return null;
  }
  return new Types.ObjectId(id);
}

type TaskActor = { actorType: 'artisan' | 'foreman' | 'system'; actorId: string };

function resolveTaskActor(explicitActorId: string | undefined, fallback: TaskActor): TaskActor {
  const actorId = explicitActorId || fallback.actorId;
  const actorType =
    explicitActorId && fallback.actorType === 'foreman' ? 'artisan' : fallback.actorType;
  return { actorType, actorId };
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
    @Inject(ArtisansService)
    private readonly artisansService: ArtisansService,
    @Inject(WorkshopSchedulerService)
    private readonly schedulerService: WorkshopSchedulerService,
    @Inject(TelemetryService)
    private readonly telemetryService: TelemetryService,
    @Inject(CLOCK_TOKEN)
    private readonly clock: Clock,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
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
      const objectId = toValidObjectId(current);
      if (!objectId) continue;
      const doc = await this.taskModel
        .findOne({ _id: { $eq: objectId } })
        .select('blockedBy')
        .exec();
      if (doc?.blockedBy?.length) {
        for (const dep of doc.blockedBy) {
          queue.push(dep);
        }
      }
    }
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
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const data = parsed.data;
    const projectId = await this.projectsService.resolveProjectId(data.projectId);
    await this.validateParentTask(data.parentTaskId, projectId);
    const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    const isScheduledFuture =
      scheduledAt !== null && scheduledAt.getTime() > this.clock.now().getTime();
    const depsSatisfied = await this.schedulerService.areDependenciesSatisfied(data.blockedBy);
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
      preferredCapabilities: data.preferredCapabilities,
      routingMode: data.routingMode,
      blockedBy: data.blockedBy,
      scheduledAt,
      requireReview: data.requireReview,
      leaseDurationSeconds: data.leaseDurationSeconds,
      maxRetries: data.maxRetries,
      budgetUsd: data.budgetUsd ?? null,
      unroutableNotifiedAt: null,
      assigneeId: null,
      leaseExpiresAt: null,
      retryCount: 0,
      result: null,
      failureReason: null,
      archivedAt: null,
    });

    const resolvedActor = resolveTaskActor(data.actorId, actor);

    await this.activityModel.create({
      taskId: doc._id.toString(),
      actorType: resolvedActor.actorType,
      actorId: resolvedActor.actorId,
      kind: 'created',
      message: `Task "${doc.title}" created`,
      fromStatus: null,
      toStatus: status,
    });

    const dto = toTaskDto(doc);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.created',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async listTasks(
    rawQuery: ListTasksQuery | Record<string, unknown> = {},
  ): Promise<Array<Task | TaskSummary>> {
    const rawObj = rawQuery as Record<string, unknown>;
    const normalizedQuery = {
      ...rawObj,
      ...(rawObj.summaryOnly !== undefined
        ? { summaryOnly: normalizeBooleanQuery(rawObj.summaryOnly) }
        : {}),
      ...(rawObj.limit !== undefined ? { limit: normalizeNumberQuery(rawObj.limit) } : {}),
      ...(rawObj.offset !== undefined ? { offset: normalizeNumberQuery(rawObj.offset) } : {}),
    };
    const parsed = ListTasksQuerySchema.safeParse(normalizedQuery);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const q = parsed.data;
    const filter: FilterQuery<TaskDocument> = {};
    if (q.projectId) {
      const resolvedProjectId = await this.projectsService.resolveProjectId(q.projectId);
      filter.projectId = { $eq: String(resolvedProjectId) };
    }
    const archivedFilter = q.archived ?? 'active';
    if (archivedFilter === 'active') {
      filter.archivedAt = { $eq: null };
    } else if (archivedFilter === 'archived') {
      filter.archivedAt = { $ne: null };
    }
    if (q.status) filter.status = { $eq: String(q.status) as TaskStatus };
    if (q.assigneeId) filter.assigneeId = { $eq: String(q.assigneeId) };
    if (q.parentTaskId) filter.parentTaskId = { $eq: String(q.parentTaskId) };
    if (q.tag) filter.tags = { $eq: String(q.tag) };
    if (q.capability) filter.requiredCapabilities = { $eq: String(q.capability) };
    if (q.search) {
      const escaped = escapeRegExp(String(q.search));
      filter.$or = [
        { title: { $regex: escaped, $options: 'i' } },
        { description: { $regex: escaped, $options: 'i' } },
      ];
    }

    const query = this.taskModel.find(filter).sort({ priority: -1, createdAt: 1 });
    if (q.offset !== undefined && q.offset > 0) {
      query.skip(q.offset);
    }
    if (q.limit !== undefined) {
      query.limit(q.limit);
    }
    if (q.summaryOnly) {
      query.select(
        'projectId parentTaskId title status priority tags requiredCapabilities preferredCapabilities routingMode blockedBy requireReview assigneeId budgetUsd usageTotals unroutableNotifiedAt archivedAt updatedAt',
      );
      const docs = await query.exec();
      return docs.map(toTaskSummaryDto);
    }

    const docs = await query.exec();
    return docs.map(toTaskDto);
  }

  async getTask(
    taskId: string,
    rawQuery?: GetTaskQuery | Record<string, unknown>,
  ): Promise<TaskDetail> {
    const rawObj = (rawQuery ?? {}) as Record<string, unknown>;
    const normalizedQuery = {
      ...rawObj,
      ...(rawObj.includeSubtaskDescriptions !== undefined
        ? {
            includeSubtaskDescriptions: normalizeBooleanQuery(rawObj.includeSubtaskDescriptions),
          }
        : {}),
    };
    const parsedQuery = GetTaskQuerySchema.safeParse(normalizedQuery);
    if (!parsedQuery.success) {
      throw new BadRequestException(z.flattenError(parsedQuery.error));
    }
    const includeSubtaskDescriptions = Boolean(parsedQuery.data.includeSubtaskDescriptions);
    const subtaskFields = includeSubtaskDescriptions
      ? 'title status priority assigneeId blockedBy archivedAt description'
      : 'title status priority assigneeId blockedBy archivedAt';

    const doc = await this.findTaskOrThrow(taskId);
    const parentId = doc._id.toString();
    const blockerObjectIds = doc.blockedBy
      .map((id) => toValidObjectId(id))
      .filter((id): id is Types.ObjectId => id !== null);
    const [subtaskDocs, activityDocs, blockerDocs] = await Promise.all([
      this.taskModel
        .find({ projectId: { $eq: doc.projectId }, parentTaskId: { $eq: parentId } })
        .select(subtaskFields)
        .sort({ createdAt: 1 })
        .exec(),
      this.activityModel
        .find({ taskId: { $eq: parentId } })
        .sort({ createdAt: 1 })
        .exec(),
      blockerObjectIds.length > 0
        ? this.taskModel
            .find({ _id: { $in: blockerObjectIds } })
            .select('title status')
            .exec()
        : Promise.resolve([]),
    ]);
    const subtasks = subtaskDocs.map((s) => toSubtaskSummaryDto(s, includeSubtaskDescriptions));
    return {
      ...toTaskDto(doc),
      blockedByStatuses: blockerDocs.map((b) => ({
        id: b._id.toString(),
        title: b.title,
        status: b.status,
      })),
      subtasks,
      subtaskRollup: computeSubtaskRollup(subtasks.map((s) => s.status)),
      activities: activityDocs.map(toActivityDto),
    };
  }

  private async findTaskOrThrow(taskId: string): Promise<TaskDocument> {
    const objectId = toValidObjectId(taskId);
    if (!objectId) {
      throw new NotFoundException(`Task "${taskId}" not found`);
    }
    const doc = await this.taskModel.findOne({ _id: { $eq: objectId } }).exec();
    if (!doc) {
      throw new NotFoundException(`Task "${taskId}" not found`);
    }
    return doc;
  }

  private assertTaskMutable(doc: TaskDocument, action = 'modify'): void {
    if (doc.archivedAt) {
      throw new ConflictException(
        `Task "${doc._id.toString()}" is archived and read-only (cannot ${action})`,
      );
    }
  }

  private async validateParentTask(
    parentTaskId: string | null | undefined,
    projectId: string,
    selfId?: string,
  ): Promise<void> {
    if (!parentTaskId) return;
    if (selfId && parentTaskId === selfId) {
      throw new BadRequestException('Task cannot be its own parent');
    }
    const parentObjectId = toValidObjectId(parentTaskId);
    if (!parentObjectId) {
      throw new NotFoundException(`Parent task "${parentTaskId}" not found`);
    }
    const parentDoc = await this.taskModel
      .findOne({ _id: { $eq: parentObjectId } })
      .select('projectId parentTaskId archivedAt')
      .exec();
    if (!parentDoc) {
      throw new NotFoundException(`Parent task "${parentTaskId}" not found`);
    }
    if (parentDoc.projectId !== projectId) {
      throw new BadRequestException('Parent task must belong to the same project');
    }
    if (parentDoc.archivedAt) {
      throw new ConflictException(
        `Parent task "${parentTaskId}" is archived and cannot accept subtasks`,
      );
    }
    if (selfId) {
      const visited = new Set<string>([parentTaskId]);
      let cursor = parentDoc.parentTaskId;
      while (cursor) {
        if (cursor === selfId) {
          throw new BadRequestException('Circular parentTaskId hierarchy detected');
        }
        if (visited.has(cursor)) break;
        visited.add(cursor);
        const cursorObjId = toValidObjectId(cursor);
        if (!cursorObjId) break;
        const ancestor = await this.taskModel
          .findOne({ _id: { $eq: cursorObjId } })
          .select('parentTaskId')
          .exec();
        cursor = ancestor?.parentTaskId ?? null;
      }
    }
  }
  async updateTask(
    taskId: string,
    raw: UpdateTaskInput,
    actor: TaskActor = { actorType: 'foreman', actorId: 'foreman' },
  ): Promise<Task> {
    const parsed = UpdateTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'update');
    if (isTerminalTaskStatus(doc.status)) {
      throw new BadRequestException(`Cannot edit task in terminal status "${doc.status}"`);
    }
    const prevStatus = doc.status;
    const prevBlockedBy = [...doc.blockedBy];
    const data = parsed.data;
    if (data.title !== undefined) doc.title = data.title;
    if (data.description !== undefined) doc.description = data.description;
    if (data.priority !== undefined) doc.priority = data.priority;
    if (data.tags !== undefined) doc.tags = data.tags;
    if (data.requiredCapabilities !== undefined)
      doc.requiredCapabilities = data.requiredCapabilities;
    if (data.preferredCapabilities !== undefined)
      doc.preferredCapabilities = data.preferredCapabilities;
    if (data.routingMode !== undefined) doc.routingMode = data.routingMode;
    if (data.budgetUsd !== undefined) doc.budgetUsd = data.budgetUsd;
    if (
      data.requiredCapabilities !== undefined ||
      data.preferredCapabilities !== undefined ||
      data.routingMode !== undefined
    ) {
      doc.unroutableNotifiedAt = null;
    }
    if (data.blockedBy !== undefined) {
      await this.assertNoDependencyCycle(doc._id.toString(), data.blockedBy);
      doc.blockedBy = data.blockedBy;
    }
    if (data.parentTaskId !== undefined) {
      await this.validateParentTask(data.parentTaskId, doc.projectId, doc._id.toString());
      doc.parentTaskId = data.parentTaskId;
    }
    if (data.scheduledAt !== undefined) {
      doc.scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    }
    if (data.requireReview !== undefined) doc.requireReview = data.requireReview;
    if (data.leaseDurationSeconds !== undefined)
      doc.leaseDurationSeconds = data.leaseDurationSeconds;
    if (data.maxRetries !== undefined) doc.maxRetries = data.maxRetries;

    if (doc.status === 'pending' || doc.status === 'ready') {
      const isFuture =
        doc.scheduledAt !== null && doc.scheduledAt.getTime() > this.clock.now().getTime();
      const depsOk = await this.schedulerService.areDependenciesSatisfied(doc.blockedBy);
      doc.status = isFuture || !depsOk ? 'pending' : 'ready';
    }

    await doc.save();

    if (prevStatus !== doc.status) {
      const resolvedActor = resolveTaskActor(data.actorId, actor);
      const blockedByChanged =
        data.blockedBy !== undefined &&
        JSON.stringify(prevBlockedBy) !== JSON.stringify(doc.blockedBy);
      await this.activityModel.create({
        taskId: doc._id.toString(),
        actorType: resolvedActor.actorType,
        actorId: resolvedActor.actorId,
        kind: 'state_change',
        message: blockedByChanged
          ? `Task status transitioned ${prevStatus} → ${doc.status} after dependency update`
          : `Task status transitioned ${prevStatus} → ${doc.status} after task update`,
        fromStatus: prevStatus,
        toStatus: doc.status,
      });
    }

    const dto = toTaskDto(doc);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.updated',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  private async atomicClaimById(
    taskId: string,
    assigneeId: string,
    actorType: 'artisan' | 'foreman',
  ): Promise<Task | null> {
    const objectId = toValidObjectId(taskId);
    if (!objectId) return null;

    const existing = await this.taskModel
      .findOne({ _id: { $eq: objectId } })
      .select('leaseDurationSeconds')
      .exec();
    if (!existing) return null;

    const leaseSeconds = existing.leaseDurationSeconds ?? 900;
    const leaseExpiresAt = new Date(this.clock.now().getTime() + leaseSeconds * 1000);

    const claimed = await this.taskModel.findOneAndUpdate(
      { _id: { $eq: objectId }, status: { $eq: 'ready' }, archivedAt: { $eq: null } },
      {
        $set: {
          status: 'in_progress',
          assigneeId,
          leaseExpiresAt,
          unroutableNotifiedAt: null,
        },
      },
      { returnDocument: 'after' },
    );
    if (!claimed) return null;

    await this.activityModel.create({
      taskId: claimed._id.toString(),
      actorType,
      actorId: assigneeId,
      kind: 'state_change',
      message: `Task claimed by ${assigneeId}`,
      fromStatus: 'ready',
      toStatus: 'in_progress',
    });

    const dto = toTaskDto(claimed);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.claimed',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  private scoreCandidate(task: TaskDocument, offered: string[], now: Date): number {
    const preferred = task.preferredCapabilities ?? [];
    const preferredMatched = preferred.filter((c) =>
      offered.some((o) => matchesCapability(c, o)),
    ).length;
    const preferredRatio = preferred.length ? preferredMatched / preferred.length : 0;
    const required = task.requiredCapabilities ?? [];
    const specializationBonus = required.length
      ? required.filter((c) => offered.some((o) => matchesCapability(c, o))).length /
        Math.max(offered.length, 1)
      : 0;
    const ageMinutes = Math.max(0, (now.getTime() - task.createdAt.getTime()) / 60_000);
    const missing = getMissingCapabilities(required, offered).length;
    return (
      (task.priority ?? 1) * 100 +
      preferredRatio * 40 +
      Math.min(specializationBonus, 1) * 20 +
      Math.min(ageMinutes * 0.5, 30) -
      missing * 200
    );
  }

  /**
   * Resolve who is claiming (H4). An authenticated/claimed Artisan actor may
   * only claim as itself; a Foreman may name the Artisan in the body.
   */
  private async resolveClaimant(
    bodyArtisanId: string | undefined,
    fallback: string | TaskActor,
  ): Promise<{
    assigneeId: string;
    artisanDoc: Awaited<ReturnType<ArtisansService['findByIdOrHandle']>>;
  }> {
    const actor: TaskActor =
      typeof fallback === 'string' ? { actorType: 'artisan', actorId: fallback } : fallback;
    if (actor.actorType === 'artisan' && bodyArtisanId && bodyArtisanId !== actor.actorId) {
      const [actorDoc, bodyDoc] = await Promise.all([
        this.artisansService.findByIdOrHandle(actor.actorId),
        this.artisansService.findByIdOrHandle(bodyArtisanId),
      ]);
      const sameArtisan = actorDoc && bodyDoc && actorDoc._id.toString() === bodyDoc._id.toString();
      if (!sameArtisan) {
        throw new ForbiddenException({
          code: 'ARTISAN_MISMATCH',
          message: `Artisan "${actor.actorId}" cannot claim tasks as "${bodyArtisanId}"`,
        });
      }
    }
    const assigneeId = bodyArtisanId || actor.actorId;
    const artisanDoc = await this.artisansService.findByIdOrHandle(assigneeId);
    if (!artisanDoc) {
      // H4: unregistered ('ghost') claimants bypassed capability routing
      // and concurrency caps entirely. Registration is required to claim.
      throw new ConflictException({
        code: 'UNREGISTERED_ARTISAN',
        message: `Artisan "${assigneeId}" is not registered; register before claiming tasks`,
      });
    }
    return { assigneeId: artisanDoc.handle, artisanDoc };
  }

  private assertWithinBudget(doc: TaskDocument): void {
    if (this.telemetryService.isOverBudget(doc)) {
      throw new ConflictException({
        code: 'BUDGET_EXCEEDED',
        message: `Task "${doc._id.toString()}" has exceeded its budget and cannot be claimed until the budget is raised`,
        budgetUsd: doc.budgetUsd,
        totalCostUsd: doc.usageTotals?.totalCostUsd ?? 0,
      });
    }
  }

  /**
   * Atomic lifecycle transition (H3/M2): the status+assignee condition, the
   * field changes, the usage $inc, and the usage idempotency-key claim all
   * land in one findOneAndUpdate. Only the winning caller releases slots,
   * records Artisan usage, or writes the activity — stale/double
   * transitions conflict instead of corrupting slots or double-counting.
   */
  private async atomicTransition(
    doc: TaskDocument,
    expectedStatus: TaskStatus,
    setFields: Record<string, unknown>,
    usage: Parameters<TelemetryService['recordUsage']>[2],
    usageActorId: string | null,
  ): Promise<{
    updated: TaskDocument;
    resolvedUsage?: ReturnType<TelemetryService['prepareUsage']>['resolvedUsage'];
    duplicate: boolean;
  }> {
    const prepared = usage ? this.telemetryService.prepareUsage(usage) : null;
    const key = usage?.idempotencyKey;
    const filter: Record<string, unknown> = {
      _id: doc._id,
      status: expectedStatus,
      assigneeId: doc.assigneeId,
      archivedAt: null,
    };
    const update: Record<string, unknown> = { $set: setFields };
    if (prepared) update.$inc = prepared.incPayload;
    if (key) {
      filter.usageIdempotencyKeys = { $ne: key };
      update.$addToSet = { usageIdempotencyKeys: key };
    }
    const before = await this.taskModel.findOneAndUpdate(filter, update, {
      returnDocument: 'before',
    });
    if (!before) {
      if (key) {
        const fresh = await this.taskModel.findById(doc._id).exec();
        if (fresh && (fresh.usageIdempotencyKeys ?? []).includes(key)) {
          return { updated: fresh, resolvedUsage: prepared?.resolvedUsage, duplicate: true };
        }
      }
      const fresh = await this.taskModel.findById(doc._id).exec();
      throw new ConflictException(
        `Task "${doc._id.toString()}" changed concurrently (expected ${expectedStatus}, now ${fresh?.status ?? 'missing'}); transition not applied`,
      );
    }
    const updated = (await this.taskModel.findById(doc._id).exec()) ?? before;
    if (prepared) {
      await this.telemetryService.applyArtisanUsage(usageActorId, prepared);
      this.telemetryService.emitBudgetCrossing(
        updated,
        before.usageTotals?.totalCostUsd ?? 0,
        prepared.costUsd,
      );
    }
    return { updated, resolvedUsage: prepared?.resolvedUsage, duplicate: false };
  }

  async claimTask(taskId: string, raw: unknown, fallbackActor: string | TaskActor): Promise<Task> {
    const parsed = ClaimTaskSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'claim');
    const { assigneeId: resolvedAssignee, artisanDoc } = await this.resolveClaimant(
      parsed.data.artisanId,
      fallbackActor,
    );
    this.assertWithinBudget(doc);
    const offered = artisanDoc?.capabilities ?? [];
    if ((doc.routingMode ?? 'strict') === 'strict') {
      const missingCapabilities = getMissingCapabilities(doc.requiredCapabilities ?? [], offered);
      if (missingCapabilities.length > 0) {
        throw new ConflictException({
          code: 'MISSING_CAPABILITIES',
          message: `Artisan "${resolvedAssignee}" is missing required capabilities`,
          missingCapabilities,
        });
      }
    }
    const slot = await this.artisansService.tryReserveTaskSlot(resolvedAssignee, taskId);
    if (!slot.reserved && !slot.alreadyReserved) {
      throw new ConflictException({
        code: 'CONCURRENCY_CAP_REACHED',
        message: `Artisan "${resolvedAssignee}" is at concurrency cap`,
        activeCount: slot.activeCount,
        maxConcurrentTasks: slot.maxConcurrentTasks,
      });
    }
    // alreadyReserved (L2): the slot is already ours for this Task; proceed
    // without owning a rollback of a slot we did not just take.
    let claimed: Task | null;
    try {
      claimed = await this.atomicClaimById(taskId, resolvedAssignee, 'artisan');
    } catch (err) {
      if (slot.reserved) await this.artisansService.releaseTaskSlot(resolvedAssignee, taskId);
      throw err;
    }
    if (!claimed) {
      if (slot.reserved) await this.artisansService.releaseTaskSlot(resolvedAssignee, taskId);
      throw new ConflictException(`Task "${taskId}" is not available to claim`);
    }
    return claimed;
  }

  async claimNextTask(
    raw: unknown,
    fallbackActor: string | TaskActor,
  ): Promise<ClaimNextTaskResult> {
    const parsed = ClaimNextTaskSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const { assigneeId: resolvedAssignee, artisanDoc } = await this.resolveClaimant(
      parsed.data.artisanId,
      fallbackActor,
    );
    const registered = artisanDoc?.capabilities ?? [];
    let capabilities = registered;
    if (parsed.data.capabilitiesOverride) {
      // H4: an override may only narrow the registered capability set,
      // never invent capabilities the Artisan does not hold.
      const exceeds = parsed.data.capabilitiesOverride.filter(
        (cap) => getMissingCapabilities([cap], registered).length > 0,
      );
      if (exceeds.length > 0) {
        throw new BadRequestException({
          code: 'CAPABILITIES_OVERRIDE_EXCEEDS_REGISTERED',
          message: 'capabilitiesOverride may only narrow registered capabilities',
          exceeds,
        });
      }
      capabilities = parsed.data.capabilitiesOverride;
    }
    const maxConcurrentTasks = artisanDoc?.maxConcurrentTasks ?? 1;
    const activeIds = artisanDoc ? await this.artisansService.pruneStaleSlots(artisanDoc) : [];
    const activeCount = activeIds.length;
    if (activeCount >= maxConcurrentTasks) {
      return {
        task: null,
        activeCount,
        maxConcurrentTasks,
        reason: 'concurrency_cap_reached',
      };
    }

    const filter: FilterQuery<TaskDocument> = {
      status: { $eq: 'ready' },
      archivedAt: { $eq: null },
    };
    if (parsed.data.projectId) {
      const resolvedProjectId = await this.projectsService.resolveProjectId(parsed.data.projectId);
      filter.projectId = { $eq: String(resolvedProjectId) };
    }

    // L1: scan beyond the old 50-candidate window so a matchable Task
    // behind many unmatchable ones is not starved.
    const candidates = await this.taskModel
      .find(filter)
      .sort({ priority: -1, createdAt: 1 })
      .limit(500)
      .exec();
    const now = this.clock.now();
    const eligible = candidates.filter((task) => {
      if (this.telemetryService.isOverBudget(task)) return false;
      if ((task.routingMode ?? 'strict') === 'prefer_match') return true;
      return getMissingCapabilities(task.requiredCapabilities ?? [], capabilities).length === 0;
    });
    eligible.sort(
      (a, b) =>
        this.scoreCandidate(b, capabilities, now) - this.scoreCandidate(a, capabilities, now),
    );

    for (const candidate of eligible) {
      const candidateId = candidate._id.toString();
      const slot = await this.artisansService.tryReserveTaskSlot(resolvedAssignee, candidateId);
      if (!slot.reserved) {
        if (slot.alreadyReserved) continue;
        return {
          task: null,
          activeCount: slot.activeCount,
          maxConcurrentTasks: slot.maxConcurrentTasks,
          reason: 'concurrency_cap_reached',
        };
      }
      let claimed: Task | null;
      try {
        claimed = await this.atomicClaimById(candidateId, resolvedAssignee, 'artisan');
      } catch (err) {
        await this.artisansService.releaseTaskSlot(resolvedAssignee, candidateId);
        throw err;
      }
      if (claimed) {
        return {
          task: claimed,
          activeCount: slot.activeCount,
          maxConcurrentTasks,
        };
      }
      await this.artisansService.releaseTaskSlot(resolvedAssignee, candidateId);
    }
    return { task: null, activeCount, maxConcurrentTasks, reason: 'no_matching_tasks' };
  }

  async assignTask(taskId: string, raw: unknown): Promise<Task> {
    const parsed = AssignTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'assign');
    // Foreman assignment bypasses capability routing but not registration,
    // budget, or concurrency caps (H4).
    const { assigneeId: resolvedAssignee } = await this.resolveClaimant(parsed.data.assigneeId, {
      actorType: 'foreman',
      actorId: 'foreman',
    });
    this.assertWithinBudget(doc);
    const slot = await this.artisansService.tryReserveTaskSlot(resolvedAssignee, taskId);
    if (!slot.reserved && !slot.alreadyReserved) {
      throw new ConflictException({
        code: 'CONCURRENCY_CAP_REACHED',
        message: `Artisan "${resolvedAssignee}" is at concurrency cap`,
        activeCount: slot.activeCount,
        maxConcurrentTasks: slot.maxConcurrentTasks,
      });
    }
    let claimed: Task | null;
    try {
      claimed = await this.atomicClaimById(taskId, resolvedAssignee, 'foreman');
    } catch (err) {
      if (slot.reserved) await this.artisansService.releaseTaskSlot(resolvedAssignee, taskId);
      throw err;
    }
    if (!claimed) {
      if (slot.reserved) await this.artisansService.releaseTaskSlot(resolvedAssignee, taskId);
      throw new ConflictException(`Task "${taskId}" must be ready to assign`);
    }
    return claimed;
  }

  async postStatus(
    taskId: string,
    raw: unknown,
    fallbackActor: { actorType: 'artisan' | 'foreman'; actorId: string },
  ): Promise<PostTaskStatusResponse> {
    const parsed = PostTaskStatusSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'post status to');

    const actorId = parsed.data.actorId || fallbackActor.actorId;
    const actorType = parsed.data.actorType || fallbackActor.actorType;

    // M2/H3: lease renewal + usage $inc + idempotency claim in one atomic
    // update conditioned on the status/assignee we read. A duplicate
    // idempotencyKey records usage once and returns the original activity.
    const prepared = parsed.data.usage
      ? this.telemetryService.prepareUsage(parsed.data.usage)
      : null;
    const key = parsed.data.usage?.idempotencyKey;
    const overBudget = this.telemetryService.isOverBudget(doc);
    const setFields: Record<string, unknown> = {};
    if (doc.status === 'in_progress' && !overBudget) {
      const leaseSeconds = doc.leaseDurationSeconds ?? 900;
      setFields.leaseExpiresAt = new Date(this.clock.now().getTime() + leaseSeconds * 1000);
    }
    const filter: Record<string, unknown> = {
      _id: doc._id,
      status: doc.status,
      assigneeId: doc.assigneeId,
      archivedAt: null,
    };
    const update: Record<string, unknown> = {};
    if (Object.keys(setFields).length) update.$set = setFields;
    if (prepared) update.$inc = prepared.incPayload;
    if (key) {
      filter.usageIdempotencyKeys = { $ne: key };
      update.$addToSet = { usageIdempotencyKeys: key };
    }
    let updatedDoc = doc;
    let duplicate = false;
    if (Object.keys(update).length) {
      const before = await this.taskModel.findOneAndUpdate(filter, update, {
        returnDocument: 'before',
      });
      if (!before) {
        const fresh = await this.taskModel.findById(doc._id).exec();
        if (key && fresh && (fresh.usageIdempotencyKeys ?? []).includes(key)) {
          duplicate = true;
          updatedDoc = fresh;
        } else {
          throw new ConflictException(`Task "${taskId}" changed concurrently; status not posted`);
        }
      } else {
        updatedDoc = (await this.taskModel.findById(doc._id).exec()) ?? before;
        if (prepared) {
          await this.telemetryService.applyArtisanUsage(actorId, prepared);
          this.telemetryService.emitBudgetCrossing(
            updatedDoc,
            before.usageTotals?.totalCostUsd ?? 0,
            prepared.costUsd,
          );
        }
      }
    }

    if (duplicate) {
      const existing = await this.activityModel
        .findOne({
          taskId: { $eq: doc._id.toString() },
          'usage.idempotencyKey': { $eq: String(key) },
        })
        .sort({ createdAt: -1 })
        .exec();
      const dto = toTaskDto(updatedDoc);
      return {
        task: dto,
        activity: existing
          ? toActivityDto(existing)
          : {
              id: '',
              taskId: doc._id.toString(),
              actorType,
              actorId,
              kind: 'usage_recorded',
              message: parsed.data.message,
              fromStatus: updatedDoc.status,
              toStatus: updatedDoc.status,
              usage: prepared?.resolvedUsage,
              createdAt: this.clock.now().toISOString(),
            },
      };
    }

    const activity = await this.activityModel.create({
      taskId: doc._id.toString(),
      actorType,
      actorId,
      kind: prepared ? 'usage_recorded' : 'status_post',
      ...(prepared ? { usage: prepared.resolvedUsage } : {}),
      message: parsed.data.message,
      fromStatus: updatedDoc.status,
      toStatus: updatedDoc.status,
    });

    if (actorType === 'artisan') {
      await this.artisansService.heartbeat(actorId).catch(() => {});
    }

    const dto = toTaskDto(updatedDoc);
    const activityDto = toActivityDto(activity);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.status_posted',
      projectId: dto.projectId,
      payload: {
        task: dto,
        activity: activityDto,
      },
    });

    return {
      task: dto,
      activity: activityDto,
    };
  }

  async releaseTask(taskId: string, raw: unknown, fallbackActorId: string): Promise<Task> {
    const parsed = ReleaseTaskSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'release');
    if (doc.status !== 'in_progress') {
      throw new BadRequestException(
        `Only in_progress tasks can be released (current: ${doc.status})`,
      );
    }
    const prevAssignee = doc.assigneeId;
    const { updated } = await this.atomicTransition(
      doc,
      'in_progress',
      {
        status: 'ready',
        assigneeId: null,
        leaseExpiresAt: null,
        unroutableNotifiedAt: null,
      },
      undefined,
      null,
    );
    await this.artisansService.releaseTaskSlot(prevAssignee, taskId);

    await this.activityModel.create({
      taskId,
      actorType: 'artisan',
      actorId: parsed.data.actorId || fallbackActorId,
      kind: 'state_change',
      message: parsed.data.note || 'Task voluntarily released back to ready',
      fromStatus: 'in_progress',
      toStatus: 'ready',
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.ready',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async completeTask(
    taskId: string,
    raw: unknown,
    fallbackActorId: string,
  ): Promise<TaskCompletionResult> {
    const parsed = CompleteTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'complete');
    if (doc.status !== 'in_progress') {
      // Idempotent retry of a completed submission with the same usage key.
      const key = parsed.data.usage?.idempotencyKey;
      if (key && (doc.usageIdempotencyKeys ?? []).includes(key)) {
        return { ...toTaskDto(doc), unblockedTasks: [] };
      }
      throw new BadRequestException(
        `Only in_progress tasks can be completed (current: ${doc.status})`,
      );
    }

    const prevAssignee = doc.assigneeId;
    const usageActor = prevAssignee ?? parsed.data.actorId ?? fallbackActorId;
    const nextStatus = doc.requireReview ? 'awaiting_review' : 'completed';
    const { updated, resolvedUsage, duplicate } = await this.atomicTransition(
      doc,
      'in_progress',
      { status: nextStatus, result: parsed.data.result, leaseExpiresAt: null },
      parsed.data.usage,
      usageActor,
    );
    if (duplicate) {
      return { ...toTaskDto(updated), unblockedTasks: [] };
    }
    await this.artisansService.releaseTaskSlot(prevAssignee, taskId);

    await this.activityModel.create({
      taskId,
      actorType: 'artisan',
      actorId: usageActor,
      kind: doc.requireReview ? 'review_requested' : 'state_change',
      ...(resolvedUsage ? { usage: resolvedUsage } : {}),
      message: doc.requireReview
        ? `Submitted for Foreman review: ${parsed.data.result.summary}`
        : `Task completed: ${parsed.data.result.summary}`,
      fromStatus: 'in_progress',
      toStatus: nextStatus,
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: doc.requireReview ? 'task.awaiting_review' : 'task.completed',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    if (doc.requireReview) {
      return { ...dto, unblockedTasks: [] };
    }
    const unblockedTasks = await this.unblockDependents(taskId);
    return { ...dto, unblockedTasks };
  }

  private async unblockDependents(completedTaskId: string): Promise<UnblockedTaskSummary[]> {
    const dependents = await this.taskModel
      .find({ status: { $eq: 'pending' }, blockedBy: { $eq: String(completedTaskId) } })
      .select('_id')
      .exec();
    if (dependents.length === 0) {
      return [];
    }
    return this.schedulerService.promoteReadyTasksDetailed(dependents.map((d) => d._id.toString()));
  }

  async requestReview(taskId: string, raw: unknown, fallbackActorId: string): Promise<Task> {
    const parsed = RequestReviewSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'request review on');
    if (doc.status !== 'in_progress') {
      throw new BadRequestException(
        `Only in_progress tasks can request review (current: ${doc.status})`,
      );
    }
    const prevAssignee = doc.assigneeId;
    const usageActor = prevAssignee ?? parsed.data.actorId ?? fallbackActorId;
    const { updated, resolvedUsage, duplicate } = await this.atomicTransition(
      doc,
      'in_progress',
      { status: 'awaiting_review', leaseExpiresAt: null },
      parsed.data.usage,
      usageActor,
    );
    if (duplicate) return toTaskDto(updated);
    await this.artisansService.releaseTaskSlot(prevAssignee, taskId);

    await this.activityModel.create({
      taskId,
      actorType: 'artisan',
      actorId: usageActor,
      kind: 'review_requested',
      ...(resolvedUsage ? { usage: resolvedUsage } : {}),
      message: parsed.data.message,
      fromStatus: 'in_progress',
      toStatus: 'awaiting_review',
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.awaiting_review',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async resolveReview(taskId: string, raw: unknown): Promise<TaskCompletionResult> {
    const parsed = ResolveReviewSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'resolve review on');
    if (doc.status !== 'awaiting_review') {
      throw new BadRequestException(
        `Only awaiting_review tasks can be resolved (current: ${doc.status})`,
      );
    }

    if (parsed.data.decision === 'approve') {
      const { updated } = await this.atomicTransition(
        doc,
        'awaiting_review',
        { status: 'completed', leaseExpiresAt: null },
        undefined,
        null,
      );
      await this.activityModel.create({
        taskId,
        actorType: 'foreman',
        actorId: parsed.data.foremanId,
        kind: 'review_resolved',
        message: parsed.data.message || 'Approved by Foreman',
        fromStatus: 'awaiting_review',
        toStatus: 'completed',
      });

      const dto = toTaskDto(updated);
      this.eventEmitter.emit('workshop.event', {
        type: 'task.completed',
        projectId: dto.projectId,
        payload: { task: dto },
      });
      const unblockedTasks = await this.unblockDependents(taskId);
      return { ...dto, unblockedTasks };
    }

    // request_changes: return to the assignee only if a concurrency slot
    // can actually be re-reserved (H1). At cap (or unregistered), the Task
    // returns to ready unassigned instead of in_progress with no slot and
    // a lease heartbeat will never renew.
    const assignee = doc.assigneeId;
    let slot: Awaited<ReturnType<ArtisansService['tryReserveTaskSlot']>> | null = null;
    if (assignee) {
      const artisanDoc = await this.artisansService.findByIdOrHandle(assignee);
      if (artisanDoc) {
        slot = await this.artisansService.tryReserveTaskSlot(artisanDoc.handle, taskId);
      }
    }
    const canResume = Boolean(assignee && slot && (slot.reserved || slot.alreadyReserved));
    const nextStatus = canResume ? 'in_progress' : 'ready';
    const leaseSeconds = doc.leaseDurationSeconds ?? 900;
    let updated: TaskDocument;
    try {
      ({ updated } = await this.atomicTransition(
        doc,
        'awaiting_review',
        canResume
          ? {
              status: 'in_progress',
              leaseExpiresAt: new Date(this.clock.now().getTime() + leaseSeconds * 1000),
            }
          : {
              status: 'ready',
              assigneeId: null,
              leaseExpiresAt: null,
              unroutableNotifiedAt: null,
            },
        undefined,
        null,
      ));
    } catch (err) {
      if (slot?.reserved && assignee) {
        await this.artisansService.releaseTaskSlot(assignee, taskId);
      }
      throw err;
    }

    await this.activityModel.create({
      taskId,
      actorType: 'foreman',
      actorId: parsed.data.foremanId,
      kind: 'review_resolved',
      message:
        parsed.data.message ||
        (canResume
          ? 'Changes requested by Foreman'
          : 'Changes requested by Foreman; assignee at concurrency cap, returned to ready'),
      fromStatus: 'awaiting_review',
      toStatus: nextStatus,
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: canResume ? 'task.updated' : 'task.ready',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async failTask(taskId: string, raw: unknown, fallbackActorId: string): Promise<Task> {
    const parsed = FailTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'fail');
    if (doc.status !== 'in_progress') {
      const key = parsed.data.usage?.idempotencyKey;
      if (key && (doc.usageIdempotencyKeys ?? []).includes(key)) {
        return toTaskDto(doc);
      }
      throw new BadRequestException(
        `Only in_progress tasks can be marked failed (current: ${doc.status})`,
      );
    }
    const prevAssignee = doc.assigneeId;
    const usageActor = prevAssignee ?? parsed.data.actorId ?? fallbackActorId;
    const { updated, resolvedUsage, duplicate } = await this.atomicTransition(
      doc,
      'in_progress',
      { status: 'failed', failureReason: parsed.data.reason, leaseExpiresAt: null },
      parsed.data.usage,
      usageActor,
    );
    if (duplicate) return toTaskDto(updated);
    await this.artisansService.releaseTaskSlot(prevAssignee, taskId);

    await this.activityModel.create({
      taskId,
      actorType: 'artisan',
      actorId: usageActor,
      kind: 'state_change',
      ...(resolvedUsage ? { usage: resolvedUsage } : {}),
      message: `Task failed: ${parsed.data.reason}`,
      fromStatus: 'in_progress',
      toStatus: 'failed',
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.failed',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async cancelTask(taskId: string): Promise<Task> {
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'cancel');
    if (!canTransitionTask(doc.status, 'cancelled')) {
      throw new BadRequestException(`Cannot cancel task from status "${doc.status}"`);
    }
    const prevStatus = doc.status;
    const prevAssignee = doc.assigneeId;
    const { updated } = await this.atomicTransition(
      doc,
      prevStatus,
      { status: 'cancelled', leaseExpiresAt: null },
      undefined,
      null,
    );
    await this.artisansService.releaseTaskSlot(prevAssignee, taskId);

    await this.activityModel.create({
      taskId,
      actorType: 'foreman',
      actorId: 'foreman',
      kind: 'state_change',
      message: 'Task cancelled by Foreman',
      fromStatus: prevStatus,
      toStatus: 'cancelled',
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.cancelled',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async requeueTask(taskId: string): Promise<Task> {
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'requeue');
    if (doc.status !== 'failed' && doc.status !== 'cancelled') {
      throw new BadRequestException(
        `Only failed or cancelled tasks can be re-queued (current: ${doc.status})`,
      );
    }
    const prevStatus = doc.status;
    const { updated } = await this.atomicTransition(
      doc,
      prevStatus,
      {
        status: 'ready',
        assigneeId: null,
        leaseExpiresAt: null,
        retryCount: 0,
        failureReason: null,
        unroutableNotifiedAt: null,
      },
      undefined,
      null,
    );

    await this.activityModel.create({
      taskId,
      actorType: 'foreman',
      actorId: 'foreman',
      kind: 'state_change',
      message: 'Task re-queued to ready by Foreman',
      fromStatus: prevStatus,
      toStatus: 'ready',
    });

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.ready',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  private async collectDescendantTasks(rootId: string, projectId: string): Promise<TaskDocument[]> {
    const descendants: TaskDocument[] = [];
    const visited = new Set<string>([rootId]);
    let frontier: string[] = [rootId];
    while (frontier.length > 0) {
      const parentFilter = frontier.length === 1 ? { $eq: frontier[0] } : { $in: frontier };
      const children = await this.taskModel
        .find({ projectId: { $eq: projectId }, parentTaskId: parentFilter })
        .exec();
      const nextFrontier: string[] = [];
      for (const child of children) {
        const childId = child._id.toString();
        if (visited.has(childId)) continue;
        visited.add(childId);
        descendants.push(child);
        nextFrontier.push(childId);
      }
      frontier = nextFrontier;
    }
    return descendants;
  }

  private async collectAncestorTasks(
    startParentId: string | null,
    projectId: string,
  ): Promise<TaskDocument[]> {
    const ancestors: TaskDocument[] = [];
    const visited = new Set<string>();
    let cursor = startParentId;
    while (cursor) {
      if (visited.has(cursor)) break;
      visited.add(cursor);
      const objectId = toValidObjectId(cursor);
      if (!objectId) break;
      const parentDoc = await this.taskModel
        .findOne({ _id: { $eq: objectId }, projectId: { $eq: projectId } })
        .exec();
      if (!parentDoc) break;
      ancestors.push(parentDoc);
      cursor = parentDoc.parentTaskId ?? null;
    }
    return ancestors;
  }

  async archiveTask(taskId: string): Promise<ArchiveTaskResult> {
    const target = await this.findTaskOrThrow(taskId);
    const descendants = await this.collectDescendantTasks(target._id.toString(), target.projectId);
    const subtree = [target, ...descendants];
    const unarchivedNodes = subtree.filter((node) => !node.archivedAt);

    if (target.archivedAt && unarchivedNodes.length === 0) {
      return {
        task: toTaskDto(target),
        archivedIds: [],
      };
    }

    const blocking = unarchivedNodes.filter((node) => !isArchivableTaskStatus(node.status));
    if (blocking.length > 0) {
      const MAX_BLOCKING_DETAILS = 5;
      const shown = blocking
        .slice(0, MAX_BLOCKING_DETAILS)
        .map((node) => `${node._id.toString()} (${node.title}: ${node.status})`)
        .join(', ');
      const extra =
        blocking.length > MAX_BLOCKING_DETAILS
          ? `, and ${blocking.length - MAX_BLOCKING_DETAILS} more`
          : '';
      throw new ConflictException(
        `Cannot archive task "${target.title}" while non-archivable tasks exist in its subtree: ${shown}${extra}`,
      );
    }

    const now = this.clock.now();
    const unarchivedObjectIds = unarchivedNodes.map((node) => node._id);
    const updateRes = await this.taskModel
      .updateMany(
        {
          _id: { $in: unarchivedObjectIds },
          projectId: { $eq: target.projectId },
          archivedAt: { $eq: null },
          status: { $in: [...ARCHIVABLE_TASK_STATUSES] },
        },
        { $set: { archivedAt: now } },
      )
      .exec();

    if (updateRes.modifiedCount === 0) {
      const refreshed = await this.findTaskOrThrow(taskId);
      if (!refreshed.archivedAt) {
        throw new ConflictException(
          `Cannot archive task "${target.title}" because a concurrent status change occurred`,
        );
      }
      return {
        task: toTaskDto(refreshed),
        archivedIds: [],
      };
    }

    const updatedDocs = await this.taskModel
      .find({
        _id: { $in: unarchivedObjectIds },
        projectId: { $eq: target.projectId },
        archivedAt: { $eq: now },
      })
      .exec();
    const targetIdStr = target._id.toString();
    const updatedTarget =
      updatedDocs.find((d) => d._id.toString() === targetIdStr) ??
      (await this.findTaskOrThrow(taskId));
    const archivedIds = updatedDocs.map((d) => d._id.toString());

    if (updatedDocs.length > 0) {
      await this.activityModel.insertMany(
        updatedDocs.map((node) => ({
          taskId: node._id.toString(),
          actorType: 'foreman',
          actorId: 'foreman',
          kind: 'archived',
          message:
            node._id.toString() === targetIdStr
              ? 'Task archived by Foreman'
              : `Task archived by Foreman (cascade from "${target.title}")`,
          fromStatus: node.status,
          toStatus: node.status,
        })),
      );

      const targetDto = toTaskDto(updatedTarget);
      this.eventEmitter.emit('workshop.event', {
        type: 'task.archived',
        projectId: targetDto.projectId,
        payload: { task: targetDto, archivedIds },
      });

      return {
        task: targetDto,
        archivedIds,
      };
    }

    return {
      task: toTaskDto(updatedTarget),
      archivedIds: [],
    };
  }

  async unarchiveTask(taskId: string): Promise<UnarchiveTaskResult> {
    const target = await this.findTaskOrThrow(taskId);
    const [descendants, ancestors] = await Promise.all([
      this.collectDescendantTasks(target._id.toString(), target.projectId),
      this.collectAncestorTasks(target.parentTaskId, target.projectId),
    ]);

    const seen = new Set<string>();
    const archivedNodes: TaskDocument[] = [];
    for (const node of [...ancestors, target, ...descendants]) {
      const id = node._id.toString();
      if (seen.has(id)) continue;
      seen.add(id);
      if (node.archivedAt) {
        archivedNodes.push(node);
      }
    }

    if (archivedNodes.length === 0) {
      return {
        task: toTaskDto(target),
        unarchivedIds: [],
      };
    }

    const archivedObjectIds = archivedNodes.map((node) => node._id);
    const updateRes = await this.taskModel
      .updateMany(
        {
          _id: { $in: archivedObjectIds },
          projectId: { $eq: target.projectId },
          archivedAt: { $ne: null },
        },
        { $set: { archivedAt: null } },
      )
      .exec();

    if (updateRes.modifiedCount === 0) {
      return {
        task: toTaskDto(await this.findTaskOrThrow(taskId)),
        unarchivedIds: [],
      };
    }

    const updatedDocs = await this.taskModel
      .find({
        _id: { $in: archivedObjectIds },
        projectId: { $eq: target.projectId },
        archivedAt: { $eq: null },
      })
      .exec();
    const targetIdStr = target._id.toString();
    const updatedTarget =
      updatedDocs.find((d) => d._id.toString() === targetIdStr) ??
      (await this.findTaskOrThrow(taskId));
    const unarchivedIds = updatedDocs.map((d) => d._id.toString());

    if (updatedDocs.length > 0) {
      await this.activityModel.insertMany(
        updatedDocs.map((node) => ({
          taskId: node._id.toString(),
          actorType: 'foreman',
          actorId: 'foreman',
          kind: 'unarchived',
          message:
            node._id.toString() === targetIdStr
              ? 'Task unarchived by Foreman'
              : `Task unarchived by Foreman (restored alongside "${target.title}")`,
          fromStatus: node.status,
          toStatus: node.status,
        })),
      );

      const targetDto = toTaskDto(updatedTarget);
      this.eventEmitter.emit('workshop.event', {
        type: 'task.unarchived',
        projectId: targetDto.projectId,
        payload: { task: targetDto, unarchivedIds },
      });

      return {
        task: targetDto,
        unarchivedIds,
      };
    }

    return {
      task: toTaskDto(updatedTarget),
      unarchivedIds: [],
    };
  }

  async archiveCompletedTasks(raw: unknown): Promise<ArchiveCompletedResult> {
    const parsed = ArchiveCompletedTasksSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const resolvedProjectId = String(
      await this.projectsService.resolveProjectId(parsed.data.projectId),
    );

    const unarchivedDocs = await this.taskModel
      .find({
        projectId: { $eq: resolvedProjectId },
        archivedAt: { $eq: null },
      })
      .select('_id parentTaskId status archivedAt')
      .lean()
      .exec();

    const evaluation = evaluateClearShelf(
      unarchivedDocs.map((doc) => ({
        id: doc._id.toString(),
        parentTaskId: doc.parentTaskId ?? null,
        status: doc.status,
        archivedAt: doc.archivedAt ? new Date(doc.archivedAt).toISOString() : null,
      })),
    );

    if (evaluation.archiveTargetIds.length === 0) {
      return {
        archivedCount: 0,
        archivedIds: [],
        skippedActiveParentCount: evaluation.skippedActiveParentCount,
      };
    }

    const docById = new Map(unarchivedDocs.map((doc) => [doc._id.toString(), doc]));
    const targetObjectIds = evaluation.archiveTargetIds
      .map((id) => docById.get(id)?._id)
      .filter((id): id is Types.ObjectId => Boolean(id));

    const now = this.clock.now();
    const updateRes = await this.taskModel
      .updateMany(
        {
          _id: { $in: targetObjectIds },
          projectId: { $eq: resolvedProjectId },
          archivedAt: { $eq: null },
          status: { $in: [...ARCHIVABLE_TASK_STATUSES] },
        },
        { $set: { archivedAt: now } },
      )
      .exec();

    if (updateRes.modifiedCount === 0) {
      return {
        archivedCount: 0,
        archivedIds: [],
        skippedActiveParentCount: evaluation.skippedActiveParentCount,
      };
    }

    const updatedDocs = await this.taskModel
      .find({
        _id: { $in: targetObjectIds },
        projectId: { $eq: resolvedProjectId },
        archivedAt: { $eq: now },
      })
      .exec();
    const archivedIds = updatedDocs.map((doc) => doc._id.toString());

    if (updatedDocs.length > 0) {
      await this.activityModel.insertMany(
        updatedDocs.map((node) => ({
          taskId: node._id.toString(),
          actorType: 'foreman',
          actorId: 'foreman',
          kind: 'archived',
          message: 'Task archived by Foreman (Clear Shelf)',
          fromStatus: node.status,
          toStatus: node.status,
        })),
      );

      const eligibleSet = new Set(evaluation.eligibleCompletedIds);
      const primaryDoc =
        updatedDocs.find((doc) => eligibleSet.has(doc._id.toString())) ?? updatedDocs[0];
      const primaryDto = toTaskDto(primaryDoc);
      this.eventEmitter.emit('workshop.event', {
        type: 'task.archived',
        projectId: primaryDto.projectId,
        payload: { task: primaryDto, archivedIds },
      });
    }

    return {
      archivedCount: archivedIds.length,
      archivedIds,
      skippedActiveParentCount: evaluation.skippedActiveParentCount,
    };
  }
}
