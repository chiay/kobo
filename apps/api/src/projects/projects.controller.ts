import { Body, Controller, Delete, Get, Inject, Param, Post } from '@nestjs/common';
import type { CreateProjectInput, WebhookSubscriptionInput } from '@kobo/shared';
import { ForemanOnly } from '../artisans/kobo-auth.guard';
import { ProjectsService } from './projects.service';

@Controller()
export class ProjectsController {
  constructor(
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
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
  async createProject(@Body() body: CreateProjectInput) {
    return this.projectsService.createProject(body);
  }

  @Get('projects/:id')
  async getProject(@Param('id') id: string) {
    return this.projectsService.getProjectByIdOrSlug(id);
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
