import crypto from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Subject, filter, interval, map, merge, type Observable } from 'rxjs';
import type { WorkshopEventEnvelope } from '@kobo/shared';
import type { InternalWorkshopEvent } from '../webhooks/webhooks.service';

export interface SseMessageEvent {
  id?: string;
  type?: string;
  data: string;
}

@Injectable()
export class EventsService {
  private readonly subject = new Subject<WorkshopEventEnvelope>();

  @OnEvent('workshop.event')
  handleWorkshopEvent(event: InternalWorkshopEvent): void {
    const envelope: WorkshopEventEnvelope = {
      eventId: `evt_${crypto.randomBytes(8).toString('hex')}`,
      type: event.type,
      projectId: event.projectId,
      timestamp: new Date().toISOString(),
      payload: event.payload,
    };
    this.subject.next(envelope);
  }

  stream(projectId?: string): Observable<SseMessageEvent> {
    const domain$ = this.subject.asObservable().pipe(
      filter((env) => !projectId || env.projectId === null || env.projectId === projectId),
      map((env) => ({
        id: env.eventId,
        data: JSON.stringify(env),
      })),
    );

    const keepAlive$ = interval(15_000).pipe(
      map(() => ({
        type: 'ping',
        data: JSON.stringify({ ok: true, timestamp: new Date().toISOString() }),
      })),
    );

    return merge(domain$, keepAlive$);
  }
}
