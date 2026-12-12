import crypto from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { resolveArtisanScopes, type ArtisanScope } from '@kobo/shared';
import { ArtisansService } from './artisans.service';
import { resolveAuthConfig } from './auth-config';
import { assertProjectAccess, type KoboActor } from './kobo-actor';
import { ProjectsService } from '../projects/projects.service';
import { consumeSseTicket } from '../events/sse-ticket';

export {
  assertArtisanScope,
  assertProjectAccess,
  canAccessProject,
  isProjectRestricted,
  projectArtisanDtoForActor,
} from './kobo-actor';
export type { KoboActor } from './kobo-actor';

export const FOREMAN_ONLY_KEY = 'kobo:foreman_only';
export const ForemanOnly = () => SetMetadata(FOREMAN_ONLY_KEY, true);

export const REQUIRED_SCOPES_KEY = 'kobo:required_scopes';
/**
 * Require Artisan scopes on a route. Enforced fail-closed for
 * authenticated Artisan API keys only: Foreman and viewer (full-read
 * GET) credentials are not scope-bound, and open local mode claimed
 * handles remain the documented local trust boundary.
 */
export const RequireScopes = (...scopes: ArtisanScope[]) =>
  SetMetadata(REQUIRED_SCOPES_KEY, scopes);

export const REQUIRED_ANY_SCOPES_KEY = 'kobo:required_any_scopes';
/**
 * Require at least one of the given scopes. Used for single-Task reads
 * so a claim/write-only Artisan can load a ready/self-assigned Task for
 * the MCP execution prompts; the service narrows which Tasks such an
 * Artisan may read (it is not a general tasks:read grant).
 */
export const RequireAnyScopes = (...scopes: ArtisanScope[]) =>
  SetMetadata(REQUIRED_ANY_SCOPES_KEY, scopes);

export interface KoboAuthenticatedRequest extends Request {
  koboActor?: KoboActor;
  /** Canonical Project id resolved by the guard for `GET /api/events`. */
  koboEventProjectId?: string;
  /** Project a presented SSE ticket was bound to (null = unbound). */
  koboTicketProjectId?: string | null;
}

function safeTokenEquals(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash('sha256').update(provided).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

type Credential = { kind: 'foreman' } | { kind: 'viewer' } | { kind: 'artisan'; actor: KoboActor };

@Injectable()
export class KoboAuthGuard implements CanActivate {
  constructor(
    @Inject(ArtisansService)
    private readonly artisansService: ArtisansService,
    @Inject(ProjectsService)
    private readonly projectsService: ProjectsService,
    @Inject(Reflector)
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<KoboAuthenticatedRequest>();
    const path = req.path || '';
    // H1: exact-match only. A suffix match let any route ending in
    // `/health` (e.g. a Project/Playbook slug `health`) bypass auth
    // with req.koboActor undefined, which downstream treats as trusted.
    if (req.method === 'GET' && path === '/api/health') {
      return true;
    }

    const foremanOnly = this.reflector.getAllAndOverride<boolean>(FOREMAN_ONLY_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const requiredScopes =
      this.reflector.getAllAndOverride<ArtisanScope[]>(REQUIRED_SCOPES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    const requiredAnyScopes =
      this.reflector.getAllAndOverride<ArtisanScope[]>(REQUIRED_ANY_SCOPES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    const actor = await this.resolveActor(req, path);
    req.koboActor = actor;
    this.assertRouteAccess(req, path, actor, foremanOnly, requiredScopes, requiredAnyScopes);

    // M11: resolve the SSE Project filter (slug or id) to a canonical
    // id here, where a 403/404 can still be returned before the stream
    // opens, and bind it to any ticket that was presented.
    if (req.method === 'GET' && path === '/api/events') {
      const requested = typeof req.query?.projectId === 'string' ? req.query.projectId : undefined;
      const ticketProjectId = req.koboTicketProjectId;
      if (requested) {
        const resolved = await this.projectsService.resolveProjectId(requested);
        assertProjectAccess(actor, resolved);
        if (ticketProjectId !== undefined && ticketProjectId !== resolved) {
          throw new ForbiddenException({
            code: 'SSE_TICKET_PROJECT_MISMATCH',
            message: 'SSE ticket was issued for a different project',
          });
        }
        req.koboEventProjectId = resolved;
      } else if (ticketProjectId) {
        assertProjectAccess(actor, ticketProjectId);
        req.koboEventProjectId = ticketProjectId;
      }
    }
    return true;
  }

  private assertRouteAccess(
    req: KoboAuthenticatedRequest,
    path: string,
    actor: KoboActor,
    foremanOnly: boolean | undefined,
    requiredScopes: ArtisanScope[],
    requiredAnyScopes: ArtisanScope[] = [],
  ): void {
    if (actor.actorType === 'viewer') {
      // Viewer is full-read GET (documented, ADR 0021 addendum): every
      // GET route works, including Playbooks/telemetry/timelines. The
      // SSE stream and ticket issuance are denied — a viewer credential
      // must not become an all-Projects live feed.
      const isEventStream = path === '/api/events';
      const isTicket = path === '/api/events/ticket';
      if (foremanOnly || req.method !== 'GET' || isEventStream || isTicket) {
        throw new ForbiddenException({
          code: 'VIEWER_READ_ONLY',
          message:
            isEventStream || isTicket
              ? 'Viewer credentials cannot open the workshop event stream'
              : 'Viewer credentials allow read-only GET requests only',
        });
      }
      return;
    }
    if (actor.actorType === 'artisan' && actor.authenticated) {
      // A proven Artisan identity never satisfies ForemanOnly, even when
      // KOBO_REQUIRE_AUTH is off (presenting an Artisan key opts into
      // Artisan-scoped access).
      if (foremanOnly) {
        throw new ForbiddenException('Foreman credentials required for this operation');
      }
      const grantedScopes = actor.scopes ?? [];
      const missingScopes = requiredScopes.filter((s) => !grantedScopes.includes(s));
      if (
        requiredAnyScopes.length > 0 &&
        !requiredAnyScopes.some((s) => grantedScopes.includes(s))
      ) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_SCOPE',
          message: `Artisan "${actor.actorId}" lacks any of the required scopes: ${requiredAnyScopes.join(', ')}`,
          requiredScopes: requiredAnyScopes,
          missingScopes: requiredAnyScopes,
        });
      }
      if (missingScopes.length > 0) {
        throw new ForbiddenException({
          code: 'INSUFFICIENT_SCOPE',
          message: `Artisan "${actor.actorId}" lacks required scopes: ${missingScopes.join(', ')}`,
          requiredScopes,
          missingScopes,
        });
      }
    }
  }

  /**
   * Resolve exactly one identity. Every presented credential is
   * validated — an invalid credential is never ignored because another
   * valid one is present (fail closed). The one precedence rule (H2):
   * a valid Artisan API key wins over a valid admin header, so an
   * artisan session can never be silently upgraded to Foreman by a
   * co-forwarded admin token; any other pair of distinct valid
   * credentials is rejected as ambiguous.
   */
  private async resolveActor(req: KoboAuthenticatedRequest, path: string): Promise<KoboActor> {
    const config = resolveAuthConfig();
    const authHeader = req.header('authorization') || '';
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim() || null
      : authHeader.trim()
        ? authHeader.trim()
        : null;
    const adminHeader = req.header('x-kobo-admin-token')?.trim() || null;
    const handleHeader = req.header('x-kobo-artisan-handle')?.trim() || null;
    const ticket =
      req.method === 'GET' && path === '/api/events' && typeof req.query?.ticket === 'string'
        ? req.query.ticket
        : null;

    if (ticket) {
      if (bearer || adminHeader) {
        throw new UnauthorizedException({
          code: 'MULTIPLE_CREDENTIALS',
          message: 'Present either an SSE ticket or a credential header, not both',
        });
      }
      const payload = consumeSseTicket(ticket);
      if (!payload) {
        throw new UnauthorizedException({
          code: 'INVALID_SSE_TICKET',
          message: 'SSE ticket is invalid, expired, or already used',
        });
      }
      req.koboTicketProjectId = payload.projectId;
      return payload.actor;
    }

    const credentials: Credential[] = [];

    if (adminHeader) {
      if (!config.adminToken || !safeTokenEquals(adminHeader, config.adminToken)) {
        throw new UnauthorizedException('Invalid admin token');
      }
      if (config.tokensCollide) {
        throw new UnauthorizedException({
          code: 'AMBIGUOUS_CREDENTIAL',
          message: 'KOBO_ADMIN_TOKEN and KOBO_VIEWER_TOKEN are identical; set distinct tokens',
        });
      }
      credentials.push({ kind: 'foreman' });
    }

    if (bearer) {
      const matchesAdmin = config.adminToken !== null && safeTokenEquals(bearer, config.adminToken);
      const matchesViewer =
        config.viewerToken !== null && safeTokenEquals(bearer, config.viewerToken);
      if (matchesAdmin && matchesViewer) {
        throw new UnauthorizedException({
          code: 'AMBIGUOUS_CREDENTIAL',
          message: 'KOBO_ADMIN_TOKEN and KOBO_VIEWER_TOKEN are identical; set distinct tokens',
        });
      }
      if (matchesAdmin) {
        // Admin tokens may start with `kobo_`; the exact token match
        // wins over the Artisan-key shape check.
        credentials.push({ kind: 'foreman' });
      } else if (matchesViewer) {
        credentials.push({ kind: 'viewer' });
      } else if (bearer.startsWith('kobo_')) {
        const artisan = await this.artisansService.findByApiKey(bearer);
        if (!artisan) {
          throw new UnauthorizedException('Invalid or revoked Artisan API key');
        }
        credentials.push({
          kind: 'artisan',
          actor: {
            actorType: 'artisan',
            actorId: artisan.handle,
            artisanHandle: artisan.handle,
            authenticated: true,
            // Stored scopes: unset (legacy) -> Worker defaults; explicit
            // [] -> no scopes. See resolveArtisanScopes.
            scopes: resolveArtisanScopes(artisan.scopes),
            allowedProjectIds:
              artisan.allowedProjectIds === undefined ? null : artisan.allowedProjectIds,
          },
        });
      } else {
        throw new UnauthorizedException('Invalid credential');
      }
    }

    if (credentials.length > 0) {
      const artisanCred = credentials.find(
        (c): c is Extract<Credential, { kind: 'artisan' }> => c.kind === 'artisan',
      );
      if (artisanCred) {
        // H2: artisan key wins; a co-present (valid) admin header is
        // ignored rather than upgrading the session to Foreman.
        return artisanCred.actor;
      }
      const kinds = new Set(credentials.map((c) => c.kind));
      if (kinds.size > 1) {
        throw new UnauthorizedException({
          code: 'MULTIPLE_CREDENTIALS',
          message: 'Present exactly one credential (admin, viewer, or Artisan API key)',
        });
      }
      return credentials[0].kind === 'foreman'
        ? { actorType: 'foreman', actorId: 'foreman', authenticated: true }
        : { actorType: 'viewer', actorId: 'viewer', authenticated: true };
    }

    if (config.requireAuth) {
      throw new UnauthorizedException(
        'Authentication required (provide Bearer <artisan-api-key> or X-Kobo-Admin-Token)',
      );
    }

    // Open local mode: claimed handle, or Foreman. Documented local
    // trust boundary (ADR 0019/0021) — the API binds loopback by
    // default and warns loudly when open on a non-loopback bind.
    if (handleHeader) {
      return {
        actorType: 'artisan',
        actorId: handleHeader,
        artisanHandle: handleHeader,
        authenticated: false,
      };
    }
    return { actorType: 'foreman', actorId: 'foreman', authenticated: false };
  }
}
