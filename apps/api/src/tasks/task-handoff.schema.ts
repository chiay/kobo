import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { DeliverableArtifact } from '@kobo/shared';

export type TaskHandoffDocument = HydratedDocument<TaskHandoffModel>;

@Schema({ collection: 'task_handoffs', timestamps: { createdAt: true, updatedAt: false } })
export class TaskHandoffModel {
  @Prop({ type: String, required: true, index: true })
  projectId!: string;

  @Prop({ type: String, required: true })
  fromTaskId!: string;

  /** Explicit downstream Tasks; `[]` = dependents blocked by `fromTaskId`. */
  @Prop({ type: [String], default: [] })
  toTaskIds!: string[];

  /** Server-derived author handle (or 'foreman'); never a raw body claim. */
  @Prop({ type: String, required: true })
  fromArtisan!: string;

  @Prop({ type: String, required: true })
  summary!: string;

  @Prop({ type: [String], default: [] })
  decisions!: string[];

  @Prop({ type: [String], default: [] })
  caveats!: string[];

  @Prop({ type: [String], default: [] })
  nextSteps!: string[];

  @Prop({ type: [Object], default: [] })
  artifacts!: DeliverableArtifact[];

  /**
   * Idempotency dedupe key (explicit client key or derived from the
   * completion usage key). Unique per source Task when present, so a
   * retried complete-with-handoff records exactly one Handoff.
   */
  @Prop({ type: String, default: null })
  dedupeKey!: string | null;

  createdAt!: Date;
}

export const TaskHandoffSchema = SchemaFactory.createForClass(TaskHandoffModel);
TaskHandoffSchema.index({ fromTaskId: 1, createdAt: -1 });
TaskHandoffSchema.index({ toTaskIds: 1, createdAt: -1 });
TaskHandoffSchema.index({ projectId: 1, createdAt: -1 });
TaskHandoffSchema.index(
  { fromTaskId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
);
