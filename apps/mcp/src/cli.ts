#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { KoboApiClient } from './api-client.js';
import { createKoboMcpServer } from './server.js';
import { createKoboMcpHttpApp, isLoopbackBindHost, resolveMcpHttpBindHost } from './http.js';

const cliDir = path.dirname(fileURLToPath(import.meta.url));

// H2: the shared repo .env holds server secrets (admin/viewer tokens).
// An Artisan MCP process must not silently pick the admin token up
// from that file: only a token explicitly present in this process's
// environment (set by the MCP host config) is honored, unless
// KOBO_MCP_ALLOW_ADMIN_TOKEN_FROM_ENV_FILE=true was itself set in the
// process environment.
const processAdminToken = process.env.KOBO_ADMIN_TOKEN;
const processViewerToken = process.env.KOBO_VIEWER_TOKEN;
const allowAdminFromEnvFile = process.env.KOBO_MCP_ALLOW_ADMIN_TOKEN_FROM_ENV_FILE === 'true';
let strippedAdminFromEnvFile = false;

for (const envPath of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(cliDir, '../../../.env'),
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

if (!allowAdminFromEnvFile) {
  if (processAdminToken === undefined && process.env.KOBO_ADMIN_TOKEN !== undefined) {
    strippedAdminFromEnvFile = true;
    delete process.env.KOBO_ADMIN_TOKEN;
  }
  if (processViewerToken === undefined) {
    delete process.env.KOBO_VIEWER_TOKEN;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const useHttp = args.includes('--http') || process.env.MCP_TRANSPORT?.toLowerCase() === 'http';

  const apiUrl = process.env.KOBO_API_URL || 'http://127.0.0.1:3000/api';
  const agentHandle =
    process.env.KOBO_AGENT_HANDLE ||
    process.env.KOBO_AGENT_NAME?.toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  const agentName = process.env.KOBO_AGENT_NAME || agentHandle || 'kobo-artisan';
  const envCapabilities = (process.env.KOBO_AGENT_CAPABILITIES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  // Undefined (not []) when unset: omitted capabilities must not wipe
  // the stored set on re-registration (H7).
  const capabilities = envCapabilities.length ? envCapabilities : undefined;
  const apiKey = process.env.KOBO_API_KEY?.trim() || undefined;
  const adminToken = process.env.KOBO_ADMIN_TOKEN?.trim() || undefined;
  if (strippedAdminFromEnvFile) {
    console.error(
      'Kobo MCP: ignoring KOBO_ADMIN_TOKEN from the shared .env file. ' +
        'Artisan sessions use KOBO_API_KEY only; for a Foreman session set ' +
        'KOBO_ADMIN_TOKEN in the MCP host env (or KOBO_MCP_ALLOW_ADMIN_TOKEN_FROM_ENV_FILE=true).',
    );
  }
  const defaultProjectId = process.env.KOBO_PROJECT_ID || undefined;

  if (useHttp) {
    const port = Number(process.env.MCP_HTTP_PORT || 3001);
    // H3: loopback bind by default; server credentials are inherited
    // by unauthenticated HTTP callers only on explicit opt-in, and
    // only on a loopback bind.
    const bindHost = resolveMcpHttpBindHost();
    const inheritRequested = process.env.KOBO_MCP_HTTP_INHERIT_CREDENTIALS === 'true';
    const inheritCredentials = inheritRequested && isLoopbackBindHost(bindHost);
    if (inheritRequested && !inheritCredentials) {
      console.error(
        'Kobo MCP: KOBO_MCP_HTTP_INHERIT_CREDENTIALS is ignored on a non-loopback bind; ' +
          'per-request credentials are required.',
      );
    }
    if (!isLoopbackBindHost(bindHost)) {
      console.error(
        `WARNING: Kobo MCP HTTP binding ${bindHost} (non-loopback). ` +
          'Per-request credentials are required; keep KOBO_REQUIRE_AUTH=true on the API.',
      );
    }
    const app = createKoboMcpHttpApp(
      {
        apiUrl,
        agentHandle,
        agentName,
        capabilities,
        apiKey,
        adminToken,
        defaultProjectId,
      },
      { inheritCredentials },
    );
    const server = app.listen(port, bindHost, () => {
      console.error(
        `Kobo MCP Streamable HTTP server listening on http://${bindHost}:${port}/mcp -> ${apiUrl}`,
      );
    });
    // M1: on shutdown, close the MCP handler so held
    // subscriptions/listen streams are torn down, not pinned.
    const shutdown = () => {
      void (app.locals.closeMcpHandler as (() => Promise<void>) | undefined)?.().catch(() => {});
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5_000).unref();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    return;
  }

  const resolvedHandle = agentHandle || 'kobo-artisan';
  const apiClient = new KoboApiClient({
    apiUrl,
    apiKey,
    adminToken,
    agentHandle: resolvedHandle,
  });
  let activeArtisanId: string | null = null;

  async function tryRegisterArtisan(): Promise<void> {
    try {
      const artisan = await apiClient.registerArtisan({
        handle: resolvedHandle,
        name: agentName,
        ...(capabilities ? { capabilities } : {}),
      });
      if (activeArtisanId === null) {
        activeArtisanId = artisan.id;
      }
    } catch (err) {
      console.error(
        'Kobo MCP auto-registration skipped:',
        err instanceof Error ? err.message : err,
      );
    }
  }

  const timer = setInterval(() => {
    if (activeArtisanId === null) {
      void tryRegisterArtisan();
      return;
    }
    void apiClient.heartbeatArtisan(activeArtisanId).catch((err) => {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404) {
        activeArtisanId = null;
      }
    });
  }, 25_000);
  timer.unref();

  // Dual-era stdio (ADR 0023): the opening exchange pins the era —
  // a modern `server/discover` opening or a legacy `initialize`
  // handshake both reach the same factory. The factory may also be
  // called once for a discarded discover-probe instance; it is
  // side-effect-free (tool/resource/prompt registration only — the
  // presence heartbeat and auto-registration live here in the CLI,
  // outside the factory), so a probe cannot double-register.
  serveStdio(() =>
    createKoboMcpServer({
      apiUrl,
      agentHandle,
      agentName,
      capabilities,
      apiKey,
      adminToken,
      defaultProjectId,
      apiClient,
      onArtisanRegistered: (artisan) => {
        activeArtisanId = artisan.id;
      },
    }),
  );
  console.error(`Kobo MCP stdio server connected -> ${apiUrl}`);

  // Auto-register Artisan in local/open mode and maintain presence heartbeat
  await tryRegisterArtisan();
}

main().catch((err) => {
  console.error('Kobo MCP fatal error:', err);
  process.exit(1);
});
