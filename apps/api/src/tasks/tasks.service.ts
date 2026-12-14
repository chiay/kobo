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
import { Types, type Model, type PipelineStage, type QueryFilter } from 'mongoose';
import { z } from 'zod';
import {
  ARCHIVABLE_TASK_STATUSES,
  ArchiveCompletedTasksSchema,
  AssignTaskSchema,
  ClaimNextTaskSchema,
  ClaimTaskSchema,
  CompleteTaskSchema,
  CreateTaskHandoffSchema,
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
  resolveArtisanScopes,
  type ArchiveCompletedResult,
  type ArtisanScope,
  type ArtisanActivityFeedResponse,
  type ClaimNextTaskResult,
  type ArchiveTaskResult,
  type CreateTaskInput,
  type GetTaskQuery,
  type DeliverableArtifact,
  type DeliverableArtifactInput,
  type ListTasksQuery,
  type PendingReviewItem,
  type ProjectTaskGraphResponse,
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
  type TaskHandoff,
  type TaskHandoffsResponse,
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
import { TaskHandoffModel, type TaskHandoffDocument } from './task-handoff.schema';
import {
  assertArtisanScope,
  assertProjectAccess,
  canAccessProject,
  isProjectRestricted,
  projectArtisanDtoForActor,
  type KoboActor,
} from '../artisans/kobo-actor';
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

/** Guard-resolved actor (see kobo-actor.ts); scopes/allowlist ride along. */
type TaskActor = KoboActor;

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

/** Per-Task outgoing Handoff cap (M5 storage/prompt-flooding bound). */
const MAX_HANDOFFS_PER_TASK = 100;
/** Node cap for GET /projects/:id/graph; truncation is signalled, never silent. */
const MAX_GRAPH_NODES = 2000;
/** Reachable-set cap for the dependency cycle guard (fail closed beyond it). */
const MAX_CYCLE_GUARD_NODES = 100_000;
/** cyclePath entries returned in a CYCLIC_DEPENDENCY error body. */
const MAX_CYCLE_PATH_ENTRIES = 200;
/** Ancestor-walk cap for parentTaskId validation (fail closed beyond it). */
const MAX_PARENT_ANCESTORS = 1000;
/** Chunk size for `$in` fan-out queries (graph blockers, cycle frontier). */
const IN_QUERY_CHUNK_SIZE = 1000;

/** Split ids into bounded `$in` chunks so one query cannot blow BSON limits. */
function chunkIds<T>(ids: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < ids.length; i += IN_QUERY_CHUNK_SIZE) {
    chunks.push(ids.slice(i, i + IN_QUERY_CHUNK_SIZE));
  }
  return chunks;
}

/** Deep-clone a Task field value for a rollback snapshot. */
function cloneFieldValue(value: unknown): unknown {
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map((item) => cloneFieldValue(item));
  if (value !== null && typeof value === 'object') {
    return JSON.parse(JSON.stringify(value)) as unknown;
  }
  return value ?? null;
}

/** Canonical JSON (sorted keys, Dates as epoch ms) for field equality. */
function canonicalFieldValue(value: unknown): string {
  if (value instanceof Date) return `date:${value.getTime()}`;
  if (Array.isArray(value)) return `[${value.map(canonicalFieldValue).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalFieldValue(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null) ?? 'null';
}

function fieldValuesEqual(a: unknown, b: unknown): boolean {
  return canonicalFieldValue(a) === canonicalFieldValue(b);
}

/** stateVersion condition tolerating legacy docs with 0/null version. */
function stateVersionCondition(
  version: number | null | undefined,
): QueryFilter<TaskDocument>['stateVersion'] {
  const value = version ?? 0;
  return (value === 0 ? { $in: [0, null] } : value) as QueryFilter<TaskDocument>['stateVersion'];
}

/** Default page for listTasks; total/hasMore ride response headers (M7). */
const DEFAULT_TASK_LIST_LIMIT = 500;

/** Fields `toTaskSummaryDto` reads; Timeline summaries select only these. */
const TASK_SUMMARY_SELECT =
  'projectId parentTaskId title status priority tags requiredCapabilities ' +
  'preferredCapabilities routingMode blockedBy requireReview assigneeId ' +
  'budgetUsd usageTotals.totalCostUsd unroutableNotifiedAt revisionCount ' +
  'archivedAt updatedAt';

/** Fields the Timeline event projection reads. */
const TIMELINE_ACTIVITY_SELECT =
  'taskId actorType actorId kind message fromStatus toStatus createdAt';

interface TimelineCursor {
  createdAt: Date;
  id: Types.ObjectId;
}

/**
 * Opaque Timeline page cursor: base64url of `{ t, id }` — the
 * (createdAt, _id) boundary event of the previous page. Decoding is
 * strict (canonical re-encode must match) so hand-rolled or corrupted
 * cursors are a 400, never a silent restart from the first page.
 */
function encodeTimelineCursor(createdAt: Date, id: Types.ObjectId): string {
  return Buffer.from(JSON.stringify({ t: createdAt.getTime(), id: id.toString() })).toString(
    'base64url',
  );
}

function decodeTimelineCursor(raw: string): TimelineCursor {
  const invalid = () => new BadRequestException('Timeline "cursor" is malformed');
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw invalid();
  const { t, id, ...rest } = payload as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw invalid();
  if (typeof t !== 'number' || !Number.isSafeInteger(t)) throw invalid();
  const createdAt = new Date(t);
  if (Number.isNaN(createdAt.getTime())) throw invalid();
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id)) throw invalid();
  const objectId = new Types.ObjectId(id);
  if (encodeTimelineCursor(createdAt, objectId) !== raw) throw invalid();
  return { createdAt, id: objectId };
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

export function toHandoffDto(doc: TaskHandoffDocument): TaskHandoff {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId,
    fromTaskId: doc.fromTaskId,
    toTaskIds: doc.toTaskIds ?? [],
    fromArtisan: doc.fromArtisan,
    summary: doc.summary,
    decisions: doc.decisions ?? [],
    caveats: doc.caveats ?? [],
    nextSteps: doc.nextSteps ?? [],
    artifacts: doc.artifacts ?? [],
    idempotencyKey: doc.dedupeKey ?? null,
    createdAt: doc.createdAt.toISOString(),
  };
}

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @InjectModel(TaskActivityModel.name)
    private readonly activityModel: Model<TaskActivityDocument>,
    @InjectModel(TaskHandoffModel.name)
    private readonly handoffModel: Model<TaskHandoffDocument>,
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
   * H5: server-derived attribution for create/PATCH. An Artisan actor
   * (proven or claimed) may only be attributed as itself — a body
   * actorId naming anyone else is ARTISAN_MISMATCH. A Foreman/open-mode
   * caller may name an actor only if that Artisan is registered (no
   * ghost/victim attribution in activities or the Artisan Stream).
   */
  private async resolveAttribution(
    bodyActorId: string | undefined,
    actor: TaskActor,
  ): Promise<{ actorType: 'artisan' | 'foreman' | 'system'; actorId: string }> {
    if (actor.actorType === 'artisan') {
      const selfDoc = await this.artisansService.findByIdOrHandle(actor.actorId);
      if (bodyActorId && bodyActorId !== actor.actorId) {
        const bodyDoc = await this.artisansService.findByIdOrHandle(bodyActorId);
        const same = selfDoc && bodyDoc && selfDoc._id.toString() === bodyDoc._id.toString();
        if (!same) {
          throw new ForbiddenException({
            code: 'ARTISAN_MISMATCH',
            message: `Artisan "${actor.actorId}" cannot act as "${bodyActorId}"`,
          });
        }
      }
      return { actorType: 'artisan', actorId: selfDoc?.handle ?? actor.actorId };
    }
    if (bodyActorId && bodyActorId !== 'foreman') {
      const named = await this.artisansService.findByIdOrHandle(bodyActorId);
      if (!named) {
        throw new ConflictException({
          code: 'UNREGISTERED_ARTISAN',
          message: `Artisan "${bodyActorId}" is not registered; attribution requires a registered Artisan`,
        });
      }
      return { actorType: 'artisan', actorId: named.handle };
    }
    return {
      actorType: actor.actorType === 'system' ? 'system' : 'foreman',
      actorId: actor.actorType === 'system' ? actor.actorId : 'foreman',
    };
  }

  /** Creator handle/'foreman' for PATCH authorization (M1). */
  private async creatorOf(doc: TaskDocument): Promise<string | null> {
    if (doc.createdBy) return doc.createdBy;
    const created = await this.activityModel
      .findOne({ taskId: { $eq: doc._id.toString() }, kind: { $eq: 'created' } })
      .sort({ createdAt: 1, _id: 1 })
      .select('actorId')
      .exec();
    return created?.actorId ?? null;
  }

  /**
   * Single-Task read narrowing for claim/write-only Artisans (chunk C):
   * without `tasks:read`, an authenticated Artisan may read only a Task
   * assigned to it, created by it, or (for Task detail/Handoffs) a
   * `ready` Task it could claim — enough for the MCP execution prompts,
   * not a general read grant. `tasks:read` holders are unaffected.
   */
  private async assertTaskReadAccess(
    doc: TaskDocument,
    actor: TaskActor | undefined,
    options: { allowReady: boolean },
  ): Promise<void> {
    if (!actor || actor.actorType !== 'artisan' || !actor.authenticated) return;
    if ((actor.scopes ?? []).includes('tasks:read')) return;
    if (options.allowReady && doc.status === 'ready') return;
    if (doc.createdBy && doc.createdBy.toLowerCase() === actor.actorId.toLowerCase()) return;
    if (await this.isSameArtisan(doc.assigneeId, actor.actorId)) return;
    throw new ForbiddenException({
      code: 'INSUFFICIENT_SCOPE',
      message:
        `Artisan "${actor.actorId}" lacks required scopes: tasks:read ` +
        '(claim/write-only access covers ready or self-assigned Tasks only)',
      requiredScopes: ['tasks:read'],
      missingScopes: ['tasks:read'],
    });
  }

  private async isSameArtisan(handleOrId: string | null | undefined, actorId: string) {
    if (!handleOrId) return false;
    if (handleOrId === actorId) return true;
    const [a, b] = await Promise.all([
      this.artisansService.findByIdOrHandle(handleOrId),
      this.artisansService.findByIdOrHandle(actorId),
    ]);
    return Boolean(a && b && a._id.toString() === b._id.toString());
  }

  /**
   * M4: blockers must exist in the same Project. One generic error for
   * missing and cross-Project ids alike, so the response is not an
   * existence/completion oracle for foreign Tasks. Archived
   * non-completed blockers are rejected with the same generic error
   * (M11): readiness only counts `completed`, so such a blocker would
   * pin the Task `pending` forever with the blocker invisible in the
   * graph. Archived completed blockers stay valid (already satisfied).
   * Returns deduped ids.
   */
  private async validateBlockedBy(
    blockedBy: string[],
    projectId: string,
    selfId?: string,
  ): Promise<string[]> {
    const deduped = [...new Set(blockedBy)];
    if (selfId && deduped.includes(selfId)) {
      throw new BadRequestException({
        code: 'CYCLIC_DEPENDENCY',
        message: 'Task cannot depend on itself in blockedBy',
        cyclePath: [selfId, selfId],
      });
    }
    if (deduped.length === 0) return deduped;
    const objectIds = deduped.map((id) => toValidObjectId(id));
    const invalid = () =>
      new BadRequestException({
        code: 'BLOCKED_BY_INVALID',
        message: 'blockedBy Tasks must exist in the same project as this Task',
      });
    if (objectIds.some((id) => id === null)) throw invalid();
    const docs = await this.taskModel
      .find({ _id: { $in: objectIds as Types.ObjectId[] } })
      .select('projectId status archivedAt')
      .exec();
    if (
      docs.length !== deduped.length ||
      docs.some(
        (d) => d.projectId !== projectId || (Boolean(d.archivedAt) && d.status !== 'completed'),
      )
    ) {
      throw invalid();
    }
    return deduped;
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
    role: { isCreator: boolean; isAssignee: boolean } = { isCreator: false, isAssignee: false },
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
    // M1 extended tighten-only rules. The creator keeps planning edits
    // (title/description/priority, adding/removing its own blockers);
    // a non-creator assignee may only tighten, never rewrite the
    // instructions it was given, jump the queue, move the Task in the
    // tree, pull its schedule earlier, or extend lease/retries.
    if (!role.isCreator) {
      if (data.title !== undefined && data.title !== doc.title) deny('title');
      if (data.description !== undefined && data.description !== (doc.description ?? ''))
        deny('description');
      if (data.priority !== undefined && data.priority !== (doc.priority ?? 1)) deny('priority');
      if (data.budgetUsd !== undefined && data.budgetUsd !== (doc.budgetUsd ?? null))
        deny('budgetUsd');
      if (data.parentTaskId !== undefined && data.parentTaskId !== (doc.parentTaskId ?? null))
        deny('parentTaskId');
      if (data.blockedBy !== undefined) {
        const kept = new Set(data.blockedBy);
        if ((doc.blockedBy ?? []).some((id) => !kept.has(id))) deny('blockedBy');
      }
    }
    if (data.scheduledAt !== undefined) {
      const next = data.scheduledAt ? new Date(data.scheduledAt).getTime() : null;
      const prev = doc.scheduledAt ? doc.scheduledAt.getTime() : null;
      // Pulling the schedule earlier (or clearing a future schedule)
      // loosens readiness; delaying is tightening.
      if (prev !== null && (next === null || next < prev)) deny('scheduledAt');
    }
    if (
      data.leaseDurationSeconds !== undefined &&
      data.leaseDurationSeconds > (doc.leaseDurationSeconds ?? 900)
    ) {
      deny('leaseDurationSeconds');
    }
    if (data.maxRetries !== undefined && data.maxRetries > (doc.maxRetries ?? 3)) {
      deny('maxRetries');
    }
    if (role.isCreator && data.priority !== undefined && data.priority < (doc.priority ?? 1)) {
      // Creator may reprioritize its own Task either way; the legacy
      // lower-priority denial applied to non-creator editors above.
    }
    if (data.requireReview === false && doc.requireReview) deny('requireReview');
    if (
      role.isCreator &&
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
    if (data.preferredCapabilities !== undefined) {
      const removed = (doc.preferredCapabilities ?? []).filter(
        (c) => !data.preferredCapabilities!.includes(c),
      );
      if (removed.length) deny('preferredCapabilities');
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

  private cyclicDependencyError(cyclePath: string[]): BadRequestException {
    const truncated = cyclePath.length > MAX_CYCLE_PATH_ENTRIES;
    return new BadRequestException({
      code: 'CYCLIC_DEPENDENCY',
      message: `Circular blockedBy dependency detected: ${cyclePath
        .slice(0, MAX_CYCLE_PATH_ENTRIES)
        .join(' -> ')}${truncated ? ' -> ...' : ''}`,
      cyclePath: truncated ? cyclePath.slice(0, MAX_CYCLE_PATH_ENTRIES) : cyclePath,
      ...(truncated ? { cyclePathTruncated: true } : {}),
    });
  }

  /**
   * Cycle guard for a proposed `blockedBy` set. A cycle through this
   * Task exists iff the Task is reachable from one of its proposed
   * blockers by following stored `blockedBy` links, so the walk is
   * bounded by the reachable subgraph (batched frontier queries, lean
   * projection) rather than the whole Project. The returned cyclePath
   * reads as a dependency chain: [task, blocker, ..., task] where each
   * entry is blockedBy the next. Legacy cross-Project/missing blocker
   * ids are not followed (validateBlockedBy already rejects them for
   * the proposed set). A null taskId is the create path: a fresh Task
   * has no dependents yet, so no cycle can form and only the
   * self-block shape is checked.
   */
  async assertNoDependencyCycle(
    taskId: string | null,
    blockedBy: string[],
    projectId?: string,
  ): Promise<void> {
    if (blockedBy.length === 0) return;
    if (taskId && blockedBy.includes(taskId)) {
      throw this.cyclicDependencyError([taskId, taskId]);
    }
    if (!taskId) return;

    const tooLarge = () =>
      new ConflictException({
        code: 'DEPENDENCY_GRAPH_TOO_LARGE',
        message:
          'Dependency graph reachable from the proposed blockers is too large to verify acyclicity; update not applied',
      });
    const parent = new Map<string, string | null>();
    let frontier: string[] = [];
    for (const blocker of new Set(blockedBy)) {
      if (!parent.has(blocker)) {
        if (parent.size >= MAX_CYCLE_GUARD_NODES) throw tooLarge();
        parent.set(blocker, null);
        frontier.push(blocker);
      }
    }
    while (frontier.length > 0) {
      const objectIds = frontier
        .map((id) => toValidObjectId(id))
        .filter((id): id is Types.ObjectId => id !== null);
      if (objectIds.length === 0) break;
      const nextFrontier: string[] = [];
      // Chunked `$in` (M11): a wide frontier must not become one
      // unbounded query, and the node cap is enforced as each new
      // dep is discovered, not only between levels — one level of
      // legacy docs with huge blockedBy arrays cannot blow past it.
      for (const chunk of chunkIds(objectIds)) {
        const docs = await this.taskModel
          .find({
            _id: { $in: chunk },
            ...(projectId ? { projectId: { $eq: projectId } } : {}),
          })
          .select('blockedBy')
          .lean()
          .exec();
        for (const doc of docs) {
          const docId = doc._id.toString();
          for (const dep of doc.blockedBy ?? []) {
            if (dep === taskId) {
              // Reconstruct blocker -> ... -> docId, then close the loop:
              // [taskId, blocker, ..., docId, taskId].
              const chain: string[] = [docId];
              let cursor = parent.get(docId) ?? null;
              while (cursor !== null) {
                chain.unshift(cursor);
                cursor = parent.get(cursor) ?? null;
              }
              throw this.cyclicDependencyError([taskId, ...chain, taskId]);
            }
            if (!parent.has(dep)) {
              if (parent.size >= MAX_CYCLE_GUARD_NODES) throw tooLarge();
              parent.set(dep, docId);
              nextFrontier.push(dep);
            }
          }
        }
      }
      frontier = nextFrontier;
    }
  }

  /**
   * Parent-hierarchy cycle guard: walk ancestors of the proposed
   * parent (same Project only) and reject if the Task itself is among
   * them. The chain is linear, so it cannot be frontier-batched like
   * blockedBy; instead the walk is capped (MAX_PARENT_ANCESTORS,
   * fail-closed) so a deep/legacy chain cannot turn one PATCH into
   * unbounded round trips (M3). A legacy cycle that does not pass
   * through this Task is tolerated (walk stops) — this write did not
   * create it. A null selfId is the create path: only the depth cap
   * applies, since a fresh Task cannot be its own ancestor.
   */
  private async assertNoParentCycle(
    selfId: string | null,
    parentTaskId: string | null | undefined,
    projectId: string,
  ): Promise<void> {
    const visited = new Set<string>();
    let cursor: string | null = parentTaskId ?? null;
    while (cursor) {
      if (selfId && cursor === selfId) {
        throw new BadRequestException({
          code: 'CYCLIC_PARENT',
          message: 'Circular parentTaskId hierarchy detected',
        });
      }
      if (visited.has(cursor)) return;
      if (visited.size >= MAX_PARENT_ANCESTORS) {
        throw new ConflictException({
          code: 'PARENT_HIERARCHY_TOO_DEEP',
          message: 'Parent hierarchy is too deep to verify acyclicity; update not applied',
        });
      }
      visited.add(cursor);
      const objectId = toValidObjectId(cursor);
      if (!objectId) return;
      const ancestor = await this.taskModel
        .findOne({ _id: { $eq: objectId }, projectId: { $eq: projectId } })
        .select('parentTaskId')
        .lean()
        .exec();
      if (!ancestor) return;
      cursor = ancestor.parentTaskId ?? null;
    }
  }

  /**
   * Concurrent-update cycle race (M1/M2/M3): two PATCHes (A blockedBy
   * B, B blockedBy A — or A.parent=B, B.parent=A) can each pass the
   * pre-write guard and each win their own conditioned update
   * (different documents), persisting a cycle. So a graph-touching
   * update rechecks against fresh state after its write lands —
   * whenever blockedBy is present, even unchanged, so a same-value
   * retry cannot mask a cycle an earlier failed recheck left behind
   * (M2) — and whoever observes a cycle (or any recheck error: DB
   * failure, graph-too-large) rolls back before surfacing it.
   *
   * Rollback restores the entire written $set, not just the graph
   * edge, so a rejected PATCH persists none of its fields (M1). It is
   * conditioned on the exact stateVersion just written,
   * `archivedAt: null`, and the written graph values. The restore
   * target is re-validated first: if restoring the previous
   * blockedBy/parent would itself close a cycle against the current
   * graph (a third writer moved meanwhile), the safe empty/null
   * value is restored instead. If the conditioned rollback loses a
   * race, the fresh document is re-read and the rollback is retried
   * only while the fresh graph values still equal the ones this
   * caller wrote — fields an intervening writer changed are left
   * alone, and a superseded graph value is reported as a conflict
   * without touching it. On success the freshest document is
   * returned so the caller never emits a stale DTO/phantom event.
   */
  private async recheckGraphAfterWrite(
    updated: TaskDocument,
    guard: {
      checkBlockedBy: boolean;
      checkParent: boolean;
      writtenFields: Record<string, unknown>;
      prevFields: Record<string, unknown>;
      prevBlockedBy: string[];
      prevParentTaskId: string | null;
      writtenBlockedBy: string[];
      writtenParentTaskId: string | null;
    },
  ): Promise<{ doc: TaskDocument; superseded: boolean }> {
    const taskId = updated._id.toString();
    let current: TaskDocument = updated;
    let failure: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (guard.checkBlockedBy) {
          await this.assertNoDependencyCycle(
            taskId,
            [...(current.blockedBy ?? [])],
            current.projectId,
          );
        }
        if (guard.checkParent) {
          await this.assertNoParentCycle(taskId, current.parentTaskId ?? null, current.projectId);
        }
        const fresh = await this.taskModel.findById(current._id).exec();
        const doc = fresh ?? current;
        return { doc, superseded: (doc.stateVersion ?? 0) !== (updated.stateVersion ?? 0) };
      } catch (err) {
        // Every recheck failure is rollback-required (M2), not only
        // a detected cycle.
        failure = err;
      }

      // First attempt rolls back this caller's own write (the
      // version/graph/archivedAt condition below makes it atomic, so
      // every written field is restored). On a retry after losing
      // that race, restore only fields still holding the value this
      // caller wrote; anything an intervening writer changed stays
      // theirs.
      const restoreFields: Record<string, unknown> = {};
      for (const [field, writtenValue] of Object.entries(guard.writtenFields)) {
        const currentValue = (current as unknown as Record<string, unknown>)[field];
        if (attempt === 0 || fieldValuesEqual(currentValue, writtenValue)) {
          restoreFields[field] = cloneFieldValue(guard.prevFields[field]);
        }
      }
      // Re-validate the restore target against the current graph; a
      // previous edge that now closes a cycle (or cannot be verified)
      // falls back to the always-acyclic empty/null value.
      if (guard.checkBlockedBy && 'blockedBy' in restoreFields) {
        try {
          await this.assertNoDependencyCycle(taskId, guard.prevBlockedBy, current.projectId);
          restoreFields.blockedBy = [...guard.prevBlockedBy];
        } catch {
          this.logger.warn(
            `Rollback target blockedBy for task ${taskId} no longer verifies acyclic; restoring empty blockedBy`,
          );
          restoreFields.blockedBy = [];
        }
      }
      if (guard.checkParent && 'parentTaskId' in restoreFields) {
        try {
          await this.assertNoParentCycle(taskId, guard.prevParentTaskId, current.projectId);
          restoreFields.parentTaskId = guard.prevParentTaskId;
        } catch {
          this.logger.warn(
            `Rollback target parentTaskId for task ${taskId} no longer verifies acyclic; restoring null parent`,
          );
          restoreFields.parentTaskId = null;
        }
      }

      const rolledBack =
        Object.keys(restoreFields).length > 0
          ? await this.taskModel.findOneAndUpdate(
              {
                _id: current._id,
                archivedAt: null,
                stateVersion: stateVersionCondition(current.stateVersion),
                ...(guard.checkBlockedBy ? { blockedBy: guard.writtenBlockedBy } : {}),
                ...(guard.checkParent ? { parentTaskId: guard.writtenParentTaskId } : {}),
              },
              { $set: restoreFields, $inc: { stateVersion: 1 } },
              { returnDocument: 'after' },
            )
          : null;
      if (rolledBack) throw failure;

      const fresh = await this.taskModel.findById(current._id).exec();
      const graphSuperseded =
        !fresh ||
        Boolean(fresh.archivedAt) ||
        (guard.checkBlockedBy &&
          !fieldValuesEqual([...(fresh.blockedBy ?? [])], guard.writtenBlockedBy)) ||
        (guard.checkParent && (fresh.parentTaskId ?? null) !== guard.writtenParentTaskId);
      if (graphSuperseded) break;
      current = fresh;
    }
    this.logger.error(
      `Graph update on task ${taskId} could not be rolled back after a failed recheck; manual repair may be required`,
    );
    const failureBody =
      failure instanceof BadRequestException && typeof failure.getResponse() === 'object'
        ? (failure.getResponse() as Record<string, unknown>)
        : {};
    const persistedCode =
      failureBody.code === 'CYCLIC_DEPENDENCY'
        ? 'CYCLIC_DEPENDENCY_PERSISTED'
        : failureBody.code === 'CYCLIC_PARENT'
          ? 'CYCLIC_PARENT_PERSISTED'
          : 'TASK_GRAPH_UPDATE_CONFLICT';
    throw new ConflictException({
      code: persistedCode,
      message:
        'Concurrent graph updates could not be reconciled and automatic rollback could not be applied; verify blockedBy/parentTaskId manually',
      ...(failureBody.cyclePath ? { cyclePath: failureBody.cyclePath } : {}),
    });
  }

  /**
   * Artisans may not create Tasks carrying a Project auto-approve tag
   * (that would route their own work around Foreman review). Exposed
   * so Blueprint instantiation can validate every node up front,
   * before creating any Task.
   */
  async assertNoAutoApproveTags(
    projectId: string,
    tags: string[],
    actor: TaskActor,
  ): Promise<void> {
    if (actor.actorType !== 'artisan' || tags.length === 0) return;
    const policy = await this.getReviewPolicy(projectId);
    const autoTags = new Set((policy.autoApproveTags ?? []).map((t) => t.toLowerCase()));
    if (tags.some((t) => autoTags.has(t.toLowerCase()))) {
      throw new ForbiddenException({
        code: 'FOREMAN_ONLY_FIELD',
        message: 'Artisans cannot create Tasks with an auto-approve tag; ask the Foreman',
      });
    }
  }

  /** Up-front parent validation for multi-Task creation (Blueprints). */
  async assertParentTaskValid(
    parentTaskId: string | null | undefined,
    projectId: string,
  ): Promise<void> {
    await this.validateParentTask(parentTaskId, projectId);
  }

  async createTask(
    raw: CreateTaskInput,
    actor: TaskActor = {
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
    assertProjectAccess(actor, projectId);
    await this.assertNoAutoApproveTags(projectId, data.tags, actor);
    await this.validateParentTask(data.parentTaskId, projectId);
    const blockedBy = await this.validateBlockedBy(data.blockedBy, projectId);
    await this.assertNoDependencyCycle(null, blockedBy, projectId);
    const resolvedActor = await this.resolveAttribution(data.actorId, actor);
    const scheduledAt = data.scheduledAt ? new Date(data.scheduledAt) : null;
    const isScheduledFuture =
      scheduledAt !== null && scheduledAt.getTime() > this.clock.now().getTime();
    const depsSatisfied = await this.schedulerService.areDependenciesSatisfied(blockedBy);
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
      blockedBy,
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
      createdBy: resolvedActor.actorId,
    });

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
    actor?: TaskActor,
  ): Promise<Array<Task | TaskSummary>> {
    return (await this.listTasksPage(rawQuery, actor)).items;
  }

  /**
   * Bounded list (default limit, M7) plus total/hasMore. The array
   * response shape is unchanged for web/MCP consumers; the controller
   * surfaces total/hasMore as X-Total-Count / X-Has-More headers.
   */
  async listTasksPage(
    rawQuery: ListTasksQuery | Record<string, unknown> = {},
    actor?: TaskActor,
  ): Promise<{
    items: Array<Task | TaskSummary>;
    total: number;
    hasMore: boolean;
    limit: number;
    offset: number;
  }> {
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
    const filter: QueryFilter<TaskDocument> = {};
    if (q.projectId) {
      const resolvedProjectId = await this.projectsService.resolveProjectId(q.projectId);
      assertProjectAccess(actor, resolvedProjectId);
      filter.projectId = { $eq: String(resolvedProjectId) };
    } else if (isProjectRestricted(actor)) {
      filter.projectId = { $in: actor.allowedProjectIds };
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
    const limit = q.limit ?? DEFAULT_TASK_LIST_LIMIT;
    const offset = q.offset ?? 0;
    const query = this.taskModel
      .find(filter)
      .sort({ priority: -1, createdAt: 1, _id: 1 })
      .skip(offset)
      .limit(limit);
    if (q.summaryOnly) {
      query.select(
        'projectId parentTaskId title status priority tags requiredCapabilities preferredCapabilities routingMode blockedBy requireReview assigneeId budgetUsd usageTotals unroutableNotifiedAt revisionCount archivedAt updatedAt',
      );
    }
    const [docs, total] = await Promise.all([
      query.exec(),
      this.taskModel.countDocuments(filter).exec(),
    ]);
    return {
      items: q.summaryOnly ? docs.map(toTaskSummaryDto) : docs.map(toTaskDto),
      total,
      hasMore: offset + docs.length < total,
      limit,
      offset,
    };
  }

  async getTask(
    taskId: string,
    rawQuery?: GetTaskQuery | Record<string, unknown>,
    actor?: TaskActor,
  ): Promise<TaskDetail> {
    const rawObj = (rawQuery ?? {}) as Record<string, unknown>;
    const normalizedQuery = {
      ...rawObj,
      ...(rawObj.includeSubtaskDescriptions !== undefined
        ? {
            includeSubtaskDescriptions: normalizeBooleanQuery(rawObj.includeSubtaskDescriptions),
          }
        : {}),
      ...(rawObj.activityLimit !== undefined
        ? { activityLimit: normalizeNumberQuery(rawObj.activityLimit) }
        : {}),
      ...(rawObj.subtaskLimit !== undefined
        ? { subtaskLimit: normalizeNumberQuery(rawObj.subtaskLimit) }
        : {}),
    };
    const parsedQuery = GetTaskQuerySchema.safeParse(normalizedQuery);
    if (!parsedQuery.success) {
      throw new BadRequestException(z.flattenError(parsedQuery.error));
    }
    const includeSubtaskDescriptions = Boolean(parsedQuery.data.includeSubtaskDescriptions);
    const activityLimit = parsedQuery.data.activityLimit ?? 200;
    const subtaskLimit = parsedQuery.data.subtaskLimit ?? 200;
    const subtaskFields = includeSubtaskDescriptions
      ? 'title status priority assigneeId blockedBy archivedAt description'
      : 'title status priority assigneeId blockedBy archivedAt';

    const doc = await this.findTaskOrThrow(taskId);
    assertProjectAccess(actor, doc.projectId);
    await this.assertTaskReadAccess(doc, actor, { allowReady: true });
    const parentId = doc._id.toString();
    const blockerObjectIds = [...new Set(doc.blockedBy)]
      .map((id) => toValidObjectId(id))
      .filter((id): id is Types.ObjectId => id !== null);
    const subtaskFilter = { projectId: { $eq: doc.projectId }, parentTaskId: { $eq: parentId } };
    const [subtaskDocs, activityDocsDesc, blockerDocs, subtasksTotal, activitiesTotal, statusAgg] =
      await Promise.all([
        this.taskModel
          .find(subtaskFilter)
          .select(subtaskFields)
          .sort({ createdAt: 1, _id: 1 })
          .limit(subtaskLimit)
          .exec(),
        // Most recent activities, presented chronologically (M7 bound).
        this.activityModel
          .find({ taskId: { $eq: parentId } })
          .sort({ createdAt: -1, _id: -1 })
          .limit(activityLimit)
          .exec(),
        blockerObjectIds.length > 0
          ? this.taskModel
              .find({ _id: { $in: blockerObjectIds } })
              .select('title status projectId')
              .exec()
          : Promise.resolve([]),
        this.taskModel.countDocuments(subtaskFilter).exec(),
        this.activityModel.countDocuments({ taskId: { $eq: parentId } }).exec(),
        this.taskModel
          .aggregate<{ _id: TaskStatus; count: number }>([
            { $match: { projectId: doc.projectId, parentTaskId: parentId } },
            { $group: { _id: '$status', count: { $sum: 1 } } },
          ])
          .exec(),
      ]);
    const subtasks = subtaskDocs.map((s) => toSubtaskSummaryDto(s, includeSubtaskDescriptions));
    const subtaskRollup = computeSubtaskRollup([]);
    for (const row of statusAgg) {
      subtaskRollup.total += row.count;
      if (row._id === 'completed') subtaskRollup.completed += row.count;
      else if (row._id === 'in_progress') subtaskRollup.inProgress += row.count;
      else if (row._id === 'ready') subtaskRollup.ready += row.count;
      else if (row._id === 'pending') subtaskRollup.pending += row.count;
      else if (row._id === 'awaiting_review') subtaskRollup.awaitingReview += row.count;
      else if (row._id === 'failed') subtaskRollup.failed += row.count;
      else if (row._id === 'cancelled') subtaskRollup.cancelled += row.count;
    }
    const handoffs = await this.getTaskHandoffsForDoc(doc);
    return {
      ...toTaskDto(doc),
      blockedByStatuses: blockerDocs
        .filter((b) => canAccessProject(actor, b.projectId))
        .map((b) => ({
          id: b._id.toString(),
          title: b.title,
          status: b.status,
        })),
      subtasks,
      subtaskRollup,
      activities: [...activityDocsDesc].reverse().map(toActivityDto),
      incomingHandoffs: handoffs.incoming,
      outgoingHandoffs: handoffs.outgoing,
      activitiesTotal,
      activitiesHasMore: activitiesTotal > activityDocsDesc.length,
      subtasksTotal,
      subtasksHasMore: subtasksTotal > subtaskDocs.length,
      incomingHandoffsTotal: handoffs.incomingTotal,
      incomingHandoffsHasMore: handoffs.incomingHasMore,
      outgoingHandoffsTotal: handoffs.outgoingTotal,
      outgoingHandoffsHasMore: handoffs.outgoingHasMore,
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
    // Capped ancestor walk (M3): cycle check on update, depth cap on
    // create as well so a new subtask cannot extend an over-deep chain.
    await this.assertNoParentCycle(selfId ?? null, parentTaskId, projectId);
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
    assertProjectAccess(actor, doc.projectId);
    this.assertTaskMutable(doc, 'update');
    if (isTerminalTaskStatus(doc.status)) {
      throw new BadRequestException(`Cannot edit task in terminal status "${doc.status}"`);
    }
    const data = parsed.data;
    const resolvedActor = await this.resolveAttribution(data.actorId, actor);
    // M1: an Artisan may PATCH only Tasks it created or is assigned to;
    // any other worker's Task is Foreman-only territory.
    let role = { isCreator: false, isAssignee: false };
    if (actor.actorType === 'artisan') {
      const creator = await this.creatorOf(doc);
      role = {
        isCreator: await this.isSameArtisan(creator, actor.actorId),
        isAssignee: await this.isSameArtisan(doc.assigneeId, actor.actorId),
      };
      if (!role.isCreator && !role.isAssignee) {
        throw new ForbiddenException({
          code: 'TASK_PATCH_FORBIDDEN',
          message: `Artisan "${actor.actorId}" may only edit Tasks it created or is assigned to`,
        });
      }
    }
    await this.assertTaskEditAllowed(
      doc,
      data as UpdateTaskInput & Record<string, unknown>,
      actor,
      role,
    );

    const prevStatus = doc.status;
    const prevBlockedBy = [...(doc.blockedBy ?? [])];
    const prevParentTaskId = doc.parentTaskId ?? null;
    // M9: build a $set of named fields only; nothing else on the
    // snapshot is written back over a concurrent claim/transition.
    const setFields: Record<string, unknown> = {};
    if (data.title !== undefined) setFields.title = data.title;
    if (data.description !== undefined) setFields.description = data.description;
    if (data.priority !== undefined) setFields.priority = data.priority;
    if (data.tags !== undefined) setFields.tags = [...new Set(data.tags)];
    if (data.requiredCapabilities !== undefined)
      setFields.requiredCapabilities = data.requiredCapabilities;
    if (data.preferredCapabilities !== undefined)
      setFields.preferredCapabilities = data.preferredCapabilities;
    if (data.routingMode !== undefined) setFields.routingMode = data.routingMode;
    if (data.budgetUsd !== undefined) setFields.budgetUsd = data.budgetUsd;
    if (
      data.requiredCapabilities !== undefined ||
      data.preferredCapabilities !== undefined ||
      data.routingMode !== undefined
    ) {
      setFields.unroutableNotifiedAt = null;
    }
    let nextBlockedBy = prevBlockedBy;
    if (data.blockedBy !== undefined) {
      nextBlockedBy = await this.validateBlockedBy(
        data.blockedBy,
        doc.projectId,
        doc._id.toString(),
      );
      await this.assertNoDependencyCycle(doc._id.toString(), nextBlockedBy, doc.projectId);
      setFields.blockedBy = nextBlockedBy;
    }
    if (data.parentTaskId !== undefined) {
      await this.validateParentTask(data.parentTaskId, doc.projectId, doc._id.toString());
      setFields.parentTaskId = data.parentTaskId;
    }
    const nextScheduledAt =
      data.scheduledAt !== undefined
        ? data.scheduledAt
          ? new Date(data.scheduledAt)
          : null
        : doc.scheduledAt;
    if (data.scheduledAt !== undefined) setFields.scheduledAt = nextScheduledAt;
    if (data.requireReview !== undefined) setFields.requireReview = data.requireReview;
    if (data.leaseDurationSeconds !== undefined)
      setFields.leaseDurationSeconds = data.leaseDurationSeconds;
    if (data.maxRetries !== undefined) setFields.maxRetries = data.maxRetries;
    if (data.reviewChecklist !== undefined) {
      setFields.reviewChecklist = normalizeChecklist(
        data.reviewChecklist,
        doc.reviewChecklist ?? [],
        resolvedActor.actorId,
      );
    }

    let nextStatus = prevStatus;
    if (prevStatus === 'pending' || prevStatus === 'ready') {
      const isFuture =
        nextScheduledAt !== null && nextScheduledAt.getTime() > this.clock.now().getTime();
      const depsOk = await this.schedulerService.areDependenciesSatisfied(nextBlockedBy);
      nextStatus = isFuture || !depsOk ? 'pending' : 'ready';
      setFields.status = nextStatus;
    }

    if (Object.keys(setFields).length === 0) return toTaskDto(doc);
    // Snapshot every field about to be written so a failed post-write
    // graph recheck can roll the whole PATCH back (M1), not just the
    // graph edge.
    const prevFields: Record<string, unknown> = {};
    for (const field of Object.keys(setFields)) {
      prevFields[field] = cloneFieldValue((doc as unknown as Record<string, unknown>)[field]);
    }
    const updated = await this.taskModel.findOneAndUpdate(
      {
        _id: doc._id,
        status: prevStatus,
        archivedAt: null,
        stateVersion: stateVersionCondition(doc.stateVersion),
      },
      { $set: setFields, $inc: { stateVersion: 1 } },
      { returnDocument: 'after' },
    );
    if (!updated) {
      throw new ConflictException(
        `Task "${taskId}" changed concurrently; update not applied, retry`,
      );
    }

    const blockedByChanged =
      data.blockedBy !== undefined &&
      JSON.stringify(prevBlockedBy) !== JSON.stringify(nextBlockedBy);
    const parentChanged = data.parentTaskId !== undefined && data.parentTaskId !== prevParentTaskId;
    // Recheck whenever blockedBy is present (even unchanged, M2) or
    // the parent actually moves (M3); a same-value parent was already
    // cycle-checked pre-write and writes no new edge. Before
    // activity/event emission: a rolled-back update must not leave
    // phantom transition records behind.
    let resultDoc: TaskDocument = updated;
    let superseded = false;
    if (data.blockedBy !== undefined || parentChanged) {
      const rechecked = await this.recheckGraphAfterWrite(updated, {
        checkBlockedBy: data.blockedBy !== undefined,
        checkParent: parentChanged,
        writtenFields: setFields,
        prevFields,
        prevBlockedBy,
        prevParentTaskId,
        writtenBlockedBy: nextBlockedBy,
        writtenParentTaskId: data.parentTaskId ?? prevParentTaskId,
      });
      resultDoc = rechecked.doc;
      superseded = rechecked.superseded;
    }

    // A superseding concurrent write owns its own transition record;
    // only record the status change when it is still this update's.
    if (!superseded && prevStatus !== resultDoc.status) {
      await this.activityModel.create({
        taskId: doc._id.toString(),
        actorType: resolvedActor.actorType,
        actorId: resolvedActor.actorId,
        kind: 'state_change',
        message: blockedByChanged
          ? `Task status transitioned ${prevStatus} → ${resultDoc.status} after dependency update`
          : `Task status transitioned ${prevStatus} → ${resultDoc.status} after task update`,
        fromStatus: prevStatus,
        toStatus: resultDoc.status,
      });
    }

    const dto = toTaskDto(resultDoc);
    this.eventEmitter.emit('workshop.event', {
      type: 'task.updated',
      projectId: dto.projectId,
      payload: { task: dto },
    });
    return dto;
  }

  /**
   * Project DAG projection (docs/plans/dag-blueprints-cron.md).
   * Non-archived Tasks only, capped at MAX_GRAPH_NODES with an explicit
   * truncation signal. Edges exist only between in-graph Tasks;
   * blockers that are archived, missing, cross-Project (legacy), or
   * truncated out still count toward `isBlocked` (anything not
   * completed blocks; cross-Project status is never revealed) but
   * never appear as nodes/edges. Depth and the critical path are
   * computed iteratively; legacy cyclic data cannot hang the
   * projection — cycle members share their SCC component's depth,
   * and Tasks trapped in a cycle are excluded from the critical path.
   * `blockedChainCount` counts unfinished Tasks that are currently
   * blocked.
   */
  async getProjectGraph(
    projectIdOrSlug: string,
    actor?: TaskActor,
  ): Promise<ProjectTaskGraphResponse> {
    const projectId = await this.projectsService.resolveProjectId(projectIdOrSlug);
    assertProjectAccess(actor, projectId);
    const filter = { projectId: { $eq: projectId }, archivedAt: null };
    const [docs, nodesTotal] = await Promise.all([
      this.taskModel
        .find(filter)
        .select('title status priority assigneeId parentTaskId blockedBy createdAt')
        .sort({ createdAt: 1, _id: 1 })
        .limit(MAX_GRAPH_NODES)
        .lean()
        .exec(),
      this.taskModel.countDocuments(filter).exec(),
    ]);
    const truncated = nodesTotal > docs.length;
    const byId = new Map(docs.map((doc) => [doc._id.toString(), doc]));
    const storedBlockers = new Map(
      docs.map((doc) => [doc._id.toString(), [...new Set(doc.blockedBy ?? [])]]),
    );
    const inGraphBlockers = new Map(
      docs.map((doc) => {
        const id = doc._id.toString();
        return [id, (storedBlockers.get(id) ?? []).filter((b) => byId.has(b))];
      }),
    );

    // Blocker statuses for isBlocked, including out-of-graph blockers.
    const statusById = new Map<string, TaskStatus>();
    for (const doc of docs) statusById.set(doc._id.toString(), doc.status);
    const externalBlockerIds = [
      ...new Set(
        docs.flatMap((doc) =>
          (storedBlockers.get(doc._id.toString()) ?? []).filter((b) => !byId.has(b)),
        ),
      ),
    ];
    const externalObjectIds = externalBlockerIds
      .map((id) => toValidObjectId(id))
      .filter((id): id is Types.ObjectId => id !== null);
    // Chunked `$in` (M11) and scoped to this Project: a legacy
    // cross-Project blocker id must not reveal its completed/not
    // status to this Project's readers, so foreign/missing blockers
    // simply count as not completed (blocked), indistinguishable
    // from each other.
    for (const chunk of chunkIds(externalObjectIds)) {
      const externalDocs = await this.taskModel
        .find({ _id: { $in: chunk }, projectId: { $eq: projectId } })
        .select('status')
        .lean()
        .exec();
      for (const doc of externalDocs) statusById.set(doc._id.toString(), doc.status);
    }
    const isBlockedById = new Map(
      docs.map((doc) => {
        const id = doc._id.toString();
        return [id, (storedBlockers.get(id) ?? []).some((b) => statusById.get(b) !== 'completed')];
      }),
    );

    // Depth: longest blockedBy chain, computed over the SCC-condensed
    // DAG (iterative Kosaraju) so legacy cycles get a deterministic
    // depth — every member of a cyclic component shares the depth of
    // its component (1 + deepest external blocker component, else 0)
    // instead of depending on traversal order (L8).
    const depthById = new Map<string, number>();
    {
      const ids = docs.map((doc) => doc._id.toString());
      // Pass 1: finishing order over task -> blockers edges.
      const visited = new Set<string>();
      const finishOrder: string[] = [];
      for (const rootId of ids) {
        if (visited.has(rootId)) continue;
        const stack: Array<{ id: string; next: number }> = [{ id: rootId, next: 0 }];
        visited.add(rootId);
        while (stack.length > 0) {
          const frame = stack[stack.length - 1];
          const blockers = inGraphBlockers.get(frame.id) ?? [];
          if (frame.next >= blockers.length) {
            stack.pop();
            finishOrder.push(frame.id);
            continue;
          }
          const blocker = blockers[frame.next++];
          if (!visited.has(blocker)) {
            visited.add(blocker);
            stack.push({ id: blocker, next: 0 });
          }
        }
      }
      // Reverse edges: blocker -> dependents.
      const dependentsOf = new Map<string, string[]>();
      for (const id of ids) {
        for (const blocker of inGraphBlockers.get(id) ?? []) {
          const list = dependentsOf.get(blocker) ?? [];
          list.push(id);
          dependentsOf.set(blocker, list);
        }
      }
      // Pass 2: components in reverse finishing order.
      const componentOf = new Map<string, number>();
      const componentMembers: string[][] = [];
      for (let i = finishOrder.length - 1; i >= 0; i--) {
        const rootId = finishOrder[i];
        if (componentOf.has(rootId)) continue;
        const componentId = componentMembers.length;
        const members: string[] = [];
        const stack = [rootId];
        componentOf.set(rootId, componentId);
        while (stack.length > 0) {
          const id = stack.pop()!;
          members.push(id);
          for (const dependent of dependentsOf.get(id) ?? []) {
            if (!componentOf.has(dependent)) {
              componentOf.set(dependent, componentId);
              stack.push(dependent);
            }
          }
        }
        componentMembers.push(members);
      }
      // Depth DP over the condensed DAG (acyclic by construction):
      // iterative memoized DFS, external blocker components only.
      const componentDepth = new Array<number>(componentMembers.length).fill(-1);
      const externalBlockerComponents = componentMembers.map((members, componentId) => {
        const external = new Set<number>();
        for (const member of members) {
          for (const blocker of inGraphBlockers.get(member) ?? []) {
            const blockerComponent = componentOf.get(blocker);
            if (blockerComponent !== undefined && blockerComponent !== componentId) {
              external.add(blockerComponent);
            }
          }
        }
        return [...external];
      });
      for (let root = 0; root < componentMembers.length; root++) {
        if (componentDepth[root] >= 0) continue;
        const stack: Array<{ id: number; next: number; best: number }> = [
          { id: root, next: 0, best: -1 },
        ];
        while (stack.length > 0) {
          const frame = stack[stack.length - 1];
          const blockers = externalBlockerComponents[frame.id];
          if (frame.next >= blockers.length) {
            stack.pop();
            componentDepth[frame.id] = frame.best + 1;
            const parentFrame = stack[stack.length - 1];
            if (parentFrame) {
              parentFrame.best = Math.max(parentFrame.best, componentDepth[frame.id]);
            }
            continue;
          }
          const blocker = blockers[frame.next++];
          if (componentDepth[blocker] >= 0) {
            frame.best = Math.max(frame.best, componentDepth[blocker]);
          } else {
            stack.push({ id: blocker, next: 0, best: -1 });
          }
        }
      }
      for (const [id, componentId] of componentOf) {
        depthById.set(id, componentDepth[componentId]);
      }
    }

    // Critical path: longest chain over unfinished Tasks (Kahn DP).
    // Deterministic: Tasks are processed in (createdAt, _id) order and
    // only strictly longer paths replace the incumbent.
    const unfinished = new Set(
      docs
        .filter((doc) => doc.status !== 'completed' && doc.status !== 'cancelled')
        .map((doc) => doc._id.toString()),
    );
    const dependents = new Map<string, string[]>();
    const indegree = new Map<string, number>();
    for (const id of unfinished) {
      const blockers = (inGraphBlockers.get(id) ?? []).filter((b) => unfinished.has(b));
      indegree.set(id, blockers.length);
      for (const blocker of blockers) {
        const list = dependents.get(blocker) ?? [];
        list.push(id);
        dependents.set(blocker, list);
      }
    }
    const longest = new Map<string, number>();
    const predecessor = new Map<string, string | null>();
    const queue = docs
      .map((doc) => doc._id.toString())
      .filter((id) => unfinished.has(id) && (indegree.get(id) ?? 0) === 0);
    for (const id of queue) {
      longest.set(id, 1);
      predecessor.set(id, null);
    }
    let criticalEnd: string | null = null;
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head];
      const length = longest.get(id) ?? 1;
      if (criticalEnd === null || length > (longest.get(criticalEnd) ?? 0)) {
        criticalEnd = id;
      }
      for (const dependent of dependents.get(id) ?? []) {
        if (length + 1 > (longest.get(dependent) ?? 0)) {
          longest.set(dependent, length + 1);
          predecessor.set(dependent, id);
        }
        const remaining = (indegree.get(dependent) ?? 1) - 1;
        indegree.set(dependent, remaining);
        if (remaining === 0) queue.push(dependent);
      }
    }
    const criticalPathTaskIds: string[] = [];
    for (let cursor = criticalEnd; cursor !== null; cursor = predecessor.get(cursor) ?? null) {
      criticalPathTaskIds.unshift(cursor);
    }
    const criticalSet = new Set(criticalPathTaskIds);
    const criticalEdges = new Set<string>();
    for (let i = 1; i < criticalPathTaskIds.length; i++) {
      criticalEdges.add(`${criticalPathTaskIds[i - 1]}->${criticalPathTaskIds[i]}`);
    }

    const nodes = docs.map((doc) => {
      const id = doc._id.toString();
      return {
        id,
        title: doc.title,
        status: doc.status,
        priority: doc.priority ?? 1,
        assigneeId: doc.assigneeId ?? null,
        parentTaskId: doc.parentTaskId ?? null,
        blockedBy: inGraphBlockers.get(id) ?? [],
        depth: depthById.get(id) ?? 0,
        isCriticalPath: criticalSet.has(id),
        isBlocked: isBlockedById.get(id) ?? false,
      };
    });
    const edges = docs.flatMap((doc) => {
      const toTaskId = doc._id.toString();
      return (inGraphBlockers.get(toTaskId) ?? []).map((fromTaskId) => ({
        fromTaskId,
        toTaskId,
        isCriticalPath: criticalEdges.has(`${fromTaskId}->${toTaskId}`),
      }));
    });
    return {
      projectId,
      nodes,
      edges,
      criticalPathTaskIds,
      blockedChainCount: nodes.filter((node) => node.isBlocked && unfinished.has(node.id)).length,
      nodesTotal,
      truncated,
    };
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
   * The claimant's stored Project allowlist AND scopes bind claim /
   * claim-next / assign no matter who asks (M3): work must never land
   * on an Artisan that cannot submit it (no tasks:claim/tasks:write),
   * which would wedge the Task behind heartbeat lease renewal. The
   * artisan document is re-read fresh in resolveClaimant, so this also
   * rechecks the guard's scope snapshot at claim time (M9).
   */
  private assertClaimantEligible(
    artisanDoc: Awaited<ReturnType<ArtisansService['findByIdOrHandle']>>,
    projectId?: string,
  ): void {
    const allowed = artisanDoc?.allowedProjectIds;
    if (
      projectId !== undefined &&
      allowed !== null &&
      allowed !== undefined &&
      !allowed.includes(projectId)
    ) {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        message: `Artisan "${artisanDoc?.handle}" is not allowed to access project "${projectId}"`,
        projectId,
      });
    }
    const granted = resolveArtisanScopes(artisanDoc?.scopes);
    const required: ArtisanScope[] = ['tasks:claim', 'tasks:write'];
    const missing = required.filter((scope) => !granted.includes(scope));
    if (missing.length) {
      throw new ForbiddenException({
        code: 'INSUFFICIENT_SCOPE',
        message: `Artisan "${artisanDoc?.handle}" lacks required scopes to claim work: ${missing.join(', ')}`,
        requiredScopes: required,
        missingScopes: missing,
      });
    }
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
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
    this.assertTaskMutable(doc, 'claim');
    const { assigneeId: resolvedAssignee, artisanDoc } = await this.resolveClaimant(
      parsed.data.artisanId,
      fallbackActor,
    );
    this.assertClaimantEligible(artisanDoc, doc.projectId);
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
    this.assertClaimantEligible(artisanDoc);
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

    const filter: QueryFilter<TaskDocument> = {
      status: { $eq: 'ready' },
      archivedAt: { $eq: null },
    };
    // Intersect the requested Project with the claimant's allowlist: a
    // restricted Artisan naming a foreign Project gets 403, and without
    // a Project filter only allowlisted Projects are scanned.
    const claimantAllowed = artisanDoc?.allowedProjectIds;
    if (parsed.data.projectId) {
      const resolvedProjectId = await this.projectsService.resolveProjectId(parsed.data.projectId);
      assertProjectAccess(toTaskActor(fallbackActor), resolvedProjectId);
      this.assertClaimantEligible(artisanDoc, resolvedProjectId);
      filter.projectId = { $eq: String(resolvedProjectId) };
    } else if (claimantAllowed !== null && claimantAllowed !== undefined) {
      filter.projectId = { $in: claimantAllowed };
    }

    // M7 starvation mitigation: push matchability into the query so
    // any number of higher-priority unmatchable strict Tasks cannot
    // crowd a matchable one out of a fixed scan window. A strict Task
    // matches when no required capability is unmatched by the offered
    // set (exact names, `prefix:*` wildcards, or `*`).
    if (!capabilities.includes('*')) {
      const exact = capabilities.filter((c) => !c.endsWith(':*'));
      const wildcardPrefixes = capabilities
        .filter((c) => c.endsWith(':*'))
        .map((c) => c.slice(0, -1));
      // Capability matching is case-insensitive (matchesCapability).
      const offered = [
        ...exact.map((cap) => `${escapeRegExp(cap)}$`),
        ...wildcardPrefixes.map((prefix) => `${escapeRegExp(prefix)}.*$`),
      ];
      // An element is unmatched when it matches none of the offered
      // exact/wildcard patterns (negative lookahead, case-insensitive).
      const unmatched =
        offered.length === 0
          ? { $exists: true }
          : { $regex: new RegExp(`^(?!(?:${offered.join('|')})).`, 'i') };
      filter.$or = [
        { routingMode: { $eq: 'prefer_match' } },
        { requiredCapabilities: { $not: { $elemMatch: unmatched } } },
      ];
    }
    // Over-budget Tasks are also excluded in-query so they cannot
    // crowd the candidate window either.
    filter.$and = [
      {
        $or: [
          { budgetUsd: { $eq: null } },
          {
            $expr: {
              $lt: [{ $ifNull: ['$usageTotals.totalCostUsd', 0] }, '$budgetUsd'],
            },
          },
        ],
      },
    ];
    const candidates = await this.taskModel
      .find(filter)
      .sort({ priority: -1, createdAt: 1, _id: 1 })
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
    const { assigneeId: resolvedAssignee, artisanDoc } = await this.resolveClaimant(
      parsed.data.assigneeId,
      {
        actorType: 'foreman',
        actorId: 'foreman',
      },
    );
    this.assertClaimantEligible(artisanDoc, doc.projectId);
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
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
    this.assertTaskMutable(doc, 'post status to');
    if (isTerminalTaskStatus(doc.status)) {
      throw new ConflictException({
        code: 'TASK_TERMINAL',
        message: `Cannot post status or record usage on a Task in terminal status "${doc.status}"`,
      });
    }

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
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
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

  async getReviewFeedback(taskId: string, actor?: TaskActor): Promise<ReviewFeedbackSummary> {
    const doc = await this.findTaskOrThrow(taskId);
    assertProjectAccess(actor, doc.projectId);
    await this.assertTaskReadAccess(doc, actor, { allowReady: false });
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
    actor?: TaskActor,
  ): Promise<PendingReviewItem[]> {
    return (await this.listPendingReviewsPage(projectIdOrSlug, limit, offset, actor)).items;
  }

  /**
   * Review Queue ordered by waitingSince (latest pending round's
   * submittedAt, else updatedAt) BEFORE pagination (M7), with
   * total/hasMore for the controller headers. Ordering is computed in
   * the aggregation so pages cannot repeat/vanish items.
   */
  async listPendingReviewsPage(
    projectIdOrSlug: string,
    limit = 100,
    offset = 0,
    actor?: TaskActor,
  ): Promise<{ items: PendingReviewItem[]; total: number; hasMore: boolean }> {
    const projectId = await this.projectsService.resolveProjectId(projectIdOrSlug);
    assertProjectAccess(actor, projectId);
    const pageLimit = Math.min(Math.max(Math.trunc(limit) || 100, 1), 500);
    const pageOffset = Math.min(Math.max(Math.trunc(offset) || 0, 0), 10000);
    const match = {
      projectId: String(projectId),
      status: 'awaiting_review' as const,
      archivedAt: null,
    };
    const [rows, total] = await Promise.all([
      this.taskModel
        .aggregate<TaskDocument & { waitingSinceSort: string }>([
          { $match: match },
          {
            $addFields: {
              waitingSinceSort: {
                $let: {
                  vars: {
                    pending: {
                      $filter: {
                        input: { $ifNull: ['$reviewRounds', []] },
                        as: 'round',
                        cond: { $eq: ['$$round.status', 'pending'] },
                      },
                    },
                  },
                  in: {
                    $cond: [
                      { $gt: [{ $size: '$$pending' }, 0] },
                      { $arrayElemAt: ['$$pending.submittedAt', -1] },
                      {
                        $dateToString: {
                          format: '%Y-%m-%dT%H:%M:%S.%LZ',
                          date: '$updatedAt',
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
          { $sort: { waitingSinceSort: 1, _id: 1 } },
          { $skip: pageOffset },
          { $limit: pageLimit },
        ])
        .exec(),
      this.taskModel.countDocuments(match).exec(),
    ]);
    const items = rows.map((doc) => {
      const rounds = doc.reviewRounds ?? [];
      const latestRound =
        [...rounds].reverse().find((r) => r.status === 'pending') ??
        (rounds.length ? rounds[rounds.length - 1] : null);
      return {
        // Aggregation rows are plain objects; the summary mapper only
        // reads fields (updatedAt may be a Date from Mongo).
        task: toTaskSummaryDto({
          ...doc,
          updatedAt: new Date(doc.updatedAt),
        } as unknown as TaskDocument),
        latestRound,
        waitingSince: latestRound?.submittedAt ?? new Date(doc.updatedAt).toISOString(),
        deliverableCount:
          latestRound?.deliverables?.length ?? doc.result?.deliverables?.length ?? 0,
      };
    });
    return { items, total, hasMore: pageOffset + items.length < total };
  }

  /**
   * Project Timeline (Living Workshop, ADR 0020): one chronological
   * page of TaskActivity events for one Project plus the Task/Artisan
   * summaries the Replay engine reconstructs the stage from.
   *
   * Coherence (M3): the event page is fetched first and `tasks`
   * carries summaries for exactly the Tasks those events reference —
   * every event's Task is present however old it is, and no Task
   * without an event on the page is included. (Previously `tasks`
   * was the 2000 most recently updated Tasks while events were the
   * earliest `limit`, so an event could reference a Task missing
   * from `tasks` and Replay silently dropped it.)
   *
   * Paging (M3): default window is the earliest `limit` events;
   * `window=recent` is the newest `limit` (still chronological), so
   * `from`/`to` + `window=recent` returns the recent end of the
   * range. `nextCursor` pages strictly past the boundary event in
   * the paging direction (recent -> older, earliest -> newer) using
   * a strict (createdAt, _id) inequality, so pages never duplicate
   * or skip the boundary even within same-millisecond clusters.
   * `eventsTotal` counts the whole `from`/`to` range ignoring the
   * cursor; `eventsTruncated` means another page exists in the
   * paging direction. `tasksTotal` counts all Project Tasks and
   * `tasksTruncated` flags Tasks outside this page's referenced set.
   *
   * Work bounds (M2): the Project Task-id set is a lean, `_id`-only
   * projection served by the {projectId, updatedAt, _id} index, and
   * the activity page/count use the {taskId, createdAt, _id} index
   * with lean + select. Activities deliberately do NOT denormalize
   * `projectId`: legacy rows have no such field and there is no
   * backfill/migration path, so filtering on it would silently hide
   * pre-existing history. The residual cost is an `$in` over the
   * Project's Task ids (ids only, no hydration); removing it needs
   * a denormalize-and-backfill migration, not a query tweak.
   * Events are scoped strictly to Tasks owned by the resolved
   * Project (no cross-Project leak).
   */
  async getProjectTimeline(
    projectId: string,
    rawQuery: unknown,
    actor?: TaskActor,
  ): Promise<ProjectTimelineResponse> {
    const parsed = ListProjectTimelineQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const from = parsed.data.from ? new Date(parsed.data.from) : null;
    const to = parsed.data.to ? new Date(parsed.data.to) : null;
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException('Timeline "from" must not be after "to"');
    }
    const cursor = parsed.data.cursor ? decodeTimelineCursor(parsed.data.cursor) : null;
    const recent = parsed.data.window === 'recent';
    const resolvedProjectId = await this.projectsService.resolveProjectId(projectId);
    assertProjectAccess(actor, resolvedProjectId);
    const projectIdStr = String(resolvedProjectId);

    // Lean `_id`-only Task set for the Project (index-covered). Its
    // length is also `tasksTotal`, so no separate count query.
    const taskIdDocs = await this.taskModel
      .find({ projectId: { $eq: projectIdStr } })
      .select('_id')
      .lean()
      .exec();
    const taskIds = taskIdDocs.map((t) => t._id.toString());
    const tasksTotal = taskIds.length;

    const rangeFilter: Record<string, unknown> = { taskId: { $in: taskIds } };
    if (from || to) {
      const createdAt: Record<string, Date> = {};
      if (from) createdAt.$gte = from;
      if (to) createdAt.$lte = to;
      rangeFilter.createdAt = createdAt;
    }
    // Strict (createdAt, _id) boundary in the paging direction.
    const pageFilter: Record<string, unknown> = cursor
      ? {
          $and: [
            rangeFilter,
            {
              $or: recent
                ? [
                    { createdAt: { $lt: cursor.createdAt } },
                    { createdAt: { $eq: cursor.createdAt }, _id: { $lt: cursor.id } },
                  ]
                : [
                    { createdAt: { $gt: cursor.createdAt } },
                    { createdAt: { $eq: cursor.createdAt }, _id: { $gt: cursor.id } },
                  ],
            },
          ],
        }
      : rangeFilter;

    // Fetch one extra row to learn whether another page exists
    // (nextCursor/eventsTruncated) without a second query.
    const [activityDocsRaw, eventsTotal] =
      taskIds.length === 0
        ? [[], 0]
        : await Promise.all([
            this.activityModel
              .find(pageFilter)
              .sort(recent ? { createdAt: -1, _id: -1 } : { createdAt: 1, _id: 1 })
              .limit(parsed.data.limit + 1)
              .select(TIMELINE_ACTIVITY_SELECT)
              .lean()
              .exec(),
            this.activityModel.countDocuments(rangeFilter).exec(),
          ]);
    const hasNextPage = activityDocsRaw.length > parsed.data.limit;
    const pageDocs = hasNextPage ? activityDocsRaw.slice(0, parsed.data.limit) : activityDocsRaw;
    // Boundary is the last row in paging order (oldest for recent,
    // newest for earliest) before chronological reversal.
    const boundary = pageDocs[pageDocs.length - 1];
    const nextCursor =
      hasNextPage && boundary ? encodeTimelineCursor(boundary.createdAt, boundary._id) : null;
    const activityDocs = recent ? [...pageDocs].reverse() : pageDocs;

    // Summaries for exactly the Tasks referenced by this page. The
    // projectId condition is defense-in-depth: ids already came from
    // the Project's own Task set via the activity `$in`.
    const referencedIds = [...new Set(activityDocs.map((a) => a.taskId))];
    const referencedObjectIds = referencedIds
      .map((id) => toValidObjectId(id))
      .filter((id): id is Types.ObjectId => id !== null);
    const taskDocs =
      referencedObjectIds.length === 0
        ? []
        : await this.taskModel
            .find({
              _id: { $in: referencedObjectIds },
              projectId: { $eq: projectIdStr },
            })
            .sort({ updatedAt: -1, _id: -1 })
            .select(TASK_SUMMARY_SELECT)
            .lean()
            .exec();
    const titleById = new Map(taskDocs.map((t) => [t._id.toString(), t.title]));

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

    // M6: slim roster for non-Foreman actors; a Project-restricted
    // Artisan only gets Artisans who appear in this page's events
    // or referenced Task assignments (plus itself), not the whole
    // workshop roster. listArtisans is capped (see ArtisansService).
    let artisans = await this.artisansService.listArtisans(actor);
    if (isProjectRestricted(actor)) {
      const relevant = new Set<string>([actor.actorId.toLowerCase()]);
      for (const event of events) relevant.add(event.actorId.toLowerCase());
      for (const task of taskDocs) {
        if (task.assigneeId) relevant.add(task.assigneeId.toLowerCase());
      }
      artisans = artisans.filter(
        (a) => relevant.has(a.handle.toLowerCase()) || relevant.has(a.id.toLowerCase()),
      );
    }

    return {
      projectId: projectIdStr,
      rangeStart: events[0]?.timestamp ?? null,
      rangeEnd: events[events.length - 1]?.timestamp ?? null,
      events,
      tasks: taskDocs.map((t) => toTaskSummaryDto(t as unknown as TaskDocument)),
      artisans,
      eventsTotal,
      eventsTruncated: nextCursor !== null,
      tasksTotal,
      tasksTruncated: tasksTotal > taskDocs.length,
      nextCursor,
    };
  }

  /**
   * Artisan Stream feed (Living Workshop, ADR 0020): one Artisan, their
   * active Tasks, and their own activities newest-first. Canonical
   * activity `actorId` for Artisans is the handle (create/update via
   * `resolveAttribution`, claim/submit likewise normalize to it), but
   * legacy rows can carry a raw Artisan id, so match handle and id —
   * unless another Artisan's legacy handle equals this Artisan's id
   * (new 24-hex handles are rejected at registration), in which case
   * the id form is dropped so their activities cannot leak into this feed.
   * `actorType: 'artisan'` keeps Foreman/system rows (e.g. a handle of
   * "foreman") out.
   */
  async getArtisanActivities(
    idOrHandle: string,
    rawQuery: unknown,
    actor?: TaskActor,
  ): Promise<ArtisanActivityFeedResponse> {
    const parsed = ListArtisanActivitiesQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const artisanDoc = await this.artisansService.findByIdOrHandle(idOrHandle);
    if (!artisanDoc) {
      throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
    }
    const artisan = projectArtisanDtoForActor(toArtisanDto(artisanDoc, this.clock.now()), actor);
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

    // M7: project filtering happens inside the query, before the
    // limit — a restricted actor gets a full page of accessible
    // activity instead of a short page after in-memory filtering.
    const activityMatch: Record<string, unknown> = {
      actorType: 'artisan',
      actorId: { $in: actorIds },
    };
    const restricted = isProjectRestricted(actor);
    const activityPipeline: PipelineStage[] = [{ $match: activityMatch }];
    if (restricted) {
      activityPipeline.push(
        {
          $lookup: {
            from: 'tasks',
            let: { taskIdStr: '$taskId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: [{ $toString: '$_id' }, '$$taskIdStr'] },
                      { $in: ['$projectId', actor.allowedProjectIds] },
                    ],
                  },
                },
              },
              { $project: { _id: 1 } },
            ],
            as: 'accessibleTask',
          },
        },
        { $match: { accessibleTask: { $ne: [] } } },
        { $project: { accessibleTask: 0 } },
      );
    }
    const [activeTaskDocs, activityRows, countRows] = await Promise.all([
      activeObjectIds.length > 0
        ? this.taskModel.find({ _id: { $in: activeObjectIds } }).exec()
        : Promise.resolve([]),
      this.activityModel
        .aggregate<TaskActivityDocument>([
          ...activityPipeline,
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: parsed.data.limit },
        ])
        .exec(),
      this.activityModel
        .aggregate<{ total: number }>([...activityPipeline, { $count: 'total' }])
        .exec(),
    ]);

    const activeById = new Map(activeTaskDocs.map((d) => [d._id.toString(), d]));
    const activeTasks = [...new Set(activeIds)].flatMap((id) => {
      const doc = activeById.get(id);
      return doc && canAccessProject(actor, doc.projectId) ? [toTaskSummaryDto(doc)] : [];
    });
    const activitiesTotal = countRows[0]?.total ?? 0;
    return {
      artisan,
      activeTasks,
      activities: activityRows.map((row) =>
        toActivityDto({
          ...row,
          createdAt: new Date(row.createdAt),
        } as unknown as TaskActivityDocument),
      ),
      activitiesTotal,
      activitiesHasMore: activitiesTotal > activityRows.length,
    };
  }

  /**
   * Validate explicit Handoff targets: they must exist, belong to the
   * same Project as the source Task, and not be the source itself.
   * Returns the deduplicated id list.
   */
  private async validateHandoffTargets(doc: TaskDocument, toTaskIds: string[]): Promise<string[]> {
    const deduped = [...new Set(toTaskIds)];
    if (deduped.includes(doc._id.toString())) {
      throw new BadRequestException({
        code: 'HANDOFF_TARGET_SELF',
        message: 'A Task cannot hand off to itself',
      });
    }
    if (deduped.length === 0) return deduped;
    const objectIds = deduped.map((id) => toValidObjectId(id));
    if (objectIds.some((id) => id === null)) {
      throw new BadRequestException({
        code: 'HANDOFF_TARGET_NOT_FOUND',
        message: 'One or more handoff target Tasks do not exist',
        toTaskIds: deduped,
      });
    }
    const targets = await this.taskModel
      .find({ _id: { $in: objectIds as Types.ObjectId[] } })
      .select('projectId')
      .exec();
    if (targets.length !== deduped.length) {
      throw new BadRequestException({
        code: 'HANDOFF_TARGET_NOT_FOUND',
        message: 'One or more handoff target Tasks do not exist',
        toTaskIds: deduped,
      });
    }
    const crossProject = targets.filter((t) => t.projectId !== doc.projectId);
    if (crossProject.length > 0) {
      throw new BadRequestException({
        code: 'HANDOFF_TARGET_PROJECT_MISMATCH',
        message: 'Handoff target Tasks must belong to the same project as the source Task',
        toTaskIds: crossProject.map((t) => t._id.toString()),
      });
    }
    return deduped;
  }

  /**
   * Server-derived Handoff author. An Artisan may only author as itself
   * and only on a Task assigned to it; a Foreman override is attributed
   * to the assignee. Body `actorId` is only an open-mode consistency
   * claim — it never overrides a proven identity, and an authenticated
   * Foreman's body actorId is ignored.
   */
  private async resolveHandoffAuthor(
    doc: TaskDocument,
    bodyActorId: string | undefined,
    fallback: string | TaskActor,
  ): Promise<string> {
    const actor = toTaskActor(fallback);
    if (actor.actorType === 'viewer') {
      throw new ForbiddenException({
        code: 'VIEWER_READ_ONLY',
        message: 'Viewer credentials allow read-only GET requests only',
      });
    }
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
            message: `Artisan "${actor.actorId}" cannot create a handoff as "${bodyActorId}"`,
          });
        }
      }
      const artisanDoc = await this.artisansService.findByIdOrHandle(actor.actorId);
      if (!artisanDoc) {
        throw new ConflictException({
          code: 'UNREGISTERED_ARTISAN',
          message: `Artisan "${actor.actorId}" is not registered; register before creating handoffs`,
        });
      }
      if (
        !doc.assigneeId ||
        (doc.assigneeId !== artisanDoc.handle && doc.assigneeId !== artisanDoc._id.toString())
      ) {
        throw new ForbiddenException({
          code: 'ARTISAN_MISMATCH',
          message: `Task is assigned to "${doc.assigneeId ?? 'nobody'}"; Artisan "${artisanDoc.handle}" cannot create a handoff for it`,
        });
      }
      return artisanDoc.handle;
    }
    if (doc.assigneeId) return doc.assigneeId;
    if (bodyActorId && !actor.authenticated) {
      const artisanDoc = await this.artisansService.findByIdOrHandle(bodyActorId);
      if (artisanDoc) return artisanDoc.handle;
      throw new ConflictException({
        code: 'UNREGISTERED_ARTISAN',
        message: `Artisan "${bodyActorId}" is not registered; register before creating handoffs`,
      });
    }
    return 'foreman';
  }

  private async findHandoffByDedupe(
    taskId: string,
    dedupeKey: string | null | undefined,
  ): Promise<TaskHandoff | null> {
    if (!dedupeKey) return null;
    const existing = await this.handoffModel
      .findOne({ fromTaskId: { $eq: taskId }, dedupeKey: { $eq: dedupeKey } })
      .exec();
    return existing ? toHandoffDto(existing) : null;
  }

  /**
   * Idempotent Handoff persistence (H6/M5): a dedupe key (explicit
   * client key, or derived from the completion usage key) records
   * exactly one Handoff per source Task — retries return the recorded
   * one. Per-Task cap bounds storage/prompt flooding.
   */
  private async persistHandoff(
    doc: TaskDocument,
    data: {
      toTaskIds: string[];
      summary: string;
      decisions: string[];
      caveats: string[];
      nextSteps: string[];
      artifacts: DeliverableArtifact[];
    },
    fromArtisan: string,
    dedupeKey?: string | null,
  ): Promise<{ handoff: TaskHandoff; created: boolean }> {
    const taskId = doc._id.toString();
    const existing = await this.findHandoffByDedupe(taskId, dedupeKey);
    if (existing) return { handoff: existing, created: false };
    const outgoingCount = await this.handoffModel
      .countDocuments({ fromTaskId: { $eq: taskId } })
      .exec();
    if (outgoingCount >= MAX_HANDOFFS_PER_TASK) {
      throw new ConflictException({
        code: 'HANDOFF_LIMIT_REACHED',
        message: `Task already has ${MAX_HANDOFFS_PER_TASK} Handoffs; no more may be recorded`,
      });
    }
    let created;
    try {
      created = await this.handoffModel.create({
        projectId: doc.projectId,
        fromTaskId: taskId,
        toTaskIds: data.toTaskIds,
        fromArtisan,
        summary: data.summary,
        decisions: data.decisions,
        caveats: data.caveats,
        nextSteps: data.nextSteps,
        artifacts: data.artifacts,
        dedupeKey: dedupeKey ?? null,
      });
    } catch (err) {
      // Concurrent duplicate with the same dedupe key won the unique
      // index; return its record instead of failing the retry.
      const raced = await this.findHandoffByDedupe(taskId, dedupeKey);
      if (raced) return { handoff: raced, created: false };
      throw err;
    }
    const dto = toHandoffDto(created);
    await this.bestEffort('handoff activity log', () =>
      this.activityModel.create({
        taskId,
        actorType: fromArtisan === 'foreman' ? 'foreman' : 'artisan',
        actorId: fromArtisan,
        kind: 'handoff_created',
        message: `Handoff created: ${data.summary}`,
        fromStatus: doc.status,
        toStatus: doc.status,
        metadata: { handoffId: dto.id, toTaskIds: data.toTaskIds },
      }),
    );
    this.eventEmitter.emit('workshop.event', {
      type: 'task.handoff_created',
      projectId: doc.projectId,
      payload: { task: toTaskDto(doc), handoff: dto },
    });
    return { handoff: dto, created: true };
  }

  async createHandoff(
    taskId: string,
    raw: unknown,
    fallbackActor: string | TaskActor,
  ): Promise<TaskHandoff> {
    const parsed = CreateTaskHandoffSchema.safeParse(raw ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const doc = await this.findTaskOrThrow(taskId);
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
    this.assertTaskMutable(doc, 'create a handoff on');
    // M5 status gate: Handoffs are written while doing/finishing work,
    // not sprayed onto ready/pending/failed/cancelled Tasks.
    if (!['in_progress', 'awaiting_review', 'completed'].includes(doc.status)) {
      throw new ConflictException({
        code: 'HANDOFF_STATUS_INVALID',
        message: `Handoffs may only be created on in_progress, awaiting_review, or completed Tasks (current: ${doc.status})`,
      });
    }
    const fromArtisan = await this.resolveHandoffAuthor(doc, parsed.data.actorId, fallbackActor);
    const toTaskIds = await this.validateHandoffTargets(doc, parsed.data.toTaskIds);
    const artifacts = this.mergeDeliverables(parsed.data.artifacts, undefined);
    const { handoff } = await this.persistHandoff(
      doc,
      {
        toTaskIds,
        summary: parsed.data.summary,
        decisions: parsed.data.decisions,
        caveats: parsed.data.caveats,
        nextSteps: parsed.data.nextSteps,
        artifacts,
      },
      fromArtisan,
      parsed.data.idempotencyKey ? `key:${parsed.data.idempotencyKey}` : null,
    );
    return handoff;
  }

  private async getTaskHandoffsForDoc(doc: TaskDocument): Promise<TaskHandoffsResponse> {
    const taskId = doc._id.toString();
    const outgoingFilter = { fromTaskId: { $eq: taskId }, projectId: { $eq: doc.projectId } };
    const incomingFilter = {
      projectId: { $eq: doc.projectId },
      $or: [
        { toTaskIds: { $eq: taskId } },
        {
          fromTaskId: { $in: [...new Set(doc.blockedBy ?? [])] },
          toTaskIds: { $size: 0 },
        },
      ],
    };
    const [outgoingDocs, incomingDocs, outgoingTotal, incomingTotal] = await Promise.all([
      this.handoffModel.find(outgoingFilter).sort({ createdAt: -1, _id: -1 }).limit(100).exec(),
      // Newest first (M5): the most relevant Handoff is never the one
      // silently truncated away.
      this.handoffModel.find(incomingFilter).sort({ createdAt: -1, _id: -1 }).limit(100).exec(),
      this.handoffModel.countDocuments(outgoingFilter).exec(),
      this.handoffModel.countDocuments(incomingFilter).exec(),
    ]);
    return {
      incoming: incomingDocs.map(toHandoffDto),
      outgoing: outgoingDocs.map(toHandoffDto),
      incomingTotal,
      incomingHasMore: incomingTotal > incomingDocs.length,
      outgoingTotal,
      outgoingHasMore: outgoingTotal > outgoingDocs.length,
    };
  }

  async getTaskHandoffs(taskId: string, actor?: TaskActor): Promise<TaskHandoffsResponse> {
    const doc = await this.findTaskOrThrow(taskId);
    assertProjectAccess(actor, doc.projectId);
    await this.assertTaskReadAccess(doc, actor, { allowReady: true });
    return this.getTaskHandoffsForDoc(doc);
  }

  /**
   * H6: persist a prepared inline Handoff, or report distinctly that
   * it was not persisted. The Task transition has already won, so a
   * persistence failure must not 500 into a retry that then silently
   * drops the Handoff — the caller sees handoffPersisted:false and
   * re-posts standalone (dedupe makes that safe).
   */
  private async persistPreparedHandoff(
    doc: TaskDocument,
    prepared: {
      toTaskIds: string[];
      summary: string;
      decisions: string[];
      caveats: string[];
      nextSteps: string[];
      artifacts: DeliverableArtifact[];
    },
    submitter: string,
    dedupeKey: string | null,
  ): Promise<{ handoffPersisted: boolean; handoff: TaskHandoff | null; handoffError?: string }> {
    try {
      const { handoff } = await this.persistHandoff(doc, prepared, submitter, dedupeKey);
      return { handoffPersisted: true, handoff };
    } catch (err) {
      this.logger.error(
        `Handoff persistence failed for task ${doc._id.toString()}: ${String(err)}`,
      );
      return {
        handoffPersisted: false,
        handoff: null,
        handoffError:
          'Handoff was not persisted; re-post it via POST /tasks/:id/handoffs (idempotencyKey dedupes)',
      };
    }
  }

  /** Dedupe key for an inline completion Handoff. */
  private handoffDedupeKey(
    handoff: { idempotencyKey?: string } | undefined,
    usageKey: string | undefined,
  ): string | null {
    if (handoff?.idempotencyKey) return `key:${handoff.idempotencyKey}`;
    if (usageKey) return `complete:${usageKey}`;
    return null;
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
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
    this.assertTaskMutable(doc, 'complete');
    if (doc.status !== 'in_progress') {
      // Idempotent retry of a completed submission with the same usage
      // key. H6: the retry still proves it is the submitter (no DTO
      // leak to a write-only Artisan who knows the key), still needs
      // handoffs:write for an inline Handoff, and persists that
      // Handoff idempotently instead of silently dropping it.
      const key = parsed.data.usage?.idempotencyKey;
      if (
        key &&
        (doc.status === 'completed' || doc.status === 'awaiting_review') &&
        hasUsageKey(doc.usageIdempotencyKeys, 'complete', key)
      ) {
        const retrySubmitter = await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
        if (!parsed.data.handoff) {
          const existing = await this.findHandoffByDedupe(
            taskId,
            this.handoffDedupeKey(undefined, key),
          );
          return {
            ...toTaskDto(doc),
            unblockedTasks: [],
            ...(existing ? { handoffPersisted: true, handoff: existing } : {}),
          };
        }
        assertArtisanScope(toTaskActor(fallbackActor), 'handoffs:write');
        const prepared = {
          toTaskIds: await this.validateHandoffTargets(doc, parsed.data.handoff.toTaskIds),
          summary: parsed.data.handoff.summary,
          decisions: parsed.data.handoff.decisions,
          caveats: parsed.data.handoff.caveats,
          nextSteps: parsed.data.handoff.nextSteps,
          artifacts: this.mergeDeliverables(parsed.data.handoff.artifacts, undefined),
        };
        const outcome = await this.persistPreparedHandoff(
          doc,
          prepared,
          retrySubmitter,
          this.handoffDedupeKey(parsed.data.handoff, key),
        );
        return { ...toTaskDto(doc), unblockedTasks: [], ...outcome };
      }
      throw new BadRequestException(
        `Only in_progress tasks can be completed (current: ${doc.status})`,
      );
    }

    const submitter = await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
    // Handoff is validated (scope, targets, artifacts) before the atomic
    // transition so an invalid Handoff cannot complete the Task, then
    // persisted after the transition wins and before dependents unblock,
    // so a downstream Artisan claiming immediately already sees it.
    let preparedHandoff: {
      toTaskIds: string[];
      summary: string;
      decisions: string[];
      caveats: string[];
      nextSteps: string[];
      artifacts: DeliverableArtifact[];
    } | null = null;
    if (parsed.data.handoff) {
      assertArtisanScope(toTaskActor(fallbackActor), 'handoffs:write');
      preparedHandoff = {
        toTaskIds: await this.validateHandoffTargets(doc, parsed.data.handoff.toTaskIds),
        summary: parsed.data.handoff.summary,
        decisions: parsed.data.handoff.decisions,
        caveats: parsed.data.handoff.caveats,
        nextSteps: parsed.data.handoff.nextSteps,
        artifacts: this.mergeDeliverables(parsed.data.handoff.artifacts, undefined),
      };
      // Cap is checked before the transition so a full Handoff log
      // cannot complete the Task and then fail to record (unless this
      // exact Handoff is already recorded under its dedupe key).
      const dedupeKey = this.handoffDedupeKey(
        parsed.data.handoff,
        parsed.data.usage?.idempotencyKey,
      );
      const alreadyRecorded = await this.findHandoffByDedupe(taskId, dedupeKey);
      if (!alreadyRecorded) {
        const outgoingCount = await this.handoffModel
          .countDocuments({ fromTaskId: { $eq: taskId } })
          .exec();
        if (outgoingCount >= MAX_HANDOFFS_PER_TASK) {
          throw new ConflictException({
            code: 'HANDOFF_LIMIT_REACHED',
            message: `Task already has ${MAX_HANDOFFS_PER_TASK} Handoffs; no more may be recorded`,
          });
        }
      }
    }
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
      // Concurrent same-key completer: its inline Handoff is persisted
      // idempotently here if the winner's body did not carry it (H6).
      if (!preparedHandoff) return { ...toTaskDto(updated), unblockedTasks: [] };
      const outcome = await this.persistPreparedHandoff(
        updated,
        preparedHandoff,
        submitter,
        this.handoffDedupeKey(parsed.data.handoff, parsed.data.usage?.idempotencyKey),
      );
      return { ...toTaskDto(updated), unblockedTasks: [], ...outcome };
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

    const handoffOutcome = preparedHandoff
      ? await this.persistPreparedHandoff(
          updated,
          preparedHandoff,
          submitter,
          this.handoffDedupeKey(parsed.data.handoff, parsed.data.usage?.idempotencyKey),
        )
      : null;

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
      return { ...dto, unblockedTasks: [], ...(handoffOutcome ?? {}) };
    }
    const unblockedTasks = await this.unblockDependents(taskId, toTaskActor(fallbackActor));
    return { ...dto, unblockedTasks, ...(handoffOutcome ?? {}) };
  }

  private async unblockDependents(
    completedTaskId: string,
    actor?: TaskActor,
  ): Promise<UnblockedTaskSummary[]> {
    const dependents = await this.taskModel
      .find({ status: { $eq: 'pending' }, blockedBy: { $eq: String(completedTaskId) } })
      .select('_id')
      .exec();
    if (dependents.length === 0) {
      return [];
    }
    const promoted = await this.schedulerService.promoteReadyTasksDetailed(
      dependents.map((d) => d._id.toString()),
    );
    // M4: dependents still promote, but titles of Tasks outside the
    // actor's Projects never leak in the completion response.
    return promoted.filter((t) => !t.projectId || canAccessProject(actor, t.projectId));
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
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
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
      const unblockedTasks = await this.unblockDependents(taskId, actor);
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
    const projectEligible =
      submitterDoc !== null &&
      (submitterDoc.allowedProjectIds === null ||
        submitterDoc.allowedProjectIds === undefined ||
        submitterDoc.allowedProjectIds.includes(doc.projectId));
    // M3: resume/affinity require the submitter to still hold
    // tasks:claim+tasks:write, and resume reserves for the assignee
    // only when assignee and submitter are the same Artisan (a
    // Foreman-override submission must not hand work back to a
    // different, possibly ineligible, assignee).
    const submitterScopes = submitterDoc ? resolveArtisanScopes(submitterDoc.scopes) : [];
    const scopeEligible =
      submitterScopes.includes('tasks:claim') && submitterScopes.includes('tasks:write');
    const assigneeIsSubmitter =
      submitterDoc !== null &&
      assignee !== null &&
      (assignee === submitterDoc.handle || assignee === submitterDoc._id.toString());
    const affinityEligible = Boolean(
      submitterDoc && routingEligible && projectEligible && scopeEligible,
    );
    let slot: Awaited<ReturnType<ArtisansService['tryReserveTaskSlot']>> | null = null;
    if (
      parsed.data.reassignToSameArtisan &&
      assignee &&
      assigneeIsSubmitter &&
      !overBudget &&
      affinityEligible
    ) {
      slot = await this.artisansService.tryReserveTaskSlot(submitterDoc!.handle, taskId);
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
                parsed.data.reassignToSameArtisan && affinityEligible && submitterDoc
                  ? submitterDoc.handle
                  : null,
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
    assertProjectAccess(toTaskActor(fallbackActor), doc.projectId);
    this.assertTaskMutable(doc, 'fail');
    if (doc.status !== 'in_progress') {
      const key = parsed.data.usage?.idempotencyKey;
      if (key && doc.status === 'failed' && hasUsageKey(doc.usageIdempotencyKeys, 'fail', key)) {
        // H6: prove submitter identity before returning the DTO on a
        // retry; knowing the usage key is not authorization.
        await this.resolveSubmitter(doc, parsed.data.actorId, fallbackActor);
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

  /**
   * Foreman cancel (route is @ForemanOnly). The optional actor exists
   * for internal compensation (Blueprint instantiation rollback),
   * where attributing the cancel to the Foreman would be false.
   */
  async cancelTask(
    taskId: string,
    actor: { actorType: 'foreman' | 'system'; actorId: string; message?: string } = {
      actorType: 'foreman',
      actorId: 'foreman',
    },
  ): Promise<Task> {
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
      actorType: actor.actorType,
      actorId: actor.actorId,
      kind: 'state_change',
      message: actor.message ?? 'Task cancelled by Foreman',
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
