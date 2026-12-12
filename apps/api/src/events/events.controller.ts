import { Body, Controller, Inject, Post, Req, Sse } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { EventsService, type SseMessageEvent } from './events.service';
import { issueSseTicket } from './sse-ticket';
import {
  RequireScopes,
  assertProjectAccess,
  type KoboAuthenticatedRequest,
} from '../artisans/kobo-auth.guard';
import { ProjectsService } from '../projects/projects.service';

@Controller('events')
export class EventsController {
  constructor(
    @Inject(EventsService)
    private readonly eventsService: EventsService,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
  ) {}

  /**
   * Exchange the caller's existing credential for a short-lived,
   * single-use SSE ticket (M11) so browser EventSource never needs a
   * credential in the URL. Viewer credentials are denied in the guard
   * (the stream fans out all Projects); authenticated Artisans need
   * tasks:read and the ticket snapshots their scopes/allowlist.
   */
  @Post('ticket')
  @RequireScopes('tasks:read')
  async createTicket(
    @Body() body: { projectId?: string } | undefined,
    @Req() req: KoboAuthenticatedRequest,
  ) {
    const actor = req.koboActor;
    if (!actor) throw new Error('Missing actor for SSE ticket');
    let projectId: string | null = null;
    if (body?.projectId) {
      projectId = await this.projectsService.resolveProjectId(body.projectId);
      assertProjectAccess(actor, projectId);
    }
    return issueSseTicket(actor, projectId);
  }

  // Viewer credentials are denied in the guard. Authenticated Artisans
  // need tasks:read, a restricted Artisan's stream is filtered to its
  // allowlisted Projects, and the guard resolves ?projectId= slugs to
  // canonical ids (M11) before the stream opens.
  @Sse()
  @RequireScopes('tasks:read')
  streamEvents(@Req() req: KoboAuthenticatedRequest): Observable<SseMessageEvent> {
    return this.eventsService.stream(req.koboEventProjectId, req.koboActor);
  }
}
