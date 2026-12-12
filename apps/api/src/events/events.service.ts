import crypto from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Subject, filter, interval, map, merge, type Observable } from 'rxjs';
import type { Artisan, WorkshopEventEnvelope } from '@kobo/shared';
import type { InternalWorkshopEvent } from '../webhooks/webhooks.service';
import {
  isProjectRestricted,
  projectArtisanDtoForActor,
  type KoboActor,
} from '../artisans/kobo-actor';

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

  stream(projectId?: string, actor?: KoboActor): Observable<SseMessageEvent> {
    const restricted = isProjectRestricted(actor) ? actor : null;
    const domain$ = this.subject.asObservable().pipe(
      filter((env) => {
        // Restricted Artisans only receive their Projects' events;
        // Project-less artisan.presence (the public roster) still flows.
        if (
          restricted &&
          env.projectId !== null &&
          !restricted.allowedProjectIds.includes(env.projectId)
        ) {
          return false;
        }
        return !projectId || env.projectId === null || env.projectId === projectId;
      }),
      map((env) => ({
        id: env.eventId,
        data: JSON.stringify(this.projectEnvelopeForActor(env, actor)),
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

  /**
   * M6: presence events carry the full Artisan DTO internally; strip
   * RBAC grants/usage/hasApiKey for non-Foreman subscribers (the
   * authenticated Artisan still sees its own full DTO).
   */
  private projectEnvelopeForActor(
    env: WorkshopEventEnvelope,
    actor?: KoboActor,
  ): WorkshopEventEnvelope {
    const artisan = (env.payload as { artisan?: Artisan } | undefined)?.artisan;
    if (!artisan || typeof artisan !== 'object') return env;
    const projected = projectArtisanDtoForActor(artisan, actor);
    if (projected === artisan) return env;
    return { ...env, payload: { ...env.payload, artisan: projected } };
  }
}
