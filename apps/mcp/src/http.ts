import express, { type Express, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createKoboMcpServer, type KoboMcpServerOptions } from './server.js';

const LOOPBACK_MCP_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isAllowedMcpOrigin(origin: string | undefined, allowedOrigins?: string[]): boolean {
  if (!origin) {
    // Non-browser MCP clients (curl, SDKs) send no Origin. This is safe
    // only because standalone HTTP binds loopback by default and
    // per-request credentials are required (no silent inheritance).
    return true;
  }

  const configured =
    allowedOrigins ??
    process.env.KOBO_CORS_ORIGINS?.split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

  if (configured && configured.length > 0) {
    if (configured.includes('*')) {
      return true;
    }
    return configured.includes(origin);
  }

  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      LOOPBACK_MCP_HOSTNAMES.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/** Standalone MCP HTTP bind host: loopback unless explicitly widened. */
export function resolveMcpHttpBindHost(env: NodeJS.ProcessEnv = process.env): string {
  return env.MCP_HTTP_HOST?.trim() || '127.0.0.1';
}

export function isLoopbackBindHost(host: string): boolean {
  const normalized = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return (
    normalized === 'localhost' || normalized === '::1' || /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

export interface KoboMcpHttpOptions {
  /**
   * H3: by default an HTTP caller never inherits the server process's
   * configured credentials or claimed handle — each request must carry
   * its own Authorization / X-Kobo-Admin-Token header. Inheritance is
   * an explicit opt-in for trusted loopback-only deployments
   * (`KOBO_MCP_HTTP_INHERIT_CREDENTIALS=true` in the CLI).
   */
  inheritCredentials?: boolean;
}

export function createKoboMcpHttpHandler(
  baseOptions: KoboMcpServerOptions,
  httpOptions: KoboMcpHttpOptions = {},
) {
  const inherit = httpOptions.inheritCredentials === true;
  return async (req: Request, res: Response) => {
    if (!isAllowedMcpOrigin(req.header('origin'))) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    const authHeader = req.header('authorization');
    const bearerKey = authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim() || undefined
      : undefined;
    const adminToken = req.header('x-kobo-admin-token')?.trim() || undefined;
    const handleHeader = req.header('x-kobo-artisan-handle')?.trim() || undefined;

    const server = createKoboMcpServer({
      ...baseOptions,
      // Single credential per request: bearer wins, admin is forwarded
      // only when no bearer is present (KoboApiClient enforces this
      // too). Base credentials/handle are inherited only on opt-in.
      apiKey: bearerKey ?? (inherit ? baseOptions.apiKey : undefined),
      adminToken: bearerKey
        ? undefined
        : (adminToken ?? (inherit ? baseOptions.adminToken : undefined)),
      agentHandle: handleHeader ?? (inherit ? baseOptions.agentHandle : undefined),
      apiClient: undefined,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  };
}

export function createKoboMcpHttpApp(
  baseOptions: KoboMcpServerOptions,
  httpOptions: KoboMcpHttpOptions = {},
): Express {
  const app = express();
  app.use(express.json({ limit: '4mb' }));
  const handler = createKoboMcpHttpHandler(baseOptions, httpOptions);
  app.post('/mcp', handler);
  app.get('/mcp', handler);
  app.delete('/mcp', handler);
  return app;
}
