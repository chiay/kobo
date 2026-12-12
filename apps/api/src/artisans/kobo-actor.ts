import { ForbiddenException } from '@nestjs/common';
import type { Artisan, ArtisanScope } from '@kobo/shared';

/**
 * The identity KoboAuthGuard resolved for a request (ADR 0021).
 *
 * - `foreman`: admin token (authenticated) or open local mode with no
 *   Artisan handle header (claimed, unauthenticated — local trust
 *   boundary, documented in ADR 0019/0021).
 * - `artisan`: API key (authenticated, scope- and Project-bound) or open
 *   local mode handle header (claimed; scopes/Project restrictions are
 *   NOT enforced for claimed identities because omitting the header
 *   yields Foreman in open mode anyway).
 * - `viewer`: `KOBO_VIEWER_TOKEN` bearer credential; full-read GET only
 *   (not scope- or Project-bound — see ADR 0021 addendum), never
 *   Foreman, never the SSE stream or an SSE ticket.
 */
export interface KoboActor {
  actorType: 'artisan' | 'foreman' | 'viewer' | 'system';
  actorId: string;
  artisanHandle?: string;
  /** True only when identity was proven by a credential. */
  authenticated?: boolean;
  /** Effective scopes; only set (and only enforced) for authenticated Artisans. */
  scopes?: ArtisanScope[];
  /**
   * Project allowlist for authenticated Artisans: `null`/undefined = all
   * Projects, `[]` = no Projects.
   */
  allowedProjectIds?: string[] | null;
}

/** True when this actor is an authenticated Artisan with a Project allowlist. */
export function isProjectRestricted(
  actor: KoboActor | undefined,
): actor is KoboActor & { allowedProjectIds: string[] } {
  return (
    actor?.actorType === 'artisan' &&
    actor.authenticated === true &&
    actor.allowedProjectIds !== null &&
    actor.allowedProjectIds !== undefined
  );
}

export function canAccessProject(actor: KoboActor | undefined, projectId: string): boolean {
  return !isProjectRestricted(actor) || actor.allowedProjectIds.includes(projectId);
}

/**
 * Fail closed for authenticated Artisans outside their Project allowlist.
 * Foreman, viewer (read-only GET), system, and open-mode claimed
 * identities are not Project-bound here; claim/assign paths additionally
 * enforce the *claimant's* stored allowlist regardless of actor.
 */
export function assertProjectAccess(actor: KoboActor | undefined, projectId: string): void {
  if (!canAccessProject(actor, projectId)) {
    throw new ForbiddenException({
      code: 'PROJECT_ACCESS_DENIED',
      message: `Artisan "${actor?.actorId}" is not allowed to access project "${projectId}"`,
      projectId,
    });
  }
}

/** Scope gate for conditional paths the static decorator cannot express. */
export function assertArtisanScope(actor: KoboActor | undefined, scope: ArtisanScope): void {
  if (actor?.actorType !== 'artisan' || !actor.authenticated) return;
  const granted = actor.scopes ?? [];
  if (!granted.includes(scope)) {
    throw new ForbiddenException({
      code: 'INSUFFICIENT_SCOPE',
      message: `Artisan "${actor.actorId}" lacks required scopes: ${scope}`,
      requiredScopes: [scope],
      missingScopes: [scope],
    });
  }
}

/**
 * Project an Artisan DTO for the requesting actor (M6). The full DTO
 * carries RBAC grants (`scopes`, `allowedProjectIds`), usage totals, and
 * `hasApiKey` — recon material for other Artisans/Viewers. Only a
 * Foreman, an internal caller (no actor), or the authenticated Artisan
 * itself sees those fields; everyone else gets the slim roster shape
 * (identity, capabilities, sprite, presence, slot ids).
 */
export function projectArtisanDtoForActor(dto: Artisan, actor?: KoboActor): Artisan {
  const isSelf =
    actor?.actorType === 'artisan' &&
    actor.authenticated === true &&
    actor.actorId.toLowerCase() === dto.handle.toLowerCase();
  if (
    actor === undefined ||
    actor.actorType === 'foreman' ||
    actor.actorType === 'system' ||
    isSelf
  ) {
    return dto;
  }
  const slim: Artisan = { ...dto };
  delete slim.scopes;
  delete slim.allowedProjectIds;
  delete slim.usageTotals;
  delete slim.hasApiKey;
  return slim;
}
