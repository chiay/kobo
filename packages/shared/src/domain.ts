export const TASK_STATUSES = [
  'pending',
  'ready',
  'in_progress',
  'awaiting_review',
  'completed',
  'failed',
  'cancelled',
] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const ARCHIVABLE_TASK_STATUSES = ['completed', 'cancelled', 'failed'] as const;
export type ArchivableTaskStatus = (typeof ARCHIVABLE_TASK_STATUSES)[number];

export const TASK_ARCHIVE_FILTERS = ['active', 'archived', 'all'] as const;
export type TaskArchiveFilter = (typeof TASK_ARCHIVE_FILTERS)[number];

export const TASK_PRIORITIES = [0, 1, 2, 3] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  0: 'Low',
  1: 'Medium',
  2: 'High',
  3: 'Urgent',
};

export const ARTISAN_PRESENCES = ['idle', 'working', 'offline'] as const;
export type ArtisanPresence = (typeof ARTISAN_PRESENCES)[number];

export const SPRITE_ARCHETYPES = ['blacksmith', 'scribe', 'carpenter', 'alchemist'] as const;
export type SpriteArchetype = (typeof SPRITE_ARCHETYPES)[number];

export const SKIN_TONES = [
  'porcelain',
  'warm_ivory',
  'amber_tan',
  'chestnut',
  'deep_umbral',
] as const;
export type SkinTone = (typeof SKIN_TONES)[number];

export const HAIR_STYLES = [
  'topknot',
  'short_crop',
  'bob_cut',
  'braided',
  'wild_spikes',
  'twin_buns',
] as const;
export type HairStyle = (typeof HAIR_STYLES)[number];

export const ARTISAN_ACCESSORIES = [
  'none',
  'hachimaki',
  'smith_goggles',
  'round_spectacles',
  'kitsune_mask',
  'leaf_hairpin',
] as const;
export type ArtisanAccessory = (typeof ARTISAN_ACCESSORIES)[number];

export const CURATED_HAIR_COLORS = [
  '#292524',
  '#573625',
  '#9a3412',
  '#ca8a04',
  '#334155',
  '#6d28d9',
] as const;

export const WORKSHOP_STATIONS = [
  'scroll_board',
  'workbenches',
  'review_counter',
  'completed_shelf',
] as const;
export type WorkshopStation = (typeof WORKSHOP_STATIONS)[number];

export const ROUTING_MODES = ['strict', 'prefer_match'] as const;
export type RoutingMode = (typeof ROUTING_MODES)[number];

export const CLAIM_REJECTION_REASONS = ['no_matching_tasks', 'concurrency_cap_reached'] as const;
export type ClaimRejectionReason = (typeof CLAIM_REJECTION_REASONS)[number];

export const WORKSHOP_EVENT_TYPES = [
  'task.created',
  'task.updated',
  'task.ready',
  'task.claimed',
  'task.status_posted',
  'task.awaiting_review',
  'task.completed',
  'task.failed',
  'task.cancelled',
  'task.archived',
  'task.unarchived',
  'task.unroutable',
  'task.budget_exceeded',
  'task.changes_requested',
  'task.auto_approved',
  'task.handoff_created',
  'schedule.triggered',
  'artisan.presence',
] as const;
export type WorkshopEventType = (typeof WORKSHOP_EVENT_TYPES)[number];

export const ACTIVITY_KINDS = [
  'created',
  'status_post',
  'state_change',
  'lease_expired',
  'review_requested',
  'review_resolved',
  'comment',
  'archived',
  'unarchived',
  'usage_recorded',
  'handoff_created',
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export type ActorType = 'artisan' | 'foreman' | 'system';

export interface WebhookSubscription {
  id: string;
  url: string;
  secret: string;
  events: WorkshopEventType[];
  enabled: boolean;
}

export const DELIVERABLE_KINDS = [
  'pr',
  'diff',
  'file',
  'log',
  'screenshot',
  'markdown',
  'url',
] as const;
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];

export interface DeliverableArtifact {
  id: string;
  kind: DeliverableKind;
  label: string;
  uri?: string;
  content?: string;
  mimeType?: string;
  metadata?: Record<string, unknown>;
}

export interface ReviewChecklistItem {
  id: string;
  label: string;
  required: boolean;
  checked: boolean;
  checkedBy?: string | null;
  note?: string;
}

export interface ReviewComment {
  id: string;
  artifactId?: string;
  checklistItemId?: string;
  body: string;
}

export interface ReviewRound {
  round: number;
  submittedBy: string;
  submittedAt: string;
  summary: string;
  deliverables: DeliverableArtifact[];
  status: 'pending' | 'approved' | 'changes_requested';
  reviewerId: string | null;
  reviewedAt: string | null;
  decisionMessage: string | null;
  comments: ReviewComment[];
}

export interface ProjectReviewPolicy {
  defaultRequireReview: boolean;
  autoApproveMaxPriority: TaskPriority | null;
  autoApproveTags: string[];
  requireReviewTags: string[];
  requireAllChecklistItems: boolean;
}

export function createDefaultReviewPolicy(): ProjectReviewPolicy {
  return {
    defaultRequireReview: false,
    autoApproveMaxPriority: null,
    autoApproveTags: [],
    requireReviewTags: [],
    requireAllChecklistItems: false,
  };
}

export interface Project {
  id: string;
  slug: string;
  name: string;
  description: string;
  webhooks: WebhookSubscription[];
  reviewPolicy: ProjectReviewPolicy;
  createdAt: string;
  updatedAt: string;
}

export interface SpriteConfig {
  archetype: SpriteArchetype;
  primaryColor: string;
  accentColor: string;
  skinTone?: SkinTone;
  hairStyle?: HairStyle;
  hairColor?: string;
  accessory?: ArtisanAccessory;
}

export interface ResolvedSpriteConfig {
  archetype: SpriteArchetype;
  primaryColor: string;
  accentColor: string;
  skinTone: SkinTone;
  hairStyle: HairStyle;
  hairColor: string;
  accessory: ArtisanAccessory;
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function resolveSpriteConfig(config: SpriteConfig, handle: string): ResolvedSpriteConfig {
  const normalized = handle.trim().toLowerCase() || 'artisan';
  const h1 = fnv1a32(`${normalized}:skin`);
  const h2 = fnv1a32(`${normalized}:hair`);
  const h3 = fnv1a32(`${normalized}:color`);
  const h4 = fnv1a32(`${normalized}:acc`);

  return {
    archetype: config.archetype,
    primaryColor: config.primaryColor,
    accentColor: config.accentColor,
    skinTone: config.skinTone ?? SKIN_TONES[h1 % SKIN_TONES.length],
    hairStyle: config.hairStyle ?? HAIR_STYLES[h2 % HAIR_STYLES.length],
    hairColor: config.hairColor ?? CURATED_HAIR_COLORS[h3 % CURATED_HAIR_COLORS.length],
    accessory: config.accessory ?? ARTISAN_ACCESSORIES[h4 % ARTISAN_ACCESSORIES.length],
  };
}

export interface UsageMetrics {
  provider?: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number;
  durationMs?: number;
  /** Client-supplied deduplication key: resubmitting the same key for a Task records usage once. */
  idempotencyKey?: string;
}

export interface ModelUsageRollup {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  durationMs: number;
  calls: number;
}

export interface UsageRollup {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  totalCostUsd: number;
  totalDurationMs: number;
  byModel: Record<string, ModelUsageRollup>;
}

export function createEmptyUsageRollup(): UsageRollup {
  return {
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalCostUsd: 0,
    totalDurationMs: 0,
    byModel: {},
  };
}

export function matchesCapability(required: string, offered: string): boolean {
  const req = required.trim().toLowerCase();
  const off = offered.trim().toLowerCase();
  if (!req || !off) return false;
  if (off === '*' || off === req) return true;
  if (off.endsWith(':*')) return req.startsWith(off.slice(0, -1));
  return false;
}

export function getMissingCapabilities(required: string[], offered: string[]): string[] {
  return required.filter((req) => !offered.some((off) => matchesCapability(req, off)));
}

/**
 * Scoped Artisan RBAC (ADR 0021). Scopes gate authenticated Artisan API
 * keys only; open local mode remains the documented local trust boundary
 * and the Foreman/viewer credentials are not scope-bound.
 */
export const ARTISAN_SCOPES = [
  'tasks:read',
  'tasks:claim',
  'tasks:write',
  'tasks:create',
  'handoffs:write',
  'prompts:read',
  'telemetry:read',
] as const;
export type ArtisanScope = (typeof ARTISAN_SCOPES)[number];

/** Worker preset granted to legacy/new Artisans with no stored scope list. */
export const DEFAULT_ARTISAN_SCOPES: ArtisanScope[] = [
  'tasks:read',
  'tasks:claim',
  'tasks:write',
  'handoffs:write',
  'prompts:read',
];

/**
 * Resolve a stored scope list. `undefined`/`null` means "never set"
 * (legacy document or fresh registration) and yields the Worker defaults;
 * an explicitly stored empty array means *no scopes* and fails closed.
 * Unknown stored values are dropped, so a list of only unknown values
 * also resolves to no scopes rather than to the defaults.
 */
export function resolveArtisanScopes(scopes: readonly string[] | null | undefined): ArtisanScope[] {
  if (scopes === undefined || scopes === null) return [...DEFAULT_ARTISAN_SCOPES];
  const valid = new Set<string>(ARTISAN_SCOPES);
  return [...new Set(scopes.filter((s): s is ArtisanScope => valid.has(s)))];
}

export interface PlaybookVariable {
  name: string;
  description: string;
  required: boolean;
  defaultValue?: string;
}

/** MCP Prompt template ("Playbook"); `projectId: null` is a global Playbook. */
export interface ProjectPlaybook {
  id: string;
  projectId: string | null;
  slug: string;
  title: string;
  description: string;
  template: string;
  variables: PlaybookVariable[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Structured note an Artisan leaves for downstream Tasks when finishing
 * work: what was decided, what to watch out for, and what to do next.
 * `toTaskIds: []` means "whoever is blocked by `fromTaskId`".
 */
export interface TaskHandoff {
  id: string;
  /** Client/derived dedupe key when the Handoff was recorded idempotently. */
  idempotencyKey?: string | null;
  projectId: string;
  fromTaskId: string;
  toTaskIds: string[];
  fromArtisan: string;
  summary: string;
  decisions: string[];
  caveats: string[];
  nextSteps: string[];
  artifacts: DeliverableArtifact[];
  createdAt: string;
}

export interface TaskHandoffsResponse {
  /** Newest first, bounded; see incomingTotal/incomingHasMore. */
  incoming: TaskHandoff[];
  /** Newest first, bounded; see outgoingTotal/outgoingHasMore. */
  outgoing: TaskHandoff[];
  incomingTotal?: number;
  incomingHasMore?: boolean;
  outgoingTotal?: number;
  outgoingHasMore?: boolean;
}

export interface Artisan {
  id: string;
  handle: string;
  name: string;
  capabilities: string[];
  /**
   * Effective scopes (legacy/unset storage resolves to the defaults).
   * Omitted in slim roster/presence DTOs served to non-Foreman actors
   * about other Artisans (ADR 0021 hardening addendum).
   */
  scopes?: ArtisanScope[];
  /**
   * `null` = all Projects; `[]` = no Projects; otherwise the allowlist.
   * Omitted in slim DTOs (see `scopes`).
   */
  allowedProjectIds?: string[] | null;
  spriteConfig: SpriteConfig;
  presenceStatus: ArtisanPresence;
  maxConcurrentTasks: number;
  activeTaskIds: string[];
  /** @deprecated Derived from activeTaskIds[0] ?? null for backward compatibility. */
  currentTaskId: string | null;
  /** Omitted in slim DTOs (see `scopes`). */
  usageTotals?: UsageRollup;
  /** Omitted in slim DTOs (see `scopes`). */
  hasApiKey?: boolean;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskResult {
  summary: string;
  artifacts?: string[];
  deliverables?: DeliverableArtifact[];
  metadata?: Record<string, unknown>;
}

export interface Task {
  id: string;
  projectId: string;
  parentTaskId: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[];
  requiredCapabilities: string[];
  preferredCapabilities: string[];
  routingMode: RoutingMode;
  blockedBy: string[];
  scheduledAt: string | null;
  requireReview: boolean;
  assigneeId: string | null;
  leaseDurationSeconds: number;
  leaseExpiresAt: string | null;
  retryCount: number;
  maxRetries: number;
  budgetUsd: number | null;
  usageTotals: UsageRollup;
  unroutableNotifiedAt: string | null;
  result: TaskResult | null;
  reviewChecklist: ReviewChecklistItem[];
  reviewRounds: ReviewRound[];
  revisionCount: number;
  preferredAssigneeId: string | null;
  failureReason: string | null;
  archivedAt: string | null;
  /** Server-derived creator handle/'foreman'; null on legacy Tasks. */
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskActivity {
  id: string;
  taskId: string;
  actorType: ActorType;
  actorId: string;
  kind: ActivityKind;
  message: string;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  usage?: UsageMetrics;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface SubtaskRollup {
  total: number;
  completed: number;
  inProgress: number;
  ready: number;
  pending: number;
  awaitingReview: number;
  failed: number;
  cancelled: number;
}

export interface BlockedBySummary {
  id: string;
  title: string;
  status: TaskStatus;
}

export interface SubtaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  blockedBy: string[];
  archivedAt: string | null;
  description?: string;
}

export interface TaskSummary {
  id: string;
  projectId: string;
  parentTaskId: string | null;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[];
  requiredCapabilities: string[];
  preferredCapabilities: string[];
  routingMode: RoutingMode;
  blockedBy: string[];
  requireReview: boolean;
  assigneeId: string | null;
  budgetUsd: number | null;
  totalCostUsd: number;
  unroutableNotifiedAt: string | null;
  revisionCount: number;
  archivedAt: string | null;
  updatedAt: string;
}

export interface ReviewFeedbackSummary {
  taskId: string;
  status: TaskStatus;
  revisionCount: number;
  latestRound: ReviewRound | null;
  uncheckedChecklistItems: ReviewChecklistItem[];
}

export interface PendingReviewItem {
  task: TaskSummary;
  latestRound: ReviewRound | null;
  waitingSince: string;
  deliverableCount: number;
}

export interface ArchiveTaskResult {
  task: Task;
  archivedIds: string[];
}

export interface UnarchiveTaskResult {
  task: Task;
  unarchivedIds: string[];
}

export interface ArchiveCompletedResult {
  archivedCount: number;
  archivedIds: string[];
  skippedActiveParentCount: number;
}

export interface PostTaskStatusResponse {
  task: Task;
  activity: TaskActivity;
}

export interface UnblockedTaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  projectId?: string;
}

export interface TaskCompletionResult extends Task {
  unblockedTasks?: UnblockedTaskSummary[];
  /**
   * Present when the completion carried (or retried) an inline Handoff:
   * true once it is durably recorded (idempotently), false when the Task
   * transition won but Handoff persistence failed and the caller must
   * re-post it standalone. Never silently dropped.
   */
  handoffPersisted?: boolean;
  handoff?: TaskHandoff | null;
  handoffError?: string;
}

export interface TaskDetail extends Task {
  blockedByStatuses: BlockedBySummary[];
  subtasks: SubtaskSummary[];
  subtaskRollup: SubtaskRollup;
  activities: TaskActivity[];
  /** Handoffs addressed to this Task, or left on its blockers for dependents. */
  incomingHandoffs: TaskHandoff[];
  /** Handoffs authored from this Task, newest first. */
  outgoingHandoffs: TaskHandoff[];
  /** Bounded-array signals: totals behind activities/subtasks/Handoffs. */
  activitiesTotal?: number;
  activitiesHasMore?: boolean;
  subtasksTotal?: number;
  subtasksHasMore?: boolean;
  incomingHandoffsTotal?: number;
  incomingHandoffsHasMore?: boolean;
  outgoingHandoffsTotal?: number;
  outgoingHandoffsHasMore?: boolean;
}

export interface ClaimNextTaskResult {
  task: Task | null;
  activeCount: number;
  maxConcurrentTasks: number;
  reason?: ClaimRejectionReason;
}

export interface HeartbeatArtisanResult {
  artisan: Artisan;
  renewedTaskIds: string[];
}

export interface ProjectTelemetrySummary {
  projectId: string;
  usage: UsageRollup;
  taskCounts: { total: number; completed: number; failed: number; inProgress: number };
  totalRetries: number;
  budgetExceededTaskIds: string[];
  byArtisan: Record<
    string,
    { handle: string; costUsd: number; completedTasks: number; failedTasks: number }
  >;
}

/**
 * One TaskActivity projected onto a Project Timeline (Living Workshop,
 * ADR 0020): chronological, denormalized with the Task title so the
 * Replay engine can reconstruct the stage without extra lookups.
 */
export interface TimelineEvent {
  id: string;
  taskId: string;
  taskTitle: string;
  actorType: ActorType;
  actorId: string;
  kind: ActivityKind;
  message: string;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  timestamp: string;
}

export interface ProjectTimelineResponse {
  projectId: string;
  rangeStart: string | null;
  rangeEnd: string | null;
  events: TimelineEvent[];
  /**
   * Summaries for exactly the Tasks referenced by `events` (coherent
   * page: every event's Task is present, however old it is), most
   * recently updated first. Tasks with no event on this page are
   * omitted; `tasksTotal` counts all Tasks in the Project.
   */
  tasks: TaskSummary[];
  artisans: Artisan[];
  /**
   * Truncation signals. `eventsTotal` counts all events in the
   * requested `from`/`to` range (ignoring `cursor`);
   * `eventsTruncated` is true when another page exists in the paging
   * direction (`window=recent` pages to older events, the default
   * earliest window to newer ones). `tasksTruncated` is true when the
   * Project holds Tasks outside this page's referenced set.
   */
  eventsTotal?: number;
  eventsTruncated?: boolean;
  tasksTotal?: number;
  tasksTruncated?: boolean;
  /**
   * Opaque cursor for the next page in the paging direction, or
   * `null` when this page reaches the end of the range. Pass it back
   * as the `cursor` query param with the same `window`/`from`/`to`;
   * pages never repeat the boundary event.
   */
  nextCursor?: string | null;
}

/** Artisan Stream feed: the Artisan, their active Tasks, newest-first activities. */
export interface ArtisanActivityFeedResponse {
  artisan: Artisan;
  activeTasks: TaskSummary[];
  activities: TaskActivity[];
  activitiesTotal?: number;
  activitiesHasMore?: boolean;
}

/**
 * Visual DAG / Blueprints / Recurring Cron contracts
 * (docs/plans/dag-blueprints-cron.md).
 */
export interface TaskGraphNode {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  parentTaskId: string | null;
  /** In-graph blockers only: archived/missing/cross-Project ids are omitted. */
  blockedBy: string[];
  depth: number;
  isCriticalPath: boolean;
  /**
   * True when any stored blocker is not completed — including archived,
   * missing, or truncated-out blockers, which never appear as edges.
   */
  isBlocked: boolean;
}

export interface TaskGraphEdge {
  fromTaskId: string;
  toTaskId: string;
  isCriticalPath: boolean;
}

export interface ProjectTaskGraphResponse {
  projectId: string;
  nodes: TaskGraphNode[];
  edges: TaskGraphEdge[];
  criticalPathTaskIds: string[];
  blockedChainCount: number;
  /** Non-archived Tasks in the Project, before the node cap. */
  nodesTotal: number;
  /** True when `nodes` was capped and the graph is a partial view. */
  truncated: boolean;
}

export interface BlueprintTaskNode {
  key: string;
  title: string;
  description: string;
  priority: TaskPriority;
  tags: string[];
  requiredCapabilities: string[];
  preferredCapabilities: string[];
  routingMode: RoutingMode;
  requireReview: boolean;
  budgetUsd: number | null;
  dependsOnKeys: string[];
  reviewChecklist: Array<{ label: string; required: boolean }>;
}

/** Task Blueprint; `projectId: null` is a global Blueprint. */
export interface TaskBlueprint {
  id: string;
  projectId: string | null;
  slug: string;
  name: string;
  description: string;
  variables: PlaybookVariable[];
  nodes: BlueprintTaskNode[];
  createParentWrapper: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InstantiateBlueprintResult {
  parentTask: Task | null;
  /** Created Tasks in topological (dependency-first) order. */
  tasks: Task[];
}

export const SCHEDULE_TARGET_KINDS = ['task', 'blueprint'] as const;
export type ScheduleTargetKind = (typeof SCHEDULE_TARGET_KINDS)[number];

/**
 * Sanitized single-Task template stored on a Recurring Schedule. It is
 * an allowlist: no actorId/assignee/status/parentTaskId/blockedBy/
 * scheduledAt can be smuggled through a schedule firing.
 */
export interface ScheduleTaskTemplate {
  title: string;
  description: string;
  priority: TaskPriority;
  tags: string[];
  requiredCapabilities: string[];
  preferredCapabilities: string[];
  routingMode: RoutingMode;
  requireReview: boolean;
  leaseDurationSeconds: number;
  maxRetries: number;
  budgetUsd: number | null;
  reviewChecklist: Array<{ label: string; required: boolean; note?: string }>;
}

export interface RecurringTaskSchedule {
  id: string;
  projectId: string;
  name: string;
  cronExpression: string;
  timezone: string;
  enabled: boolean;
  targetKind: ScheduleTargetKind;
  taskTemplate: ScheduleTaskTemplate | null;
  blueprintId: string | null;
  blueprintVariables: Record<string, string>;
  skipIfPreviousActive: boolean;
  /** Last firing that actually created Tasks (skips do not move this). */
  lastRunAt: string | null;
  nextRunAt: string | null;
  /**
   * Parent wrapper Task of the last firing when one exists, otherwise
   * the first Task it created; null before the first successful firing.
   */
  lastCreatedTaskId: string | null;
  /** Every Task the last successful firing created (wrapper first). */
  lastCreatedTaskIds: string[];
  /** Last firing skipped by skipIfPreviousActive; runCount is untouched. */
  lastSkippedAt: string | null;
  /** Message of the last failed firing, cleared on the next success. */
  lastError: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleTriggerResult {
  schedule: RecurringTaskSchedule;
  /** True when this call created Tasks. */
  triggered: boolean;
  /** True when skipIfPreviousActive suppressed creation. */
  skipped: boolean;
  reason?: 'previous_active';
  createdTaskIds: string[];
  parentTaskId: string | null;
}

/** `{{name}}` placeholders in a Playbook/Blueprint template string. */
export function extractTemplateVariables(template: string): string[] {
  return [...new Set([...template.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((m) => m[1]))];
}

/**
 * Returns the cycle node path (e.g. ['a', 'b', 'a']) if the directed
 * graph contains a cycle, or null when acyclic. Iterative DFS with an
 * explicit stack: the recursive form stack-overflows on large graphs
 * (long dependency chains), so depth here is heap-bound, not call-bound.
 * Duplicate edges and self-loops are handled; a self-loop yields
 * ['a', 'a'].
 */
export function detectDependencyCycle(edges: Array<{ from: string; to: string }>): string[] | null {
  const adj = new Map<string, string[]>();
  const nodes: string[] = [];
  const seenNodes = new Set<string>();
  for (const { from, to } of edges) {
    for (const node of [from, to]) {
      if (!seenNodes.has(node)) {
        seenNodes.add(node);
        nodes.push(node);
      }
    }
    const list = adj.get(from) ?? [];
    list.push(to);
    adj.set(from, list);
  }

  // 0=unvisited, 1=on the current DFS path, 2=done.
  const state = new Map<string, 0 | 1 | 2>();
  for (const root of nodes) {
    if ((state.get(root) ?? 0) !== 0) continue;
    // Frames carry the next neighbor index so the walk resumes exactly
    // where a recursive call would, keeping `path` the live DFS stack.
    const path: string[] = [root];
    const frames: Array<{ node: string; next: number }> = [{ node: root, next: 0 }];
    state.set(root, 1);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const neighbors = adj.get(frame.node) ?? [];
      if (frame.next >= neighbors.length) {
        frames.pop();
        path.pop();
        state.set(frame.node, 2);
        continue;
      }
      const neighbor = neighbors[frame.next++];
      const neighborState = state.get(neighbor) ?? 0;
      if (neighborState === 1) {
        return [...path.slice(path.indexOf(neighbor)), neighbor];
      }
      if (neighborState === 0) {
        state.set(neighbor, 1);
        path.push(neighbor);
        frames.push({ node: neighbor, next: 0 });
      }
    }
  }
  return null;
}

/**
 * Structural Blueprint validation shared by create/update (merged
 * document) and instantiation (legacy documents): unique node keys
 * (case-insensitive), dependsOnKeys referencing declared keys, no
 * dependency cycle, unique variable names, and every `{{var}}` used in
 * a node title/description declared in `variables`. Returns a problem
 * message, or null when valid.
 */
export function validateBlueprintDefinition(
  nodes: Array<Pick<BlueprintTaskNode, 'key' | 'title' | 'description' | 'dependsOnKeys'>>,
  variables: Array<{ name: string }>,
): string | null {
  const variableNames = variables.map((v) => v.name);
  if (new Set(variableNames).size !== variableNames.length) {
    return 'Blueprint variable names must be unique';
  }
  const keys = new Set<string>();
  for (const node of nodes) {
    const folded = node.key.toLowerCase();
    if (keys.has(folded)) return `Blueprint node keys must be unique: "${node.key}"`;
    keys.add(folded);
  }
  const exactKeys = new Set(nodes.map((n) => n.key));
  for (const node of nodes) {
    for (const dep of node.dependsOnKeys) {
      if (!exactKeys.has(dep)) {
        return `Blueprint node "${node.key}" depends on unknown key "${dep}"`;
      }
    }
  }
  const cycle = detectDependencyCycle(
    nodes.flatMap((node) => node.dependsOnKeys.map((dep) => ({ from: dep, to: node.key }))),
  );
  if (cycle) return `Blueprint nodes contain a dependency cycle: ${cycle.join(' -> ')}`;
  const declared = new Set(variableNames);
  const undeclared = new Set<string>();
  for (const node of nodes) {
    for (const name of [
      ...extractTemplateVariables(node.title),
      ...extractTemplateVariables(node.description),
    ]) {
      if (!declared.has(name)) undeclared.add(name);
    }
  }
  if (undeclared.size) {
    return `Blueprint nodes use undeclared variables: ${[...undeclared].join(', ')}`;
  }
  return null;
}

export interface WorkshopEventEnvelope<T = Record<string, unknown>> {
  eventId: string;
  type: WorkshopEventType;
  projectId: string | null;
  timestamp: string;
  payload: T;
}
