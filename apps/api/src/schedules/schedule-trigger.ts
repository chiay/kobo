/**
 * Token + contract the WorkshopSchedulerService uses to fire due
 * Recurring Schedules from tick() without a provider cycle
 * (Scheduler -> Schedules -> Tasks -> Scheduler). SchedulesService is
 * bound to this token in SchedulesModule; the scheduler resolves it
 * lazily through ModuleRef, so the core module never imports the
 * schedules feature.
 */
export const SCHEDULE_TRIGGER = Symbol('SCHEDULE_TRIGGER');

export interface ScheduleTriggerCounts {
  triggered: number;
  skipped: number;
  failed: number;
}

export interface ScheduleTrigger {
  triggerDueSchedules(now?: Date): Promise<ScheduleTriggerCounts>;
}
