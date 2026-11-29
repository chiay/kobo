import 'reflect-metadata';
import './load-env';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureUnifiedHosting } from './unified-hosting';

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

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors();

  const port = Number(process.env.PORT || 3000);
  configureUnifiedHosting(app, {
    getPort: () => port,
    serveStaticDir: process.env.SERVE_STATIC_DIR,
    enableUnifiedMcp: process.env.ENABLE_UNIFIED_MCP === 'true',
  });

  await app.listen(port, '0.0.0.0');
  console.log(
    `Connected to MongoDB (${sanitizeMongoTarget()}) — Kobo API listening on http://127.0.0.1:${port}/api`,
  );
}

void bootstrap();
