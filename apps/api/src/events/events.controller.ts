import { Controller, Inject, Query, Sse } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { EventsService, type SseMessageEvent } from './events.service';

@Controller('events')
export class EventsController {
  constructor(
    @Inject(EventsService)
    private readonly eventsService: EventsService,
  ) {}

  @Sse()
  streamEvents(@Query('projectId') projectId?: string): Observable<SseMessageEvent> {
    return this.eventsService.stream(projectId);
  }
}
