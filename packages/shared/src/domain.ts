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

export interface Project {
  id: string;
  slug: string;
  name: string;
  description: string;
  webhooks: WebhookSubscription[];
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

export interface Artisan {
  id: string;
  handle: string;
  name: string;
  capabilities: string[];
  spriteConfig: SpriteConfig;
  presenceStatus: ArtisanPresence;
  currentTaskId: string | null;
  hasApiKey: boolean;
  lastSeenAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TaskResult {
  summary: string;
  artifacts?: string[];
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
  blockedBy: string[];
  scheduledAt: string | null;
  requireReview: boolean;
  assigneeId: string | null;
  leaseDurationSeconds: number;
  leaseExpiresAt: string | null;
  retryCount: number;
  maxRetries: number;
  result: TaskResult | null;
  failureReason: string | null;
  archivedAt: string | null;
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
  blockedBy: string[];
  requireReview: boolean;
  assigneeId: string | null;
  archivedAt: string | null;
  updatedAt: string;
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
}

export interface TaskCompletionResult extends Task {
  unblockedTasks?: UnblockedTaskSummary[];
}

export interface TaskDetail extends Task {
  blockedByStatuses: BlockedBySummary[];
  subtasks: SubtaskSummary[];
  subtaskRollup: SubtaskRollup;
  activities: TaskActivity[];
}

export interface WorkshopEventEnvelope<T = Record<string, unknown>> {
  eventId: string;
  type: WorkshopEventType;
  projectId: string | null;
  timestamp: string;
  payload: T;
}
