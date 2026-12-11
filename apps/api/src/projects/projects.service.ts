import crypto from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Types, type Model } from 'mongoose';
import { z } from 'zod';
import type {
  Project,
  CreateProjectInput,
  UpdateProjectInput,
  WebhookSubscription,
  WebhookSubscriptionInput,
} from '@kobo/shared';
import {
  createDefaultReviewPolicy,
  CreateProjectSchema,
  UpdateProjectSchema,
  WebhookSubscriptionInputSchema,
} from '@kobo/shared';
import { ProjectModel, type ProjectDocument } from './project.schema';

export function toProjectDto(doc: ProjectDocument): Project {
  return {
    id: doc._id.toString(),
    slug: doc.slug,
    name: doc.name,
    description: doc.description ?? '',
    webhooks: doc.webhooks ?? [],
    reviewPolicy: { ...createDefaultReviewPolicy(), ...(doc.reviewPolicy ?? {}) },
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

@Injectable()
export class ProjectsService implements OnModuleInit {
  private defaultProjectId: string | null = null;

  constructor(
    @InjectModel(ProjectModel.name)
    private readonly projectModel: Model<ProjectDocument>,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureDefaultProject();
  }

  async ensureDefaultProject(): Promise<Project> {
    const doc = await this.projectModel.findOneAndUpdate(
      { slug: 'default' },
      {
        $setOnInsert: {
          slug: 'default',
          name: 'Default Workshop',
          description: 'Built-in Kobo task workshop pool',
          webhooks: [],
          reviewPolicy: createDefaultReviewPolicy(),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    if (!doc) {
      throw new Error('Failed to seed default project');
    }
    this.defaultProjectId = doc._id.toString();
    return toProjectDto(doc);
  }

  async getDefaultProjectId(): Promise<string> {
    if (this.defaultProjectId) return this.defaultProjectId;
    const proj = await this.ensureDefaultProject();
    return proj.id;
  }

  async listProjects(): Promise<Project[]> {
    const docs = await this.projectModel.find().sort({ createdAt: 1 }).exec();
    return docs.map(toProjectDto);
  }

  async getProjectByIdOrSlug(idOrSlug: string): Promise<Project> {
    if (typeof idOrSlug !== 'string' || !idOrSlug) {
      throw new NotFoundException(`Project "${String(idOrSlug)}" not found`);
    }
    const bySlug = await this.projectModel.findOne({ slug: { $eq: idOrSlug } }).exec();
    if (bySlug) return toProjectDto(bySlug);
    const byId = Types.ObjectId.isValid(idOrSlug)
      ? await this.projectModel.findOne({ _id: { $eq: new Types.ObjectId(idOrSlug) } }).exec()
      : null;
    if (!byId) {
      throw new NotFoundException(`Project "${idOrSlug}" not found`);
    }
    return toProjectDto(byId);
  }

  async resolveProjectId(projectId?: string): Promise<string> {
    if (!projectId || projectId === 'default') {
      return this.getDefaultProjectId();
    }
    const proj = await this.getProjectByIdOrSlug(projectId);
    return proj.id;
  }

  async createProject(raw: CreateProjectInput): Promise<Project> {
    const parsed = CreateProjectSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const existing = await this.projectModel
      .findOne({ slug: { $eq: String(parsed.data.slug) } })
      .exec();
    if (existing) {
      throw new BadRequestException(`Project slug "${parsed.data.slug}" already exists`);
    }
    const created = await this.projectModel.create({
      slug: parsed.data.slug,
      name: parsed.data.name,
      description: parsed.data.description,
      webhooks: [],
      reviewPolicy: parsed.data.reviewPolicy ?? createDefaultReviewPolicy(),
    });
    return toProjectDto(created);
  }

  async updateProject(idOrSlug: string, raw: UpdateProjectInput): Promise<Project> {
    const parsed = UpdateProjectSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const projectId = await this.resolveProjectId(idOrSlug);
    const doc = await this.projectModel.findById(projectId).exec();
    if (!doc) {
      throw new NotFoundException(`Project "${idOrSlug}" not found`);
    }
    if (parsed.data.name !== undefined) doc.name = parsed.data.name;
    if (parsed.data.description !== undefined) doc.description = parsed.data.description;
    // Merge semantics: a partial reviewPolicy patches only the fields it
    // names; omitted fields keep their stored values instead of resetting
    // to defaults.
    if (parsed.data.reviewPolicy !== undefined) {
      doc.reviewPolicy = {
        ...createDefaultReviewPolicy(),
        ...(doc.reviewPolicy ?? {}),
        ...parsed.data.reviewPolicy,
      };
      doc.markModified('reviewPolicy');
    }
    await doc.save();
    return toProjectDto(doc);
  }

  async addWebhook(
    projectIdOrSlug: string,
    raw: WebhookSubscriptionInput,
  ): Promise<WebhookSubscription> {
    const parsed = WebhookSubscriptionInputSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(z.flattenError(parsed.error));
    }
    const projectId = await this.resolveProjectId(projectIdOrSlug);
    const doc = await this.projectModel.findById(projectId).exec();
    if (!doc) {
      throw new NotFoundException(`Project "${projectIdOrSlug}" not found`);
    }
    const webhook: WebhookSubscription = {
      id: `wh_${crypto.randomBytes(8).toString('hex')}`,
      url: parsed.data.url,
      secret: parsed.data.secret,
      events: parsed.data.events,
      enabled: parsed.data.enabled,
    };
    doc.webhooks.push(webhook);
    doc.markModified('webhooks');
    await doc.save();
    return webhook;
  }

  async deleteWebhook(projectIdOrSlug: string, webhookId: string): Promise<void> {
    const projectId = await this.resolveProjectId(projectIdOrSlug);
    const doc = await this.projectModel.findById(projectId).exec();
    if (!doc) {
      throw new NotFoundException(`Project "${projectIdOrSlug}" not found`);
    }
    doc.webhooks = (doc.webhooks ?? []).filter((w) => w.id !== webhookId);
    doc.markModified('webhooks');
    await doc.save();
  }
}
