import { Body, Controller, Get, Inject, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from '@kobo/shared';
import { ForemanOnly, type KoboAuthenticatedRequest } from '../artisans/kobo-auth.guard';
import { TasksService } from './tasks.service';

@Controller('tasks')
export class TasksController {
  constructor(
    @Inject(TasksService)
    private readonly tasksService: TasksService,
  ) {}

  @Post()
  async createTask(@Body() body: CreateTaskInput, @Req() req: KoboAuthenticatedRequest) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.createTask(body, actor);
  }

  @Get()
  async listTasks(@Query() query: ListTasksQuery) {
    return this.tasksService.listTasks(query);
  }

  @Post('claim-next')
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
  async getReviewFeedback(@Param('id') id: string) {
    return this.tasksService.getReviewFeedback(id);
  }

  @Get(':id')
  async getTask(@Param('id') id: string, @Query() query: Record<string, unknown>) {
    return this.tasksService.getTask(id, query);
  }

  @Patch(':id')
  async updateTask(
    @Param('id') id: string,
    @Body() body: UpdateTaskInput,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.updateTask(id, body, actor);
  }

  @Post(':id/claim')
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
  async postStatus(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.postStatus(id, body, actor);
  }

  @Post(':id/release')
  async releaseTask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.releaseTask(id, body, actor);
  }

  @Post(':id/complete')
  async completeTask(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.completeTask(id, body, actor);
  }

  @Post(':id/request-review')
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
