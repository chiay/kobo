import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { PlaybookVariable } from '@kobo/shared';

export type PlaybookDocument = HydratedDocument<PlaybookModel>;

@Schema({ collection: 'playbooks', timestamps: true })
export class PlaybookModel {
  /** Owning Project id, or `null` for a global Playbook. Always stored explicitly. */
  @Prop({ type: String, default: null, index: true })
  projectId!: string | null;

  @Prop({ type: String, required: true })
  slug!: string;

  @Prop({ type: String, required: true })
  title!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: String, required: true })
  template!: string;

  @Prop({ type: [Object], default: [] })
  variables!: PlaybookVariable[];

  @Prop({ type: [String], default: [] })
  tags!: string[];

  createdAt!: Date;
  updatedAt!: Date;
}

export const PlaybookSchema = SchemaFactory.createForClass(PlaybookModel);
// MongoDB treats null as a value in a unique index, so {projectId: null,
// slug} is unique among global Playbooks while the same slug may exist
// once per Project. Duplicate-key (11000) is mapped to 409 by the service.
PlaybookSchema.index({ projectId: 1, slug: 1 }, { unique: true });
