import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { INestApplication } from '@nestjs/common';
import { createKoboMcpHttpHandler } from '@kobo/mcp';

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
    const mcpRoute = async (req: Request, res: Response, next: NextFunction) => {
      try {
        const port = options.getPort();
        // No server credentials are configured here and none are
        // inherited: each /mcp request must carry its own credential
        // (H2/H3). In open mode the API's local trust boundary applies.
        const handler = createKoboMcpHttpHandler(
          { apiUrl: `http://127.0.0.1:${port}/api` },
          { inheritCredentials: false },
        );
        await handler(req, res);
      } catch (err) {
        next(err);
      }
    };
    expressApp.post('/mcp', express.json({ limit: '4mb' }), mcpRoute);
    expressApp.get('/mcp', mcpRoute);
    expressApp.delete('/mcp', mcpRoute);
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
