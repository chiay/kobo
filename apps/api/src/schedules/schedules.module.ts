import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WorkshopCoreModule } from '../workshop-core.module';
import { BlueprintsModule } from '../blueprints/blueprints.module';
import { TaskModel, TaskSchema } from '../tasks/task.schema';
import { RecurringScheduleModel, RecurringScheduleSchema } from './recurring-schedule.schema';
import { SchedulesService } from './schedules.service';
import { SchedulesController } from './schedules.controller';
import { SCHEDULE_TRIGGER } from './schedule-trigger';

@Module({
  imports: [
    WorkshopCoreModule,
    BlueprintsModule,
    MongooseModule.forFeature([
      { name: RecurringScheduleModel.name, schema: RecurringScheduleSchema },
      { name: TaskModel.name, schema: TaskSchema },
    ]),
  ],
  controllers: [SchedulesController],
  providers: [SchedulesService, { provide: SCHEDULE_TRIGGER, useExisting: SchedulesService }],
  exports: [SchedulesService, SCHEDULE_TRIGGER],
})
export class SchedulesModule {}
