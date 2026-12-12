import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { HttpModule } from '@nestjs/axios';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { CLOCK_TOKEN, SystemClock, type Clock } from './clock';
import { ProjectModel, ProjectSchema } from './projects/project.schema';
import { ProjectsService } from './projects/projects.service';
import { ProjectsController } from './projects/projects.controller';
import { ArtisanModel, ArtisanSchema } from './artisans/artisan.schema';
import { ArtisansService } from './artisans/artisans.service';
import { ArtisansController } from './artisans/artisans.controller';
import { KoboAuthGuard } from './artisans/kobo-auth.guard';
import { TaskModel, TaskSchema } from './tasks/task.schema';
import { TaskActivityModel, TaskActivitySchema } from './tasks/task-activity.schema';
import { TasksService } from './tasks/tasks.service';
import { TasksController } from './tasks/tasks.controller';
import { WorkshopSchedulerService } from './tasks/workshop-scheduler.service';
import { TelemetryService } from './tasks/telemetry.service';
import { WebhooksService } from './webhooks/webhooks.service';
import { EventsService } from './events/events.service';
import { TaskHandoffModel, TaskHandoffSchema } from './tasks/task-handoff.schema';
import { PlaybooksModule } from './playbooks/playbooks.module';
import { EventsController } from './events/events.controller';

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
    PlaybooksModule,
    HttpModule.register({ timeout: 4000, maxRedirects: 2 }),
    MongooseModule.forRootAsync({
      useFactory: () => buildMongooseOptions(),
    }),
    MongooseModule.forFeature([
      { name: ProjectModel.name, schema: ProjectSchema },
      { name: ArtisanModel.name, schema: ArtisanSchema },
      { name: TaskModel.name, schema: TaskSchema },
      { name: TaskActivityModel.name, schema: TaskActivitySchema },
      { name: TaskHandoffModel.name, schema: TaskHandoffSchema },
    ]),
  ],
  controllers: [ProjectsController, ArtisansController, TasksController, EventsController],
  providers: [
    { provide: CLOCK_TOKEN, useClass: SystemClock },
    { provide: APP_GUARD, useClass: KoboAuthGuard },
    ProjectsService,
    ArtisansService,
    TasksService,
    TelemetryService,
    WorkshopSchedulerService,
    WebhooksService,
    EventsService,
  ],
  exports: [
    ProjectsService,
    ArtisansService,
    TasksService,
    TelemetryService,
    WorkshopSchedulerService,
  ],
})
export class AppModule {}
