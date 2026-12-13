import { z } from 'zod';
import {
  ARCHIVABLE_TASK_STATUSES,
  ARTISAN_ACCESSORIES,
  ARTISAN_SCOPES,
  DEFAULT_ARTISAN_SCOPES,
  DELIVERABLE_KINDS,
  HAIR_STYLES,
  ROUTING_MODES,
  SCHEDULE_TARGET_KINDS,
  SKIN_TONES,
  SPRITE_ARCHETYPES,
  TASK_ARCHIVE_FILTERS,
  TASK_STATUSES,
  WORKSHOP_EVENT_TYPES,
  extractTemplateVariables,
  validateBlueprintDefinition,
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
export const ArtisanScopeSchema = z.enum(ARTISAN_SCOPES);

export const DeliverableKindSchema = z.enum(DELIVERABLE_KINDS);

/**
 * Handles that would collide with built-in actor identities or routes.
 * `health` is reserved so no Artisan/Project/Playbook slug can shadow
 * the public `GET /api/health` route segment (ADR 0021 addendum).
 */
export const RESERVED_ARTISAN_HANDLES = ['foreman', 'viewer', 'system', 'health'] as const;
export const RESERVED_SLUGS = ['health'] as const;
const OBJECT_ID_HEX_PATTERN = /^[0-9a-f]{24}$/;

/** Bounded string arrays: caps stop storage/prompt flooding via list fields. */
export const CapabilityListSchema = z.array(z.string().min(1).max(100)).max(50);
export const TagListSchema = z.array(z.string().min(1).max(64)).max(50);
export const BlockedByListSchema = z.array(z.string().min(1).max(128)).max(50);

/**
 * Playbook template variables use `{{name}}` placeholders. Every
 * placeholder must be declared in `variables` (and names must be
 * unique) so prompts never render an undeclared hole.
 */
export function extractPlaybookTemplateVariables(template: string): string[] {
  return extractTemplateVariables(template);
}
export function validatePlaybookVariables(
  template: string,
  variables: Array<{ name: string }>,
): string | null {
  const names = variables.map((v) => v.name);
  if (new Set(names).size !== names.length) return 'Playbook variable names must be unique';
  const declared = new Set(names);
  const undeclared = extractPlaybookTemplateVariables(template).filter((n) => !declared.has(n));
  if (undeclared.length) {
    return `Playbook template uses undeclared variables: ${undeclared.join(', ')}`;
  }
  return null;
}

export const DeliverableArtifactSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  kind: DeliverableKindSchema,
  label: z.string().min(1).max(200),
  // Only http(s) URIs: deliverable links are rendered as anchors/images in
  // the dashboard, so javascript:/data: schemes must never be stored.
  uri: z
    .string()
    .min(1)
    .max(2000)
    .regex(/^https?:\/\//i, 'uri must use http:// or https://')
    .optional(),
  content: z.string().max(50000).optional(),
  mimeType: z.string().min(1).max(120).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const ReviewChecklistItemInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  label: z.string().min(1).max(300),
  required: z.boolean().default(true),
  checked: z.boolean().default(false),
  note: z.string().max(500).optional(),
});

export const ReviewCommentInputSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  artifactId: z.string().min(1).max(64).optional(),
  checklistItemId: z.string().min(1).max(64).optional(),
  body: z.string().min(1).max(2000),
});

export const ProjectReviewPolicySchema = z.object({
  defaultRequireReview: z.boolean().default(false),
  autoApproveMaxPriority: TaskPrioritySchema.nullable().default(null),
  autoApproveTags: z.array(z.string().min(1).max(100)).max(50).default([]),
  requireReviewTags: z.array(z.string().min(1).max(100)).max(50).default([]),
  requireAllChecklistItems: z.boolean().default(false),
});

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

/**
 * Partial review-policy patch: omitted fields keep their stored values
 * (no Zod defaults), so PATCHing one policy field cannot reset the rest.
 */
export const ProjectReviewPolicyPatchSchema = z.object({
  defaultRequireReview: z.boolean().optional(),
  autoApproveMaxPriority: TaskPrioritySchema.nullable().optional(),
  autoApproveTags: z.array(z.string().min(1).max(100)).max(50).optional(),
  requireReviewTags: z.array(z.string().min(1).max(100)).max(50).optional(),
  requireAllChecklistItems: z.boolean().optional(),
});

export const CreateProjectSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9-]+$/)
    .refine(
      (slug) =>
        !(RESERVED_SLUGS as readonly string[]).includes(slug) &&
        // A 24-hex slug is indistinguishable from an ObjectId in
        // id-or-slug resolution and would shadow another Project's id.
        !OBJECT_ID_HEX_PATTERN.test(slug),
      {
        message: 'slug is reserved',
      },
    ),
  name: z.string().min(1).max(120),
  description: z.string().max(1000).default(''),
  reviewPolicy: ProjectReviewPolicySchema.optional(),
});

export const UpdateProjectSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(1000).optional(),
  reviewPolicy: ProjectReviewPolicyPatchSchema.optional(),
});

export const RegisterArtisanSchema = z.object({
  // Handles are lowercase-normalized by the API at registration so case
  // variants cannot mint a second identity; 24-hex handles would shadow
  // ObjectId lookups and reserved handles would impersonate built-in
  // actors. (No Zod transform here: the MCP tool input schema is derived
  // from this shape and must stay JSON-Schema representable.)
  handle: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i)
    .refine(
      (handle) => {
        const normalized = handle.toLowerCase();
        return (
          !(RESERVED_ARTISAN_HANDLES as readonly string[]).includes(normalized) &&
          !OBJECT_ID_HEX_PATTERN.test(normalized)
        );
      },
      { message: 'handle is reserved' },
    ),
  name: z.string().min(1).max(120),
  capabilities: CapabilityListSchema.default([]),
  maxConcurrentTasks: z.number().int().min(1).max(20).default(1),
  spriteConfig: SpriteConfigSchema.optional(),
});

/**
 * Foreman-only Artisan patch. `scopes`/`allowedProjectIds` live here and
 * deliberately NOT on RegisterArtisanSchema: self-registration can never
 * set or widen its own RBAC grant (unknown keys are stripped there).
 * `scopes: []` = no scopes; `allowedProjectIds: null` = all Projects,
 * `[]` = no Projects.
 */
export const UpdateArtisanSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  capabilities: CapabilityListSchema.optional(),
  maxConcurrentTasks: z.number().int().min(1).max(20).optional(),
  spriteConfig: SpriteConfigSchema.optional(),
  scopes: z.array(ArtisanScopeSchema).max(ARTISAN_SCOPES.length).optional(),
  allowedProjectIds: z.array(z.string().min(1).max(128)).max(500).nullable().optional(),
});

export const PlaybookVariableSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_]+$/),
  description: z.string().max(300).default(''),
  required: z.boolean().default(false),
  defaultValue: z.string().max(500).optional(),
});

/**
 * Playbook/Blueprint slug. A 24-hex slug is forbidden: id-or-slug
 * resolution tries the ObjectId first, so such a slug would be
 * shadowed by (and could shadow) another document's id (L1).
 */
const SlugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9_-]+$/)
  .refine(
    (slug) =>
      !(RESERVED_SLUGS as readonly string[]).includes(slug) && !OBJECT_ID_HEX_PATTERN.test(slug),
    {
      message: 'slug is reserved',
    },
  );

export const CreatePlaybookSchema = z
  .object({
    /** Project id or slug; `null`/omitted creates a global Playbook. */
    projectId: z.string().min(1).max(128).nullable().optional(),
    slug: SlugSchema,
    title: z.string().min(1).max(160),
    description: z.string().max(500).default(''),
    template: z.string().min(1).max(20000),
    variables: z.array(PlaybookVariableSchema).max(50).default([]),
    tags: TagListSchema.default([]),
  })
  .superRefine((data, ctx) => {
    const problem = validatePlaybookVariables(data.template, data.variables);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['variables'] });
  });

/**
 * Playbook patch with no Zod defaults: omitted fields keep their stored
 * values (a `.partial()` of the create schema would risk defaults
 * resetting description/variables/tags on a one-field PATCH).
 */
export const UpdatePlaybookSchema = z
  .object({
    projectId: z.string().min(1).max(128).nullable().optional(),
    slug: SlugSchema.optional(),
    title: z.string().min(1).max(160).optional(),
    description: z.string().max(500).optional(),
    template: z.string().min(1).max(20000).optional(),
    variables: z.array(PlaybookVariableSchema).max(50).optional(),
    tags: TagListSchema.optional(),
  })
  .superRefine((data, ctx) => {
    // Partial patches are validated against the merged document in the
    // service; here catch duplicate names and, when both sides are
    // present, undeclared template variables.
    if (data.variables) {
      const names = data.variables.map((v) => v.name);
      if (new Set(names).size !== names.length) {
        ctx.addIssue({
          code: 'custom',
          message: 'Playbook variable names must be unique',
          path: ['variables'],
        });
      } else if (data.template) {
        const problem = validatePlaybookVariables(data.template, data.variables);
        if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['variables'] });
      }
    }
  });

export const ListPlaybooksQuerySchema = z.object({
  projectId: z.string().min(1).max(128).optional(),
  /** Narrow selection (e.g. MCP prompt assembly) instead of dumping all. */
  tag: z.string().min(1).max(64).optional(),
  slug: SlugSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});

export const CreateTaskHandoffSchema = z.object({
  /** Explicit downstream Tasks (same Project); empty = dependents of the source. */
  toTaskIds: z.array(z.string().min(1).max(128)).max(50).default([]),
  summary: z.string().min(1).max(4000),
  decisions: z.array(z.string().min(1).max(1000)).max(50).default([]),
  caveats: z.array(z.string().min(1).max(1000)).max(50).default([]),
  nextSteps: z.array(z.string().min(1).max(1000)).max(50).default([]),
  artifacts: z.array(DeliverableArtifactSchema).max(20).default([]),
  actorId: z.string().min(1).optional(),
  /** Dedupe key: retries with the same key return the recorded Handoff. */
  idempotencyKey: z.string().min(1).max(128).optional(),
});

export const TaskResultSchema = z.object({
  summary: z.string().min(1).max(4000),
  artifacts: z.array(z.string()).optional(),
  deliverables: z.array(DeliverableArtifactSchema).max(20).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export const CreateTaskSchema = z.object({
  projectId: z.string().min(1).optional(),
  parentTaskId: z.string().min(1).nullable().optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).default(''),
  priority: TaskPrioritySchema.default(1),
  tags: TagListSchema.default([]),
  requiredCapabilities: CapabilityListSchema.default([]),
  preferredCapabilities: CapabilityListSchema.default([]),
  routingMode: RoutingModeSchema.default('strict'),
  blockedBy: BlockedByListSchema.default([]),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  requireReview: z.boolean().default(false),
  leaseDurationSeconds: z.number().int().min(10).max(86400).default(900),
  maxRetries: z.number().int().min(0).max(20).default(3),
  budgetUsd: z.number().positive().nullable().optional(),
  reviewChecklist: z.array(ReviewChecklistItemInputSchema).max(100).default([]),
  actorId: z.string().min(1).optional(),
});

export const UpdateTaskSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10000).optional(),
  priority: TaskPrioritySchema.optional(),
  tags: TagListSchema.optional(),
  requiredCapabilities: CapabilityListSchema.optional(),
  preferredCapabilities: CapabilityListSchema.optional(),
  routingMode: RoutingModeSchema.optional(),
  blockedBy: BlockedByListSchema.optional(),
  parentTaskId: z.string().min(1).nullable().optional(),
  scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  requireReview: z.boolean().optional(),
  leaseDurationSeconds: z.number().int().min(10).max(86400).optional(),
  maxRetries: z.number().int().min(0).max(20).optional(),
  budgetUsd: z.number().positive().nullable().optional(),
  reviewChecklist: z.array(ReviewChecklistItemInputSchema).max(100).optional(),
  actorId: z.string().min(1).optional(),
});

/**
 * Bounded `{{variable}}` value record: at most 50 entries, identifier
 * keys, values capped so interpolation cannot flood Task titles or
 * descriptions (interpolated lengths are re-validated at instantiate).
 */
export const VariableValuesSchema = z
  .record(z.string().regex(/^[a-zA-Z0-9_]{1,64}$/), z.string().max(2000))
  .refine((values) => Object.keys(values).length <= 50, {
    message: 'At most 50 variable values may be provided',
  });

export const BlueprintTaskNodeSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).default(''),
  priority: TaskPrioritySchema.default(1),
  tags: TagListSchema.default([]),
  requiredCapabilities: CapabilityListSchema.default([]),
  preferredCapabilities: CapabilityListSchema.default([]),
  routingMode: RoutingModeSchema.default('strict'),
  requireReview: z.boolean().default(false),
  budgetUsd: z.number().finite().positive().max(1_000_000).nullable().default(null),
  dependsOnKeys: z
    .array(
      z
        .string()
        .min(1)
        .max(64)
        .regex(/^[a-z0-9_-]+$/i),
    )
    .max(50)
    .default([]),
  reviewChecklist: z
    .array(z.object({ label: z.string().min(1).max(300), required: z.boolean().default(true) }))
    .max(100)
    .default([]),
});

export const CreateBlueprintSchema = z
  .object({
    /** Project id or slug; `null`/omitted creates a global Blueprint. */
    projectId: z.string().min(1).max(128).nullable().optional(),
    slug: SlugSchema,
    name: z.string().min(1).max(160),
    description: z.string().max(1000).default(''),
    variables: z.array(PlaybookVariableSchema).max(50).default([]),
    nodes: z.array(BlueprintTaskNodeSchema).min(1).max(50),
    createParentWrapper: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    const problem = validateBlueprintDefinition(data.nodes, data.variables);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['nodes'] });
  });

/**
 * Blueprint patch with no Zod defaults (a `.partial()` of the create
 * schema would risk defaults resetting fields on a one-field PATCH,
 * cf. UpdatePlaybookSchema). The merged document is validated in the
 * service; here catch what is decidable from the patch alone.
 */
export const UpdateBlueprintSchema = z
  .object({
    projectId: z.string().min(1).max(128).nullable().optional(),
    slug: SlugSchema.optional(),
    name: z.string().min(1).max(160).optional(),
    description: z.string().max(1000).optional(),
    variables: z.array(PlaybookVariableSchema).max(50).optional(),
    nodes: z.array(BlueprintTaskNodeSchema).max(50).optional(),
    createParentWrapper: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.nodes !== undefined && data.nodes.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'nodes must not be empty', path: ['nodes'] });
      return;
    }
    if (data.nodes && data.variables) {
      const problem = validateBlueprintDefinition(data.nodes, data.variables);
      if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['nodes'] });
    } else if (data.nodes) {
      // Node-internal structure (keys/refs/cycle) is decidable without
      // the stored variables; undeclared-variable checks need the merge.
      const problem = validateBlueprintDefinition(
        data.nodes,
        [
          ...new Set(
            data.nodes.flatMap((n) => [
              ...extractTemplateVariables(n.title),
              ...extractTemplateVariables(n.description),
            ]),
          ),
        ].map((name) => ({ name })),
      );
      if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['nodes'] });
    } else if (data.variables) {
      const names = data.variables.map((v) => v.name);
      if (new Set(names).size !== names.length) {
        ctx.addIssue({
          code: 'custom',
          message: 'Blueprint variable names must be unique',
          path: ['variables'],
        });
      }
    }
  });

export const ListBlueprintsQuerySchema = z.object({
  projectId: z.string().min(1).max(128).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});

export const InstantiateBlueprintSchema = z.object({
  /** Target Project id or slug. */
  projectId: z.string().min(1).max(128),
  variables: VariableValuesSchema.default({}),
  parentTaskId: z.string().min(1).max(128).nullable().optional(),
  titlePrefix: z.string().max(80).optional(),
});

/**
 * Single-Task template for a Recurring Schedule: an allowlist derived
 * from CreateTaskSchema with every identity/structure field removed
 * (projectId comes from the Schedule; actorId, parentTaskId, blockedBy,
 * and scheduledAt can never be smuggled into a firing) and strict mode
 * so unknown keys (assigneeId, status, ...) are rejected, not stored.
 * Checklist items are re-normalized server-side (ids dropped, always
 * unchecked) before storage and again at firing time.
 */
export const ScheduleTaskTemplateSchema = CreateTaskSchema.omit({
  projectId: true,
  parentTaskId: true,
  blockedBy: true,
  scheduledAt: true,
  actorId: true,
}).strict();

const CRON_5_FIELD_REGEX = /^(\S+\s+){4}\S+$/;
const CronExpressionSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(CRON_5_FIELD_REGEX, 'Expected 5-field cron expression');

export const ScheduleTargetKindSchema = z.enum(SCHEDULE_TARGET_KINDS);

export const CreateRecurringScheduleSchema = z
  .object({
    name: z.string().min(1).max(160),
    cronExpression: CronExpressionSchema,
    timezone: z.string().min(1).max(64).default('UTC'),
    enabled: z.boolean().default(true),
    targetKind: ScheduleTargetKindSchema,
    taskTemplate: ScheduleTaskTemplateSchema.nullable().optional(),
    blueprintId: z.string().min(1).max(128).nullable().optional(),
    blueprintVariables: VariableValuesSchema.default({}),
    skipIfPreviousActive: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.targetKind === 'task') {
      if (!data.taskTemplate) {
        ctx.addIssue({
          code: 'custom',
          message: 'Provide taskTemplate when targetKind="task"',
          path: ['taskTemplate'],
        });
      }
      if (data.blueprintId) {
        ctx.addIssue({
          code: 'custom',
          message: 'blueprintId must be omitted when targetKind="task"',
          path: ['blueprintId'],
        });
      }
    } else {
      if (!data.blueprintId) {
        ctx.addIssue({
          code: 'custom',
          message: 'Provide blueprintId when targetKind="blueprint"',
          path: ['blueprintId'],
        });
      }
      if (data.taskTemplate) {
        ctx.addIssue({
          code: 'custom',
          message: 'taskTemplate must be omitted when targetKind="blueprint"',
          path: ['taskTemplate'],
        });
      }
    }
  });

/**
 * Schedule patch with no Zod defaults. `targetKind` may change only
 * together with the matching target payload (or when a payload for the
 * new kind is already stored); the merged document is validated in the
 * service, which also clears the now-irrelevant target field.
 */
export const UpdateRecurringScheduleSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  cronExpression: CronExpressionSchema.optional(),
  timezone: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
  targetKind: ScheduleTargetKindSchema.optional(),
  taskTemplate: ScheduleTaskTemplateSchema.nullable().optional(),
  blueprintId: z.string().min(1).max(128).nullable().optional(),
  blueprintVariables: VariableValuesSchema.optional(),
  skipIfPreviousActive: z.boolean().optional(),
});

export const ListSchedulesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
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
  offset: z.number().int().min(0).max(10000).optional(),
});

export const GetTaskQuerySchema = z.object({
  includeSubtaskDescriptions: z.boolean().optional(),
  /** Most-recent activities returned (chronological within the page). */
  activityLimit: z.number().int().min(1).max(1000).optional(),
  subtaskLimit: z.number().int().min(1).max(1000).optional(),
});

export const ClaimNextTaskSchema = z.object({
  projectId: z.string().optional(),
  artisanId: z.string().optional(),
  capabilitiesOverride: CapabilityListSchema.optional(),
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
  deliverables: z.array(DeliverableArtifactSchema).max(20).default([]),
  checkedChecklistIds: z.array(z.string().min(1).max(64)).max(100).optional(),
});

export const ResolveReviewSchema = z.object({
  decision: z.enum(['approve', 'request_changes']),
  message: z.string().max(4000).default(''),
  foremanId: z.string().default('foreman'),
  comments: z.array(ReviewCommentInputSchema).max(50).default([]),
  checklistUpdates: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        checked: z.boolean(),
        note: z.string().max(500).optional(),
      }),
    )
    .max(100)
    .optional(),
  reassignToSameArtisan: z.boolean().default(true),
});

export const CompleteTaskSchema = z.object({
  result: TaskResultSchema,
  actorId: z.string().optional(),
  usage: UsageMetricsSchema.optional(),
  deliverables: z.array(DeliverableArtifactSchema).max(20).default([]),
  checkedChecklistIds: z.array(z.string().min(1).max(64)).max(100).optional(),
  /** Optional Handoff recorded before downstream dependents unblock. */
  handoff: CreateTaskHandoffSchema.omit({ actorId: true }).optional(),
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

export const ListProjectTimelineQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(500),
  /** `recent` returns the newest `limit` events (still chronological). */
  window: z.enum(['earliest', 'recent']).optional(),
  /**
   * Opaque page cursor from a previous response's `nextCursor`
   * (base64url). With `window=recent` it pages to strictly older
   * events; with the earliest window to strictly newer ones. The API
   * validates the decoded payload and rejects malformed cursors 400.
   */
  cursor: z
    .string()
    .min(1)
    .max(256)
    .regex(/^[A-Za-z0-9_-]+$/, 'cursor is malformed')
    .optional(),
});

export const ListArtisanActivitiesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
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
export type DeliverableArtifactInput = z.input<typeof DeliverableArtifactSchema>;
export type ReviewChecklistItemInput = z.input<typeof ReviewChecklistItemInputSchema>;
export type ReviewCommentInput = z.input<typeof ReviewCommentInputSchema>;
export type ProjectReviewPolicyInput = z.input<typeof ProjectReviewPolicySchema>;
export type ListProjectTimelineQuery = z.input<typeof ListProjectTimelineQuerySchema>;
export type ListArtisanActivitiesQuery = z.input<typeof ListArtisanActivitiesQuerySchema>;
export type CreatePlaybookInput = z.input<typeof CreatePlaybookSchema>;
export type UpdatePlaybookInput = z.input<typeof UpdatePlaybookSchema>;
export type ListPlaybooksQuery = z.input<typeof ListPlaybooksQuerySchema>;
export type CreateTaskHandoffInput = z.input<typeof CreateTaskHandoffSchema>;
export type PlaybookVariableInput = z.input<typeof PlaybookVariableSchema>;
export type CreateBlueprintInput = z.input<typeof CreateBlueprintSchema>;
export type UpdateBlueprintInput = z.input<typeof UpdateBlueprintSchema>;
export type ListBlueprintsQuery = z.input<typeof ListBlueprintsQuerySchema>;
export type InstantiateBlueprintInput = z.input<typeof InstantiateBlueprintSchema>;
export type ScheduleTaskTemplateInput = z.input<typeof ScheduleTaskTemplateSchema>;
export type CreateRecurringScheduleInput = z.input<typeof CreateRecurringScheduleSchema>;
export type UpdateRecurringScheduleInput = z.input<typeof UpdateRecurringScheduleSchema>;
export type ListSchedulesQuery = z.input<typeof ListSchedulesQuerySchema>;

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
    deliverableArtifact: DeliverableArtifactSchema,
    reviewChecklistItemInput: ReviewChecklistItemInputSchema,
    reviewCommentInput: ReviewCommentInputSchema,
    projectReviewPolicy: ProjectReviewPolicySchema,
    projectReviewPolicyPatch: ProjectReviewPolicyPatchSchema,
    listProjectTimelineQuery: ListProjectTimelineQuerySchema,
    listArtisanActivitiesQuery: ListArtisanActivitiesQuerySchema,
    artisanScope: ArtisanScopeSchema,
    playbookVariable: PlaybookVariableSchema,
    createPlaybook: CreatePlaybookSchema,
    updatePlaybook: UpdatePlaybookSchema,
    listPlaybooksQuery: ListPlaybooksQuerySchema,
    createTaskHandoff: CreateTaskHandoffSchema,
    variableValues: VariableValuesSchema,
    blueprintTaskNode: BlueprintTaskNodeSchema,
    createBlueprint: CreateBlueprintSchema,
    updateBlueprint: UpdateBlueprintSchema,
    listBlueprintsQuery: ListBlueprintsQuerySchema,
    instantiateBlueprint: InstantiateBlueprintSchema,
    scheduleTaskTemplate: ScheduleTaskTemplateSchema,
    scheduleTargetKind: ScheduleTargetKindSchema,
    createRecurringSchedule: CreateRecurringScheduleSchema,
    updateRecurringSchedule: UpdateRecurringScheduleSchema,
    listSchedulesQuery: ListSchedulesQuerySchema,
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
    deliverableKinds: DELIVERABLE_KINDS,
    artisanScopes: ARTISAN_SCOPES,
    defaultArtisanScopes: DEFAULT_ARTISAN_SCOPES,
    scheduleTargetKinds: SCHEDULE_TARGET_KINDS,
  });

  let hash = 0x811c9dc5;
  for (let i = 0; i < descriptor.length; i++) {
    hash ^= descriptor.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const KOBO_SCHEMA_VERSION = `0.2.0-alpha+${computeSchemaFingerprint()}`;
