import 'reflect-metadata';
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

dotenv.config();

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix('api');
  app.enableCors();

  const port = Number(process.env.PORT || 3000);
  await app.listen(port);
  console.log(`Kobo API listening on http://127.0.0.1:${port}/api`);
}

void bootstrap();
