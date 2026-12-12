import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { RegisterArtisanInput, UpdateArtisanInput } from '@kobo/shared';
import { ArtisansService } from './artisans.service';
import { ForemanOnly, RequireScopes, type KoboAuthenticatedRequest } from './kobo-auth.guard';
import { TasksService } from '../tasks/tasks.service';

@Controller('artisans')
export class ArtisansController {
  constructor(
    @Inject(ArtisansService)
    private readonly artisansService: ArtisansService,
    @Inject(TasksService)
    private readonly tasksService: TasksService,
  ) {}

  // M2: roster reads need tasks:read for authenticated Artisans (a
  // zero-scope key enumerates nothing). Viewer is documented full-read;
  // the DTO is slimmed for non-Foreman actors in the service (M6).
  @Get()
  @RequireScopes('tasks:read')
  async listArtisans(@Req() req: KoboAuthenticatedRequest) {
    return this.artisansService.listArtisans(req.koboActor);
  }

  @Get(':idOrHandle/activities')
  @RequireScopes('tasks:read')
  async getArtisanActivities(
    @Param('idOrHandle') idOrHandle: string,
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.tasksService.getArtisanActivities(idOrHandle, query, req.koboActor);
  }

  @Post()
  @ForemanOnly()
  async createArtisan(@Body() body: RegisterArtisanInput, @Req() req: KoboAuthenticatedRequest) {
    return this.artisansService.registerOrUpsert(body, req.koboActor);
  }

  @Post('register')
  async registerArtisan(@Body() body: RegisterArtisanInput, @Req() req: KoboAuthenticatedRequest) {
    // A proven Artisan identity may only (re)register itself; registering
    // another handle would overwrite that Artisan's profile/capabilities.
    const actor = req.koboActor;
    if (
      actor?.actorType === 'artisan' &&
      actor.authenticated &&
      typeof body?.handle === 'string' &&
      body.handle.toLowerCase() !== actor.actorId.toLowerCase()
    ) {
      throw new ForbiddenException({
        code: 'ARTISAN_MISMATCH',
        message: `Artisan "${actor.actorId}" cannot register as "${body.handle}"`,
      });
    }
    return this.artisansService.registerOrUpsert(body, actor);
  }

  @Patch(':id')
  @ForemanOnly()
  async updateArtisan(@Param('id') id: string, @Body() body: UpdateArtisanInput) {
    return this.artisansService.updateArtisan(id, body);
  }

  @Post(':id/heartbeat')
  async heartbeat(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    // Heartbeat renews claim leases: a proven Artisan may only heartbeat
    // itself (handle or id form).
    const actor = req.koboActor;
    if (actor?.actorType === 'artisan' && actor.authenticated) {
      const self = await this.artisansService.findByIdOrHandle(actor.actorId);
      if (!self || (id.toLowerCase() !== self.handle.toLowerCase() && id !== self._id.toString())) {
        throw new ForbiddenException({
          code: 'ARTISAN_MISMATCH',
          message: `Artisan "${actor.actorId}" cannot heartbeat "${id}"`,
        });
      }
    }
    return this.artisansService.heartbeat(id, actor);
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
