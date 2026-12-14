import 'reflect-metadata';
import './load-env';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureUnifiedHosting } from './unified-hosting';
import { authBootWarnings, resolveAuthConfig, resolveBindHost } from './artisans/auth-config';

function sanitizeMongoTarget(): string {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const dbName = process.env.MONGODB_DB_NAME || 'kobo';
  try {
    const parsed = new URL(uri);
    return `${parsed.host}/${dbName}`;
  } catch {
    return dbName;
  }
}

const LOOPBACK_CORS_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function isAllowedCorsOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return true;
  }

  const configured = process.env.KOBO_CORS_ORIGINS?.trim();
  if (configured === '*') {
    return true;
  }
  if (configured) {
    const allowed = configured
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
    return allowed.includes(origin);
  }

  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      LOOPBACK_CORS_HOSTNAMES.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Deliverable content caps (20 x 50k chars, 1M aggregate) need more
  // than Express's 100kb default JSON body limit.
  app.useBodyParser('json', { limit: '4mb' });
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) =>
      callback(null, isAllowedCorsOrigin(origin)),
  });

  const port = Number(process.env.PORT || 3000);
  configureUnifiedHosting(app, {
    getPort: () => port,
    serveStaticDir: process.env.SERVE_STATIC_DIR,
    enableUnifiedMcp: process.env.ENABLE_UNIFIED_MCP === 'true',
  });

  // Secure default (H4): bind loopback unless HOST explicitly opts
  // into a wider interface (Docker images set HOST=0.0.0.0 inside the
  // container and require auth). Open mode on a non-loopback bind is
  // a network Foreman — warn loudly at boot.
  const bindHost = resolveBindHost();
  for (const warning of authBootWarnings(resolveAuthConfig(), bindHost)) {
    console.warn(warning);
  }
  app.enableShutdownHooks();
  await app.listen(port, bindHost);
  console.log(
    `Connected to MongoDB (${sanitizeMongoTarget()}) — Kobo API listening on http://${bindHost}:${port}/api`,
  );
}

void bootstrap();
