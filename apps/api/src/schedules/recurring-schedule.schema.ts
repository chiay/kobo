import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { ScheduleTargetKind, ScheduleTaskTemplate } from '@kobo/shared';

export type RecurringScheduleDocument = HydratedDocument<RecurringScheduleModel>;

/**
 * A firing lock older than this (with no heartbeat extension) is
 * reclaimable: the firer is presumed crashed. Shared by the schedules
 * service (claim/heartbeat) and the Blueprints service (delete/move
 * guard while a referencing schedule is firing).
 */
export const FIRING_LOCK_STALE_MS = 10 * 60_000;

@Schema({ collection: 'recurring_schedules', timestamps: true })
export class RecurringScheduleModel {
  @Prop({ type: String, required: true, index: true })
  projectId!: string;

  @Prop({ type: String, required: true })
  name!: string;

  @Prop({ type: String, required: true })
  cronExpression!: string;

  @Prop({ type: String, required: true, default: 'UTC' })
  timezone!: string;

  @Prop({ type: Boolean, default: true })
  enabled!: boolean;

  @Prop({ type: String, required: true })
  targetKind!: ScheduleTargetKind;

  /** Sanitized allowlist template; null unless targetKind is 'task'. */
  @Prop({ type: Object, default: null })
  taskTemplate!: ScheduleTaskTemplate | null;

  /** Canonical Blueprint id; null unless targetKind is 'blueprint'. */
  @Prop({ type: String, default: null })
  blueprintId!: string | null;

  @Prop({ type: Object, default: {} })
  blueprintVariables!: Record<string, string>;

  @Prop({ type: Boolean, default: true })
  skipIfPreviousActive!: boolean;

  /** Last firing that created Tasks; skips/failures do not move this. */
  @Prop({ type: Date, default: null })
  lastRunAt!: Date | null;

  /** Null while disabled; recomputed from now on enable/cron change. */
  @Prop({ type: Date, default: null })
  nextRunAt!: Date | null;

  @Prop({ type: String, default: null })
  lastCreatedTaskId!: string | null;

  @Prop({ type: [String], default: [] })
  lastCreatedTaskIds!: string[];

  @Prop({ type: Date, default: null })
  lastSkippedAt!: Date | null;

  @Prop({ type: String, default: null })
  lastError!: string | null;

  @Prop({ type: Number, default: 0 })
  runCount!: number;

  /**
   * Internal firing lock (not in the DTO): claimed atomically with
   * nextRunAt advancement so a manual trigger, a scheduler tick, and
   * another API instance cannot double-fire one schedule. A lock older
   * than the stale threshold is reclaimable (crashed firer).
   */
  @Prop({ type: Date, default: null })
  firingInProgressAt!: Date | null;

  @Prop({ type: String, default: null })
  firingToken!: string | null;

  /**
   * Internal crash-recovery intent (not in the DTO), written at claim
   * time before any Task is created: which slot/manual firing was
   * claimed and, incrementally as creation proceeds, the Task ids it
   * created. If the firer crashes, the next claim reconciles this
   * record into lastCreated* (so skipIfPreviousActive examines the
   * crashed firing's Tasks, not the previous one's) instead of
   * silently duplicating or losing the firing. Cleared on success,
   * skip, and recorded failure.
   */
  @Prop({ type: String, default: null })
  firingIntentToken!: string | null;

  @Prop({ type: Date, default: null })
  firingIntentAt!: Date | null;

  @Prop({ type: Boolean, default: false })
  firingIntentManual!: boolean;

  @Prop({ type: [String], default: [] })
  firingCreatedTaskIds!: string[];

  createdAt!: Date;
  updatedAt!: Date;
}

export const RecurringScheduleSchema = SchemaFactory.createForClass(RecurringScheduleModel);
RecurringScheduleSchema.index({ enabled: 1, nextRunAt: 1 });
RecurringScheduleSchema.index({ blueprintId: 1 });
RecurringScheduleSchema.index({ projectId: 1, createdAt: 1 });
