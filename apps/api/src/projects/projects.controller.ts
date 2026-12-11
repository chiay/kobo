import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import type {
  CreateProjectInput,
  UpdateProjectInput,
  WebhookSubscriptionInput,
} from '@kobo/shared';
import { ForemanOnly } from '../artisans/kobo-auth.guard';
import { ProjectsService } from './projects.service';
import { TelemetryService } from '../tasks/telemetry.service';
import { TasksService } from '../tasks/tasks.service';

@Controller()
export class ProjectsController {
  constructor(
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
    @Inject(TelemetryService)
    private readonly telemetryService: TelemetryService,
    @Inject(TasksService)
    private readonly tasksService: TasksService,
  ) {}

  @Get('health')
  async health() {
    const defaultProjectId = await this.projectsService.getDefaultProjectId();
    return { status: 'ok', defaultProjectId };
  }

  @Get('projects')
  async listProjects() {
    return this.projectsService.listProjects();
  }

  @Post('projects')
  @ForemanOnly()
  async createProject(@Body() body: CreateProjectInput) {
    return this.projectsService.createProject(body);
  }

  @Get('projects/:id/telemetry')
  async getProjectTelemetry(@Param('id') id: string) {
    const resolvedProjectId = await this.projectsService.resolveProjectId(id);
    return this.telemetryService.getProjectTelemetry(resolvedProjectId);
  }

  @Get('projects/:id/reviews/pending')
  async listPendingReviews(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.tasksService.listPendingReviews(
      id,
      limit !== undefined ? Number(limit) : undefined,
      offset !== undefined ? Number(offset) : undefined,
    );
  }

  @Get('projects/:id/timeline')
  async getProjectTimeline(@Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.tasksService.getProjectTimeline(id, query);
  }

  @Get('projects/:id')
  async getProject(@Param('id') id: string) {
    return this.projectsService.getProjectByIdOrSlug(id);
  }

  @Patch('projects/:id')
  @ForemanOnly()
  async updateProject(@Param('id') id: string, @Body() body: UpdateProjectInput) {
    return this.projectsService.updateProject(id, body);
  }

  @Post('projects/:id/webhooks')
  @ForemanOnly()
  async addWebhook(@Param('id') id: string, @Body() body: WebhookSubscriptionInput) {
    return this.projectsService.addWebhook(id, body);
  }

  @Delete('projects/:id/webhooks/:webhookId')
  @ForemanOnly()
  async deleteWebhook(@Param('id') id: string, @Param('webhookId') webhookId: string) {
    await this.projectsService.deleteWebhook(id, webhookId);
    return { deleted: true };
  }
}
