import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { Project, CreateProjectInput } from '@kobo/shared';
import { CreateProjectSchema } from '@kobo/shared';
import { ProjectModel, type ProjectDocument } from './project.schema';

export function toProjectDto(doc: ProjectDocument): Project {
  return {
    id: doc._id.toString(),
    slug: doc.slug,
    name: doc.name,
    description: doc.description ?? '',
    webhooks: doc.webhooks ?? [],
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
    const bySlug = await this.projectModel.findOne({ slug: idOrSlug }).exec();
    if (bySlug) return toProjectDto(bySlug);
    const byId = await this.projectModel.findById(idOrSlug).catch(() => null);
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
      throw new BadRequestException(parsed.error.flatten());
    }
    const existing = await this.projectModel.findOne({ slug: parsed.data.slug }).exec();
    if (existing) {
      throw new BadRequestException(`Project slug "${parsed.data.slug}" already exists`);
    }
    const created = await this.projectModel.create({
      slug: parsed.data.slug,
      name: parsed.data.name,
      description: parsed.data.description,
      webhooks: [],
    });
    return toProjectDto(created);
  }
}
