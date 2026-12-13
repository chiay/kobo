import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { HttpModule } from '@nestjs/axios';
import { CLOCK_TOKEN, SystemClock } from './clock';
import { ProjectModel, ProjectSchema } from './projects/project.schema';
import { ProjectsService } from './projects/projects.service';
import { ArtisanModel, ArtisanSchema } from './artisans/artisan.schema';
import { ArtisansService } from './artisans/artisans.service';
import { TaskModel, TaskSchema } from './tasks/task.schema';
import { TaskActivityModel, TaskActivitySchema } from './tasks/task-activity.schema';
import { TaskHandoffModel, TaskHandoffSchema } from './tasks/task-handoff.schema';
import { TasksService } from './tasks/tasks.service';
import { WorkshopSchedulerService } from './tasks/workshop-scheduler.service';
import { TelemetryService } from './tasks/telemetry.service';
import { WebhooksService } from './webhooks/webhooks.service';
import { EventsService } from './events/events.service';

/**
 * Core workshop providers (Projects/Artisans/Tasks/scheduler/events),
 * extracted from AppModule's former flat provider list so feature
 * modules (Blueprints, Schedules) can depend on TasksService without
 * duplicating instances — a second WorkshopSchedulerService would run
 * a second tick timer. Exactly one instance of each provider exists,
 * owned here and exported.
 */
@Module({
  imports: [
    HttpModule.register({ timeout: 4000, maxRedirects: 2 }),
    MongooseModule.forFeature([
      { name: ProjectModel.name, schema: ProjectSchema },
      { name: ArtisanModel.name, schema: ArtisanSchema },
      { name: TaskModel.name, schema: TaskSchema },
      { name: TaskActivityModel.name, schema: TaskActivitySchema },
      { name: TaskHandoffModel.name, schema: TaskHandoffSchema },
    ]),
  ],
  providers: [
    { provide: CLOCK_TOKEN, useClass: SystemClock },
    ProjectsService,
    ArtisansService,
    TasksService,
    TelemetryService,
    WorkshopSchedulerService,
    WebhooksService,
    EventsService,
  ],
  exports: [
    CLOCK_TOKEN,
    ProjectsService,
    ArtisansService,
    TasksService,
    TelemetryService,
    WorkshopSchedulerService,
    EventsService,
  ],
})
export class WorkshopCoreModule {}
