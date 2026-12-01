#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { KoboApiClient } from './api-client.js';
import { createKoboMcpServer } from './server.js';
import { createKoboMcpHttpApp } from './http.js';

const cliDir = path.dirname(fileURLToPath(import.meta.url));

for (const envPath of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(cliDir, '../../../.env'),
]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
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
  const capabilities = (process.env.KOBO_AGENT_CAPABILITIES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const apiKey = process.env.KOBO_API_KEY;
  const adminToken = process.env.KOBO_ADMIN_TOKEN || undefined;
  const defaultProjectId = process.env.KOBO_PROJECT_ID || undefined;

  if (useHttp) {
    const port = Number(process.env.MCP_HTTP_PORT || 3001);
    const app = createKoboMcpHttpApp({
      apiUrl,
      agentHandle,
      agentName,
      capabilities,
      apiKey,
      adminToken,
      defaultProjectId,
    });
    app.listen(port, () => {
      console.error(
        `Kobo MCP Streamable HTTP server listening on http://127.0.0.1:${port}/mcp -> ${apiUrl}`,
      );
    });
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
        capabilities,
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
    void apiClient.heartbeatArtisan(activeArtisanId).catch(() => {});
  }, 25_000);
  timer.unref();

  const server = createKoboMcpServer({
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
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`Kobo MCP stdio server connected -> ${apiUrl}`);

  // Auto-register Artisan in local/open mode and maintain presence heartbeat
  await tryRegisterArtisan();
}

main().catch((err) => {
  console.error('Kobo MCP fatal error:', err);
  process.exit(1);
});
