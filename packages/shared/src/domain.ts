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

export const SPRITE_ARCHETYPES = [
  'blacksmith',
  'scribe',
  'carpenter',
  'alchemist',
] as const;
export type SpriteArchetype = (typeof SPRITE_ARCHETYPES)[number];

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

export interface TaskDetail extends Task {
  blockedByStatuses: BlockedBySummary[];
  subtasks: Task[];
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
