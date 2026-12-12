import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  createEmptyUsageRollup,
  type ReviewChecklistItem,
  type ReviewRound,
  type RoutingMode,
  type TaskPriority,
  type TaskResult,
  type TaskStatus,
  type UsageRollup,
} from '@kobo/shared';

export type TaskDocument = HydratedDocument<TaskModel>;

@Schema({ collection: 'tasks', timestamps: true })
export class TaskModel {
  @Prop({ type: String, required: true, index: true })
  projectId!: string;

  @Prop({ type: String, default: null, index: true })
  parentTaskId!: string | null;

  @Prop({ type: String, required: true })
  title!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: String, required: true, default: 'ready', index: true })
  status!: TaskStatus;

  @Prop({ type: Number, required: true, default: 1 })
  priority!: TaskPriority;

  @Prop({ type: [String], default: [] })
  tags!: string[];

  @Prop({ type: [String], default: [] })
  requiredCapabilities!: string[];

  @Prop({ type: [String], default: [] })
  preferredCapabilities!: string[];

  @Prop({ type: String, default: 'strict' })
  routingMode!: RoutingMode;

  @Prop({ type: [String], default: [] })
  blockedBy!: string[];

  @Prop({ type: Date, default: null })
  scheduledAt!: Date | null;

  @Prop({ type: Boolean, default: false })
  requireReview!: boolean;

  @Prop({ type: String, default: null })
  assigneeId!: string | null;

  @Prop({ type: Number, default: 900 })
  leaseDurationSeconds!: number;

  @Prop({ type: Date, default: null })
  leaseExpiresAt!: Date | null;

  @Prop({ type: Number, default: 0 })
  retryCount!: number;

  @Prop({ type: Number, default: 3 })
  maxRetries!: number;

  @Prop({ type: Number, default: null })
  budgetUsd!: number | null;

  @Prop({ type: Object, default: () => createEmptyUsageRollup() })
  usageTotals!: UsageRollup;

  @Prop({ type: Date, default: null })
  unroutableNotifiedAt!: Date | null;

  /** Internal deduplication keys for usage submissions; not exposed in DTOs. */
  @Prop({ type: [String], default: [] })
  usageIdempotencyKeys!: string[];

  @Prop({ type: Object, default: null })
  result!: TaskResult | null;

  @Prop({ type: [Object], default: [] })
  reviewChecklist!: ReviewChecklistItem[];

  @Prop({ type: [Object], default: [] })
  reviewRounds!: ReviewRound[];

  @Prop({ type: Number, default: 0 })
  revisionCount!: number;

  @Prop({ type: String, default: null })
  preferredAssigneeId!: string | null;

  @Prop({ type: String, default: null })
  failureReason!: string | null;

  /**
   * Internal optimistic-concurrency version, incremented on every
   * lifecycle-significant write. Atomic transitions condition on the
   * snapshot's version so a stale caller cannot overwrite a newer round
   * (ABA race). Not exposed in DTOs.
   */
  @Prop({ type: Number, default: 0 })
  stateVersion!: number;

  @Prop({ type: Date, default: null })
  archivedAt!: Date | null;

  /** Server-derived creator (handle or 'foreman'); null on legacy Tasks. */
  @Prop({ type: String, default: null })
  createdBy!: string | null;

  createdAt!: Date;
  updatedAt!: Date;
}

export const TaskSchema = SchemaFactory.createForClass(TaskModel);
// Timeline: covered `_id`-only Project Task set + summary ordering.
TaskSchema.index({ projectId: 1, updatedAt: -1, _id: -1 });
TaskSchema.index({ projectId: 1, parentTaskId: 1 });
TaskSchema.index({ projectId: 1, archivedAt: 1, status: 1 });
TaskSchema.index({ projectId: 1, status: 1, priority: -1, createdAt: 1 });
TaskSchema.index({ status: 1, leaseExpiresAt: 1 });
TaskSchema.index({ status: 1, scheduledAt: 1 });
TaskSchema.index({ blockedBy: 1 });
TaskSchema.index({ status: 1, archivedAt: 1, priority: -1, createdAt: 1 });
