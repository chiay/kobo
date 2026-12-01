import express, { type Express, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createKoboMcpServer, type KoboMcpServerOptions } from './server.js';

const LOOPBACK_MCP_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isAllowedMcpOrigin(origin: string | undefined, allowedOrigins?: string[]): boolean {
  if (!origin) {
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

export function createKoboMcpHttpHandler(baseOptions: KoboMcpServerOptions) {
  return async (req: Request, res: Response) => {
    if (!isAllowedMcpOrigin(req.header('origin'))) {
      res.status(403).json({ error: 'Forbidden origin' });
      return;
    }

    const authHeader = req.header('authorization');
    const bearerKey = authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    const adminToken = req.header('x-kobo-admin-token')?.trim() || undefined;
    const handleHeader = req.header('x-kobo-artisan-handle') || undefined;

    const server = createKoboMcpServer({
      ...baseOptions,
      apiKey: bearerKey || baseOptions.apiKey,
      adminToken: adminToken || baseOptions.adminToken,
      agentHandle: handleHeader || baseOptions.agentHandle,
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

export function createKoboMcpHttpApp(baseOptions: KoboMcpServerOptions): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  const handler = createKoboMcpHttpHandler(baseOptions);
  app.post('/mcp', handler);
  app.get('/mcp', handler);
  app.delete('/mcp', handler);
  return app;
}
