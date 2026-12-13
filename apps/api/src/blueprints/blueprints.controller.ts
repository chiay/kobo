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
import type { CreateBlueprintInput, UpdateBlueprintInput } from '@kobo/shared';
import {
  ForemanOnly,
  RequireScopes,
  type KoboAuthenticatedRequest,
} from '../artisans/kobo-auth.guard';
import { BlueprintsService } from './blueprints.service';

@Controller('blueprints')
export class BlueprintsController {
  constructor(
    @Inject(BlueprintsService)
    private readonly blueprintsService: BlueprintsService,
  ) {}

  @Get()
  @RequireScopes('tasks:read')
  async listBlueprints(
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.blueprintsService.listBlueprintsPage(query, req.koboActor);
    res.setHeader('X-Total-Count', String(page.total));
    res.setHeader('X-Has-More', String(page.hasMore));
    return page.items;
  }

  @Get(':idOrSlug')
  @RequireScopes('tasks:read')
  async getBlueprint(
    @Param('idOrSlug') idOrSlug: string,
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.blueprintsService.getBlueprint(idOrSlug, query, req.koboActor);
  }

  @Post()
  @ForemanOnly()
  async createBlueprint(@Body() body: CreateBlueprintInput) {
    return this.blueprintsService.createBlueprint(body);
  }

  // M10: instantiate returns the full created Task DTOs (i.e. the
  // Blueprint contents), so it requires tasks:read as well as
  // tasks:create; a write-only Artisan cannot read a Blueprint by
  // instantiating it.
  @Post(':idOrSlug/instantiate')
  @RequireScopes('tasks:read', 'tasks:create')
  async instantiateBlueprint(
    @Param('idOrSlug') idOrSlug: string,
    @Body() body: unknown,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor ?? { actorType: 'foreman' as const, actorId: 'foreman' };
    return this.blueprintsService.instantiateBlueprint(idOrSlug, body, actor);
  }

  @Patch(':id')
  @ForemanOnly()
  async updateBlueprint(@Param('id') id: string, @Body() body: UpdateBlueprintInput) {
    return this.blueprintsService.updateBlueprint(id, body);
  }

  @Delete(':id')
  @ForemanOnly()
  async deleteBlueprint(@Param('id') id: string) {
    return this.blueprintsService.deleteBlueprint(id);
  }
}
