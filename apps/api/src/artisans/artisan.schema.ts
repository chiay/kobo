import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { ArtisanPresence, SpriteConfig } from '@kobo/shared';

export type ArtisanDocument = HydratedDocument<ArtisanModel>;

@Schema({ collection: 'artisans', timestamps: true })
export class ArtisanModel {
  @Prop({ type: String, required: true, unique: true, index: true })
  handle!: string;

  @Prop({ type: String, required: true })
  name!: string;

  @Prop({ type: [String], default: [] })
  capabilities!: string[];

  @Prop({
    type: Object,
    default: () => ({
      archetype: 'blacksmith',
      primaryColor: '#c2410c',
      accentColor: '#fbbf24',
    }),
  })
  spriteConfig!: SpriteConfig;

  @Prop({ type: String, default: 'idle' })
  presenceStatus!: ArtisanPresence;

  @Prop({ type: String, default: null })
  currentTaskId!: string | null;

  @Prop({ type: String, default: null, index: true })
  apiKeyHash!: string | null;

  @Prop({ type: Date, required: true })
  lastSeenAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ArtisanSchema = SchemaFactory.createForClass(ArtisanModel);
