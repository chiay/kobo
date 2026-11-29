import express, { type Express, type Request, type Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createKoboMcpServer, type KoboMcpServerOptions } from './server.js';

export function createKoboMcpHttpHandler(baseOptions: KoboMcpServerOptions) {
  return async (req: Request, res: Response) => {
    const authHeader = req.header('authorization');
    const bearerKey = authHeader?.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : undefined;
    const handleHeader = req.header('x-kobo-artisan-handle') || undefined;

    const server = createKoboMcpServer({
      ...baseOptions,
      apiKey: bearerKey || baseOptions.apiKey,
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
  app.use(express.json());
  const handler = createKoboMcpHttpHandler(baseOptions);
  app.post('/mcp', handler);
  app.get('/mcp', handler);
  app.delete('/mcp', handler);
  return app;
}
