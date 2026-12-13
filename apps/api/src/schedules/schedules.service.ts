import crypto from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import {
  CreateRecurringScheduleSchema,
  ListSchedulesQuerySchema,
  PlaybookVariableSchema,
  ScheduleTaskTemplateSchema,
  UpdateRecurringScheduleSchema,
  type CreateRecurringScheduleInput,
  type RecurringTaskSchedule,
  type ScheduleTaskTemplate,
  type ScheduleTaskTemplateInput,
  type ScheduleTriggerResult,
  type TaskStatus,
  type UpdateRecurringScheduleInput,
} from '@kobo/shared';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { assertProjectAccess, type KoboActor } from '../artisans/kobo-actor';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';
import { TaskModel, type TaskDocument } from '../tasks/task.schema';
import { BlueprintsService, resolveBlueprintVariables } from '../blueprints/blueprints.service';
import {
  FIRING_LOCK_STALE_MS,
  RecurringScheduleModel,
  type RecurringScheduleDocument,
} from './recurring-schedule.schema';
import { assertValidCronSchedule, computeNextCronDate } from './cron';
import type { ScheduleTrigger, ScheduleTriggerCounts } from './schedule-trigger';

/** Statuses that count as "previous run still active" for skipping. */
const ACTIVE_TASK_STATUSES: TaskStatus[] = ['pending', 'ready', 'in_progress', 'awaiting_review'];
/** Due schedules claimed per tick; the next tick continues the backlog. */
const MAX_DUE_SCHEDULES_PER_TICK = 100;
/**
 * Bound on Tasks created by schedule firings in one tick (M8): a
 * Blueprint firing creates up to 51 Tasks, so 100 due Blueprint
 * schedules must not become ~5,100 sequential creations inside one
 * tick. Remaining due schedules fire on later ticks (5s cadence).
 */
const MAX_TASK_CREATIONS_PER_TICK = 200;
/** Firing-lock heartbeat cadence; well under the stale threshold. */
const FIRING_HEARTBEAT_MS = 60_000;
/** Same per-Task budget cap as Blueprint nodes (L14). */
const MAX_SCHEDULE_TEMPLATE_BUDGET_USD = 1_000_000;
const SYSTEM_ACTOR: KoboActor = { actorType: 'system', actorId: 'scheduler' };

/**
 * Deterministic target/configuration failures (deleted or moved
 * Blueprint, variables that no longer validate, invalid stored
 * template/definition): retrying every cadence will never succeed,
 * so the schedule is disabled and the reason surfaced in lastError
 * for the Foreman to fix and re-enable (M4). Transient failures
 * (DB errors, lock loss) do not disable.
 */
function isDeterministicFiringFailure(err: unknown): boolean {
  if (err instanceof z.ZodError) return true;
  if (err instanceof HttpException) {
    const status = err.getStatus();
    return status === 400 || status === 404;
  }
  return false;
}

/**
 * Canonicalize a task template into the stored allowlist shape:
 * checklist ids/checked flags are dropped (a template can never create
 * a pre-checked checklist), list fields deduped, defaults materialized.
 */
export function normalizeScheduleTaskTemplate(
  template: ScheduleTaskTemplateInput,
): ScheduleTaskTemplate {
  const parsed = ScheduleTaskTemplateSchema.parse(template);
  if (
    parsed.budgetUsd !== null &&
    parsed.budgetUsd !== undefined &&
    parsed.budgetUsd > MAX_SCHEDULE_TEMPLATE_BUDGET_USD
  ) {
    throw new BadRequestException(
      `Schedule task template budgetUsd must be at most ${MAX_SCHEDULE_TEMPLATE_BUDGET_USD}`,
    );
  }
  return {
    title: parsed.title,
    description: parsed.description,
    priority: parsed.priority,
    tags: [...new Set(parsed.tags)],
    requiredCapabilities: [...new Set(parsed.requiredCapabilities)],
    preferredCapabilities: [...new Set(parsed.preferredCapabilities)],
    routingMode: parsed.routingMode,
    requireReview: parsed.requireReview,
    leaseDurationSeconds: parsed.leaseDurationSeconds,
    maxRetries: parsed.maxRetries,
    budgetUsd: parsed.budgetUsd ?? null,
    reviewChecklist: parsed.reviewChecklist.map((item) => ({
      label: item.label,
      required: item.required,
      ...(item.note !== undefined ? { note: item.note } : {}),
    })),
  };
}

const SCHEDULE_TEMPLATE_FIELDS = [
  'title',
  'description',
  'priority',
  'tags',
  'requiredCapabilities',
  'preferredCapabilities',
  'routingMode',
  'requireReview',
  'leaseDurationSeconds',
  'maxRetries',
  'budgetUsd',
  'reviewChecklist',
] as const;

/**
 * Re-normalize a stored template (L14): pick only allowlisted fields
 * first, so a legacy/tampered record with smuggled fields self-heals
 * on PATCH instead of persisting them or failing strict parsing.
 * Firing still strict-parses the stored shape and fails loudly.
 */
function renormalizeStoredTemplate(template: ScheduleTaskTemplate): ScheduleTaskTemplate {
  const picked: Record<string, unknown> = {};
  for (const field of SCHEDULE_TEMPLATE_FIELDS) {
    if (template[field] !== undefined) picked[field] = template[field];
  }
  return normalizeScheduleTaskTemplate(picked as ScheduleTaskTemplateInput);
}

function sanitizeStoredTemplate(
  template: ScheduleTaskTemplate | null | undefined,
): ScheduleTaskTemplate | null {
  if (!template) return null;
  try {
    return normalizeScheduleTaskTemplate(template);
  } catch {
    return null;
  }
}

export function toScheduleDto(doc: RecurringScheduleDocument): RecurringTaskSchedule {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId,
    name: doc.name,
    cronExpression: doc.cronExpression,
    timezone: doc.timezone ?? 'UTC',
    enabled: doc.enabled ?? true,
    targetKind: doc.targetKind,
    // Re-sanitize on read so a legacy/tampered stored template can
    // never leak smuggled fields through the DTO; an unparseable
    // stored template reads as null here and fails loudly at firing.
    taskTemplate: sanitizeStoredTemplate(doc.taskTemplate),
    blueprintId: doc.blueprintId ?? null,
    blueprintVariables: { ...(doc.blueprintVariables ?? {}) },
    skipIfPreviousActive: doc.skipIfPreviousActive ?? true,
    lastRunAt: doc.lastRunAt ? doc.lastRunAt.toISOString() : null,
    nextRunAt: doc.nextRunAt ? doc.nextRunAt.toISOString() : null,
    lastCreatedTaskId: doc.lastCreatedTaskId ?? null,
    lastCreatedTaskIds: [...(doc.lastCreatedTaskIds ?? [])],
    lastSkippedAt: doc.lastSkippedAt ? doc.lastSkippedAt.toISOString() : null,
    lastError: doc.lastError ?? null,
    runCount: doc.runCount ?? 0,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

@Injectable()
export class SchedulesService implements ScheduleTrigger {
  private readonly logger = new Logger(SchedulesService.name);
  /** M8: reentrancy guard so overlapping ticks cannot stack firings. */
  private tickInProgress = false;

  constructor(
    @InjectModel(RecurringScheduleModel.name)
    private readonly scheduleModel: Model<RecurringScheduleDocument>,
    @InjectModel(TaskModel.name)
    private readonly taskModel: Model<TaskDocument>,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
    @Inject(TasksService)
    private readonly tasksService: TasksService,
    @Inject(BlueprintsService)
    private readonly blueprintsService: BlueprintsService,
    @Inject(CLOCK_TOKEN)
    private readonly clock: Clock,
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async listSchedulesPage(
    projectIdOrSlug: string,
    rawQuery: unknown,
    actor?: KoboActor,
  ): Promise<{ items: RecurringTaskSchedule[]; total: number; hasMore: boolean }> {
    const parsed = ListSchedulesQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const projectId = await this.projectsService.resolveProjectId(projectIdOrSlug);
    assertProjectAccess(actor, projectId);
    const filter = { projectId: { $eq: String(projectId) } };
    const [docs, total] = await Promise.all([
      this.scheduleModel
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .skip(parsed.data.offset)
        .limit(parsed.data.limit)
        .exec(),
      this.scheduleModel.countDocuments(filter).exec(),
    ]);
    return {
      items: docs.map(toScheduleDto),
      total,
      hasMore: parsed.data.offset + docs.length < total,
    };
  }

  /**
   * Validate a blueprint target: the Blueprint must resolve (id or
   * slug, schedule Project preferred) and the provided variables must
   * satisfy its declarations now, not first at firing time. Returns
   * the canonical Blueprint id to store.
   */
  private async validateBlueprintTarget(
    blueprintIdOrSlug: string,
    blueprintVariables: Record<string, string>,
    projectId: string,
  ): Promise<string> {
    const blueprint = await this.blueprintsService.resolveBlueprintDocument(
      blueprintIdOrSlug,
      { actorType: 'foreman', actorId: 'foreman' },
      projectId,
    );
    // M4: a schedule fires as the system actor, so its Blueprint must
    // be global or belong to the schedule's own Project — otherwise
    // another Project's Blueprint content would land in this Project.
    if (blueprint.projectId !== null && blueprint.projectId !== projectId) {
      throw new BadRequestException({
        code: 'BLUEPRINT_PROJECT_MISMATCH',
        message: `Blueprint "${blueprint.slug}" belongs to another Project; a Recurring Schedule may only target a global Blueprint or one in its own Project`,
      });
    }
    const variablesParsed = z
      .array(PlaybookVariableSchema)
      .max(50)
      .safeParse(blueprint.variables ?? []);
    if (!variablesParsed.success) {
      throw new BadRequestException({
        code: 'BLUEPRINT_DEFINITION_INVALID',
        message: `Blueprint "${blueprint.slug}" has an invalid stored definition`,
      });
    }
    resolveBlueprintVariables(variablesParsed.data, blueprintVariables);
    return blueprint._id.toString();
  }

  async createSchedule(
    projectIdOrSlug: string,
    raw: CreateRecurringScheduleInput,
    actor?: KoboActor,
  ): Promise<RecurringTaskSchedule> {
    const parsed = CreateRecurringScheduleSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const projectId = await this.projectsService.resolveProjectId(projectIdOrSlug);
    assertProjectAccess(actor, projectId);
    assertValidCronSchedule(parsed.data.cronExpression, parsed.data.timezone);
    const now = this.clock.now();
    const blueprintId =
      parsed.data.targetKind === 'blueprint'
        ? await this.validateBlueprintTarget(
            parsed.data.blueprintId!,
            parsed.data.blueprintVariables,
            projectId,
          )
        : null;
    const created = await this.scheduleModel.create({
      projectId,
      name: parsed.data.name,
      cronExpression: parsed.data.cronExpression,
      timezone: parsed.data.timezone,
      enabled: parsed.data.enabled,
      targetKind: parsed.data.targetKind,
      taskTemplate:
        parsed.data.targetKind === 'task'
          ? normalizeScheduleTaskTemplate(parsed.data.taskTemplate!)
          : null,
      blueprintId,
      blueprintVariables:
        parsed.data.targetKind === 'blueprint' ? parsed.data.blueprintVariables : {},
      skipIfPreviousActive: parsed.data.skipIfPreviousActive,
      lastRunAt: null,
      nextRunAt: parsed.data.enabled
        ? computeNextCronDate(parsed.data.cronExpression, now, parsed.data.timezone)
        : null,
      lastCreatedTaskId: null,
      lastCreatedTaskIds: [],
      lastSkippedAt: null,
      lastError: null,
      runCount: 0,
      firingInProgressAt: null,
      firingToken: null,
      firingIntentToken: null,
      firingIntentAt: null,
      firingIntentManual: false,
      firingCreatedTaskIds: [],
    });
    return toScheduleDto(created);
  }

  async updateSchedule(
    id: string,
    raw: UpdateRecurringScheduleInput,
    actor?: KoboActor,
  ): Promise<RecurringTaskSchedule> {
    const parsed = UpdateRecurringScheduleSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const data = parsed.data;
    for (let attempt = 0; attempt < 2; attempt++) {
      const doc = await this.findByIdOrThrow(id);
      assertProjectAccess(actor, doc.projectId);
      const now = this.clock.now();
      const targetKind = data.targetKind ?? doc.targetKind;
      const kindChanged = data.targetKind !== undefined && data.targetKind !== doc.targetKind;
      const enabled = data.enabled ?? doc.enabled ?? true;

      // Merged target validation. Switching targetKind clears the
      // other kind's payload; setting the other kind's payload without
      // switching is a 400 rather than a silently ambiguous document.
      // L14: a stored template is re-normalized on every PATCH (not
      // written back raw), so legacy/tampered fields self-heal; an
      // unparseable stored template surfaces as a 400 unless this
      // PATCH disables the schedule or switches it to a Blueprint.
      let taskTemplate: ScheduleTaskTemplate | null;
      if (data.taskTemplate !== undefined) {
        taskTemplate = data.taskTemplate ? normalizeScheduleTaskTemplate(data.taskTemplate) : null;
      } else if (doc.taskTemplate && targetKind === 'task' && enabled) {
        try {
          taskTemplate = renormalizeStoredTemplate(doc.taskTemplate);
        } catch (err) {
          throw new BadRequestException({
            code: 'SCHEDULE_TEMPLATE_INVALID',
            message: `Stored task template is invalid and must be replaced: ${err instanceof Error ? err.message : String(err)}`,
          });
        }
      } else {
        taskTemplate = doc.taskTemplate ?? null;
      }
      let blueprintId: string | null =
        data.blueprintId !== undefined ? data.blueprintId : (doc.blueprintId ?? null);
      const blueprintVariables = data.blueprintVariables ?? doc.blueprintVariables ?? {};
      if (targetKind === 'task') {
        if (!kindChanged && data.blueprintId) {
          throw new BadRequestException(
            'blueprintId requires targetKind="blueprint"; set targetKind to switch targets',
          );
        }
        if (!taskTemplate) {
          throw new BadRequestException('Provide taskTemplate when targetKind="task"');
        }
        blueprintId = null;
      } else {
        if (!kindChanged && data.taskTemplate) {
          throw new BadRequestException(
            'taskTemplate requires targetKind="task"; set targetKind to switch targets',
          );
        }
        if (!blueprintId) {
          throw new BadRequestException('Provide blueprintId when targetKind="blueprint"');
        }
        taskTemplate = null;
        // M4: re-validate the merged Blueprint target on every PATCH
        // (not only when it changed), so a Blueprint moved/deleted or
        // whose variables changed since scheduling is caught here.
        // Disabling is always allowed, even with a broken target.
        if (enabled) {
          blueprintId = await this.validateBlueprintTarget(
            blueprintId,
            blueprintVariables,
            doc.projectId,
          );
        }
      }

      const cronExpression = data.cronExpression ?? doc.cronExpression;
      const timezone = data.timezone ?? doc.timezone ?? 'UTC';
      // M9: compare against stored values — PATCHing the same
      // cron/timezone (the edit form always sends them) must not
      // recompute nextRunAt and skip the imminent run.
      const cadenceChanged =
        (data.cronExpression !== undefined && data.cronExpression !== doc.cronExpression) ||
        (data.timezone !== undefined && data.timezone !== (doc.timezone ?? 'UTC')) ||
        (data.enabled !== undefined && data.enabled !== (doc.enabled ?? true));
      if (data.cronExpression !== undefined || data.timezone !== undefined) {
        assertValidCronSchedule(cronExpression, timezone);
      }

      const setFields: Record<string, unknown> = {
        targetKind,
        taskTemplate,
        blueprintId,
        blueprintVariables: targetKind === 'blueprint' ? blueprintVariables : {},
      };
      if (data.name !== undefined) setFields.name = data.name;
      if (data.cronExpression !== undefined) setFields.cronExpression = cronExpression;
      if (data.timezone !== undefined) setFields.timezone = timezone;
      if (data.enabled !== undefined) setFields.enabled = enabled;
      if (data.skipIfPreviousActive !== undefined) {
        setFields.skipIfPreviousActive = data.skipIfPreviousActive;
      }
      if (cadenceChanged) {
        // Disabled schedules have no next run; (re-)enabling or
        // changing cadence schedules from now, never a catch-up burst
        // for the disabled/missed period.
        setFields.nextRunAt = enabled ? computeNextCronDate(cronExpression, now, timezone) : null;
      } else if (enabled && !doc.nextRunAt) {
        // L2: repair an enabled schedule with no next run (legacy or
        // tampered document) on any PATCH instead of leaving it dead.
        setFields.nextRunAt = computeNextCronDate(cronExpression, now, timezone);
      }
      // M5: an edit (including disable) must not land mid-firing; the
      // conditioned write 409s while a fresh firing lock is held. A
      // stale lock (crashed firer, heartbeat stopped) does not block.
      const staleBefore = new Date(now.getTime() - FIRING_LOCK_STALE_MS);
      const updated = await this.scheduleModel.findOneAndUpdate(
        {
          _id: doc._id,
          updatedAt: doc.updatedAt,
          $or: [{ firingInProgressAt: null }, { firingInProgressAt: { $lt: staleBefore } }],
        },
        { $set: setFields },
        { returnDocument: 'after' },
      );
      if (updated) return toScheduleDto(updated);
      const current = await this.scheduleModel.findOne({ _id: doc._id }).exec();
      if (
        current?.firingInProgressAt &&
        current.firingInProgressAt.getTime() > staleBefore.getTime()
      ) {
        throw new ConflictException({
          code: 'SCHEDULE_FIRING_IN_PROGRESS',
          message: `Schedule "${id}" is firing; retry the update shortly`,
        });
      }
    }
    throw new ConflictException(`Schedule "${id}" changed concurrently; update not applied, retry`);
  }

  async deleteSchedule(id: string, actor?: KoboActor): Promise<{ deleted: true }> {
    const doc = await this.findByIdOrThrow(id);
    assertProjectAccess(actor, doc.projectId);
    // M5: deleting mid-firing is a 409, not a silent race that still
    // creates Tasks for a deleted schedule. A stale lock (crashed
    // firer) does not block deletion.
    const staleBefore = new Date(this.clock.now().getTime() - FIRING_LOCK_STALE_MS);
    const deleted = await this.scheduleModel.deleteOne({
      _id: doc._id,
      $or: [{ firingInProgressAt: null }, { firingInProgressAt: { $lt: staleBefore } }],
    });
    if (deleted.deletedCount === 0) {
      const current = await this.scheduleModel.findOne({ _id: doc._id }).exec();
      if (!current) throw new NotFoundException(`Schedule "${id}" not found`);
      throw new ConflictException({
        code: 'SCHEDULE_FIRING_IN_PROGRESS',
        message: `Schedule "${id}" is firing; retry the delete shortly`,
      });
    }
    return { deleted: true };
  }

  private async findByIdOrThrow(id: string): Promise<RecurringScheduleDocument> {
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Schedule "${String(id)}" not found`);
    }
    const doc = await this.scheduleModel.findOne({ _id: { $eq: new Types.ObjectId(id) } }).exec();
    if (!doc) {
      throw new NotFoundException(`Schedule "${id}" not found`);
    }
    return doc;
  }

  /**
   * Atomically claim one firing. Scheduled claims also condition on
   * the exact expected nextRunAt and advance it to the following run
   * (computed from now, collapsing missed runs into this one firing),
   * so two ticks/instances cannot both fire the same due slot. The
   * firing lock additionally excludes a manual trigger racing a tick.
   *
   * M6: the claim writes a firing intent (token/time/manual) before
   * any Task is created; created ids are appended to the intent as
   * creation proceeds. The pre-claim document is returned atomically
   * (`returnDocument: 'before'`) so a crashed predecessor's intent can
   * be reconciled exactly, and the claimed configuration is the one
   * stored at claim time, not a stale snapshot. A lock is reclaimable
   * only when stale (no heartbeat for FIRING_LOCK_STALE_MS).
   *
   * Delivery semantics are at-most-once per slot: a crash after the
   * claim but before any creation loses that slot (nextRunAt already
   * advanced; the empty intent is logged on reclaim, not replayed),
   * and a crash after creation is reconciled into lastCreated* on
   * the next claim instead of duplicating. The residual duplicate
   * window is a firer that keeps creating while its heartbeat cannot
   * reach MongoDB for >10 minutes and another firer reclaims.
   */
  private async claimFiring(
    doc: RecurringScheduleDocument,
    now: Date,
    scheduled?: { expectedNextRunAt: Date; followingRunAt: Date },
  ): Promise<{
    doc: RecurringScheduleDocument;
    token: string;
    previousIntent: {
      token: string | null;
      at: Date | null;
      createdTaskIds: string[];
    } | null;
  } | null> {
    const token = crypto.randomUUID();
    const staleBefore = new Date(now.getTime() - FIRING_LOCK_STALE_MS);
    const before = await this.scheduleModel.findOneAndUpdate(
      {
        _id: doc._id,
        $or: [{ firingInProgressAt: null }, { firingInProgressAt: { $lt: staleBefore } }],
        ...(scheduled ? { enabled: true, nextRunAt: scheduled.expectedNextRunAt } : {}),
      },
      {
        $set: {
          firingInProgressAt: now,
          firingToken: token,
          firingIntentToken: token,
          firingIntentAt: now,
          firingIntentManual: !scheduled,
          // firingCreatedTaskIds is deliberately not cleared here: it
          // still holds a crashed predecessor's created ids until
          // fireClaimed reconciles them, so a second crash in between
          // does not lose them.
          ...(scheduled ? { nextRunAt: scheduled.followingRunAt } : {}),
        },
      },
      { returnDocument: 'before' },
    );
    if (!before) return null;
    const claimed = await this.scheduleModel.findOne({ _id: doc._id, firingToken: token }).exec();
    if (!claimed) return null;
    const previousIntent =
      before.firingIntentToken || (before.firingCreatedTaskIds ?? []).length > 0
        ? {
            token: before.firingIntentToken ?? null,
            at: before.firingIntentAt ?? null,
            createdTaskIds: [...(before.firingCreatedTaskIds ?? [])],
          }
        : null;
    return { doc: claimed, token, previousIntent };
  }

  private async previousRunActive(doc: RecurringScheduleDocument): Promise<boolean> {
    const ids = (doc.lastCreatedTaskIds ?? [])
      .map((id) => (Types.ObjectId.isValid(id) ? new Types.ObjectId(id) : null))
      .filter((id): id is Types.ObjectId => id !== null);
    if (ids.length === 0) return false;
    const activeCount = await this.taskModel
      .countDocuments({
        _id: { $in: ids },
        archivedAt: null,
        status: { $in: ACTIVE_TASK_STATUSES },
      })
      .exec();
    return activeCount > 0;
  }

  /**
   * Fire a claimed schedule. Success: lastRunAt/runCount/lastCreated*
   * update and a minimized `schedule.triggered` event (no template or
   * variables — Project Artisans receive SSE for their Project, and
   * schedule configuration is Foreman-only). Skip: only lastSkippedAt
   * moves; runCount/lastRunAt describe actual creations. Failure:
   * lastError is recorded and the error rethrown for the caller to
   * count (tick) or surface (manual trigger); deterministic target
   * failures also disable the schedule (M4).
   *
   * M5/M6: bookkeeping is conditioned on the firing token; if it
   * loses (lock reclaimed after a >10-minute heartbeat outage, or
   * the document was removed out-of-band) no event is emitted and no
   * `triggered: true` is reported — the recorded intent ids are
   * reconciled by the next claim instead. The lock is heartbeated
   * while firing so a long Blueprint instantiation is not reclaimed.
   * Manual firings attribute created Tasks and the event to the
   * triggering actor (L4); scheduled firings use system/scheduler.
   */
  private async fireClaimed(
    claimed: RecurringScheduleDocument,
    token: string,
    now: Date,
    manual: boolean,
    previousIntent: { token: string | null; at: Date | null; createdTaskIds: string[] } | null,
    triggerActor?: KoboActor,
  ): Promise<ScheduleTriggerResult> {
    const release = {
      firingInProgressAt: null,
      firingToken: null,
      firingIntentToken: null,
      firingIntentAt: null,
      firingIntentManual: false,
      firingCreatedTaskIds: [] as string[],
    };
    const firingActor: KoboActor =
      manual && triggerActor?.actorType === 'foreman' ? triggerActor : SYSTEM_ACTOR;
    let lockLost = false;
    const heartbeat = setInterval(() => {
      void this.scheduleModel
        .findOneAndUpdate(
          { _id: claimed._id, firingToken: token },
          { $set: { firingInProgressAt: this.clock.now() } },
          { returnDocument: 'after' },
        )
        .then((updated) => {
          if (!updated) lockLost = true;
        })
        .catch(() => {
          // A failed heartbeat is retried next interval; only a
          // definitive token mismatch marks the lock lost.
        });
    }, FIRING_HEARTBEAT_MS);
    heartbeat.unref?.();
    const recordCreated = async (taskId: string): Promise<void> => {
      if (lockLost) {
        throw new ConflictException({
          code: 'SCHEDULE_FIRING_LOCK_LOST',
          message: `Schedule "${claimed._id.toString()}" firing lock was lost mid-firing`,
        });
      }
      const updated = await this.scheduleModel.findOneAndUpdate(
        { _id: claimed._id, firingToken: token },
        { $addToSet: { firingCreatedTaskIds: taskId } },
        { returnDocument: 'after' },
      );
      if (!updated) {
        lockLost = true;
        throw new ConflictException({
          code: 'SCHEDULE_FIRING_LOCK_LOST',
          message: `Schedule "${claimed._id.toString()}" firing lock was lost mid-firing`,
        });
      }
    };
    try {
      // M6 reconcile: a crashed predecessor that created Tasks but
      // never reached bookkeeping. Fold its ids into lastCreated*
      // (runCount/lastRunAt too) before the skip check, so
      // skipIfPreviousActive examines the crashed firing's Tasks.
      if (previousIntent && previousIntent.createdTaskIds.length > 0) {
        const reconciled = await this.scheduleModel.findOneAndUpdate(
          { _id: claimed._id, firingToken: token },
          {
            $set: {
              lastRunAt: previousIntent.at ?? now,
              lastCreatedTaskId: previousIntent.createdTaskIds[0],
              lastCreatedTaskIds: previousIntent.createdTaskIds,
              firingCreatedTaskIds: [],
            },
            ...(previousIntent.token ? { $inc: { runCount: 1 } } : {}),
          },
          { returnDocument: 'after' },
        );
        if (!reconciled) {
          throw new ConflictException({
            code: 'SCHEDULE_FIRING_LOCK_LOST',
            message: `Schedule "${claimed._id.toString()}" firing lock was lost before reconciliation`,
          });
        }
        claimed.lastCreatedTaskIds = [...previousIntent.createdTaskIds];
        this.logger.error(
          `Schedule ${claimed._id.toString()} reconciled ${previousIntent.createdTaskIds.length} Task(s) from a crashed firing`,
        );
      } else {
        if (previousIntent?.token) {
          // At-most-once residual: the predecessor claimed a slot and
          // crashed before creating anything; that slot is lost, not
          // replayed. Surface it in the log (see claimFiring).
          this.logger.error(
            `Schedule ${claimed._id.toString()} previous firing claimed at ${previousIntent.at?.toISOString() ?? 'unknown'} created no Tasks (crashed?); slot not replayed`,
          );
        }
        await this.scheduleModel.updateOne(
          { _id: claimed._id, firingToken: token },
          { $set: { firingCreatedTaskIds: [] } },
        );
      }

      if (claimed.skipIfPreviousActive && (await this.previousRunActive(claimed))) {
        const updated = await this.scheduleModel.findOneAndUpdate(
          { _id: claimed._id, firingToken: token },
          { $set: { lastSkippedAt: now, ...release } },
          { returnDocument: 'after' },
        );
        if (!updated) {
          throw new ConflictException({
            code: 'SCHEDULE_FIRING_LOCK_LOST',
            message: `Schedule "${claimed._id.toString()}" firing lock was lost before skip bookkeeping`,
          });
        }
        return {
          schedule: toScheduleDto(updated),
          triggered: false,
          skipped: true,
          reason: 'previous_active',
          createdTaskIds: [],
          parentTaskId: null,
        };
      }
      if (lockLost) {
        throw new ConflictException({
          code: 'SCHEDULE_FIRING_LOCK_LOST',
          message: `Schedule "${claimed._id.toString()}" firing lock was lost before creation`,
        });
      }

      let createdTaskIds: string[];
      let parentTaskId: string | null = null;
      if (claimed.targetKind === 'blueprint') {
        if (!claimed.blueprintId) throw new Error('Schedule has no blueprintId');
        const result = await this.blueprintsService.instantiateBlueprint(
          claimed.blueprintId,
          {
            projectId: claimed.projectId,
            variables: { ...(claimed.blueprintVariables ?? {}) },
          },
          firingActor,
          {
            // M4: re-checked on the resolved Blueprint document.
            requireBlueprintProjectId: claimed.projectId,
            // M6: record each created id in the firing intent.
            onTaskCreated: (task) => recordCreated(task.id),
          },
        );
        parentTaskId = result.parentTask?.id ?? null;
        createdTaskIds = [
          ...(result.parentTask ? [result.parentTask.id] : []),
          ...result.tasks.map((task) => task.id),
        ];
      } else {
        if (!claimed.taskTemplate) throw new Error('Schedule has no taskTemplate');
        // Re-validate/re-normalize the stored template at firing time:
        // only allowlisted fields ever reach createTask, attributed to
        // the scheduler (or the manual trigger actor), never a stored
        // actor/assignee.
        const template = normalizeScheduleTaskTemplate(claimed.taskTemplate);
        const task = await this.tasksService.createTask(
          {
            projectId: claimed.projectId,
            parentTaskId: null,
            title: template.title,
            description: template.description,
            priority: template.priority,
            tags: template.tags,
            requiredCapabilities: template.requiredCapabilities,
            preferredCapabilities: template.preferredCapabilities,
            routingMode: template.routingMode,
            blockedBy: [],
            requireReview: template.requireReview,
            leaseDurationSeconds: template.leaseDurationSeconds,
            maxRetries: template.maxRetries,
            budgetUsd: template.budgetUsd,
            reviewChecklist: template.reviewChecklist,
          },
          firingActor,
        );
        await recordCreated(task.id);
        createdTaskIds = [task.id];
      }

      const updated = await this.scheduleModel.findOneAndUpdate(
        { _id: claimed._id, firingToken: token },
        {
          $set: {
            lastRunAt: now,
            lastCreatedTaskId: createdTaskIds[0] ?? null,
            lastCreatedTaskIds: createdTaskIds,
            lastError: null,
            ...release,
          },
          $inc: { runCount: 1 },
        },
        { returnDocument: 'after' },
      );
      if (!updated) {
        // M5: never emit schedule.triggered or report triggered:true
        // for a schedule whose bookkeeping lost the lock (deleted
        // out-of-band or reclaimed). The intent ids stay recorded
        // for the next claim to reconcile.
        this.logger.error(
          `Schedule ${claimed._id.toString()} fired but its bookkeeping update lost the firing lock; created Task ids remain in the firing intent`,
        );
        throw new ConflictException({
          code: 'SCHEDULE_FIRING_LOCK_LOST',
          message: `Schedule "${claimed._id.toString()}" firing lock was lost after creation; created Tasks are recorded for reconciliation`,
        });
      }
      const schedule = toScheduleDto(updated);
      this.eventEmitter.emit('workshop.event', {
        type: 'schedule.triggered',
        projectId: claimed.projectId,
        payload: {
          scheduleId: schedule.id,
          scheduleName: schedule.name,
          projectId: claimed.projectId,
          createdTaskIds,
          parentTaskId,
          runCount: schedule.runCount,
          manual,
          actorId: manual ? (triggerActor?.actorId ?? firingActor.actorId) : firingActor.actorId,
        },
      });
      return { schedule, triggered: true, skipped: false, createdTaskIds, parentTaskId };
    } catch (err) {
      const disable = isDeterministicFiringFailure(err);
      await this.scheduleModel
        .findOneAndUpdate(
          { _id: claimed._id, firingToken: token },
          {
            $set: {
              lastError: (err instanceof Error ? err.message : String(err)).slice(0, 1000),
              ...(disable ? { enabled: false, nextRunAt: null } : {}),
              ...release,
            },
          },
          { returnDocument: 'after' },
        )
        .catch(() => null);
      if (disable) {
        this.logger.error(
          `Schedule ${claimed._id.toString()} disabled after deterministic firing failure: ${String(err)}`,
        );
      }
      throw err;
    } finally {
      clearInterval(heartbeat);
    }
  }

  /**
   * Manual "Run Now" (ForemanOnly route). Respects
   * skipIfPreviousActive (reported as skipped, nothing created) and
   * does not advance nextRunAt — the cron cadence is unchanged. It is
   * not idempotent: each call that wins the firing lock and is not
   * skipped creates Tasks, including on a disabled schedule (an
   * explicit Foreman action). A concurrent firing yields 409.
   */
  async triggerSchedule(id: string, actor?: KoboActor): Promise<ScheduleTriggerResult> {
    const doc = await this.findByIdOrThrow(id);
    assertProjectAccess(actor, doc.projectId);
    const now = this.clock.now();
    const claim = await this.claimFiring(doc, now);
    if (!claim) {
      throw new ConflictException({
        code: 'SCHEDULE_FIRING_IN_PROGRESS',
        message: `Schedule "${id}" is already firing`,
      });
    }
    return this.fireClaimed(claim.doc, claim.token, now, true, claim.previousIntent, actor);
  }

  /**
   * Fire every due schedule once. Missed runs collapse: the claim
   * advances nextRunAt to the first run after `now`, so downtime
   * produces one catch-up firing, never a burst.
   *
   * M8: the whole per-schedule body — next-run computation, claim,
   * disable-on-bad-cron, firing — is isolated in one try, so a
   * poisoned schedule cannot abort or starve the rest of the batch;
   * total Task creations per tick are bounded
   * (MAX_TASK_CREATIONS_PER_TICK, remaining due schedules fire on
   * later ticks); and a reentrancy guard prevents overlapping ticks
   * stacking firings. L2: enabled schedules with nextRunAt null
   * (legacy/tampered) are repaired to their next cron run instead of
   * staying silently dead. A stored expression that no longer parses
   * disables the schedule (with lastError) instead of erroring every
   * tick forever.
   */
  async triggerDueSchedules(now: Date = this.clock.now()): Promise<ScheduleTriggerCounts> {
    const counts: ScheduleTriggerCounts = { triggered: 0, skipped: 0, failed: 0 };
    if (this.tickInProgress) return counts;
    this.tickInProgress = true;
    try {
      // L2 repair pass.
      const stranded = await this.scheduleModel
        .find({ enabled: true, nextRunAt: null })
        .sort({ createdAt: 1, _id: 1 })
        .limit(MAX_DUE_SCHEDULES_PER_TICK)
        .exec();
      for (const doc of stranded) {
        try {
          const nextRunAt = computeNextCronDate(doc.cronExpression, now, doc.timezone ?? 'UTC');
          await this.scheduleModel.updateOne(
            { _id: doc._id, enabled: true, nextRunAt: null },
            { $set: { nextRunAt } },
          );
        } catch (err) {
          counts.failed++;
          await this.scheduleModel
            .updateOne(
              { _id: doc._id, enabled: true, nextRunAt: null },
              {
                $set: {
                  enabled: false,
                  lastError: (err instanceof Error ? err.message : String(err)).slice(0, 1000),
                },
              },
            )
            .catch(() => null);
          this.logger.error(
            `Schedule ${doc._id.toString()} ("${doc.name}") disabled: unparseable stored cron: ${String(err)}`,
          );
        }
      }

      const due = await this.scheduleModel
        .find({ enabled: true, nextRunAt: { $ne: null, $lte: now } })
        .sort({ nextRunAt: 1, createdAt: 1 })
        .limit(MAX_DUE_SCHEDULES_PER_TICK)
        .exec();
      let creationsThisTick = 0;
      for (const doc of due) {
        if (creationsThisTick >= MAX_TASK_CREATIONS_PER_TICK) break;
        try {
          const expectedNextRunAt = doc.nextRunAt!;
          let followingRunAt: Date;
          try {
            followingRunAt = computeNextCronDate(doc.cronExpression, now, doc.timezone ?? 'UTC');
          } catch (err) {
            await this.scheduleModel.findOneAndUpdate(
              { _id: doc._id, enabled: true, nextRunAt: expectedNextRunAt },
              {
                $set: {
                  enabled: false,
                  nextRunAt: null,
                  lastError: (err instanceof Error ? err.message : String(err)).slice(0, 1000),
                },
              },
            );
            counts.failed++;
            continue;
          }
          const claim = await this.claimFiring(doc, now, { expectedNextRunAt, followingRunAt });
          if (!claim) continue;
          const result = await this.fireClaimed(
            claim.doc,
            claim.token,
            now,
            false,
            claim.previousIntent,
          );
          creationsThisTick += result.createdTaskIds.length;
          if (result.skipped) counts.skipped++;
          else counts.triggered++;
        } catch (err) {
          counts.failed++;
          this.logger.error(
            `Schedule ${doc._id.toString()} ("${doc.name}") firing failed: ${String(err)}`,
          );
        }
      }
      return counts;
    } finally {
      this.tickInProgress = false;
    }
  }
}
