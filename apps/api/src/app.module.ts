import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { CLOCK_TOKEN, SystemClock, type Clock } from './clock';
import { ProjectsController } from './projects/projects.controller';
import { ArtisansController } from './artisans/artisans.controller';
import { KoboAuthGuard } from './artisans/kobo-auth.guard';
import { TasksController } from './tasks/tasks.controller';
import { EventsController } from './events/events.controller';
import { WorkshopCoreModule } from './workshop-core.module';
import { PlaybooksModule } from './playbooks/playbooks.module';
import { BlueprintsModule } from './blueprints/blueprints.module';
import { SchedulesModule } from './schedules/schedules.module';

export { CLOCK_TOKEN, SystemClock };
export type { Clock };

function buildMongooseOptions() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const dbName = process.env.MONGODB_DB_NAME || 'kobo';
  const hasCredentials = /mongodb(?:\+srv)?:\/\/[^/]+@/.test(uri);
  const authSource = process.env.MONGODB_AUTH_SOURCE || (hasCredentials ? 'admin' : undefined);
  return {
    uri,
    dbName,
    ...(authSource ? { authSource } : {}),
  };
}

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    MongooseModule.forRootAsync({
      useFactory: () => buildMongooseOptions(),
    }),
    WorkshopCoreModule,
    PlaybooksModule,
    BlueprintsModule,
    SchedulesModule,
  ],
  controllers: [ProjectsController, ArtisansController, TasksController, EventsController],
  providers: [{ provide: APP_GUARD, useClass: KoboAuthGuard }],
})
export class AppModule {}
