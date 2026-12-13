import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WorkshopCoreModule } from '../workshop-core.module';
import { TaskBlueprintModel, TaskBlueprintSchema } from './task-blueprint.schema';
import { BlueprintsService } from './blueprints.service';
import { BlueprintsController } from './blueprints.controller';
import {
  RecurringScheduleModel,
  RecurringScheduleSchema,
} from '../schedules/recurring-schedule.schema';

@Module({
  imports: [
    WorkshopCoreModule,
    MongooseModule.forFeature([
      { name: TaskBlueprintModel.name, schema: TaskBlueprintSchema },
      // Registered here (not via SchedulesModule, which imports this
      // module) so Blueprint delete/move can guard/disable referencing
      // Recurring Schedules without a provider cycle.
      { name: RecurringScheduleModel.name, schema: RecurringScheduleSchema },
    ]),
  ],
  controllers: [BlueprintsController],
  providers: [BlueprintsService],
  exports: [BlueprintsService],
})
export class BlueprintsModule {}
