import crypto from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { OnEvent } from '@nestjs/event-emitter';
import { firstValueFrom } from 'rxjs';
import type { WorkshopEventEnvelope, WorkshopEventType } from '@kobo/shared';
import { ProjectsService } from '../projects/projects.service';

export interface InternalWorkshopEvent {
  type: WorkshopEventType;
  projectId: string | null;
  payload: Record<string, unknown>;
}

export function signWebhookPayload(rawBody: string, secret: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

@Injectable()
export class WebhooksService {
  constructor(
    @Inject(HttpService)
    private readonly httpService: HttpService,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
  ) {}

  @OnEvent('workshop.event')
  handleWorkshopEvent(event: InternalWorkshopEvent): void {
    if (!event.projectId) return;
    void this.dispatchForProject(event.projectId, event).catch(() => {});
  }

  private async dispatchForProject(
    projectId: string,
    event: InternalWorkshopEvent,
  ): Promise<void> {
    const project = await this.projectsService.getProjectByIdOrSlug(projectId).catch(() => null);
    if (!project || !project.webhooks.length) return;

    const matching = project.webhooks.filter(
      (wh) => wh.enabled && wh.events.includes(event.type),
    );
    if (!matching.length) return;

    const envelope: WorkshopEventEnvelope = {
      eventId: `evt_${crypto.randomBytes(8).toString('hex')}`,
      type: event.type,
      projectId,
      timestamp: new Date().toISOString(),
      payload: event.payload,
    };
    const rawBody = JSON.stringify(envelope);

    await Promise.all(
      matching.map(async (wh) => {
        const signature = signWebhookPayload(rawBody, wh.secret);
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            await firstValueFrom(
              this.httpService.post(wh.url, rawBody, {
                headers: {
                  'Content-Type': 'application/json',
                  'X-Kobo-Event': event.type,
                  'X-Kobo-Signature': signature,
                },
                timeout: 3000,
              }),
            );
            return;
          } catch {
            if (attempt < 1) {
              await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
            }
          }
        }
      }),
    );
  }
}
