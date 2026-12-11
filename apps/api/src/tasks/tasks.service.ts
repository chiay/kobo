import crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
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
  ListArtisanActivitiesQuerySchema,
  ListProjectTimelineQuerySchema,
  ListTasksQuerySchema,
  PostTaskStatusSchema,
  ReleaseTaskSchema,
  RequestReviewSchema,
  ResolveReviewSchema,
  UpdateTaskSchema,
  canTransitionTask,
  createDefaultReviewPolicy,
  computeSubtaskRollup,
  evaluateClearShelf,
  getMissingCapabilities,
  matchesCapability,
  isArchivableTaskStatus,
  isTerminalTaskStatus,
  type ArchiveCompletedResult,
  type ArtisanActivityFeedResponse,
  type ClaimNextTaskResult,
  type ArchiveTaskResult,
  type CreateTaskInput,
  type GetTaskQuery,
  type DeliverableArtifact,
  type DeliverableArtifactInput,
  type ListTasksQuery,
  type PendingReviewItem,
  type PostTaskStatusResponse,
  type ProjectTimelineResponse,
  type TimelineEvent,
  type ProjectReviewPolicy,
  type ReviewChecklistItem,
  type ReviewChecklistItemInput,
  type ReviewComment,
  type ReviewFeedbackSummary,
  type ReviewRound,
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
import { ArtisansService, toArtisanDto } from '../artisans/artisans.service';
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

type TaskActor = {
  actorType: 'artisan' | 'foreman' | 'system';
  actorId: string;
  /** Identity proven by credential (admin token / Artisan API key). */
  authenticated?: boolean;
};

/** Normalize a possibly-string fallback actor into a TaskActor. */
function toTaskActor(fallback: string | TaskActor): TaskActor {
  return typeof fallback === 'string' ? { actorType: 'artisan', actorId: fallback } : fallback;
}

/**
 * Usage idempotency keys are scoped by operation: the same client key
 * reused on a different operation (status vs complete) is a distinct
 * submission, not a false duplicate. Legacy unscoped keys still match
 * for retry compatibility with pre-scoping submissions.
 */
function scopedUsageKey(operation: string, key: string | undefined): string | null {
  return key ? `${operation}:${key}` : null;
}
function hasUsageKey(
  keys: string[] | undefined,
  operation: string,
  key: string | undefined,
): boolean {
  if (!key) return false;
  const stored = keys ?? [];
  return stored.includes(`${operation}:${key}`) || stored.includes(key);
}

function resolveTaskActor(explicitActorId: string | undefined, fallback: TaskActor): TaskActor {
  const actorId = explicitActorId || fallback.actorId;
  const actorType =
    explicitActorId && fallback.actorType === 'foreman' ? 'artisan' : fallback.actorType;
  return { actorType, actorId };
}

const DANGEROUS_METADATA_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Recursively strip prototype-pollution keys from free-form metadata. */
function sanitizeMetadata(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeMetadata);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (DANGEROUS_METADATA_KEYS.has(key)) continue;
      out[key] = sanitizeMetadata(entry);
    }
    return out;
  }
  return value;
}

function sanitizeMetadataRecord(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  return sanitizeMetadata(metadata) as Record<string, unknown>;
}

/**
 * Assign ids to deliverables. Missing ids are generated; duplicate ids
 * (within the batch) are regenerated for subsequent occurrences so inline
 * comments referencing an artifactId stay unambiguous.
 */
function normalizeDeliverables(
  items: DeliverableArtifactInput[] | DeliverableArtifact[],
): DeliverableArtifact[] {
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id || crypto.randomUUID();
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    return {
      id,
      kind: item.kind,
      label: item.label,
      ...(item.uri !== undefined ? { uri: item.uri } : {}),
      ...(item.content !== undefined ? { content: item.content } : {}),
      ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
      ...(item.metadata !== undefined ? { metadata: sanitizeMetadataRecord(item.metadata) } : {}),
    };
  });
}

/**
 * Normalize checklist inputs on create/update. New items always start
 * unchecked (a checklist cannot be created pre-checked to defeat the
 * approval gate); checkedBy is server-set only — preserved for an item
 * that stays checked, stamped with the acting identity when an existing
 * item transitions to checked, cleared when unchecked.
 */
function normalizeChecklist(
  items: Array<ReviewChecklistItemInput & { checked?: boolean; required?: boolean }>,
  existing: ReviewChecklistItem[] = [],
  actorId = 'foreman',
): ReviewChecklistItem[] {
  const existingById = new Map(existing.map((item) => [item.id, item]));
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id || crypto.randomUUID();
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    const prior = existingById.get(id);
    if (!prior) {
      return {
        id,
        label: item.label,
        required: item.required ?? true,
        checked: false,
        checkedBy: null,
        ...(item.note !== undefined ? { note: item.note } : {}),
      };
    }
    const checked = item.checked ?? prior.checked;
    return {
      id,
      label: item.label,
      required: item.required ?? prior.required,
      checked,
      checkedBy: checked ? (prior.checked ? (prior.checkedBy ?? null) : actorId) : null,
      ...(item.note !== undefined ? { note: item.note } : {}),
    };
  });
}

function normalizeComments(
  items: Array<{ id?: string; artifactId?: string; checklistItemId?: string; body: string }>,
): ReviewComment[] {
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id || crypto.randomUUID();
    if (seen.has(id)) id = crypto.randomUUID();
    seen.add(id);
    return {
      id,
      ...(item.artifactId !== undefined ? { artifactId: item.artifactId } : {}),
      ...(item.checklistItemId !== undefined ? { checklistItemId: item.checklistItemId } : {}),
      body: item.body,
    };
  });
}

/** Artisan self-checks: only matching ids are marked, checkedBy = actor. */
function applyChecklistSelfChecks(
  checklist: ReviewChecklistItem[],
  checkedIds: string[] | undefined,
  actorId: string,
): ReviewChecklistItem[] {
  if (!checkedIds?.length) return checklist;
  const ids = new Set(checkedIds);
  return checklist.map((item) =>
    ids.has(item.id) ? { ...item, checked: true, checkedBy: actorId } : item,
  );
}

function cloneRounds(rounds: ReviewRound[] | undefined): ReviewRound[] {
  return JSON.parse(JSON.stringify(rounds ?? [])) as ReviewRound[];
}

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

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

  /**
   * Post-transition secondary writes (slot release, activity, Artisan
   * usage) are best-effort: the Task transition already won atomically,
   * so failing the request afterwards would invite a retry against
   * changed state. Failures are logged; residual risk is a missing
   * secondary record on standalone MongoDB (no cross-collection
   * transactions), reconciled by slot pruning / telemetry rebuilds.
   */
  private async bestEffort(label: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.logger.error(`Secondary write failed (${label}): ${String(err)}`);
    }
  }

  /**
   * H2: resolve who is submitting work on a Task. An Artisan actor may
   * only submit as itself and only on a Task assigned to it; the
   * assignee must be a registered Artisan (no ghost submitters). A
   * Foreman may submit on the assignee's behalf (override), in which
   * case attribution stays with the assignee. With no assignee (legacy
   * in_progress), the submitter must be registered, or an authenticated
   * Foreman (attributed as 'foreman'). Body actorId never overrides an
   * Artisan identity. In open local mode the handle header is claimed,
   * not proven — consistency is still enforced.
   */
  private async resolveSubmitter(
    doc: TaskDocument,
    bodyActorId: string | undefined,
    fallback: string | TaskActor,
  ): Promise<string> {
    const actor = toTaskActor(fallback);
    const assignee = doc.assigneeId;
    if (actor.actorType === 'artisan') {
      if (bodyActorId && bodyActorId !== actor.actorId) {
        const [actorDoc, bodyDoc] = await Promise.all([
          this.artisansService.findByIdOrHandle(actor.actorId),
          this.artisansService.findByIdOrHandle(bodyActorId),
        ]);
        const same = actorDoc && bodyDoc && actorDoc._id.toString() === bodyDoc._id.toString();
        if (!same) {
          throw new ForbiddenException({
            code: 'ARTISAN_MISMATCH',
            message: `Artisan "${actor.actorId}" cannot submit as "${bodyActorId}"`,
          });
        }
      }
      const artisanDoc = await this.artisansService.findByIdOrHandle(actor.actorId);
      if (!artisanDoc) {
        throw new ConflictException({
          code: 'UNREGISTERED_ARTISAN',
          message: `Artisan "${actor.actorId}" is not registered; register before submitting work`,
        });
      }
      if (assignee && assignee !== artisanDoc.handle && assignee !== artisanDoc._id.toString()) {
        throw new ForbiddenException({
          code: 'ARTISAN_MISMATCH',
          message: `Task is assigned to "${assignee}"; Artisan "${artisanDoc.handle}" cannot submit it`,
        });
      }
      return artisanDoc.handle;
    }
    // Foreman (authenticated or open-mode): override on behalf of the
    // assignee; attribution never becomes an arbitrary body actorId.
    if (assignee) return assignee;
    if (bodyActorId) {
      const artisanDoc = await this.artisansService.findByIdOrHandle(bodyActorId);
      if (artisanDoc) return artisanDoc.handle;
      if (!actor.authenticated) {
        throw new ConflictException({
          code: 'UNREGISTERED_ARTISAN',
          message: `Artisan "${bodyActorId}" is not registered; register before submitting work`,
        });
      }
    }
    return 'foreman';
  }

  /**
   * Roll back a slot reservation after a lost transition race — unless
   * the winning caller is now holding the Task in_progress under the
   * same Artisan (double request_changes / parallel claim: the loser
   * reserved, the winner relied on that reservation, releasing it would
   * leave the winner slotless with a lease heartbeat never renews).
   */
  private async releaseSlotUnlessHeld(assigneeId: string, taskId: string): Promise<void> {
    const fresh = await this.taskModel.findById(taskId).select('status assigneeId').exec();
    if (fresh?.status === 'in_progress' && fresh.assigneeId === assigneeId) return;
    await this.artisansService.releaseTaskSlot(assigneeId, taskId);
  }

  /**
   * H1: an Artisan PATCH must not weaken review/routing/budget controls
   * on a Task. Tightening edits stay allowed (raise priority, require
   * review, add required capabilities, lower budget, add checklist
   * items); loosening edits are Foreman-only. Checklist structure is
   * frozen for everyone once work is in_progress/awaiting_review —
   * changes then flow through submission self-checks and Foreman
   * checklistUpdates on resolve.
   */
  private async assertTaskEditAllowed(
    doc: TaskDocument,
    data: UpdateTaskInput & Record<string, unknown>,
    actor: TaskActor,
  ): Promise<void> {
    if (
      data.reviewChecklist !== undefined &&
      (doc.status === 'in_progress' || doc.status === 'awaiting_review')
    ) {
      const before = JSON.stringify(
        (doc.reviewChecklist ?? []).map((i) => [i.id, i.label, i.required, i.checked]),
      );
      const after = JSON.stringify(
        (data.reviewChecklist as ReviewChecklistItemInput[]).map((i) => [
          i.id ?? null,
          i.label,
          i.required ?? true,
          i.checked ?? false,
        ]),
      );
      if (before !== after) {
        throw new ConflictException({
          code: 'CHECKLIST_FROZEN',
          message:
            'Review checklist is frozen while the Task is in progress or awaiting review; use submission self-checks or Foreman checklist updates on resolve',
        });
      }
    }
    if (actor.actorType !== 'artisan') return;
    const deny = (field: string): never => {
      throw new ForbiddenException({
        code: 'FOREMAN_ONLY_FIELD',
        message: `Artisans cannot loosen "${field}" on a Task; ask the Foreman`,
      });
    };
    if (data.priority !== undefined && data.priority < (doc.priority ?? 1)) deny('priority');
    if (data.requireReview === false && doc.requireReview) deny('requireReview');
    if (
      data.budgetUsd !== undefined &&
      (data.budgetUsd === null || doc.budgetUsd === null || data.budgetUsd > doc.budgetUsd)
    ) {
      deny('budgetUsd');
    }
    if ((doc.routingMode ?? 'strict') === 'strict' && data.routingMode === 'prefer_match') {
      deny('routingMode');
    }
    if (data.requiredCapabilities !== undefined) {
      const removed = (doc.requiredCapabilities ?? []).filter(
        (c) => !data.requiredCapabilities!.includes(c),
      );
      if (removed.length) deny('requiredCapabilities');
    }
    if (data.tags !== undefined) {
      const policy = await this.getReviewPolicy(doc.projectId);
      const lower = (tags: string[]) => new Set(tags.map((t) => t.toLowerCase()));
      const beforeTags = lower(doc.tags ?? []);
      const afterTags = lower(data.tags);
      const addedAuto = (policy.autoApproveTags ?? []).some(
        (t) => afterTags.has(t.toLowerCase()) && !beforeTags.has(t.toLowerCase()),
      );
      const removedRequire = (policy.requireReviewTags ?? []).some(
        (t) => beforeTags.has(t.toLowerCase()) && !afterTags.has(t.toLowerCase()),
      );
      if (addedAuto || removedRequire) deny('tags');
    }
    if (data.reviewChecklist !== undefined) {
      const existing = new Map((doc.reviewChecklist ?? []).map((i) => [i.id, i]));
      for (const item of data.reviewChecklist as ReviewChecklistItemInput[]) {
        const prior = item.id ? existing.get(item.id) : undefined;
        if (!prior) continue; // new items start unchecked server-side
        if (prior.required && item.required === false) deny('reviewChecklist');
        if ((item.checked ?? prior.checked) !== prior.checked) deny('reviewChecklist');
      }
      const keptIds = new Set(
        (data.reviewChecklist as ReviewChecklistItemInput[]).map((i) => i.id).filter(Boolean),
      );
      const removedRequired = (doc.reviewChecklist ?? []).some(
        (i) => i.required && !keptIds.has(i.id),
      );
      if (removedRequired) deny('reviewChecklist');
    }
  }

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
    if (actor.actorType === 'artisan' && data.tags.length) {
      const policy = await this.getReviewPolicy(projectId);
      const autoTags = new Set((policy.autoApproveTags ?? []).map((t) => t.toLowerCase()));
      if (data.tags.some((t) => autoTags.has(t.toLowerCase()))) {
        throw new ForbiddenException({
          code: 'FOREMAN_ONLY_FIELD',
          message: 'Artisans cannot create Tasks with an auto-approve tag; ask the Foreman',
        });
      }
    }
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
      reviewChecklist: normalizeChecklist(data.reviewChecklist ?? [], [], actor.actorId),
      reviewRounds: [],
      revisionCount: 0,
      preferredAssigneeId: null,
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
        'projectId parentTaskId title status priority tags requiredCapabilities preferredCapabilities routingMode blockedBy requireReview assigneeId budgetUsd usageTotals unroutableNotifiedAt revisionCount archivedAt updatedAt',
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
    await this.assertTaskEditAllowed(doc, data as UpdateTaskInput & Record<string, unknown>, actor);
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
    if (data.reviewChecklist !== undefined) {
      doc.reviewChecklist = normalizeChecklist(
        data.reviewChecklist,
        doc.reviewChecklist ?? [],
        actor.actorId,
      );
      doc.markModified('reviewChecklist');
    }

    if (doc.status === 'pending' || doc.status === 'ready') {
      const isFuture =
        doc.scheduledAt !== null && doc.scheduledAt.getTime() > this.clock.now().getTime();
      const depsOk = await this.schedulerService.areDependenciesSatisfied(doc.blockedBy);
      doc.status = isFuture || !depsOk ? 'pending' : 'ready';
    }

    // Invalidate stale transition snapshots (M1 ABA guard).
    doc.stateVersion = (doc.stateVersion ?? 0) + 1;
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
          // Affinity is spent once anyone claims the revision.
          preferredAssigneeId: null,
        },
        $inc: { stateVersion: 1 },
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

  private scoreCandidate(
    task: TaskDocument,
    offered: string[],
    now: Date,
    artisanHandle?: string,
  ): number {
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
    // Revision affinity: scoring only — strict routing, caps, budget and
    // registration are enforced before/around scoring and never bypassed.
    const affinityBonus = artisanHandle && task.preferredAssigneeId === artisanHandle ? 80 : 0;
    return (
      (task.priority ?? 1) * 100 +
      affinityBonus +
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
    operation = 'transition',
  ): Promise<{
    updated: TaskDocument;
    resolvedUsage?: ReturnType<TelemetryService['prepareUsage']>['resolvedUsage'];
    duplicate: boolean;
  }> {
    const prepared = usage ? this.telemetryService.prepareUsage(usage) : null;
    const key = usage?.idempotencyKey;
    const scopedKey = scopedUsageKey(operation, key);
    const filter: Record<string, unknown> = {
      _id: doc._id,
      status: expectedStatus,
      assigneeId: doc.assigneeId,
      archivedAt: null,
      // M1: condition on the snapshot version so a stale caller (e.g. a
      // round-1 resolve arriving after round 2 was submitted) conflicts
      // instead of overwriting newer rounds/checklist/revisionCount.
      // Legacy documents may lack the field (treated as 0).
      stateVersion: (doc.stateVersion ?? 0) === 0 ? { $in: [0, null] } : doc.stateVersion,
    };
    const update: Record<string, unknown> = {
      $set: setFields,
      $inc: { ...(prepared?.incPayload ?? {}), stateVersion: 1 },
    };
    if (scopedKey) {
      filter.usageIdempotencyKeys = { $nin: [scopedKey, key] };
      update.$addToSet = { usageIdempotencyKeys: scopedKey };
    }
    const before = await this.taskModel.findOneAndUpdate(filter, update, {
      returnDocument: 'before',
    });
    if (!before) {
      if (key) {
        const fresh = await this.taskModel.findById(doc._id).exec();
        if (fresh && hasUsageKey(fresh.usageIdempotencyKeys, operation, key)) {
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
      await this.bestEffort('artisan usage rollup', () =>
        this.telemetryService.applyArtisanUsage(usageActorId, prepared),
      );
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
      if (slot.reserved) await this.releaseSlotUnlessHeld(resolvedAssignee, taskId);
      throw err;
    }
    if (!claimed) {
      if (slot.reserved) await this.releaseSlotUnlessHeld(resolvedAssignee, taskId);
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
        this.scoreCandidate(b, capabilities, now, resolvedAssignee) -
        this.scoreCandidate(a, capabilities, now, resolvedAssignee),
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
        await this.releaseSlotUnlessHeld(resolvedAssignee, candidateId);
        throw err;
      }
      if (claimed) {
        return {
          task: claimed,
          activeCount: slot.activeCount,
          maxConcurrentTasks,
        };
      }
      await this.releaseSlotUnlessHeld(resolvedAssignee, candidateId);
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
      if (slot.reserved) await this.releaseSlotUnlessHeld(resolvedAssignee, taskId);
      throw err;
    }
    if (!claimed) {
      if (slot.reserved) await this.releaseSlotUnlessHeld(resolvedAssignee, taskId);
      throw new ConflictException(`Task "${taskId}" must be ready to assign`);
    }
    return claimed;
  }

  async postStatus(
    taskId: string,
    raw: unknown,
    fallbackActor: TaskActor,
  ): Promise<PostTaskStatusResponse> {
    const parsed = PostTaskStatusSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'post status to');

    // H2: actorType is derived server-side; a body actorType claiming
    // foreman/system from an Artisan actor is a spoof attempt. Usage
    // recording and in-progress status require the assignee (or Foreman
    // override); plain comments require a registered Artisan identity.
    const actor = toTaskActor(fallbackActor);
    if (
      actor.actorType === 'artisan' &&
      parsed.data.actorType &&
      parsed.data.actorType !== 'artisan'
    ) {
      throw new ForbiddenException({
        code: 'ARTISAN_MISMATCH',
        message: 'Artisans cannot post status as foreman/system',
      });
    }
    let actorId: string;
    let actorType: 'artisan' | 'foreman';
    if (parsed.data.usage || doc.status === 'in_progress') {
      actorId = await this.resolveSubmitter(doc, parsed.data.actorId, actor);
      actorType = actorId === 'foreman' ? 'foreman' : 'artisan';
    } else if (actor.actorType === 'artisan') {
      actorId = await this.resolveSubmitter(
        { ...doc, assigneeId: null } as TaskDocument,
        parsed.data.actorId,
        actor,
      );
      actorType = 'artisan';
    } else {
      actorType = 'foreman';
      const named = parsed.data.actorId
        ? await this.artisansService.findByIdOrHandle(parsed.data.actorId)
        : null;
      actorId = named?.handle ?? 'foreman';
      if (named) actorType = 'artisan';
    }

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
      filter.usageIdempotencyKeys = { $nin: [`status:${key}`, key] };
      update.$addToSet = { usageIdempotencyKeys: `status:${key}` };
    }
    let updatedDoc = doc;
    let duplicate = false;
    if (Object.keys(update).length) {
      const before = await this.taskModel.findOneAndUpdate(filter, update, {
        returnDocument: 'before',
      });
      if (!before) {
        const fresh = await this.taskModel.findById(doc._id).exec();
        if (key && fresh && hasUsageKey(fresh.usageIdempotencyKeys, 'status', key)) {
          duplicate = true;
          updatedDoc = fresh;
        } else {
          throw new ConflictException(`Task "${taskId}" changed concurrently; status not posted`);
        }
      } else {
        updatedDoc = (await this.taskModel.findById(doc._id).exec()) ?? before;
        if (prepared) {
          await this.bestEffort('artisan usage rollup', () =>
            this.telemetryService.applyArtisanUsage(actorId, prepared),
          );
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

  async releaseTask(
    taskId: string,
    raw: unknown,
    fallbackActor: string | TaskActor,
  ): Promise<Task> {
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
    const submitter = await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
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
      'release',
    );
    await this.bestEffort('slot release', () =>
      this.artisansService.releaseTaskSlot(prevAssignee, taskId),
    );

    await this.activityModel.create({
      taskId,
      actorType: submitter === 'foreman' ? 'foreman' : 'artisan',
      actorId: submitter,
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

  private shouldRequireReview(doc: TaskDocument, policy: ProjectReviewPolicy): boolean {
    const tags = new Set((doc.tags ?? []).map((t) => t.toLowerCase()));
    if ((policy.requireReviewTags ?? []).some((t) => tags.has(t.toLowerCase()))) {
      return true;
    }
    if (doc.requireReview) {
      return true;
    }
    if ((policy.autoApproveTags ?? []).some((t) => tags.has(t.toLowerCase()))) {
      return false;
    }
    if (
      policy.autoApproveMaxPriority !== null &&
      policy.autoApproveMaxPriority !== undefined &&
      (doc.priority ?? 1) <= policy.autoApproveMaxPriority
    ) {
      return false;
    }
    return Boolean(policy.defaultRequireReview);
  }

  private async getReviewPolicy(projectId: string): Promise<ProjectReviewPolicy> {
    try {
      const project = await this.projectsService.getProjectByIdOrSlug(projectId);
      return { ...createDefaultReviewPolicy(), ...(project.reviewPolicy ?? {}) };
    } catch (err) {
      // Legacy/orphaned Tasks keep the pre-policy behaviour (no review
      // unless the Task itself requires it). Real DB errors propagate.
      if (err instanceof NotFoundException) return createDefaultReviewPolicy();
      throw err;
    }
  }

  private buildReviewRound(
    doc: TaskDocument,
    submittedBy: string,
    summary: string,
    deliverables: DeliverableArtifact[],
  ): ReviewRound {
    return {
      round: (doc.reviewRounds?.length ?? 0) + 1,
      submittedBy,
      submittedAt: this.clock.now().toISOString(),
      summary,
      deliverables,
      status: 'pending',
      reviewerId: null,
      reviewedAt: null,
      decisionMessage: null,
      comments: [],
    };
  }

  /** Merge top-level + result deliverables, capped at 20 total. */
  private mergeDeliverables(
    topLevel: DeliverableArtifactInput[] | undefined,
    fromResult: DeliverableArtifactInput[] | undefined,
  ): DeliverableArtifact[] {
    const merged = [...(topLevel ?? []), ...(fromResult ?? [])];
    if (merged.length > 20) {
      throw new BadRequestException('At most 20 deliverables may be submitted per review round');
    }
    const totalContent = merged.reduce((sum, d) => sum + (d.content?.length ?? 0), 0);
    if (totalContent > 1_000_000) {
      throw new BadRequestException(
        'Deliverable content exceeds 1,000,000 characters per review round; link large evidence by uri',
      );
    }
    return normalizeDeliverables(merged);
  }

  async getReviewFeedback(taskId: string): Promise<ReviewFeedbackSummary> {
    const doc = await this.findTaskOrThrow(taskId);
    const rounds = doc.reviewRounds ?? [];
    return {
      taskId: doc._id.toString(),
      status: doc.status,
      revisionCount: doc.revisionCount ?? 0,
      latestRound: rounds.length ? rounds[rounds.length - 1] : null,
      // All unchecked items (required and optional); callers can filter
      // on `required` for the gating subset.
      uncheckedChecklistItems: (doc.reviewChecklist ?? []).filter((item) => !item.checked),
    };
  }

  async listPendingReviews(
    projectIdOrSlug: string,
    limit = 100,
    offset = 0,
  ): Promise<PendingReviewItem[]> {
    const projectId = await this.projectsService.resolveProjectId(projectIdOrSlug);
    // Bounded page (default 100, max 500): the queue endpoint must not
    // return an unbounded payload as awaiting_review grows.
    const pageLimit = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500);
    const pageOffset = Math.max(Math.trunc(offset) || 0, 0);
    const docs = await this.taskModel
      .find({
        projectId: { $eq: String(projectId) },
        status: { $eq: 'awaiting_review' as TaskStatus },
        archivedAt: { $eq: null },
      })
      .sort({ updatedAt: 1 })
      .skip(pageOffset)
      .limit(pageLimit)
      .exec();
    const items = docs.map((doc) => {
      const rounds = doc.reviewRounds ?? [];
      const latestRound =
        [...rounds].reverse().find((r) => r.status === 'pending') ??
        (rounds.length ? rounds[rounds.length - 1] : null);
      return {
        task: toTaskSummaryDto(doc),
        latestRound,
        waitingSince: latestRound?.submittedAt ?? doc.updatedAt.toISOString(),
        deliverableCount:
          latestRound?.deliverables?.length ?? doc.result?.deliverables?.length ?? 0,
      };
    });
    items.sort((a, b) => a.waitingSince.localeCompare(b.waitingSince));
    return items;
  }

  /**
   * Project Timeline (Living Workshop, ADR 0020): chronological
   * TaskActivity events for one Project plus the Task/Artisan summaries
   * the Replay engine reconstructs the stage from. Events are scoped
   * strictly to Tasks owned by the resolved Project (no cross-Project
   * leak); the Task set feeding the `$in` is capped at the 2000 most
   * recently updated Tasks so a huge Project cannot force an unbounded
   * query/payload — older Tasks (and their events) fall outside the
   * Timeline window. `limit` bounds events (earliest first).
   */
  async getProjectTimeline(projectId: string, rawQuery: unknown): Promise<ProjectTimelineResponse> {
    const parsed = ListProjectTimelineQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const from = parsed.data.from ? new Date(parsed.data.from) : null;
    const to = parsed.data.to ? new Date(parsed.data.to) : null;
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('Timeline "from" must not be after "to"');
    }
    const resolvedProjectId = await this.projectsService.resolveProjectId(projectId);
    const taskDocs = await this.taskModel
      .find({ projectId: { $eq: String(resolvedProjectId) } })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(2000)
      .exec();

    const titleById = new Map(taskDocs.map((t) => [t._id.toString(), t.title]));
    const taskIds = Array.from(titleById.keys());

    const activityFilter: Record<string, unknown> = { taskId: { $in: taskIds } };
    if (from || to) {
      const createdAt: Record<string, Date> = {};
      if (from) createdAt.$gte = from;
      if (to) createdAt.$lte = to;
      activityFilter.createdAt = createdAt;
    }

    const activityDocs =
      taskIds.length === 0
        ? []
        : await this.activityModel
            .find(activityFilter)
            .sort({ createdAt: 1, _id: 1 })
            .limit(parsed.data.limit)
            .exec();

    const events: TimelineEvent[] = activityDocs.map((a) => ({
      id: a._id.toString(),
      taskId: a.taskId,
      taskTitle: titleById.get(a.taskId) ?? 'Untitled task',
      actorType: a.actorType,
      actorId: a.actorId,
      kind: a.kind,
      message: a.message,
      fromStatus: a.fromStatus ?? null,
      toStatus: a.toStatus ?? null,
      timestamp: a.createdAt.toISOString(),
    }));

    const artisans = await this.artisansService.listArtisans();

    return {
      projectId: String(resolvedProjectId),
      rangeStart: events[0]?.timestamp ?? null,
      rangeEnd: events[events.length - 1]?.timestamp ?? null,
      events,
      tasks: taskDocs.map(toTaskSummaryDto),
      artisans,
    };
  }

  /**
   * Artisan Stream feed (Living Workshop, ADR 0020): one Artisan, their
   * active Tasks, and their own activities newest-first. Canonical
   * activity `actorId` for Artisans is the handle (claim/submit paths
   * normalize to it), but create/update paths can record a raw body
   * `actorId`, so match handle and id — unless another Artisan's handle
   * equals this Artisan's id (handles may be 24-hex), in which case the
   * id form is dropped so their activities cannot leak into this feed.
   * `actorType: 'artisan'` keeps Foreman/system rows (e.g. a handle of
   * "foreman") out.
   */
  async getArtisanActivities(
    idOrHandle: string,
    rawQuery: unknown,
  ): Promise<ArtisanActivityFeedResponse> {
    const parsed = ListArtisanActivitiesQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const artisanDoc = await this.artisansService.findByIdOrHandle(idOrHandle);
    if (!artisanDoc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    const artisan = toArtisanDto(artisanDoc, this.clock.now());
    const activeIds = artisan.activeTaskIds?.length
      ? artisan.activeTaskIds
      : artisan.currentTaskId
        ? [artisan.currentTaskId]
        : [];
    const activeObjectIds = [...new Set(activeIds)]
      .map((id) => toValidObjectId(id))
      .filter((id): id is Types.ObjectId => id !== null);

    const actorIds = [artisan.handle];
    if (artisan.id !== artisan.handle) {
      const collision = await this.artisansService.findByIdOrHandle(artisan.id);
      if (!collision || collision._id.toString() === artisan.id) {
        actorIds.push(artisan.id);
      }
    }

    const [activeTaskDocs, activityDocs] = await Promise.all([
      activeObjectIds.length > 0
        ? this.taskModel.find({ _id: { $in: activeObjectIds } }).exec()
        : Promise.resolve([]),
      this.activityModel
        .find({ actorType: { $eq: 'artisan' }, actorId: { $in: actorIds } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(parsed.data.limit)
        .exec(),
    ]);

    const activeById = new Map(activeTaskDocs.map((d) => [d._id.toString(), d]));
    const activeTasks = [...new Set(activeIds)].flatMap((id) => {
      const doc = activeById.get(id);
      return doc ? [toTaskSummaryDto(doc)] : [];
    });

    return {
      artisan,
      activeTasks,
      activities: activityDocs.map(toActivityDto),
    };
  }

  async completeTask(
    taskId: string,
    raw: unknown,
    fallbackActor: string | TaskActor,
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
      if (key && hasUsageKey(doc.usageIdempotencyKeys, 'complete', key)) {
        return { ...toTaskDto(doc), unblockedTasks: [] };
      }
      throw new BadRequestException(
        `Only in_progress tasks can be completed (current: ${doc.status})`,
      );
    }

    const submitter = await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
    const policy = await this.getReviewPolicy(doc.projectId);
    let needsReview = this.shouldRequireReview(doc, policy);
    // Auto-approve bypass: project defaults to review, but an auto rule
    // (tag/priority) routed straight to completed. task.requireReview or
    // a requireReviewTag would have made needsReview true, so they never
    // count as a bypass.
    const prevAssignee = doc.assigneeId;
    const usageActor = submitter;
    const deliverables = this.mergeDeliverables(
      parsed.data.deliverables,
      parsed.data.result.deliverables,
    );
    const result = {
      ...parsed.data.result,
      ...(deliverables.length ? { deliverables } : {}),
      ...(parsed.data.result.metadata !== undefined
        ? { metadata: sanitizeMetadataRecord(parsed.data.result.metadata) }
        : {}),
    };
    const reviewChecklist = applyChecklistSelfChecks(
      doc.reviewChecklist ?? [],
      parsed.data.checkedChecklistIds,
      usageActor,
    );
    // Checklist gate is not bypassable by auto-approve: with
    // requireAllChecklistItems on and required items still unchecked
    // after self-checks, completion routes to Foreman review instead of
    // completing directly.
    const checklistGatePending =
      Boolean(policy.requireAllChecklistItems) &&
      reviewChecklist.some((i) => i.required && !i.checked);
    if (checklistGatePending) needsReview = true;
    const autoApproved =
      !needsReview && Boolean(policy.defaultRequireReview) && !checklistGatePending;
    const nextStatus = needsReview ? 'awaiting_review' : 'completed';
    const setFields: Record<string, unknown> = {
      status: nextStatus,
      result,
      leaseExpiresAt: null,
      reviewChecklist,
      preferredAssigneeId: null,
    };
    if (needsReview) {
      setFields.reviewRounds = [
        ...cloneRounds(doc.reviewRounds),
        this.buildReviewRound(doc, usageActor, parsed.data.result.summary, deliverables),
      ];
    }
    const { updated, resolvedUsage, duplicate } = await this.atomicTransition(
      doc,
      'in_progress',
      setFields,
      parsed.data.usage,
      usageActor,
      'complete',
    );
    if (duplicate) {
      return { ...toTaskDto(updated), unblockedTasks: [] };
    }
    await this.bestEffort('slot release', () =>
      this.artisansService.releaseTaskSlot(prevAssignee, taskId),
    );

    await this.bestEffort('activity log', () =>
      this.activityModel.create({
        taskId,
        actorType: usageActor === 'foreman' ? 'foreman' : 'artisan',
        actorId: usageActor,
        kind: needsReview ? 'review_requested' : 'state_change',
        ...(resolvedUsage ? { usage: resolvedUsage } : {}),
        message: needsReview
          ? `Submitted for Foreman review: ${parsed.data.result.summary}`
          : `Task completed: ${parsed.data.result.summary}`,
        fromStatus: 'in_progress',
        toStatus: nextStatus,
      }),
    );
    if (autoApproved) {
      await this.bestEffort('auto-approve activity log', () =>
        this.activityModel.create({
          taskId,
          actorType: 'system',
          actorId: 'policy',
          kind: 'review_resolved',
          message: 'Auto-approved by project review policy',
          fromStatus: 'in_progress',
          toStatus: 'completed',
          metadata: { autoApproved: true },
        }),
      );
    }

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: needsReview ? 'task.awaiting_review' : 'task.completed',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    if (autoApproved) {
      this.eventEmitter.emit('workshop.event', {
        type: 'task.auto_approved',
        projectId: dto.projectId,
        payload: { task: dto },
      });
    }
    if (needsReview) {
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

  async requestReview(
    taskId: string,
    raw: unknown,
    fallbackActor: string | TaskActor,
  ): Promise<Task> {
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
    // Unconditional: an explicit review request always awaits review,
    // regardless of project auto-approve policy.
    const prevAssignee = doc.assigneeId;
    const usageActor = await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
    const deliverables = this.mergeDeliverables(parsed.data.deliverables, undefined);
    const reviewChecklist = applyChecklistSelfChecks(
      doc.reviewChecklist ?? [],
      parsed.data.checkedChecklistIds,
      usageActor,
    );
    const { updated, resolvedUsage, duplicate } = await this.atomicTransition(
      doc,
      'in_progress',
      {
        status: 'awaiting_review',
        leaseExpiresAt: null,
        reviewChecklist,
        preferredAssigneeId: null,
        reviewRounds: [
          ...cloneRounds(doc.reviewRounds),
          this.buildReviewRound(doc, usageActor, parsed.data.message, deliverables),
        ],
      },
      parsed.data.usage,
      usageActor,
      'request-review',
    );
    if (duplicate) return toTaskDto(updated);
    await this.bestEffort('slot release', () =>
      this.artisansService.releaseTaskSlot(prevAssignee, taskId),
    );

    await this.bestEffort('activity log', () =>
      this.activityModel.create({
        taskId,
        actorType: usageActor === 'foreman' ? 'foreman' : 'artisan',
        actorId: usageActor,
        kind: 'review_requested',
        ...(resolvedUsage ? { usage: resolvedUsage } : {}),
        message: parsed.data.message,
        fromStatus: 'in_progress',
        toStatus: 'awaiting_review',
      }),
    );

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.awaiting_review',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  async resolveReview(
    taskId: string,
    raw: unknown,
    actor: TaskActor = { actorType: 'foreman', actorId: 'foreman' },
  ): Promise<TaskCompletionResult> {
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

    const policy = await this.getReviewPolicy(doc.projectId);
    const now = this.clock.now();
    // M6: reviewer identity comes from the authenticated/claimed actor,
    // not a spoofable body field. Only an open-mode Foreman (local trust
    // boundary, no credential presented) may name itself via foremanId.
    const reviewerId =
      actor.authenticated || actor.actorType === 'artisan' ? actor.actorId : parsed.data.foremanId;

    // Compute the post-update checklist/rounds in memory first. The
    // CHECKLIST_INCOMPLETE gate (and any validation failure) must throw
    // before any write; the winning atomicTransition below then persists
    // checklist + round mutation + status in one conditioned update.
    let reviewChecklist = doc.reviewChecklist ?? [];
    if (parsed.data.checklistUpdates?.length) {
      const updateMap = new Map(parsed.data.checklistUpdates.map((u) => [u.id, u]));
      reviewChecklist = reviewChecklist.map((item) => {
        const upd = updateMap.get(item.id);
        if (!upd) return item;
        return {
          ...item,
          checked: upd.checked,
          checkedBy: upd.checked ? reviewerId : null,
          ...(upd.note !== undefined ? { note: upd.note } : {}),
        };
      });
    }
    const reviewRounds = cloneRounds(doc.reviewRounds);
    const latestRound = [...reviewRounds].reverse().find((r) => r.status === 'pending');
    const comments = normalizeComments(parsed.data.comments ?? []);

    if (parsed.data.decision === 'approve') {
      if (policy.requireAllChecklistItems) {
        const missing = reviewChecklist.filter((i) => i.required && !i.checked);
        if (missing.length > 0) {
          throw new BadRequestException({
            code: 'CHECKLIST_INCOMPLETE',
            message: 'All required review checklist items must be checked before approval',
            missingItemIds: missing.map((i) => i.id),
          });
        }
      }
      if (latestRound) {
        latestRound.status = 'approved';
        latestRound.reviewerId = reviewerId;
        latestRound.reviewedAt = now.toISOString();
        latestRound.decisionMessage = parsed.data.message || null;
        latestRound.comments = comments;
      }
      const { updated } = await this.atomicTransition(
        doc,
        'awaiting_review',
        {
          status: 'completed',
          leaseExpiresAt: null,
          reviewChecklist,
          reviewRounds,
          preferredAssigneeId: null,
        },
        undefined,
        null,
        'resolve-approve',
      );
      await this.bestEffort('activity log', () =>
        this.activityModel.create({
          taskId,
          actorType: 'foreman',
          actorId: reviewerId,
          kind: 'review_resolved',
          message: parsed.data.message || 'Approved by Foreman',
          fromStatus: 'awaiting_review',
          toStatus: 'completed',
        }),
      );

      const dto = toTaskDto(updated);
      this.eventEmitter.emit('workshop.event', {
        type: 'task.completed',
        projectId: dto.projectId,
        payload: { task: dto },
      });
      const unblockedTasks = await this.unblockDependents(taskId);
      return { ...dto, unblockedTasks };
    }

    // request_changes: resume in_progress only when the Foreman wants
    // the same Artisan (reassignToSameArtisan), a concurrency slot can
    // actually be re-reserved (H1), the Task is within budget, and the
    // submitter still satisfies strict routing. Otherwise the Task
    // returns to ready; affinity (preferredAssigneeId) is set only when
    // the flag is on and the submitter is a registered Artisan.
    const previousSubmitter = latestRound?.submittedBy ?? doc.assigneeId;
    if (latestRound) {
      latestRound.status = 'changes_requested';
      latestRound.reviewerId = reviewerId;
      latestRound.reviewedAt = now.toISOString();
      latestRound.decisionMessage = parsed.data.message || null;
      latestRound.comments = comments;
    }
    const revisionCount = (doc.revisionCount ?? 0) + 1;
    const assignee = doc.assigneeId;
    const submitterDoc = previousSubmitter
      ? await this.artisansService.findByIdOrHandle(previousSubmitter)
      : null;
    const overBudget = this.telemetryService.isOverBudget(doc);
    const routingEligible =
      (doc.routingMode ?? 'strict') !== 'strict' ||
      (submitterDoc !== null &&
        getMissingCapabilities(doc.requiredCapabilities ?? [], submitterDoc.capabilities ?? [])
          .length === 0);
    let slot: Awaited<ReturnType<ArtisansService['tryReserveTaskSlot']>> | null = null;
    if (parsed.data.reassignToSameArtisan && assignee && !overBudget && routingEligible) {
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
              leaseExpiresAt: new Date(now.getTime() + leaseSeconds * 1000),
              reviewChecklist,
              reviewRounds,
              revisionCount,
              // Already back with the submitter; affinity is moot.
              preferredAssigneeId: null,
            }
          : {
              status: 'ready',
              assigneeId: null,
              leaseExpiresAt: null,
              unroutableNotifiedAt: null,
              reviewChecklist,
              reviewRounds,
              revisionCount,
              preferredAssigneeId:
                parsed.data.reassignToSameArtisan && submitterDoc ? submitterDoc.handle : null,
            },
        undefined,
        null,
        'resolve-request-changes',
      ));
    } catch (err) {
      if (slot?.reserved && assignee) {
        await this.releaseSlotUnlessHeld(assignee, taskId);
      }
      throw err;
    }

    await this.bestEffort('activity log', () =>
      this.activityModel.create({
        taskId,
        actorType: 'foreman',
        actorId: reviewerId,
        kind: 'review_resolved',
        message:
          parsed.data.message ||
          (canResume
            ? 'Changes requested by Foreman'
            : 'Changes requested by Foreman; returned to ready'),
        fromStatus: 'awaiting_review',
        toStatus: nextStatus,
        metadata: { revisionCount, commentCount: comments.length },
      }),
    );

    const dto = toTaskDto(updated);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.changes_requested',
      projectId: dto.projectId,
      payload: { task: dto, round: latestRound ?? null },
    });
    this.eventEmitter.emit('workshop.event', {
      type: canResume ? 'task.updated' : 'task.ready',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return { ...dto, unblockedTasks: [] };
  }

  async failTask(taskId: string, raw: unknown, fallbackActor: string | TaskActor): Promise<Task> {
    const parsed = FailTaskSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    this.assertTaskMutable(doc, 'fail');
    if (doc.status !== 'in_progress') {
      const key = parsed.data.usage?.idempotencyKey;
      if (key && hasUsageKey(doc.usageIdempotencyKeys, 'fail', key)) {
        return toTaskDto(doc);
      }
      throw new BadRequestException(
        `Only in_progress tasks can be marked failed (current: ${doc.status})`,
      );
    }
    const prevAssignee = doc.assigneeId;
    const usageActor = await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
    const { updated, resolvedUsage, duplicate } = await this.atomicTransition(
      doc,
      'in_progress',
      { status: 'failed', failureReason: parsed.data.reason, leaseExpiresAt: null },
      parsed.data.usage,
      usageActor,
      'fail',
    );
    if (duplicate) return toTaskDto(updated);
    await this.bestEffort('slot release', () =>
      this.artisansService.releaseTaskSlot(prevAssignee, taskId),
    );

    await this.bestEffort('activity log', () =>
      this.activityModel.create({
        taskId,
        actorType: usageActor === 'foreman' ? 'foreman' : 'artisan',
        actorId: usageActor,
        kind: 'state_change',
        ...(resolvedUsage ? { usage: resolvedUsage } : {}),
        message: `Task failed: ${parsed.data.reason}`,
        fromStatus: 'in_progress',
        toStatus: 'failed',
      }),
    );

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
      'cancel',
    );
    await this.bestEffort('slot release', () =>
      this.artisansService.releaseTaskSlot(prevAssignee, taskId),
    );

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
      'requeue',
    );

    await this.bestEffort('activity log', () =>
      this.activityModel.create({
        taskId,
        actorType: 'foreman',
        actorId: 'foreman',
        kind: 'state_change',
        message: 'Task re-queued to ready by Foreman',
        fromStatus: prevStatus,
        toStatus: 'ready',
      }),
    );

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
