import 'reflect-metadata';
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureUnifiedHosting } from './unified-hosting';

dotenv.config();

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

  await app.listen(port);
  console.log(`Kobo API listening on http://127.0.0.1:${port}/api`);
}

void bootstrap();
