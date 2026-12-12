import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import {
  createEmptyUsageRollup,
  type ArtisanPresence,
  type ArtisanScope,
  type SpriteConfig,
  type UsageRollup,
} from '@kobo/shared';

export type ArtisanDocument = HydratedDocument<ArtisanModel>;

@Schema({ collection: 'artisans', timestamps: true })
export class ArtisanModel {
  @Prop({ type: String, required: true, unique: true, index: true })
  handle!: string;

  @Prop({ type: String, required: true })
  name!: string;

  @Prop({ type: [String], default: [] })
  capabilities!: string[];

  /**
   * RBAC scopes (ADR 0021). `default: undefined` is load-bearing: an
   * absent field means "never set" and resolves to
   * DEFAULT_ARTISAN_SCOPES, while an explicitly stored `[]` means no
   * scopes. Mongoose's implicit array default (`[]`) would erase that
   * distinction, so it is disabled here.
   */
  @Prop({ type: [String], default: undefined })
  scopes?: ArtisanScope[];

  /**
   * Project allowlist: absent/`null` = all Projects, `[]` = no
   * Projects. Same unset-vs-empty distinction as `scopes`.
   */
  @Prop({ type: [String], default: undefined })
  allowedProjectIds?: string[] | null;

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

  @Prop({ type: Number, default: 1 })
  maxConcurrentTasks!: number;

  @Prop({ type: [String], default: [], index: true })
  activeTaskIds!: string[];

  /**
   * Internal reservation timestamps keyed by Task id, stamped atomically
   * with each slot reservation. Lets stale-slot pruning tell a
   * just-reserved (not yet claimed) slot from a leaked one. Not exposed
   * in the Artisan DTO.
   */
  @Prop({ type: Object, default: () => ({}) })
  slotReservedAt!: Record<string, Date>;

  @Prop({ type: Object, default: () => createEmptyUsageRollup() })
  usageTotals!: UsageRollup;

  @Prop({ type: String, default: null, index: true })
  apiKeyHash!: string | null;

  @Prop({ type: Date, required: true })
  lastSeenAt!: Date;

  createdAt!: Date;
  updatedAt!: Date;
}

export const ArtisanSchema = SchemaFactory.createForClass(ArtisanModel);
