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
  id: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional client-supplied artifact identifier (auto-generated if omitted).'),
  kind: DeliverableKindSchema.describe(
    'Artifact category: pr, diff, file, log, screenshot, markdown, or link.',
  ),
  label: z
    .string()
    .min(1)
    .max(200)
    .describe('Short human-readable label describing the deliverable.'),
  // Only http(s) URIs: deliverable links are rendered as anchors/images in
  // the dashboard, so javascript:/data: schemes must never be stored.
  uri: z
    .string()
    .min(1)
    .max(2000)
    .regex(/^https?:\/\//i, 'uri must use http:// or https://')
    .optional()
    .describe('Optional http:// or https:// URL pointing to the deliverable.'),
  content: z
    .string()
    .max(50000)
    .optional()
    .describe('Optional inline text, diff, log, or markdown content (up to 50,000 chars).'),
  mimeType: z
    .string()
    .min(1)
    .max(120)
    .optional()
    .describe('Optional MIME type for the artifact content or URI (e.g., "text/plain").'),
  metadata: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Optional structured key-value metadata attached to the deliverable.'),
});

export const ReviewChecklistItemInputSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional checklist item identifier (auto-generated if omitted).'),
  label: z.string().min(1).max(300).describe('Acceptance criterion or verification item text.'),
  required: z
    .boolean()
    .describe('Whether this item must be checked before completing the Task.')
    .default(true),
  checked: z
    .boolean()
    .describe('Whether this checklist item is currently marked complete.')
    .default(false),
  note: z
    .string()
    .max(500)
    .optional()
    .describe('Optional note or verification detail for this checklist item.'),
});

export const ReviewCommentInputSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional comment identifier (auto-generated if omitted).'),
  artifactId: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional deliverable artifact ID this comment references.'),
  checklistItemId: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional checklist item ID this comment references.'),
  body: z
    .string()
    .min(1)
    .max(2000)
    .describe('Review comment text explaining requested feedback or approval notes.'),
});

export const ProjectReviewPolicySchema = z.object({
  defaultRequireReview: z
    .boolean()
    .describe('Whether Tasks in this Project require Foreman review by default.')
    .default(false),
  autoApproveMaxPriority: TaskPrioritySchema.nullable()
    .describe(
      'Maximum Task priority allowed to auto-approve (0=Low, 1=Medium, 2=High, 3=Urgent); null disables priority-based auto-approval.',
    )
    .default(null),
  autoApproveTags: z
    .array(z.string().min(1).max(100))
    .max(50)
    .describe('Tags that allow a Task to auto-approve unless overridden by requireReviewTags.')
    .default([]),
  requireReviewTags: z
    .array(z.string().min(1).max(100))
    .max(50)
    .describe('Tags that always force Foreman review on completion.')
    .default([]),
  requireAllChecklistItems: z
    .boolean()
    .describe('Whether every checklist item must be checked before approval or completion.')
    .default(false),
});

export const UsageMetricsSchema = z.object({
  provider: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe('Optional LLM provider name (e.g., "anthropic", "openai", "google").'),
  model: z.string().min(1).max(120).describe('Model identifier used for the reported step.'),
  inputTokens: z.number().int().min(0).describe('Non-cached input tokens consumed.'),
  outputTokens: z.number().int().min(0).describe('Output tokens generated.'),
  cacheReadTokens: z
    .number()
    .int()
    .min(0)
    .describe('Prompt cache read tokens consumed.')
    .default(0),
  cacheWriteTokens: z
    .number()
    .int()
    .min(0)
    .describe('Prompt cache write tokens consumed.')
    .default(0),
  costUsd: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe('Optional explicit USD cost; computed from server pricing when omitted.'),
  durationMs: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Optional wall-clock duration in milliseconds for the reported step.'),
  idempotencyKey: z
    .string()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional deduplication key so retried usage reports are counted once.'),
});

export const SpriteConfigSchema = z.object({
  archetype: SpriteArchetypeSchema.describe(
    'Pixel-art workshop craft archetype: blacksmith, scribe, carpenter, or alchemist.',
  ).default('blacksmith'),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .describe('Primary outfit color as a 6-digit hex code (#RRGGBB).')
    .default('#c2410c'),
  accentColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .describe('Accent/trim color as a 6-digit hex code (#RRGGBB).')
    .default('#fbbf24'),
  skinTone: SkinToneSchema.optional().describe('Optional pixel-art sprite skin tone preset.'),
  hairStyle: HairStyleSchema.optional().describe('Optional pixel-art sprite hairstyle preset.'),
  hairColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .describe('Optional hair color as a 6-digit hex code (#RRGGBB).'),
  accessory: ArtisanAccessorySchema.optional().describe('Optional headwear/face accessory preset.'),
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
    )
    .describe(
      'Unique URL-safe Project slug (lowercase letters, digits, hyphens). "health" and 24-hex ObjectId-like strings are forbidden.',
    ),
  name: z.string().min(1).max(120).describe('Human-readable display name for the Project.'),
  description: z
    .string()
    .max(1000)
    .describe('Optional summary of the Project goals and scope.')
    .default(''),
  reviewPolicy: ProjectReviewPolicySchema.optional().describe(
    'Optional default review and auto-approval policy for Tasks in this Project.',
  ),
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
    )
    .describe(
      'Unique Artisan handle (alphanumeric, hyphens, underscores; lowercase-normalized). Reserved handles ("foreman", "viewer", "system", "health") and 24-hex strings are forbidden.',
    ),
  name: z.string().min(1).max(120).describe('Human-readable display name for the Artisan.'),
  capabilities: CapabilityListSchema.describe(
    'Capability tags advertised by this Artisan for task routing (e.g., ["typescript", "lang:ts"]).',
  ).default([]),
  maxConcurrentTasks: z
    .number()
    .int()
    .min(1)
    .max(20)
    .describe('Maximum number of in_progress Tasks this Artisan may hold concurrently (1–20).')
    .default(1),
  spriteConfig: SpriteConfigSchema.optional().describe(
    'Optional pixel-art sprite appearance configuration for the Workshop Stage.',
  ),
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
  toTaskIds: z
    .array(z.string().min(1).max(128))
    .max(50)
    .describe(
      'Optional same-Project downstream Task IDs to target; when empty, targets all Tasks blocked by the source Task.',
    )
    .default([]),
  summary: z
    .string()
    .min(1)
    .max(4000)
    .describe('Concise summary of what was completed and where outputs live.'),
  decisions: z
    .array(z.string().min(1).max(1000))
    .max(50)
    .describe('Key decisions downstream Artisans should honor as context.')
    .default([]),
  caveats: z
    .array(z.string().min(1).max(1000))
    .max(50)
    .describe('Risks, edge cases, or unverified assumptions to watch out for.')
    .default([]),
  nextSteps: z
    .array(z.string().min(1).max(1000))
    .max(50)
    .describe('Concrete starting actions for the next Artisan.')
    .default([]),
  artifacts: z
    .array(DeliverableArtifactSchema)
    .max(20)
    .describe('Typed deliverable artifacts referenced by this Handoff (max 20).')
    .default([]),
  actorId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Optional actor handle override (server derives author from authenticated identity).',
    ),
  /** Dedupe key: retries with the same key return the recorded Handoff. */
  idempotencyKey: z
    .string()
    .min(1)
    .max(128)
    .optional()
    .describe('Optional deduplication key; retries with the same key return the existing Handoff.'),
});

export const TaskResultSchema = z.object({
  summary: z
    .string()
    .min(1)
    .max(4000)
    .describe('Concise summary of the completed work, changes made, and verification results.'),
  artifacts: z
    .array(z.string())
    .optional()
    .describe('Optional list of plain-text artifact references, paths, or URLs.'),
  deliverables: z
    .array(DeliverableArtifactSchema)
    .max(20)
    .optional()
    .describe('Optional typed deliverable artifacts (max 20).'),
  metadata: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Optional structured key-value result metadata.'),
});

export const CreateTaskSchema = z.object({
  projectId: z
    .string()
    .min(1)
    .optional()
    .describe('Target Project ObjectId or slug (defaults to "default").'),
  parentTaskId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe('Optional parent Task ID when creating a Subtask; null for a top-level Task.'),
  title: z.string().min(1).max(200).describe('Concise, action-oriented Task title.'),
  description: z
    .string()
    .max(10000)
    .describe('Detailed Markdown work order, requirements, and acceptance criteria.')
    .default(''),
  priority: TaskPrioritySchema.describe(
    'Task priority: 0=Low, 1=Medium, 2=High, 3=Urgent.',
  ).default(1),
  tags: TagListSchema.describe(
    'Categorization tags used for filtering and review policies.',
  ).default([]),
  requiredCapabilities: CapabilityListSchema.describe(
    'Capabilities an Artisan must match when routingMode is "strict" (wildcards like "lang:*" supported).',
  ).default([]),
  preferredCapabilities: CapabilityListSchema.describe(
    'Capabilities used to boost claim scoring without hard-blocking unmatched Artisans.',
  ).default([]),
  routingMode: RoutingModeSchema.describe(
    'Capability matching mode: "strict" (require all requiredCapabilities) or "prefer_match" (score preference only).',
  ).default('strict'),
  blockedBy: BlockedByListSchema.describe(
    'Task IDs that must complete before this Task transitions from pending to ready.',
  ).default([]),
  scheduledAt: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe(
      'Optional ISO-8601 timestamp with timezone offset holding the Task pending until due.',
    ),
  requireReview: z
    .boolean()
    .describe('Whether completing this Task routes it to awaiting_review for Foreman sign-off.')
    .default(false),
  leaseDurationSeconds: z
    .number()
    .int()
    .min(10)
    .max(86400)
    .describe('Claim Lease duration in seconds before expiry (10–86400; default 900).')
    .default(900),
  maxRetries: z
    .number()
    .int()
    .min(0)
    .max(20)
    .describe('Maximum automatic retry attempts after failure or lease expiry (0–20).')
    .default(3),
  budgetUsd: z
    .number()
    .positive()
    .nullable()
    .optional()
    .describe('Optional positive USD spend cap for this Task; null disables budget gating.'),
  reviewChecklist: z
    .array(ReviewChecklistItemInputSchema)
    .max(100)
    .describe('Structured acceptance checklist items for self-check and Foreman review.')
    .default([]),
  actorId: z
    .string()
    .min(1)
    .optional()
    .describe('Optional creator actor handle (defaults to the active session handle).'),
});

export const UpdateTaskSchema = z.object({
  title: z.string().min(1).max(200).optional().describe('Updated Task title.'),
  description: z.string().max(10000).optional().describe('Updated Markdown work order.'),
  priority: TaskPrioritySchema.optional().describe(
    'Updated priority: 0=Low, 1=Medium, 2=High, 3=Urgent.',
  ),
  tags: TagListSchema.optional().describe('Replacement list of Task tags.'),
  requiredCapabilities: CapabilityListSchema.optional().describe(
    'Replacement required capability tags (wildcards like "lang:*" supported).',
  ),
  preferredCapabilities: CapabilityListSchema.optional().describe(
    'Replacement preferred capability tags for claim scoring.',
  ),
  routingMode: RoutingModeSchema.optional().describe(
    'Updated capability routing mode: "strict" or "prefer_match".',
  ),
  blockedBy: BlockedByListSchema.optional().describe(
    'Replacement list of blocker Task IDs (cycles are rejected).',
  ),
  parentTaskId: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe('Updated parent Task ID, or null to detach as a top-level Task.'),
  scheduledAt: z.iso
    .datetime({ offset: true })
    .nullable()
    .optional()
    .describe('Updated ISO-8601 hold timestamp with offset, or null to clear the schedule.'),
  requireReview: z
    .boolean()
    .optional()
    .describe('Whether completion requires Foreman review (may be restricted for Artisans).'),
  leaseDurationSeconds: z
    .number()
    .int()
    .min(10)
    .max(86400)
    .optional()
    .describe('Updated Claim Lease duration in seconds (10–86400).'),
  maxRetries: z
    .number()
    .int()
    .min(0)
    .max(20)
    .optional()
    .describe('Updated maximum retry count (0–20).'),
  budgetUsd: z
    .number()
    .positive()
    .nullable()
    .optional()
    .describe('Updated positive USD spend cap, or null to clear (may be restricted for Artisans).'),
  reviewChecklist: z
    .array(ReviewChecklistItemInputSchema)
    .max(100)
    .optional()
    .describe('Replacement review checklist (frozen while in_progress or awaiting_review).'),
  actorId: z
    .string()
    .min(1)
    .optional()
    .describe('Optional actor handle for audit logging (defaults to the active session handle).'),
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
  projectId: z
    .string()
    .min(1)
    .max(128)
    .describe('Target Project ObjectId or slug where the Task tree will be created.'),
  variables: VariableValuesSchema.describe(
    'Map of {{variable}} placeholder names to substitution strings defined by the Blueprint.',
  ).default({}),
  parentTaskId: z
    .string()
    .min(1)
    .max(128)
    .nullable()
    .optional()
    .describe('Optional parent Task ID under which the instantiated Tasks should be nested.'),
  titlePrefix: z
    .string()
    .max(80)
    .optional()
    .describe('Optional prefix prepended to every generated Task title.'),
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
  projectId: z.string().optional().describe('Filter by Project ObjectId or slug.'),
  status: TaskStatusSchema.optional().describe('Filter by Task lifecycle status.'),
  archived: TaskArchiveFilterSchema.optional().describe(
    'Archive filter: "active" (default, unarchived only), "archived", or "all".',
  ),
  assigneeId: z.string().optional().describe('Filter by assigned Artisan handle.'),
  parentTaskId: z.string().optional().describe('Filter by parent Task ID to list Subtasks.'),
  tag: z.string().optional().describe('Filter to Tasks containing this exact tag.'),
  capability: z
    .string()
    .optional()
    .describe('Filter to Tasks requiring or preferring this capability.'),
  search: z
    .string()
    .optional()
    .describe('Case-insensitive substring search across Task title and description.'),
  summaryOnly: z
    .boolean()
    .optional()
    .describe('When true, omits full descriptions/results to reduce response size.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .optional()
    .describe('Maximum number of Tasks to return (1–500).'),
  offset: z
    .number()
    .int()
    .min(0)
    .max(10000)
    .optional()
    .describe('Number of matching Tasks to skip for pagination (0–10000).'),
});

export const GetTaskQuerySchema = z.object({
  includeSubtaskDescriptions: z
    .boolean()
    .optional()
    .describe('When true, includes full descriptions on returned subtask summaries.'),
  /** Most-recent activities returned (chronological within the page). */
  activityLimit: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe('Maximum number of most-recent activity entries to return (1–1000).'),
  subtaskLimit: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .describe('Maximum number of subtask summaries to return (1–1000).'),
});

export const ClaimNextTaskSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe('Optional Project ObjectId or slug to restrict which ready Tasks are considered.'),
  artisanId: z
    .string()
    .optional()
    .describe('Optional Artisan handle claiming the Task (defaults to the active session handle).'),
  capabilitiesOverride: CapabilityListSchema.optional().describe(
    'Optional subset of registered capabilities to narrow routing for this claim only.',
  ),
});

export const ClaimTaskSchema = z.object({
  artisanId: z
    .string()
    .optional()
    .describe('Optional Artisan handle claiming the Task (defaults to the active session handle).'),
});

export const AssignTaskSchema = z.object({
  assigneeId: z.string().min(1).describe('Registered Artisan handle to assign the Task to.'),
});

export const PostTaskStatusSchema = z.object({
  message: z
    .string()
    .min(1)
    .max(4000)
    .describe('Progress update message to append to the Task activity log.'),
  actorId: z
    .string()
    .optional()
    .describe('Optional actor handle override (defaults to the active session handle).'),
  actorType: z
    .enum(['artisan', 'foreman', 'system'])
    .optional()
    .describe('Optional actor role: "artisan", "foreman", or "system".'),
  usage: UsageMetricsSchema.optional().describe(
    'Optional token and cost telemetry for this progress update.',
  ),
});

export const RequestReviewSchema = z.object({
  message: z
    .string()
    .min(1)
    .max(4000)
    .describe('Question or review summary explaining what the Foreman should verify.'),
  actorId: z
    .string()
    .optional()
    .describe('Optional actor handle override (defaults to the active session handle).'),
  usage: UsageMetricsSchema.optional().describe(
    'Optional token and cost telemetry accumulated for this work.',
  ),
  deliverables: z
    .array(DeliverableArtifactSchema)
    .max(20)
    .describe('Typed deliverable artifacts submitted for review (max 20).')
    .default([]),
  checkedChecklistIds: z
    .array(z.string().min(1).max(64))
    .max(100)
    .optional()
    .describe('Optional IDs of review checklist items self-checked by the Artisan.'),
});

export const ResolveReviewSchema = z.object({
  decision: z
    .enum(['approve', 'request_changes'])
    .describe(
      'Review outcome: "approve" (completes Task) or "request_changes" (returns for revision).',
    ),
  message: z
    .string()
    .max(4000)
    .describe('Optional overall decision message for the Artisan.')
    .default(''),
  foremanId: z.string().describe('Identifier of the reviewing Foreman.').default('foreman'),
  comments: z
    .array(ReviewCommentInputSchema)
    .max(50)
    .describe('Optional inline review comments linked to deliverables or checklist items.')
    .default([]),
  checklistUpdates: z
    .array(
      z.object({
        id: z.string().min(1).max(64).describe('ID of the review checklist item to update.'),
        checked: z.boolean().describe('Updated checked state for the checklist item.'),
        note: z.string().max(500).optional().describe('Optional reviewer note for the item.'),
      }),
    )
    .max(100)
    .optional()
    .describe('Optional Foreman updates to checklist item states and notes.'),
  reassignToSameArtisan: z
    .boolean()
    .describe(
      'When requesting changes, re-reserve or prioritize the previous Artisan for the revision.',
    )
    .default(true),
});

export const CompleteTaskSchema = z.object({
  result: TaskResultSchema.describe('Structured completion result summary and artifacts.'),
  actorId: z
    .string()
    .optional()
    .describe('Optional actor handle override (defaults to the active session handle).'),
  usage: UsageMetricsSchema.optional().describe(
    'Optional token and cost telemetry for completing the Task.',
  ),
  deliverables: z
    .array(DeliverableArtifactSchema)
    .max(20)
    .describe('Typed deliverable artifacts attached to completion or review (max 20).')
    .default([]),
  checkedChecklistIds: z
    .array(z.string().min(1).max(64))
    .max(100)
    .optional()
    .describe('Optional IDs of review checklist items verified complete before submission.'),
  /** Optional Handoff recorded before downstream dependents unblock. */
  handoff: CreateTaskHandoffSchema.omit({ actorId: true })
    .optional()
    .describe(
      'Optional structured Task Handoff persisted for downstream Tasks before they unblock.',
    ),
});

export const FailTaskSchema = z.object({
  reason: z
    .string()
    .min(1)
    .max(4000)
    .describe('Detailed explanation of why the Task failed or could not be completed.'),
  actorId: z
    .string()
    .optional()
    .describe('Optional actor handle override (defaults to the active session handle).'),
  usage: UsageMetricsSchema.optional().describe(
    'Optional token and cost telemetry incurred before failure.',
  ),
});

export const ReleaseTaskSchema = z.object({
  note: z
    .string()
    .max(2000)
    .describe('Optional handoff note describing partial progress or why the Task was released.')
    .default(''),
  actorId: z
    .string()
    .optional()
    .describe('Optional actor handle override (defaults to the active session handle).'),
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

export const KOBO_SCHEMA_VERSION = `0.3.1+${computeSchemaFingerprint()}`;
