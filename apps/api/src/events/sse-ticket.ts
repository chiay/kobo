import crypto from 'node:crypto';
import { ARTISAN_SCOPES, type ArtisanScope } from '@kobo/shared';
import { resolveAuthConfig } from '../artisans/auth-config';
import type { KoboActor } from '../artisans/kobo-actor';

/**
 * Short-lived, single-use SSE tickets (M11). Browser `EventSource`
 * cannot send credential headers, so the dashboard exchanges its
 * existing credential (admin token header) for a ticket via
 * `POST /api/events/ticket` and opens
 * `GET /api/events?ticket=...`. The admin/viewer/artisan credential
 * itself never appears in a URL. Tickets snapshot the actor (scopes +
 * Project allowlist), are bound to one resolved Project (or none),
 * expire in 60s, and are consumed on first use in this process.
 * Viewer credentials are never issued tickets (SSE stays denied).
 *
 * Signing key: `KOBO_SSE_TICKET_SECRET`, else derived from the admin
 * token, else a per-process random secret (tickets then do not survive
 * restarts or span replicas — the client refetches on reconnect).
 */
export const SSE_TICKET_TTL_MS = 60_000;

export interface SseTicketPayload {
  actor: KoboActor;
  projectId: string | null;
  expiresAt: string;
}

interface TicketClaims {
  v: 1;
  jti: string;
  exp: number;
  projectId: string | null;
  actorType: 'foreman' | 'artisan';
  actorId: string;
  authenticated: boolean;
  scopes?: ArtisanScope[];
  allowedProjectIds?: string[] | null;
}

const processSecret = crypto.randomBytes(32);
const consumedJtis = new Map<string, number>();

function signingKey(): Buffer {
  const configured = process.env.KOBO_SSE_TICKET_SECRET?.trim();
  if (configured) {
    return crypto.createHash('sha256').update(`kobo-sse-ticket:${configured}`).digest();
  }
  const { adminToken } = resolveAuthConfig();
  if (adminToken) {
    return crypto.createHash('sha256').update(`kobo-sse-ticket:${adminToken}`).digest();
  }
  return processSecret;
}

function sign(body: string): string {
  return crypto.createHmac('sha256', signingKey()).update(body).digest('base64url');
}

export function issueSseTicket(
  actor: KoboActor,
  projectId: string | null,
  nowMs: number = Date.now(),
): { ticket: string; expiresAt: string; projectId: string | null } {
  if (actor.actorType !== 'foreman' && actor.actorType !== 'artisan') {
    throw new Error(`SSE tickets are not issued to ${actor.actorType} actors`);
  }
  const claims: TicketClaims = {
    v: 1,
    jti: crypto.randomBytes(16).toString('hex'),
    exp: nowMs + SSE_TICKET_TTL_MS,
    projectId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    authenticated: actor.authenticated === true,
    ...(actor.scopes ? { scopes: [...actor.scopes] } : {}),
    ...(actor.allowedProjectIds !== undefined
      ? { allowedProjectIds: actor.allowedProjectIds }
      : {}),
  };
  const body = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  return {
    ticket: `${body}.${sign(body)}`,
    expiresAt: new Date(claims.exp).toISOString(),
    projectId,
  };
}

/** Verify and consume a ticket. Returns null for any invalid ticket. */
export function consumeSseTicket(
  ticket: string,
  nowMs: number = Date.now(),
): SseTicketPayload | null {
  const dot = ticket.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = ticket.slice(0, dot);
  const signature = ticket.slice(dot + 1);
  const expected = sign(body);
  const providedDigest = crypto.createHash('sha256').update(signature).digest();
  const expectedDigest = crypto.createHash('sha256').update(expected).digest();
  if (!crypto.timingSafeEqual(providedDigest, expectedDigest)) return null;

  let claims: TicketClaims;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as TicketClaims;
  } catch {
    return null;
  }
  if (
    claims.v !== 1 ||
    typeof claims.jti !== 'string' ||
    typeof claims.exp !== 'number' ||
    claims.exp <= nowMs ||
    (claims.actorType !== 'foreman' && claims.actorType !== 'artisan') ||
    typeof claims.actorId !== 'string' ||
    !claims.actorId ||
    (claims.projectId !== null && typeof claims.projectId !== 'string')
  ) {
    return null;
  }
  // Single-use: prune expired entries, then reject replays.
  for (const [jti, exp] of consumedJtis) {
    if (exp <= nowMs) consumedJtis.delete(jti);
  }
  if (consumedJtis.has(claims.jti)) return null;
  consumedJtis.set(claims.jti, claims.exp);

  const validScopes = new Set<string>(ARTISAN_SCOPES);
  const scopes = Array.isArray(claims.scopes)
    ? claims.scopes.filter((s): s is ArtisanScope => validScopes.has(s))
    : undefined;
  const allowedProjectIds =
    claims.allowedProjectIds === null ||
    (Array.isArray(claims.allowedProjectIds) &&
      claims.allowedProjectIds.every((id) => typeof id === 'string'))
      ? claims.allowedProjectIds
      : undefined;
  return {
    actor: {
      actorType: claims.actorType,
      actorId: claims.actorId,
      ...(claims.actorType === 'artisan' ? { artisanHandle: claims.actorId } : {}),
      authenticated: claims.authenticated === true,
      ...(scopes ? { scopes } : {}),
      ...(allowedProjectIds !== undefined ? { allowedProjectIds } : {}),
    },
    projectId: claims.projectId,
    expiresAt: new Date(claims.exp).toISOString(),
  };
}
