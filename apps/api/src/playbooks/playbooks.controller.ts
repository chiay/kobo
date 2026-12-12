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
import type { CreatePlaybookInput, UpdatePlaybookInput } from '@kobo/shared';
import {
  ForemanOnly,
  RequireScopes,
  type KoboAuthenticatedRequest,
} from '../artisans/kobo-auth.guard';
import { PlaybooksService } from './playbooks.service';

@Controller('playbooks')
export class PlaybooksController {
  constructor(
    @Inject(PlaybooksService)
    private readonly playbooksService: PlaybooksService,
  ) {}

  @Get()
  @RequireScopes('prompts:read')
  async listPlaybooks(
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.playbooksService.listPlaybooksPage(query, req.koboActor);
    res.setHeader('X-Total-Count', String(page.total));
    res.setHeader('X-Has-More', String(page.hasMore));
    return page.items;
  }

  @Get(':idOrSlug')
  @RequireScopes('prompts:read')
  async getPlaybook(
    @Param('idOrSlug') idOrSlug: string,
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.playbooksService.getPlaybook(idOrSlug, query, req.koboActor);
  }

  @Post()
  @ForemanOnly()
  async createPlaybook(@Body() body: CreatePlaybookInput) {
    return this.playbooksService.createPlaybook(body);
  }

  @Patch(':id')
  @ForemanOnly()
  async updatePlaybook(@Param('id') id: string, @Body() body: UpdatePlaybookInput) {
    return this.playbooksService.updatePlaybook(id, body);
  }

  @Delete(':id')
  @ForemanOnly()
  async deletePlaybook(@Param('id') id: string) {
    return this.playbooksService.deletePlaybook(id);
  }
}
