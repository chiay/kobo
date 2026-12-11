import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  createDefaultReviewPolicy,
  type ProjectReviewPolicy,
  type WebhookSubscription,
} from '@kobo/shared';

export type ProjectDocument = HydratedDocument<ProjectModel>;

@Schema({ collection: 'projects', timestamps: true })
export class ProjectModel {
  @Prop({ type: String, required: true, unique: true, index: true })
  slug!: string;

  @Prop({ type: String, required: true })
  name!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: [Object], default: [] })
  webhooks!: WebhookSubscription[];

  @Prop({ type: Object, default: () => createDefaultReviewPolicy() })
  reviewPolicy!: ProjectReviewPolicy;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ProjectSchema = SchemaFactory.createForClass(ProjectModel);
