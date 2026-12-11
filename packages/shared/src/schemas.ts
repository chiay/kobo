import { z } from 'zod';
import {
  ARCHIVABLE_TASK_STATUSES,
  ARTISAN_ACCESSORIES,
  HAIR_STYLES,
  ROUTING_MODES,
  SKIN_TONES,
  SPRITE_ARCHETYPES,
  TASK_ARCHIVE_FILTERS,
  TASK_STATUSES,
  WORKSHOP_EVENT_TYPES,
} from './domain.js';

export const TaskStatusSchema = z.enum(TASK_STATUSES);
export const TaskArchiveFilterSchema = z.enum(TASK_ARCHIVE_FILTERS);
export const TaskPrioritySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export const SpriteArchetypeSchema = z.enum(SPRITE_ARCHETYPES);
export const SkinToneSchema = z.enum(SKIN_TONES);
export const HairStyleSchema = z.enum(HAIR_STYLES);
export const ArtisanAccessorySchema = z.enum(ARTISAN_ACCESSORIES);
export const WorkshopEventTypeSchema = z.enum(WORKSHOP_EVENT_TYPES);
export const RoutingModeSchema = z.enum(ROUTING_MODES);

export const UsageMetricsSchema = z.object({
  provider: z.string().min(1).max(64).optional(),
  model: z.string().min(1).max(120),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0).default(0),
  cacheWriteTokens: z.number().int().min(0).default(0),
  costUsd: z.number().finite().min(0).optional(),
  durationMs: z.number().int().min(0).optional(),
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export const SpriteConfigSchema = z.object({
  archetype: SpriteArchetypeSchema.default('blacksmith'),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#c2410c'),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#fbbf24'),
  skinTone: SkinToneSchema.optional(),
  hairStyle: HairStyleSchema.optional(),
  hairColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  accessory: ArtisanAccessorySchema.optional(),
});

export const WebhookSubscriptionInputSchema = z.object({
  url: z.url(),
  secret: z.string().min(4),
  events: z.array(WorkshopEventTypeSchema).min(1),
  enabled: z.boolean().default(true),
});

export const CreateProjectSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(''),
});

export const UpdateProjectSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
});

export const RegisterArtisanSchema = z.object({
  handle: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i),
  name: z.string().min(1).max(120),
  capabilities: z.array(z.string().min(1)).default([]),
  maxConcurrentTasks: z.number().int().min(1).max(20).default(1),
  spriteConfig: SpriteConfigSchema.optional(),
});

export const UpdateArtisanSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  capabilities: z.array(z.string().min(1)).optional(),
  maxConcurrentTasks: z.number().int().min(1).max(20).optional(),
  spriteConfig: SpriteConfigSchema.optional(),
});

export const TaskResultSchema = z.object({
  summary: z.string().min(1).max(4000),
  artifacts: z.array(z.string()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const CreateTaskSchema = z.object({
  projectId: z.string().min(1).optional(),
  parentTaskId: z.string().min(1).nullable().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).default(''),
  priority: TaskPrioritySchema.default(1),
  tags: z.array(z.string().min(1)).default([]),
  requiredCapabilities: z.array(z.string().min(1)).default([]),
  preferredCapabilities: z.array(z.string().min(1)).default([]),
  routingMode: RoutingModeSchema.default('strict'),
  blockedBy: z.array(z.string().min(1)).default([]),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  requireReview: z.boolean().default(false),
  leaseDurationSeconds: z.number().int().min(10).max(86400).default(900),
  maxRetries: z.number().int().min(0).max(20).default(3),
  budgetUsd: z.number().positive().nullable().optional(),
  actorId: z.string().min(1).optional(),
});

export const UpdateTaskSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10000).optional(),
  priority: TaskPrioritySchema.optional(),
  tags: z.array(z.string().min(1)).optional(),
  requiredCapabilities: z.array(z.string().min(1)).optional(),
  preferredCapabilities: z.array(z.string().min(1)).optional(),
  routingMode: RoutingModeSchema.optional(),
  blockedBy: z.array(z.string().min(1)).optional(),
  parentTaskId: z.string().min(1).nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  requireReview: z.boolean().optional(),
  leaseDurationSeconds: z.number().int().min(10).max(86400).optional(),
  maxRetries: z.number().int().min(0).max(20).optional(),
  budgetUsd: z.number().positive().nullable().optional(),
  actorId: z.string().min(1).optional(),
});

export const ListTasksQuerySchema = z.object({
  projectId: z.string().optional(),
  status: TaskStatusSchema.optional(),
  archived: TaskArchiveFilterSchema.optional(),
  assigneeId: z.string().optional(),
  parentTaskId: z.string().optional(),
  tag: z.string().optional(),
  capability: z.string().optional(),
  search: z.string().optional(),
  summaryOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});

export const GetTaskQuerySchema = z.object({
  includeSubtaskDescriptions: z.boolean().optional(),
});

export const ClaimNextTaskSchema = z.object({
  projectId: z.string().optional(),
  artisanId: z.string().optional(),
  capabilitiesOverride: z.array(z.string().min(1)).optional(),
});

export const ClaimTaskSchema = z.object({
  artisanId: z.string().optional(),
});

export const AssignTaskSchema = z.object({
  assigneeId: z.string().min(1),
});

export const PostTaskStatusSchema = z.object({
  message: z.string().min(1).max(4000),
  actorId: z.string().optional(),
  actorType: z.enum(['artisan', 'foreman', 'system']).optional(),
  usage: UsageMetricsSchema.optional(),
});

export const RequestReviewSchema = z.object({
  message: z.string().min(1).max(4000),
  actorId: z.string().optional(),
  usage: UsageMetricsSchema.optional(),
});

export const ResolveReviewSchema = z.object({
  decision: z.enum(['approve', 'request_changes']),
  message: z.string().max(4000).default(''),
  foremanId: z.string().default('foreman'),
});

export const CompleteTaskSchema = z.object({
  result: TaskResultSchema,
  actorId: z.string().optional(),
  usage: UsageMetricsSchema.optional(),
});

export const FailTaskSchema = z.object({
  reason: z.string().min(1).max(4000),
  actorId: z.string().optional(),
  usage: UsageMetricsSchema.optional(),
});

export const ReleaseTaskSchema = z.object({
  note: z.string().max(2000).default(''),
  actorId: z.string().optional(),
});

export const ArchiveCompletedTasksSchema = z.object({
  projectId: z.string().min(1).optional(),
});

export type CreateProjectInput = z.input<typeof CreateProjectSchema>;
export type UpdateProjectInput = z.input<typeof UpdateProjectSchema>;
export type WebhookSubscriptionInput = z.input<typeof WebhookSubscriptionInputSchema>;
export type RegisterArtisanInput = z.input<typeof RegisterArtisanSchema>;
export type UpdateArtisanInput = z.input<typeof UpdateArtisanSchema>;
export type CreateTaskInput = z.input<typeof CreateTaskSchema>;
export type UpdateTaskInput = z.input<typeof UpdateTaskSchema>;
export type ListTasksQuery = z.input<typeof ListTasksQuerySchema>;
export type GetTaskQuery = z.input<typeof GetTaskQuerySchema>;
export type ResolveReviewInput = z.input<typeof ResolveReviewSchema>;
export type ArchiveCompletedTasksInput = z.input<typeof ArchiveCompletedTasksSchema>;
export type UsageMetricsInput = z.input<typeof UsageMetricsSchema>;

function computeSchemaFingerprint(): string {
  const schemas = {
    createProject: CreateProjectSchema,
    updateProject: UpdateProjectSchema,
    webhookSubscriptionInput: WebhookSubscriptionInputSchema,
    registerArtisan: RegisterArtisanSchema,
    updateArtisan: UpdateArtisanSchema,
    spriteConfig: SpriteConfigSchema,
    usageMetrics: UsageMetricsSchema,
    taskResult: TaskResultSchema,
    createTask: CreateTaskSchema,
    updateTask: UpdateTaskSchema,
    listTasksQuery: ListTasksQuerySchema,
    getTaskQuery: GetTaskQuerySchema,
    claimNextTask: ClaimNextTaskSchema,
    claimTask: ClaimTaskSchema,
    assignTask: AssignTaskSchema,
    postTaskStatus: PostTaskStatusSchema,
    requestReview: RequestReviewSchema,
    resolveReview: ResolveReviewSchema,
    completeTask: CompleteTaskSchema,
    failTask: FailTaskSchema,
    releaseTask: ReleaseTaskSchema,
    archiveCompletedTasks: ArchiveCompletedTasksSchema,
  };

  const jsonSchemas = Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [
      name,
      z.toJSONSchema(schema, { unrepresentable: 'any' }),
    ]),
  );

  const descriptor = JSON.stringify({
    schemas: jsonSchemas,
    taskStatuses: TASK_STATUSES,
    archivableTaskStatuses: ARCHIVABLE_TASK_STATUSES,
    taskArchiveFilters: TASK_ARCHIVE_FILTERS,
    spriteArchetypes: SPRITE_ARCHETYPES,
    skinTones: SKIN_TONES,
    hairStyles: HAIR_STYLES,
    artisanAccessories: ARTISAN_ACCESSORIES,
    routingModes: ROUTING_MODES,
    workshopEventTypes: WORKSHOP_EVENT_TYPES,
  });

  let hash = 0x811c9dc5;
  for (let i = 0; i < descriptor.length; i++) {
    hash ^= descriptor.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const KOBO_SCHEMA_VERSION = `0.2.0-alpha+${computeSchemaFingerprint()}`;
