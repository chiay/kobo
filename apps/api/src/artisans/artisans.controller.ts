import { Body, Controller, Delete, Get, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import type { RegisterArtisanInput, UpdateArtisanInput } from '@kobo/shared';
import { ArtisansService } from './artisans.service';
import { ForemanOnly } from './kobo-auth.guard';
import { TasksService } from '../tasks/tasks.service';

@Controller('artisans')
export class ArtisansController {
  constructor(
    @Inject(ArtisansService)
    private readonly artisansService: ArtisansService,
    @Inject(TasksService)
    private readonly tasksService: TasksService,
  ) {}

  @Get()
  async listArtisans() {
    return this.artisansService.listArtisans();
  }

  @Get(':idOrHandle/activities')
  async getArtisanActivities(
    @Param('idOrHandle') idOrHandle: string,
    @Query() query: Record<string, unknown>,
  ) {
    return this.tasksService.getArtisanActivities(idOrHandle, query);
  }

  @Post()
  @ForemanOnly()
  async createArtisan(@Body() body: RegisterArtisanInput) {
    return this.artisansService.registerOrUpsert(body);
  }

  @Post('register')
  async registerArtisan(@Body() body: RegisterArtisanInput) {
    return this.artisansService.registerOrUpsert(body);
  }

  @Patch(':id')
  @ForemanOnly()
  async updateArtisan(@Param('id') id: string, @Body() body: UpdateArtisanInput) {
    return this.artisansService.updateArtisan(id, body);
  }

  @Post(':id/heartbeat')
  async heartbeat(@Param('id') id: string) {
    return this.artisansService.heartbeat(id);
  }

  @Post(':id/api-key')
  @ForemanOnly()
  async rotateApiKey(@Param('id') id: string) {
    return this.artisansService.rotateApiKey(id);
  }

  @Delete(':id/api-key')
  @ForemanOnly()
  async revokeApiKey(@Param('id') id: string) {
    return this.artisansService.revokeApiKey(id);
  }
}
