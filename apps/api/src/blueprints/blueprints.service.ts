import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import {
  BlueprintTaskNodeSchema,
  CreateBlueprintSchema,
  InstantiateBlueprintSchema,
  ListBlueprintsQuerySchema,
  PlaybookVariableSchema,
  UpdateBlueprintSchema,
  extractTemplateVariables,
  validateBlueprintDefinition,
  type BlueprintTaskNode,
  type CreateBlueprintInput,
  type InstantiateBlueprintResult,
  type PlaybookVariable,
  type Task,
  type TaskBlueprint,
  type UpdateBlueprintInput,
} from '@kobo/shared';
import { assertProjectAccess, isProjectRestricted, type KoboActor } from '../artisans/kobo-actor';
import { CLOCK_TOKEN, type Clock } from '../clock';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';
import { TaskBlueprintModel, type TaskBlueprintDocument } from './task-blueprint.schema';
import {
  FIRING_LOCK_STALE_MS,
  RecurringScheduleModel,
  type RecurringScheduleDocument,
} from '../schedules/recurring-schedule.schema';

/**
 * Sentinel schedule for Tasks being created by an instantiation
 * (M7): every node (and the wrapper) is created `pending` with this
 * far-future scheduledAt so nothing is claimable/completable while
 * the tree is still being built, then activation clears it once the
 * whole tree exists. If the process crashes mid-instantiation the
 * partial tree stays pending/unclaimable (visible, never silently
 * promoted) instead of half a workflow going live.
 */
const INSTANTIATION_HOLD_SCHEDULED_AT = '9999-12-31T00:00:00.000Z';
const INSTANTIATION_ACTOR: KoboActor = { actorType: 'system', actorId: 'blueprint-instantiate' };

/** Internal-only instantiation options (never set from HTTP/MCP). */
export interface InstantiateBlueprintInternalOptions {
  /**
   * Schedule firings only: the Blueprint must be global or belong to
   * this Project, checked on the resolved document so a Blueprint
   * moved to another Project after schedule creation cannot stamp
   * its content into the schedule's Project via the system actor.
   */
  requireBlueprintProjectId?: string;
  /**
   * Called after each Task is created (wrapper included) so a
   * schedule firing can record created ids incrementally for crash
   * reconciliation. Throwing aborts instantiation and compensates.
   */
  onTaskCreated?: (task: Task) => Promise<void>;
}

export function toBlueprintDto(doc: TaskBlueprintDocument): TaskBlueprint {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId ?? null,
    slug: doc.slug,
    name: doc.name,
    description: doc.description ?? '',
    variables: doc.variables ?? [],
    nodes: doc.nodes ?? [],
    createParentWrapper: doc.createParentWrapper ?? false,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

/** Dedupe list fields on write so stored Blueprints are canonical. */
function normalizeNodes(nodes: BlueprintTaskNode[]): BlueprintTaskNode[] {
  return nodes.map((node) => ({
    ...node,
    tags: [...new Set(node.tags)],
    requiredCapabilities: [...new Set(node.requiredCapabilities)],
    preferredCapabilities: [...new Set(node.preferredCapabilities)],
    dependsOnKeys: [...new Set(node.dependsOnKeys)],
  }));
}

/**
 * Resolve `{{variable}}` values against a Blueprint's declarations:
 * unknown provided keys and missing required variables (empty string
 * counts as missing) are 400s; defaults fill the rest. Shared by
 * instantiation and Recurring Schedule target validation so a schedule
 * cannot be stored with variables that would fail at firing time.
 */
export function resolveBlueprintVariables(
  variables: PlaybookVariable[],
  provided: Record<string, string>,
): Record<string, string> {
  const declared = new Map(variables.map((v) => [v.name, v]));
  const unknown = Object.keys(provided).filter((name) => !declared.has(name));
  if (unknown.length > 0) {
    throw new BadRequestException({
      code: 'UNKNOWN_BLUEPRINT_VARIABLES',
      message: `Unknown Blueprint variables: ${unknown.join(', ')}`,
      variables: unknown,
    });
  }
  // Null-prototype record: a variable literally named "__proto__"
  // must resolve as data, not mutate the object's prototype.
  const resolved: Record<string, string> = Object.create(null);
  const missing: string[] = [];
  for (const variable of variables) {
    const value = provided[variable.name];
    if (value !== undefined && value !== '') {
      resolved[variable.name] = value;
    } else if (variable.defaultValue !== undefined) {
      resolved[variable.name] = variable.defaultValue;
    } else if (variable.required) {
      missing.push(variable.name);
    } else {
      resolved[variable.name] = value ?? '';
    }
  }
  if (missing.length > 0) {
    throw new BadRequestException({
      code: 'MISSING_BLUEPRINT_VARIABLES',
      message: `Missing required Blueprint variables: ${missing.join(', ')}`,
      variables: missing,
    });
  }
  return resolved;
}

/**
 * Plain-text `{{var}}` interpolation. Values are inserted verbatim
 * (never re-scanned, so a value containing `{{x}}` stays literal) and
 * placeholders with no resolved value are left as-is — Blueprint
 * validation rejects undeclared placeholders at write time, so an
 * unresolved placeholder only occurs on legacy documents.
 */
export function interpolateBlueprintText(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match,
  );
}

/** Stable topological order (dependency-first, Blueprint order breaks ties). */
function topologicalNodeOrder(nodes: BlueprintTaskNode[]): BlueprintTaskNode[] {
  const byKey = new Map(nodes.map((node) => [node.key, node]));
  const indegree = new Map(nodes.map((node) => [node.key, node.dependsOnKeys.length]));
  const dependents = new Map<string, string[]>();
  for (const node of nodes) {
    for (const dep of node.dependsOnKeys) {
      const list = dependents.get(dep) ?? [];
      list.push(node.key);
      dependents.set(dep, list);
    }
  }
  const queue = nodes.filter((node) => node.dependsOnKeys.length === 0).map((node) => node.key);
  const ordered: BlueprintTaskNode[] = [];
  for (let head = 0; head < queue.length; head++) {
    const node = byKey.get(queue[head])!;
    ordered.push(node);
    for (const dependentKey of dependents.get(node.key) ?? []) {
      const remaining = (indegree.get(dependentKey) ?? 1) - 1;
      indegree.set(dependentKey, remaining);
      if (remaining === 0) queue.push(dependentKey);
    }
  }
  if (ordered.length !== nodes.length) {
    throw new BadRequestException({
      code: 'CYCLIC_DEPENDENCY',
      message: 'Blueprint nodes contain a dependency cycle',
    });
  }
  return ordered;
}

@Injectable()
export class BlueprintsService {
  private readonly logger = new Logger(BlueprintsService.name);

  constructor(
    @InjectModel(TaskBlueprintModel.name)
    private readonly blueprintModel: Model<TaskBlueprintDocument>,
    @InjectModel(RecurringScheduleModel.name)
    private readonly scheduleModel: Model<RecurringScheduleDocument>,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
    @Inject(TasksService)
    private readonly tasksService: TasksService,
    @Inject(CLOCK_TOKEN)
    private readonly clock: Clock,
  ) {}

  private slugConflict(slug: string, projectId: string | null): ConflictException {
    return new ConflictException({
      code: 'BLUEPRINT_SLUG_CONFLICT',
      message:
        projectId === null
          ? `A global Blueprint with slug "${slug}" already exists`
          : `A Blueprint with slug "${slug}" already exists in project "${projectId}"`,
      slug,
      projectId,
    });
  }

  /**
   * Slug uniqueness pre-check. The unique {projectId, slug} index is
   * the race backstop (11000 -> 409), but indexes are not auto-built
   * in every deployment, so the common case is checked explicitly.
   */
  private async assertSlugAvailable(
    slug: string,
    projectId: string | null,
    excludeId?: string,
  ): Promise<void> {
    const existing = await this.blueprintModel
      .findOne({ projectId: { $eq: projectId }, slug: { $eq: String(slug) } })
      .select('_id')
      .lean()
      .exec();
    if (existing && existing._id.toString() !== excludeId) {
      throw this.slugConflict(slug, projectId);
    }
  }

  /** Resolve an input projectId (id or slug); null/omitted stays global. */
  private async resolveScope(projectId: string | null | undefined): Promise<string | null> {
    if (projectId === null || projectId === undefined) return null;
    return this.projectsService.resolveProjectId(projectId);
  }

  /**
   * List Blueprints visible to the actor, bounded by limit/offset.
   * Mirrors Playbooks: with `projectId`, that Project's Blueprints plus
   * globals (Project access asserted); without, globals plus every
   * Project the actor may access.
   */
  async listBlueprintsPage(
    rawQuery: unknown,
    actor?: KoboActor,
  ): Promise<{ items: TaskBlueprint[]; total: number; hasMore: boolean }> {
    const parsed = ListBlueprintsQuerySchema.safeParse(rawQuery ?? {});
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const { limit, offset } = parsed.data;
    let filter: Record<string, unknown>;
    if (parsed.data.projectId !== undefined) {
      const projectId = await this.projectsService.resolveProjectId(parsed.data.projectId);
      assertProjectAccess(actor, projectId);
      filter = { $or: [{ projectId: { $eq: null } }, { projectId: { $eq: String(projectId) } }] };
    } else if (isProjectRestricted(actor)) {
      filter = {
        $or: [{ projectId: { $eq: null } }, { projectId: { $in: actor.allowedProjectIds } }],
      };
    } else {
      filter = {};
    }
    const [docs, total] = await Promise.all([
      this.blueprintModel
        .find(filter)
        .sort({ projectId: 1, slug: 1 })
        .skip(offset)
        .limit(limit)
        .exec(),
      this.blueprintModel.countDocuments(filter).exec(),
    ]);
    return { items: docs.map(toBlueprintDto), total, hasMore: offset + docs.length < total };
  }

  /**
   * Resolve by id or slug, mirroring Playbooks: an exact id match
   * wins; for slugs the preferred Project's Blueprint wins over a
   * global one, then a global, then a single accessible Project
   * Blueprint; several accessible matches are a 409 ambiguity.
   * Matches the actor cannot access yield 404, never 403, so a
   * restricted Artisan cannot learn a slug/id exists elsewhere.
   */
  async resolveBlueprintDocument(
    idOrSlug: string,
    actor: KoboActor | undefined,
    preferredProjectId: string | null,
  ): Promise<TaskBlueprintDocument> {
    if (typeof idOrSlug !== 'string' || !idOrSlug) {
      throw new NotFoundException(`Blueprint "${String(idOrSlug)}" not found`);
    }
    if (Types.ObjectId.isValid(idOrSlug)) {
      const byId = await this.blueprintModel
        .findOne({ _id: { $eq: new Types.ObjectId(idOrSlug) } })
        .exec();
      if (byId) {
        if (
          byId.projectId !== null &&
          isProjectRestricted(actor) &&
          !actor.allowedProjectIds.includes(byId.projectId)
        ) {
          throw new NotFoundException(`Blueprint "${idOrSlug}" not found`);
        }
        return byId;
      }
    }
    const matches = await this.blueprintModel
      .find({ slug: { $eq: String(idOrSlug) } })
      .sort({ projectId: 1 })
      .exec();
    if (matches.length === 0) {
      throw new NotFoundException(`Blueprint "${idOrSlug}" not found`);
    }
    const accessible = matches.filter(
      (m) =>
        m.projectId === null ||
        !isProjectRestricted(actor) ||
        actor.allowedProjectIds.includes(m.projectId),
    );
    if (accessible.length === 0) {
      throw new NotFoundException(`Blueprint "${idOrSlug}" not found`);
    }
    if (preferredProjectId) {
      const scoped = accessible.find((m) => m.projectId === preferredProjectId);
      if (scoped) return scoped;
    }
    const global = accessible.find((m) => m.projectId === null);
    if (global) return global;
    if (accessible.length === 1) return accessible[0];
    throw new ConflictException({
      code: 'BLUEPRINT_SLUG_AMBIGUOUS',
      message: `Blueprint slug "${idOrSlug}" exists in multiple projects; pass ?projectId= to disambiguate`,
      slug: idOrSlug,
      projectIds: accessible.map((m) => m.projectId),
    });
  }

  async getBlueprint(
    idOrSlug: string,
    rawQuery: unknown,
    actor?: KoboActor,
  ): Promise<TaskBlueprint> {
    const query = (rawQuery ?? {}) as Record<string, unknown>;
    const preferredProjectId =
      typeof query.projectId === 'string' && query.projectId
        ? await this.projectsService.resolveProjectId(query.projectId)
        : null;
    if (
      preferredProjectId &&
      isProjectRestricted(actor) &&
      !actor.allowedProjectIds.includes(preferredProjectId)
    ) {
      throw new NotFoundException(`Blueprint "${idOrSlug}" not found`);
    }
    const doc = await this.resolveBlueprintDocument(idOrSlug, actor, preferredProjectId);
    return toBlueprintDto(doc);
  }

  /**
   * L10: the wrapper description is interpolated at instantiation, so
   * its {{variables}} must be declared too (validateBlueprintDefinition
   * only sees node title/description).
   */
  private assertDescriptionVariablesDeclared(
    description: string,
    variables: PlaybookVariable[],
  ): void {
    const declared = new Set(variables.map((v) => v.name));
    const undeclared = extractTemplateVariables(description).filter((name) => !declared.has(name));
    if (undeclared.length > 0) {
      throw new BadRequestException(
        `Blueprint description uses undeclared variables: ${undeclared.join(', ')}`,
      );
    }
  }

  private async referencingSchedules(blueprintId: string): Promise<RecurringScheduleDocument[]> {
    return this.scheduleModel
      .find({ blueprintId: { $eq: blueprintId } })
      .select('projectId blueprintVariables firingInProgressAt')
      .exec();
  }

  /**
   * M4/M5: a Blueprint delete/move that would invalidate a schedule
   * which is firing right now is a 409 (retry after the firing); the
   * firing's snapshot must not be undermined mid-creation. A stale
   * lock (crashed firer, no heartbeat) does not block.
   */
  private assertNoFreshFiring(
    schedules: RecurringScheduleDocument[],
    invalidates: (schedule: RecurringScheduleDocument) => boolean,
    action: string,
  ): void {
    const staleBefore = this.clock.now().getTime() - FIRING_LOCK_STALE_MS;
    const firing = schedules.some(
      (schedule) =>
        invalidates(schedule) &&
        schedule.firingInProgressAt !== null &&
        schedule.firingInProgressAt !== undefined &&
        schedule.firingInProgressAt.getTime() > staleBefore,
    );
    if (firing) {
      throw new ConflictException({
        code: 'BLUEPRINT_SCHEDULE_FIRING',
        message: `Cannot ${action} this Blueprint while a Recurring Schedule referencing it is firing; retry shortly`,
      });
    }
  }

  /**
   * M4: disable (and surface via lastError) schedules a Blueprint
   * delete/move/variable edit has invalidated, instead of letting
   * them fire cross-Project content or fail every cadence forever.
   * The Foreman fixes the target/variables and re-enables.
   */
  private async disableInvalidatedSchedules(
    schedules: RecurringScheduleDocument[],
    reasonFor: (schedule: RecurringScheduleDocument) => string | null,
  ): Promise<void> {
    for (const schedule of schedules) {
      const reason = reasonFor(schedule);
      if (!reason) continue;
      await this.scheduleModel.updateOne(
        { _id: schedule._id },
        { $set: { enabled: false, nextRunAt: null, lastError: reason.slice(0, 1000) } },
      );
      this.logger.error(`Recurring Schedule ${schedule._id.toString()} disabled: ${reason}`);
    }
  }

  async createBlueprint(raw: CreateBlueprintInput): Promise<TaskBlueprint> {
    const parsed = CreateBlueprintSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    this.assertDescriptionVariablesDeclared(parsed.data.description, parsed.data.variables);
    const projectId = await this.resolveScope(parsed.data.projectId);
    await this.assertSlugAvailable(parsed.data.slug, projectId);
    try {
      const created = await this.blueprintModel.create({
        projectId,
        slug: parsed.data.slug,
        name: parsed.data.name,
        description: parsed.data.description,
        variables: parsed.data.variables,
        nodes: normalizeNodes(parsed.data.nodes),
        createParentWrapper: parsed.data.createParentWrapper,
      });
      return toBlueprintDto(created);
    } catch (err) {
      if (isDuplicateKeyError(err)) throw this.slugConflict(parsed.data.slug, projectId);
      throw err;
    }
  }

  async updateBlueprint(id: string, raw: UpdateBlueprintInput): Promise<TaskBlueprint> {
    const parsed = UpdateBlueprintSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const resolvedProjectId =
      parsed.data.projectId !== undefined
        ? await this.resolveScope(parsed.data.projectId)
        : undefined;
    // Conditioned $set of named fields; the merged definition is
    // validated on each attempt (cf. Playbooks update).
    for (let attempt = 0; attempt < 2; attempt++) {
      const doc = await this.findByIdOrThrow(id);
      const mergedNodes = normalizeNodes(parsed.data.nodes ?? doc.nodes ?? []);
      const mergedVariables = parsed.data.variables ?? doc.variables ?? [];
      const problem = validateBlueprintDefinition(mergedNodes, mergedVariables);
      if (problem) throw new BadRequestException(problem);
      this.assertDescriptionVariablesDeclared(
        parsed.data.description ?? doc.description ?? '',
        mergedVariables,
      );
      if (mergedNodes.length === 0) {
        throw new BadRequestException('Blueprint must contain at least one node');
      }
      const setFields: Record<string, unknown> = {};
      if (resolvedProjectId !== undefined) setFields.projectId = resolvedProjectId;
      if (parsed.data.slug !== undefined) setFields.slug = parsed.data.slug;
      if (parsed.data.name !== undefined) setFields.name = parsed.data.name;
      if (parsed.data.description !== undefined) setFields.description = parsed.data.description;
      if (parsed.data.variables !== undefined) setFields.variables = parsed.data.variables;
      if (parsed.data.nodes !== undefined) setFields.nodes = mergedNodes;
      if (parsed.data.createParentWrapper !== undefined) {
        setFields.createParentWrapper = parsed.data.createParentWrapper;
      }
      if (Object.keys(setFields).length === 0) return toBlueprintDto(doc);
      if (parsed.data.slug !== undefined || resolvedProjectId !== undefined) {
        await this.assertSlugAvailable(
          parsed.data.slug ?? doc.slug,
          resolvedProjectId !== undefined ? resolvedProjectId : (doc.projectId ?? null),
          doc._id.toString(),
        );
      }
      // M4: moving the Blueprint out of a referencing schedule's
      // Project invalidates that schedule (global/same-Project only).
      const nextProjectId =
        resolvedProjectId !== undefined ? resolvedProjectId : (doc.projectId ?? null);
      const invalidatesSchedule = (schedule: RecurringScheduleDocument) =>
        nextProjectId !== null && schedule.projectId !== nextProjectId;
      let referencing: RecurringScheduleDocument[] = [];
      if (resolvedProjectId !== undefined || parsed.data.variables !== undefined) {
        referencing = await this.referencingSchedules(doc._id.toString());
        if (resolvedProjectId !== undefined) {
          this.assertNoFreshFiring(referencing, invalidatesSchedule, 'move');
        }
      }
      try {
        const updated = await this.blueprintModel.findOneAndUpdate(
          { _id: doc._id, updatedAt: doc.updatedAt },
          { $set: setFields },
          { returnDocument: 'after' },
        );
        if (updated) {
          if (referencing.length > 0) {
            await this.disableInvalidatedSchedules(referencing, (schedule) => {
              if (invalidatesSchedule(schedule)) {
                return `Blueprint "${doc.slug}" moved to another Project; schedule disabled (a schedule Blueprint must be global or in the schedule's Project)`;
              }
              if (parsed.data.variables !== undefined) {
                try {
                  resolveBlueprintVariables(mergedVariables, schedule.blueprintVariables ?? {});
                } catch (err) {
                  return `Blueprint "${doc.slug}" variables changed and this schedule's variables no longer validate: ${err instanceof Error ? err.message : String(err)}; schedule disabled`;
                }
              }
              return null;
            });
          }
          return toBlueprintDto(updated);
        }
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          throw this.slugConflict(
            parsed.data.slug ?? doc.slug,
            resolvedProjectId !== undefined ? resolvedProjectId : (doc.projectId ?? null),
          );
        }
        throw err;
      }
    }
    throw new ConflictException(
      `Blueprint "${id}" changed concurrently; update not applied, retry`,
    );
  }

  async deleteBlueprint(id: string): Promise<{ deleted: true }> {
    const doc = await this.findByIdOrThrow(id);
    const referencing = await this.referencingSchedules(doc._id.toString());
    this.assertNoFreshFiring(referencing, () => true, 'delete');
    await doc.deleteOne();
    // M4: referencing schedules are disabled + surfaced, never left
    // firing at a missing Blueprint every cadence.
    await this.disableInvalidatedSchedules(
      referencing,
      () => `Blueprint "${doc.slug}" was deleted; schedule disabled`,
    );
    return { deleted: true };
  }

  private async findByIdOrThrow(id: string): Promise<TaskBlueprintDocument> {
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Blueprint "${String(id)}" not found`);
    }
    const doc = await this.blueprintModel.findOne({ _id: { $eq: new Types.ObjectId(id) } }).exec();
    if (!doc) {
      throw new NotFoundException(`Blueprint "${id}" not found`);
    }
    return doc;
  }

  /**
   * Instantiate a Blueprint into the target Project as the calling
   * actor (an Artisan creator is attributed as itself; schedule
   * firings pass the system actor). Everything decidable is validated
   * before the first Task is created — variables, interpolated
   * title/description lengths, parent Task, auto-approve tags, and the
   * stored definition itself (legacy documents). Tasks are created
   * held `pending` (sentinel scheduledAt, M7) and only activated once
   * the whole tree exists, so nothing is claimable mid-instantiation;
   * the wrapper is additionally blockedBy the leaf nodes, so it
   * cannot be claimed/completed before its children finish. If
   * creation still fails partway, already-created Tasks are
   * compensated best-effort (cancelled, then archived — but never a
   * Task that has already started) and the error reports their ids.
   */
  async instantiateBlueprint(
    idOrSlug: string,
    raw: unknown,
    actor: KoboActor = { actorType: 'foreman', actorId: 'foreman' },
    internal: InstantiateBlueprintInternalOptions = {},
  ): Promise<InstantiateBlueprintResult> {
    const parsed = InstantiateBlueprintSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const targetProjectId = await this.projectsService.resolveProjectId(parsed.data.projectId);
    assertProjectAccess(actor, targetProjectId);
    const doc = await this.resolveBlueprintDocument(idOrSlug, actor, targetProjectId);
    // resolveBlueprintDocument already 404s an inaccessible scoped
    // Blueprint; assert explicitly so the both-Projects rule is local.
    if (doc.projectId !== null) assertProjectAccess(actor, doc.projectId);
    // M4 (schedule firings): the system actor passes assertProjectAccess
    // unconditionally, so a schedule target must be re-checked here, on
    // the resolved document: global or the schedule's own Project only.
    if (
      internal.requireBlueprintProjectId !== undefined &&
      doc.projectId !== null &&
      doc.projectId !== internal.requireBlueprintProjectId
    ) {
      throw new BadRequestException({
        code: 'BLUEPRINT_PROJECT_MISMATCH',
        message: `Blueprint "${doc.slug}" belongs to another Project; a Recurring Schedule may only target a global Blueprint or one in its own Project`,
      });
    }

    const nodesParsed = z
      .array(BlueprintTaskNodeSchema)
      .min(1)
      .max(50)
      .safeParse(doc.nodes ?? []);
    const variablesParsed = z
      .array(PlaybookVariableSchema)
      .max(50)
      .safeParse(doc.variables ?? []);
    if (!nodesParsed.success || !variablesParsed.success) {
      throw new BadRequestException({
        code: 'BLUEPRINT_DEFINITION_INVALID',
        message: `Blueprint "${doc.slug}" has an invalid stored definition`,
      });
    }
    const nodes = normalizeNodes(nodesParsed.data);
    const problem = validateBlueprintDefinition(nodes, variablesParsed.data);
    if (problem) {
      throw new BadRequestException({ code: 'BLUEPRINT_DEFINITION_INVALID', message: problem });
    }
    try {
      this.assertDescriptionVariablesDeclared(doc.description ?? '', variablesParsed.data);
    } catch (err) {
      throw new BadRequestException({
        code: 'BLUEPRINT_DEFINITION_INVALID',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    const values = resolveBlueprintVariables(variablesParsed.data, parsed.data.variables);
    const prefix = parsed.data.titlePrefix?.trim() ? `${parsed.data.titlePrefix.trim()} ` : '';
    const ordered = topologicalNodeOrder(nodes);
    const prepared = ordered.map((node) => ({
      node,
      title: `${prefix}${interpolateBlueprintText(node.title, values)}`,
      description: interpolateBlueprintText(node.description, values),
    }));
    for (const { node, title, description } of prepared) {
      if (title.length < 1 || title.length > 200) {
        throw new BadRequestException({
          code: 'BLUEPRINT_TITLE_TOO_LONG',
          message: `Interpolated title for Blueprint node "${node.key}" must be 1-200 characters (got ${title.length})`,
          nodeKey: node.key,
        });
      }
      if (description.length > 10000) {
        throw new BadRequestException({
          code: 'BLUEPRINT_DESCRIPTION_TOO_LONG',
          message: `Interpolated description for Blueprint node "${node.key}" exceeds 10000 characters`,
          nodeKey: node.key,
        });
      }
    }
    const wrapperTitle = `${prefix}${doc.name}`;
    const wrapperDescription = interpolateBlueprintText(doc.description ?? '', values);
    if (doc.createParentWrapper && wrapperTitle.length > 200) {
      throw new BadRequestException({
        code: 'BLUEPRINT_TITLE_TOO_LONG',
        message: `Parent wrapper title must be at most 200 characters (got ${wrapperTitle.length})`,
      });
    }
    if (doc.createParentWrapper && wrapperDescription.length > 10000) {
      throw new BadRequestException({
        code: 'BLUEPRINT_DESCRIPTION_TOO_LONG',
        message: 'Interpolated parent wrapper description exceeds 10000 characters',
      });
    }
    try {
      await this.tasksService.assertParentTaskValid(parsed.data.parentTaskId, targetProjectId);
    } catch (err) {
      // M10: for an Artisan, collapse not-found / cross-Project /
      // archived parent errors into one generic message so instantiate
      // is not an existence oracle for Tasks it cannot read. Foreman
      // and system callers keep the specific error.
      if (actor.actorType === 'artisan' && parsed.data.parentTaskId) {
        throw new BadRequestException({
          code: 'PARENT_TASK_UNAVAILABLE',
          message: 'Parent task is not available in the target Project',
        });
      }
      throw err;
    }
    await this.tasksService.assertNoAutoApproveTags(
      targetProjectId,
      prepared.flatMap(({ node }) => node.tags),
      actor,
    );

    const created: Task[] = [];
    let parentTask: Task | null = null;
    try {
      if (doc.createParentWrapper) {
        parentTask = await this.tasksService.createTask(
          {
            projectId: targetProjectId,
            parentTaskId: parsed.data.parentTaskId ?? null,
            title: wrapperTitle,
            description: wrapperDescription,
            priority: Math.max(...nodes.map((node) => node.priority)) as Task['priority'],
            tags: [],
            requiredCapabilities: [],
            preferredCapabilities: [],
            routingMode: 'strict',
            blockedBy: [],
            scheduledAt: INSTANTIATION_HOLD_SCHEDULED_AT,
            requireReview: false,
            reviewChecklist: [],
          },
          actor,
        );
        created.push(parentTask);
        await internal.onTaskCreated?.(parentTask);
      }
      const idByKey = new Map<string, string>();
      const tasks: Task[] = [];
      for (const { node, title, description } of prepared) {
        const task = await this.tasksService.createTask(
          {
            projectId: targetProjectId,
            parentTaskId: parentTask?.id ?? parsed.data.parentTaskId ?? null,
            title,
            description,
            priority: node.priority,
            tags: node.tags,
            requiredCapabilities: node.requiredCapabilities,
            preferredCapabilities: node.preferredCapabilities,
            routingMode: node.routingMode,
            blockedBy: node.dependsOnKeys.map((key) => idByKey.get(key)!),
            scheduledAt: INSTANTIATION_HOLD_SCHEDULED_AT,
            requireReview: node.requireReview,
            budgetUsd: node.budgetUsd,
            reviewChecklist: node.reviewChecklist.map((item) => ({
              label: item.label,
              required: item.required,
            })),
          },
          actor,
        );
        idByKey.set(node.key, task.id);
        tasks.push(task);
        created.push(task);
        await internal.onTaskCreated?.(task);
      }
      // Activation (M7): the whole tree now exists. Gate the wrapper
      // on the leaf nodes first, then clear the hold dependents-first
      // (reverse topological) so a root only becomes ready after every
      // other node is in place; non-roots stay pending on their
      // blockedBy until their dependencies complete.
      if (parentTask) {
        const dependedOn = new Set(nodes.flatMap((node) => node.dependsOnKeys));
        const leafIds = nodes
          .filter((node) => !dependedOn.has(node.key))
          .map((node) => idByKey.get(node.key)!);
        parentTask = await this.tasksService.updateTask(
          parentTask.id,
          { blockedBy: leafIds, scheduledAt: null },
          INSTANTIATION_ACTOR,
        );
      }
      const activatedById = new Map<string, Task>();
      for (const task of [...tasks].reverse()) {
        activatedById.set(
          task.id,
          await this.tasksService.updateTask(task.id, { scheduledAt: null }, INSTANTIATION_ACTOR),
        );
      }
      return { parentTask, tasks: tasks.map((task) => activatedById.get(task.id) ?? task) };
    } catch (err) {
      const { compensatedTaskIds, compensationFailedTaskIds } =
        await this.compensateCreatedTasks(created);
      const createdTaskIds = created.map((task) => task.id);
      this.logger.error(
        `Blueprint "${doc.slug}" instantiation failed after creating ${createdTaskIds.length} task(s); ` +
          `compensated ${compensatedTaskIds.length}, failed ${compensationFailedTaskIds.length}: ${String(err)}`,
      );
      const detail = {
        code: 'BLUEPRINT_INSTANTIATE_FAILED',
        message: `Blueprint instantiation failed partway; created Tasks were compensated best-effort`,
        createdTaskIds,
        compensatedTaskIds,
        compensationFailedTaskIds,
      };
      if (err instanceof HttpException) {
        const body = err.getResponse();
        throw new HttpException(
          {
            ...(typeof body === 'object' && body !== null ? body : { message: String(body) }),
            ...detail,
            cause: typeof body === 'object' && body !== null ? body : String(body),
          },
          err.getStatus(),
        );
      }
      throw new InternalServerErrorException(detail);
    }
  }

  /**
   * Best-effort rollback of a partial instantiation: cancel created
   * Tasks in reverse creation order (children before the wrapper),
   * then archive the wrapper (cascading) or each node Task. A Task
   * that already started/finished is left untouched and reported,
   * never cancelled under its assignee or silently left.
   */
  private async compensateCreatedTasks(
    created: Task[],
  ): Promise<{ compensatedTaskIds: string[]; compensationFailedTaskIds: string[] }> {
    const compensatedTaskIds: string[] = [];
    const compensationFailedTaskIds: string[] = [];
    for (const task of [...created].reverse()) {
      try {
        // M7: never cancel work that already started (or finished) in
        // the instantiation window; report it instead. Held Tasks are
        // pending, so this only bites if activation partially ran.
        const current = await this.tasksService.getTask(task.id, undefined, INSTANTIATION_ACTOR);
        if (current.status !== 'pending' && current.status !== 'ready') {
          compensationFailedTaskIds.push(task.id);
          this.logger.error(
            `Compensation left task ${task.id} in status "${current.status}" (already started/finished)`,
          );
          continue;
        }
        await this.tasksService.cancelTask(task.id, {
          actorType: 'system',
          actorId: 'blueprint-instantiate',
          message: 'Task cancelled: Blueprint instantiation rolled back',
        });
        compensatedTaskIds.push(task.id);
      } catch (err) {
        compensationFailedTaskIds.push(task.id);
        this.logger.error(`Compensation cancel failed for task ${task.id}: ${String(err)}`);
      }
    }
    const createdIds = new Set(created.map((task) => task.id));
    const roots = created.filter(
      (task) => !task.parentTaskId || !createdIds.has(task.parentTaskId),
    );
    for (const root of roots) {
      if (!compensatedTaskIds.includes(root.id)) continue;
      try {
        await this.tasksService.archiveTask(root.id);
      } catch (err) {
        this.logger.error(`Compensation archive failed for task ${root.id}: ${String(err)}`);
      }
    }
    return { compensatedTaskIds, compensationFailedTaskIds };
  }
}
