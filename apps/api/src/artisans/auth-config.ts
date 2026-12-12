/**
 * Shared auth/deployment configuration resolution (ADR 0021 hardening
 * addendum). Tokens are trimmed; a whitespace-only token is treated as
 * unset. Open local mode (`KOBO_REQUIRE_AUTH` not `true`) keeps the
 * documented local trust boundary, but the API binds loopback by
 * default so the quickstart does not produce a network Foreman.
 */

export interface KoboAuthConfig {
  requireAuth: boolean;
  /** Effective admin token, or null when none can authenticate. */
  adminToken: string | null;
  /** Effective viewer token, or null when the Viewer credential is off. */
  viewerToken: string | null;
  /** True when admin and viewer tokens are identical (ambiguous). */
  tokensCollide: boolean;
}

export function resolveAuthConfig(env: NodeJS.ProcessEnv = process.env): KoboAuthConfig {
  const requireAuth = env.KOBO_REQUIRE_AUTH === 'true';
  const configuredAdmin = env.KOBO_ADMIN_TOKEN?.trim() || null;
  // Open local mode keeps the known dev token so local Foreman tooling
  // works without configuration; it is only meaningful on loopback.
  const adminToken = configuredAdmin ?? (requireAuth ? null : 'kobo-admin-dev');
  const viewerToken = env.KOBO_VIEWER_TOKEN?.trim() || null;
  return {
    requireAuth,
    adminToken,
    viewerToken,
    tokensCollide: adminToken !== null && viewerToken !== null && adminToken === viewerToken,
  };
}

/** Bind host for the API: loopback unless HOST explicitly overrides. */
export function resolveBindHost(env: NodeJS.ProcessEnv = process.env): string {
  return env.HOST?.trim() || '127.0.0.1';
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' || normalized === '::1' || /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

/** Loud boot warnings for unsafe deployment combinations. */
export function authBootWarnings(config: KoboAuthConfig, bindHost: string): string[] {
  const warnings: string[] = [];
  if (!config.requireAuth && !isLoopbackHost(bindHost)) {
    warnings.push(
      `WARNING: KOBO_REQUIRE_AUTH is off and the API is binding ${bindHost} (non-loopback). ` +
        'Anyone who can reach this port is Foreman (open local trust boundary). ' +
        'Set KOBO_REQUIRE_AUTH=true with KOBO_ADMIN_TOKEN, or bind loopback (HOST=127.0.0.1).',
    );
  }
  if (config.tokensCollide) {
    warnings.push(
      'WARNING: KOBO_VIEWER_TOKEN equals KOBO_ADMIN_TOKEN. The shared token is ambiguous ' +
        'and will be rejected; set distinct admin and viewer tokens.',
    );
  }
  if (config.requireAuth && !config.adminToken) {
    warnings.push(
      'WARNING: KOBO_REQUIRE_AUTH=true but KOBO_ADMIN_TOKEN is unset; ' +
        'Foreman routes are unavailable until it is configured.',
    );
  }
  return warnings;
}
