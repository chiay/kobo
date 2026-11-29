import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';
import type { CreateProjectInput } from '@kobo/shared';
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
}
