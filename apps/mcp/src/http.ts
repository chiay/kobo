import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createKoboMcpServer, type KoboMcpServerOptions } from './server.js';

const LOOPBACK_MCP_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
export const KOBO_MCP_MAX_BODY_BYTES = 4 * 1024 * 1024;
const KOBO_MCP_MAX_BODY_LIMIT = '4mb';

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

/**
 * M1 bound: Kobo publishes no change events, so listen streams are
 * pure held sockets. Cap concurrent subscriptions per handler far
 * below the SDK default (1024) and require a credential header to
 * open one (see the gate in `createKoboMcpFetchHandler`).
 */
export const KOBO_MCP_MAX_SUBSCRIPTIONS = 16;

function hasCredentialHeader(headers: Headers): boolean {
  const auth = headers.get('authorization')?.trim() ?? '';
  if (auth.toLowerCase().startsWith('bearer ') && auth.slice(7).trim().length > 0) return true;
  return (headers.get('x-kobo-admin-token')?.trim().length ?? 0) > 0;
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

/**
 * Dual-era MCP HTTP handler (ADR 0023): `createMcpHandler` serves the
 * 2026-07-28 revision per request and, by default, 2025-era traffic
 * through the stateless legacy fallback — the same factory backs both
 * eras, so the tool/resource/prompt surface cannot drift between them.
 *
 * The SDK handler performs no Origin/Host/token validation of its own
 * (`authInfo` is pass-through and Kobo does not use it — no SDK OAuth).
 * Credential resolution stays Kobo's, byte-for-byte the pre-v2 rule:
 * the factory reads the original request headers from `requestInfo`
 * and forwards a single credential (bearer Artisan key wins, admin
 * token only when no bearer is present, base credentials inherited
 * only on explicit opt-in). Origin validation and the JSON body
 * limit stay in front of the handler in the Express wrapper below.
 */
export function createKoboMcpFetchHandler(
  baseOptions: KoboMcpServerOptions,
  httpOptions: KoboMcpHttpOptions = {},
): McpHttpHandler {
  const inherit = httpOptions.inheritCredentials === true;
  const handler = createMcpHandler(
    (ctx) => {
      const headers = ctx.requestInfo?.headers;
      const authHeader = headers?.get('authorization') ?? undefined;
      const bearerKey = authHeader?.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim() || undefined
        : undefined;
      const adminToken = headers?.get('x-kobo-admin-token')?.trim() || undefined;
      const handleHeader = headers?.get('x-kobo-artisan-handle')?.trim() || undefined;

      return createKoboMcpServer({
        ...baseOptions,
        // Single credential per request: bearer wins, admin is
        // forwarded only when no bearer is present (KoboApiClient
        // enforces this too). Base credentials/handle are inherited
        // only on opt-in.
        apiKey: bearerKey ?? (inherit ? baseOptions.apiKey : undefined),
        adminToken: bearerKey
          ? undefined
          : (adminToken ?? (inherit ? baseOptions.adminToken : undefined)),
        agentHandle: handleHeader ?? (inherit ? baseOptions.agentHandle : undefined),
        apiClient: undefined,
      });
    },
    {
      // Explicit dual-era posture: modern per-request serving plus
      // stateless 2025-era fallback on the same endpoint. GET/DELETE
      // (2025 session operations) are answered 405 by the handler;
      // modern `subscriptions/listen` streams are served over SSE.
      legacy: 'stateless',
      maxSubscriptions: KOBO_MCP_MAX_SUBSCRIPTIONS,
      // Same 4 MiB bound the Express JSON parser enforces, applied
      // to bodies the handler reads itself (unparsed path).
      maxRequestBodySize: KOBO_MCP_MAX_BODY_BYTES,
      onerror: (error) => {
        console.error('Kobo MCP HTTP handler error:', error.message);
      },
    },
  );

  // M1 gate: `subscriptions/listen` holds an SSE stream indefinitely
  // and Kobo publishes no events on it, so an anonymous caller must
  // not be able to pin streams. Require a credential header (bearer
  // Artisan/viewer key or admin token — presence only; validity is
  // enforced by the API on any actual tool/resource call, and the
  // per-handler cap above bounds even credentialed abuse), unless
  // credential inheritance was explicitly opted into for a trusted
  // loopback deployment. All other methods keep existing semantics
  // (open local mode included).
  const innerFetch = handler.fetch;
  handler.fetch = async (request, options) => {
    if (!inherit && request.method === 'POST' && !hasCredentialHeader(request.headers)) {
      let method = request.headers.get('mcp-method')?.trim() || undefined;
      let id: unknown = null;
      if (!method || method === 'subscriptions/listen') {
        try {
          const body = (await request.clone().json()) as { method?: unknown; id?: unknown };
          method = method || (typeof body?.method === 'string' ? body.method : undefined);
          id = body?.id ?? null;
        } catch {
          // Unparseable body: the handler/parser owns that error.
        }
      }
      if (method === 'subscriptions/listen') {
        return Response.json(
          {
            jsonrpc: '2.0',
            id,
            error: {
              code: -32001,
              message: 'subscriptions/listen requires a credential header',
            },
          },
          { status: 401 },
        );
      }
    }
    return innerFetch(request, options);
  };
  return handler;
}

/**
 * M2: JSON body parser for `/mcp` whose failures answer in JSON-RPC
 * shape (`-32700` parse error / `-32600` for oversized bodies) and
 * never log the raw body — a malformed body may contain a
 * credential. Use everywhere `/mcp` is mounted (standalone app and
 * unified hosting) instead of bare `express.json()`.
 */
export function koboMcpJsonBodyParser(): [RequestHandler, ErrorRequestHandler] {
  const parse = express.json({ limit: KOBO_MCP_MAX_BODY_LIMIT });
  const onError: ErrorRequestHandler = (
    err: unknown,
    _req: Request,
    res: Response,
    next: NextFunction,
  ) => {
    const e = err as { type?: string; status?: number } | null;
    if (e && (e.type === 'entity.parse.failed' || e.type === 'entity.too.large')) {
      const tooLarge = e.type === 'entity.too.large';
      res.status(tooLarge ? 413 : 400).json({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: tooLarge ? -32600 : -32700,
          message: tooLarge ? 'Request body too large' : 'Parse error: invalid JSON',
        },
      });
      return;
    }
    next(err);
  };
  return [parse, onError];
}

export function createKoboMcpHttpHandler(
  baseOptions: KoboMcpServerOptions,
  httpOptions: KoboMcpHttpOptions = {},
) {
  const fetchHandler = createKoboMcpFetchHandler(baseOptions, httpOptions);
  const nodeHandler = toNodeHandler(fetchHandler, {
    maxRequestBodySize: KOBO_MCP_MAX_BODY_BYTES,
    onerror: (error) => {
      console.error('Kobo MCP HTTP adapter error:', error.message);
    },
  });
  const handler = async (req: Request, res: Response) => {
    if (!isAllowedMcpOrigin(req.header('origin'))) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    // Forward the pre-parsed body only when the JSON parser actually
    // consumed it. A POST with a non-JSON Content-Type must reach
    // the handler unparsed so the modern era's 415 validation (and
    // the 4 MiB bound) applies instead of being masked by an empty
    // parsed body.
    const contentType = req.header('content-type')?.toLowerCase() ?? '';
    const parsedBody =
      req.method === 'POST' && contentType.startsWith('application/json') ? req.body : undefined;
    await nodeHandler(req, res, parsedBody);
  };
  // M1: shutdown must tear down held listen streams, not just stop
  // accepting new requests. Callers wire this to server close.
  handler.close = () => fetchHandler.close();
  return handler;
}

export function createKoboMcpHttpApp(
  baseOptions: KoboMcpServerOptions,
  httpOptions: KoboMcpHttpOptions = {},
): Express {
  const app = express();
  app.use('/mcp', ...koboMcpJsonBodyParser());
  const handler = createKoboMcpHttpHandler(baseOptions, httpOptions);
  app.locals.closeMcpHandler = handler.close;
  app.post('/mcp', handler);
  app.get('/mcp', handler);
  app.delete('/mcp', handler);
  return app;
}
