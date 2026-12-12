import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { ActivityKind, ActorType, TaskStatus, UsageMetrics } from '@kobo/shared';

export type TaskActivityDocument = HydratedDocument<TaskActivityModel>;

@Schema({ collection: 'task_activities', timestamps: { createdAt: true, updatedAt: false } })
export class TaskActivityModel {
  @Prop({ type: String, required: true, index: true })
  taskId!: string;

  @Prop({ type: String, required: true })
  actorType!: ActorType;

  @Prop({ type: String, required: true })
  actorId!: string;

  @Prop({ type: String, required: true })
  kind!: ActivityKind;

  @Prop({ type: String, required: true })
  message!: string;

  @Prop({ type: String, default: null })
  fromStatus!: TaskStatus | null;

  @Prop({ type: String, default: null })
  toStatus!: TaskStatus | null;

  @Prop({ type: Object, default: undefined })
  usage?: UsageMetrics;

  @Prop({ type: Object, default: undefined })
  metadata?: Record<string, unknown>;

  createdAt!: Date;
}

export const TaskActivitySchema = SchemaFactory.createForClass(TaskActivityModel);
// `_id` tiebreak makes the Timeline (createdAt, _id) cursor ordering
// index-served per Task; the actor index below stays for Artisan Stream.
TaskActivitySchema.index({ taskId: 1, createdAt: 1, _id: 1 });
TaskActivitySchema.index({ actorId: 1, createdAt: -1 });
TaskActivitySchema.index({ 'usage.model': 1, createdAt: -1 });
