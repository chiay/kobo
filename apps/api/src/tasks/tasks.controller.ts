import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from '@kobo/shared';
import { TasksService } from './tasks.service';

@Controller('tasks')
export class TasksController {
  constructor(
    @Inject(TasksService)
    private readonly tasksService: TasksService,
  ) {}

  @Post()
  async createTask(
    @Body() body: CreateTaskInput,
    @Headers('x-kobo-artisan-handle') artisanHandle?: string,
  ) {
    const actor = artisanHandle
      ? { actorType: 'artisan' as const, actorId: artisanHandle }
      : { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.tasksService.createTask(body, actor);
  }

  @Get()
  async listTasks(@Query() query: ListTasksQuery) {
    return this.tasksService.listTasks(query);
  }

  @Get(':id')
  async getTask(@Param('id') id: string) {
    return this.tasksService.getTask(id);
  }

  @Patch(':id')
  async updateTask(@Param('id') id: string, @Body() body: UpdateTaskInput) {
    return this.tasksService.updateTask(id, body);
  }
}
