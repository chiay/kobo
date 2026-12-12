import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import {
  CreatePlaybookSchema,
  ListPlaybooksQuerySchema,
  UpdatePlaybookSchema,
  type CreatePlaybookInput,
  type ProjectPlaybook,
  validatePlaybookVariables,
  type UpdatePlaybookInput,
} from '@kobo/shared';
import { assertProjectAccess, isProjectRestricted, type KoboActor } from '../artisans/kobo-actor';
import { ProjectsService } from '../projects/projects.service';
import { PlaybookModel, type PlaybookDocument } from './playbook.schema';

export function toPlaybookDto(doc: PlaybookDocument): ProjectPlaybook {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId ?? null,
    slug: doc.slug,
    title: doc.title,
    description: doc.description ?? '',
    template: doc.template,
    variables: doc.variables ?? [],
    tags: doc.tags ?? [],
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000;
}

@Injectable()
export class PlaybooksService {
  constructor(
    @InjectModel(PlaybookModel.name)
    private readonly playbookModel: Model<PlaybookDocument>,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
  ) {}

  private slugConflict(slug: string, projectId: string | null): ConflictException {
    return new ConflictException({
      code: 'PLAYBOOK_SLUG_CONFLICT',
      message:
        projectId === null
          ? `A global Playbook with slug "${slug}" already exists`
          : `A Playbook with slug "${slug}" already exists in project "${projectId}"`,
      slug,
      projectId,
    });
  }

  /** Resolve an input projectId (id or slug); null/omitted stays global. */
  private async resolveScope(projectId: string | null | undefined): Promise<string | null> {
    if (projectId === null || projectId === undefined) return null;
    return this.projectsService.resolveProjectId(projectId);
  }

  /**
   * List Playbooks visible to the actor, bounded by limit/offset.
   * With `projectId`: that Project's Playbooks plus globals (access to
   * the Project is asserted). Without: globals plus every Project the
   * actor may access — a restricted Artisan never enumerates other
   * Projects' Playbooks.
   */
  async listPlaybooks(rawQuery: unknown, actor?: KoboActor): Promise<ProjectPlaybook[]> {
    return (await this.listPlaybooksPage(rawQuery, actor)).items;
  }

  /** Bounded list plus total/hasMore so truncation is never silent (M7). */
  async listPlaybooksPage(
    rawQuery: unknown,
    actor?: KoboActor,
  ): Promise<{ items: ProjectPlaybook[]; total: number; hasMore: boolean }> {
    const parsed = ListPlaybooksQuerySchema.safeParse(rawQuery ?? {});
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
    if (parsed.data.tag !== undefined) filter.tags = { $eq: String(parsed.data.tag) };
    if (parsed.data.slug !== undefined) filter.slug = { $eq: String(parsed.data.slug) };
    const [docs, total] = await Promise.all([
      this.playbookModel
        .find(filter)
        .sort({ projectId: 1, slug: 1 })
        .skip(offset)
        .limit(limit)
        .exec(),
      this.playbookModel.countDocuments(filter).exec(),
    ]);
    return { items: docs.map(toPlaybookDto), total, hasMore: offset + docs.length < total };
  }

  /**
   * Fetch by id or slug. An exact id match wins. For slugs: pass
   * `?projectId=` to prefer that Project's Playbook over a global one
   * with the same slug; without it, a global Playbook wins, a single
   * accessible Project Playbook is returned, and several accessible
   * Project Playbooks with the slug are a 409 ambiguity (never an
   * arbitrary pick). Matches the actor cannot access yield 404, not
   * 403: a restricted Artisan must not learn that a slug/id exists in
   * a foreign Project, nor which Project holds it (M6).
   */
  async getPlaybook(
    idOrSlug: string,
    rawQuery: unknown,
    actor?: KoboActor,
  ): Promise<ProjectPlaybook> {
    if (typeof idOrSlug !== 'string' || !idOrSlug) {
      throw new NotFoundException(`Playbook "${String(idOrSlug)}" not found`);
    }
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
      throw new NotFoundException(`Playbook "${idOrSlug}" not found`);
    }

    if (Types.ObjectId.isValid(idOrSlug)) {
      const byId = await this.playbookModel
        .findOne({ _id: { $eq: new Types.ObjectId(idOrSlug) } })
        .exec();
      if (byId) {
        if (
          byId.projectId !== null &&
          isProjectRestricted(actor) &&
          !actor.allowedProjectIds.includes(byId.projectId)
        ) {
          throw new NotFoundException(`Playbook "${idOrSlug}" not found`);
        }
        return toPlaybookDto(byId);
      }
    }

    const matches = await this.playbookModel
      .find({ slug: { $eq: String(idOrSlug) } })
      .sort({ projectId: 1 })
      .exec();
    if (matches.length === 0) {
      throw new NotFoundException(`Playbook "${idOrSlug}" not found`);
    }
    const accessible = matches.filter(
      (m) =>
        m.projectId === null ||
        !isProjectRestricted(actor) ||
        actor.allowedProjectIds.includes(m.projectId),
    );
    if (accessible.length === 0) {
      // Exists, but only in Projects this Artisan cannot access: 404,
      // indistinguishable from a slug that does not exist at all.
      throw new NotFoundException(`Playbook "${idOrSlug}" not found`);
    }
    if (preferredProjectId) {
      const scoped = accessible.find((m) => m.projectId === preferredProjectId);
      if (scoped) return toPlaybookDto(scoped);
    }
    const global = accessible.find((m) => m.projectId === null);
    if (global) return toPlaybookDto(global);
    if (accessible.length === 1) return toPlaybookDto(accessible[0]);
    throw new ConflictException({
      code: 'PLAYBOOK_SLUG_AMBIGUOUS',
      message: `Playbook slug "${idOrSlug}" exists in multiple projects; pass ?projectId= to disambiguate`,
      slug: idOrSlug,
      projectIds: accessible.map((m) => m.projectId),
    });
  }

  async createPlaybook(raw: CreatePlaybookInput): Promise<ProjectPlaybook> {
    const parsed = CreatePlaybookSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const projectId = await this.resolveScope(parsed.data.projectId);
    try {
      const created = await this.playbookModel.create({
        projectId,
        slug: parsed.data.slug,
        title: parsed.data.title,
        description: parsed.data.description,
        template: parsed.data.template,
        variables: parsed.data.variables,
        tags: parsed.data.tags,
      });
      return toPlaybookDto(created);
    } catch (err) {
      if (isDuplicateKeyError(err)) throw this.slugConflict(parsed.data.slug, projectId);
      throw err;
    }
  }

  async updatePlaybook(id: string, raw: UpdatePlaybookInput): Promise<ProjectPlaybook> {
    const parsed = UpdatePlaybookSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const resolvedProjectId =
      parsed.data.projectId !== undefined
        ? await this.resolveScope(parsed.data.projectId)
        : undefined;
    // M9: conditioned $set of named fields; template/variables are
    // validated against the merged document on each attempt.
    for (let attempt = 0; attempt < 2; attempt++) {
      const doc = await this.findByIdOrThrow(id);
      const mergedTemplate = parsed.data.template ?? doc.template;
      const mergedVariables = parsed.data.variables ?? doc.variables ?? [];
      const problem = validatePlaybookVariables(mergedTemplate, mergedVariables);
      if (problem) throw new BadRequestException(problem);
      const setFields: Record<string, unknown> = {};
      if (resolvedProjectId !== undefined) setFields.projectId = resolvedProjectId;
      if (parsed.data.slug !== undefined) setFields.slug = parsed.data.slug;
      if (parsed.data.title !== undefined) setFields.title = parsed.data.title;
      if (parsed.data.description !== undefined) setFields.description = parsed.data.description;
      if (parsed.data.template !== undefined) setFields.template = parsed.data.template;
      if (parsed.data.variables !== undefined) setFields.variables = parsed.data.variables;
      if (parsed.data.tags !== undefined) setFields.tags = parsed.data.tags;
      if (Object.keys(setFields).length === 0) return toPlaybookDto(doc);
      try {
        const updated = await this.playbookModel.findOneAndUpdate(
          { _id: doc._id, updatedAt: doc.updatedAt },
          { $set: setFields },
          { returnDocument: 'after' },
        );
        if (updated) return toPlaybookDto(updated);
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
    throw new ConflictException(`Playbook "${id}" changed concurrently; update not applied, retry`);
  }

  async deletePlaybook(id: string): Promise<{ deleted: true }> {
    const doc = await this.findByIdOrThrow(id);
    await doc.deleteOne();
    return { deleted: true };
  }

  private async findByIdOrThrow(id: string): Promise<PlaybookDocument> {
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
      throw new NotFoundException(`Playbook "${String(id)}" not found`);
    }
    const doc = await this.playbookModel.findOne({ _id: { $eq: new Types.ObjectId(id) } }).exec();
    if (!doc) {
      throw new NotFoundException(`Playbook "${id}" not found`);
    }
    return doc;
  }
}
