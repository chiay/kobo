import fs from 'node:fs';
import path from 'node:path';
import express, {
  type ErrorRequestHandler,
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type { INestApplication } from '@nestjs/common';
import { createKoboMcpHttpHandler, koboMcpJsonBodyParser } from '@kobo/mcp';

export interface UnifiedHostingOptions {
  getPort: () => number;
  serveStaticDir?: string;
  enableUnifiedMcp?: boolean;
}

export function configureUnifiedHosting(
  app: INestApplication,
  options: UnifiedHostingOptions,
): void {
  const expressApp = app.getHttpAdapter().getInstance() as Express;

  if (options.enableUnifiedMcp) {
    // One dual-era handler per bound port (ADR 0023): the factory
    // still builds a fresh MCP server per request with that
    // request's own credential, but the handler (and its
    // subscriptions/listen bus) is shared across requests.
    let cached: { port: number; handler: ReturnType<typeof createKoboMcpHttpHandler> } | null =
      null;
    const closeCachedHandler = async () => {
      const current = cached;
      cached = null;
      if (current) {
        await current.handler.close().catch(() => {});
      }
    };
    expressApp.locals.closeMcpHandler = closeCachedHandler;
    const origClose = app.close.bind(app);
    app.close = async () => {
      await closeCachedHandler();
      return origClose();
    };
    const mcpRoute = async (req: Request, res: Response, next: NextFunction) => {
      try {
        const port = options.getPort();
        if (!cached || cached.port !== port) {
          // Tear down held listen streams on the replaced handler.
          if (cached) void cached.handler.close().catch(() => {});
          // No server credentials are configured here and none are
          // inherited: each /mcp request must carry its own credential
          // (H2/H3). In open mode the API's local trust boundary applies.
          cached = {
            port,
            handler: createKoboMcpHttpHandler(
              { apiUrl: `http://127.0.0.1:${port}/api` },
              { inheritCredentials: false },
            ),
          };
        }
        await cached.handler(req, res);
      } catch (err) {
        next(err);
      }
    };
    // Isolate `jsonParser` inside a Router so NestJS's ExpressAdapter
    // does not see a top-level `jsonParser` layer on app.router.stack and
    // skip registering its own JSON parser for /api/* when useBodyParser
    // was not called explicitly. Mount the 4-arg error handler directly
    // on `expressApp` at `/mcp` so Express still invokes it when an earlier
    // global `useBodyParser` throws `entity.parse.failed`/`entity.too.large`
    // (3-arg Routers are skipped during Express error dispatch).
    const [mcpJsonParser, mcpJsonError] = koboMcpJsonBodyParser();
    const mcpRouter = express.Router();
    mcpRouter.use(mcpJsonParser);
    mcpRouter.post('/', mcpRoute);
    mcpRouter.get('/', mcpRoute);
    mcpRouter.delete('/', mcpRoute);
    expressApp.use('/mcp', mcpRouter);
    expressApp.use('/mcp', mcpJsonError as unknown as ErrorRequestHandler);
  }

  if (options.serveStaticDir && fs.existsSync(options.serveStaticDir)) {
    const resolvedDir = path.resolve(options.serveStaticDir);
    const indexHtml = path.join(resolvedDir, 'index.html');
    expressApp.use(express.static(resolvedDir));
    expressApp.use((req: Request, res: Response, next: NextFunction) => {
      if (
        req.method === 'GET' &&
        !req.path.startsWith('/api') &&
        !req.path.startsWith('/mcp') &&
        fs.existsSync(indexHtml)
      ) {
        res.sendFile(indexHtml);
        return;
      }
      next();
    });
  }
}
