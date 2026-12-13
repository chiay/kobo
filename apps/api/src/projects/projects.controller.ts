import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type {
  CreateProjectInput,
  UpdateProjectInput,
  WebhookSubscriptionInput,
} from '@kobo/shared';
import {
  ForemanOnly,
  RequireScopes,
  assertProjectAccess,
  type KoboAuthenticatedRequest,
} from '../artisans/kobo-auth.guard';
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

  // Public liveness only: no Project ids or other state leak here.
  @Get('health')
  async health() {
    return { status: 'ok' };
  }

  // M2: Project reads need tasks:read for authenticated Artisans.
  @Get('projects')
  @RequireScopes('tasks:read')
  async listProjects(@Req() req: KoboAuthenticatedRequest) {
    return this.projectsService.listProjects(req.koboActor);
  }

  @Post('projects')
  @ForemanOnly()
  async createProject(@Body() body: CreateProjectInput) {
    return this.projectsService.createProject(body);
  }

  @Get('projects/:id/telemetry')
  @RequireScopes('telemetry:read')
  async getProjectTelemetry(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    const resolvedProjectId = await this.projectsService.resolveProjectId(id);
    assertProjectAccess(req.koboActor, resolvedProjectId);
    return this.telemetryService.getProjectTelemetry(resolvedProjectId);
  }

  @Get('projects/:id/reviews/pending')
  @RequireScopes('tasks:read')
  async listPendingReviews(
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
    @Req() req?: KoboAuthenticatedRequest,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const page = await this.tasksService.listPendingReviewsPage(
      id,
      limit !== undefined ? Number(limit) : undefined,
      offset !== undefined ? Number(offset) : undefined,
      req?.koboActor,
    );
    res?.setHeader('X-Total-Count', String(page.total));
    res?.setHeader('X-Has-More', String(page.hasMore));
    return page.items;
  }

  @Get('projects/:id/timeline')
  @RequireScopes('tasks:read')
  async getProjectTimeline(
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.tasksService.getProjectTimeline(id, query, req.koboActor);
  }

  @Get('projects/:id/graph')
  @RequireScopes('tasks:read')
  async getProjectGraph(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    return this.tasksService.getProjectGraph(id, req.koboActor);
  }

  @Get('projects/:id')
  @RequireScopes('tasks:read')
  async getProject(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    return this.projectsService.getProjectByIdOrSlug(id, req.koboActor);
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
