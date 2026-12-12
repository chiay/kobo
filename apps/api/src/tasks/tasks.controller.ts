import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from '@kobo/shared';
import {
  ForemanOnly,
  RequireAnyScopes,
  RequireScopes,
  type KoboAuthenticatedRequest,
} from '../artisans/kobo-auth.guard';
import { TasksService } from './tasks.service';

@Controller('tasks')
export class TasksController {
  constructor(
    @Inject(TasksService)
    private readonly tasksService: TasksService,
  ) {}

  @Post()
  @RequireScopes('tasks:create')
  async createTask(@Body() body: CreateTaskInput, @Req() req: KoboAuthenticatedRequest) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.createTask(body, actor);
  }

  @Get()
  @RequireScopes('tasks:read')
  async listTasks(
    @Query() query: ListTasksQuery,
    @Req() req: KoboAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.tasksService.listTasksPage(query, req.koboActor);
    res.setHeader('X-Total-Count', String(page.total));
    res.setHeader('X-Has-More', String(page.hasMore));
    return page.items;
  }

  @Post('claim-next')
  @RequireScopes('tasks:claim')
  async claimNextTask(@Body() body: unknown, @Req() req: KoboAuthenticatedRequest) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.claimNextTask(body, actor);
  }

  @Post('archive-completed')
  @ForemanOnly()
  async archiveCompletedTasks(@Body() body: unknown) {
    return this.tasksService.archiveCompletedTasks(body);
  }

  @Get(':id/review-feedback')
  @RequireAnyScopes('tasks:read', 'tasks:claim', 'tasks:write')
  async getReviewFeedback(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    return this.tasksService.getReviewFeedback(id, req.koboActor);
  }

  @Get(':id/handoffs')
  @RequireAnyScopes('tasks:read', 'tasks:claim', 'tasks:write')
  async getTaskHandoffs(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    return this.tasksService.getTaskHandoffs(id, req.koboActor);
  }

  @Post(':id/handoffs')
  @RequireScopes('handoffs:write')
  async createHandoff(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.createHandoff(id, body, actor);
  }

  @Get(':id')
  @RequireAnyScopes('tasks:read', 'tasks:claim', 'tasks:write')
  async getTask(
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.tasksService.getTask(id, query, req.koboActor);
  }

  @Patch(':id')
  @RequireScopes('tasks:write')
  async updateTask(
    @Param('id') id: string,
    @Body() body: UpdateTaskInput,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.updateTask(id, body, actor);
  }

  @Post(':id/claim')
  @RequireScopes('tasks:claim')
  async claimTask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.claimTask(id, body, actor);
  }

  @Post(':id/assign')
  @ForemanOnly()
  async assignTask(@Param('id') id: string, @Body() body: unknown) {
    return this.tasksService.assignTask(id, body);
  }

  @Post(':id/status')
  @RequireScopes('tasks:write')
  async postStatus(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.postStatus(id, body, actor);
  }

  @Post(':id/release')
  @RequireScopes('tasks:write')
  async releaseTask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.releaseTask(id, body, actor);
  }

  @Post(':id/complete')
  @RequireScopes('tasks:write')
  async completeTask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.completeTask(id, body, actor);
  }

  @Post(':id/request-review')
  @RequireScopes('tasks:write')
  async requestReview(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.requestReview(id, body, actor);
  }

  @Post(':id/resolve-review')
  @ForemanOnly()
  async resolveReview(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.resolveReview(id, body, actor);
  }

  @Post(':id/fail')
  @RequireScopes('tasks:write')
  async failTask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.failTask(id, body, actor);
  }

  @Post(':id/cancel')
  @ForemanOnly()
  async cancelTask(@Param('id') id: string) {
    return this.tasksService.cancelTask(id);
  }

  @Post(':id/requeue')
  @ForemanOnly()
  async requeueTask(@Param('id') id: string) {
    return this.tasksService.requeueTask(id);
  }

  @Post(':id/archive')
  @ForemanOnly()
  async archiveTask(@Param('id') id: string) {
    return this.tasksService.archiveTask(id);
  }

  @Post(':id/unarchive')
  @ForemanOnly()
  async unarchiveTask(@Param('id') id: string) {
    return this.tasksService.unarchiveTask(id);
  }
}
