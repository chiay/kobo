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
import type { CreateRecurringScheduleInput, UpdateRecurringScheduleInput } from '@kobo/shared';
import { ForemanOnly, type KoboAuthenticatedRequest } from '../artisans/kobo-auth.guard';
import { SchedulesService } from './schedules.service';

/**
 * Recurring Schedule routes are all ForemanOnly: schedule
 * configuration (templates, variables, cadence) is operator state.
 * The auth guard additionally denies viewer credentials on every
 * ForemanOnly route, including these GETs.
 */
@Controller()
export class SchedulesController {
  constructor(
    @Inject(SchedulesService)
    private readonly schedulesService: SchedulesService,
  ) {}

  @Get('projects/:id/schedules')
  @ForemanOnly()
  async listSchedules(
    @Param('id') id: string,
    @Query() query: Record<string, unknown>,
    @Req() req: KoboAuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const page = await this.schedulesService.listSchedulesPage(id, query, req.koboActor);
    res.setHeader('X-Total-Count', String(page.total));
    res.setHeader('X-Has-More', String(page.hasMore));
    return page.items;
  }

  @Post('projects/:id/schedules')
  @ForemanOnly()
  async createSchedule(
    @Param('id') id: string,
    @Body() body: CreateRecurringScheduleInput,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.schedulesService.createSchedule(id, body, req.koboActor);
  }

  @Patch('schedules/:id')
  @ForemanOnly()
  async updateSchedule(
    @Param('id') id: string,
    @Body() body: UpdateRecurringScheduleInput,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    return this.schedulesService.updateSchedule(id, body, req.koboActor);
  }

  @Delete('schedules/:id')
  @ForemanOnly()
  async deleteSchedule(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    return this.schedulesService.deleteSchedule(id, req.koboActor);
  }

  @Post('schedules/:id/trigger')
  @ForemanOnly()
  async triggerSchedule(@Param('id') id: string, @Req() req: KoboAuthenticatedRequest) {
    return this.schedulesService.triggerSchedule(id, req.koboActor);
  }
}
