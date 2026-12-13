import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { BlueprintTaskNode, PlaybookVariable } from '@kobo/shared';

export type TaskBlueprintDocument = HydratedDocument<TaskBlueprintModel>;

@Schema({ collection: 'task_blueprints', timestamps: true })
export class TaskBlueprintModel {
  /** Owning Project id, or `null` for a global Blueprint. Always stored explicitly. */
  @Prop({ type: String, default: null, index: true })
  projectId!: string | null;

  @Prop({ type: String, required: true })
  slug!: string;

  @Prop({ type: String, required: true })
  name!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: [Object], default: [] })
  variables!: PlaybookVariable[];

  @Prop({ type: [Object], default: [] })
  nodes!: BlueprintTaskNode[];

  @Prop({ type: Boolean, default: false })
  createParentWrapper!: boolean;

  createdAt!: Date;
  updatedAt!: Date;
}

export const TaskBlueprintSchema = SchemaFactory.createForClass(TaskBlueprintModel);
// MongoDB treats null as a value in a unique index, so {projectId: null,
// slug} is unique among global Blueprints while the same slug may exist
// once per Project. Duplicate-key (11000) is mapped to 409 by the service.
TaskBlueprintSchema.index({ projectId: 1, slug: 1 }, { unique: true });
