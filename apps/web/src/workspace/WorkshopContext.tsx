import { createContext, use } from 'react';
import type {
  ArchiveCompletedResult,
  ArchiveTaskResult,
  Artisan,
  ArtisanActivityFeedResponse,
  CreateBlueprintInput,
  CreatePlaybookInput,
  CreateRecurringScheduleInput,
  CreateProjectInput,
  CreateTaskInput,
  InstantiateBlueprintInput,
  InstantiateBlueprintResult,
  PendingReviewItem,
  Project,
  ProjectPlaybook,
  ProjectTaskGraphResponse,
  ProjectTelemetrySummary,
  RecurringTaskSchedule,
  RegisterArtisanInput,
  ResolveReviewInput,
  ScheduleTriggerResult,
  TaskBlueprint,
  UpdateArtisanInput,
  UpdateBlueprintInput,
  UpdatePlaybookInput,
  UpdateRecurringScheduleInput,
  UpdateProjectInput,
  Task,
  TaskArchiveFilter,
  TaskDetail,
  TaskStatus,
  UnarchiveTaskResult,
  UpdateTaskInput,
  WebhookSubscriptionInput,
  WorkshopEventEnvelope,
  WorkshopStation,
} from '@kobo/shared';
import type { WorkshopCredentialKind } from '../api/transport';
import type { WorkshopSceneProjection } from '../workshop/sceneProjection';
import type { WorkshopReplay } from '../workshop/useWorkshopReplay';

export type WorkspaceView = 'split' | 'stage';
export type TasksPageView = 'tree' | 'kanban' | 'table' | 'dag';
export type WorkshopModalId =
  | 'createTask'
  | 'createProject'
  | 'artisans'
  | 'webhooks'
  | 'telemetry'
  | 'projectSettings'
  | 'blueprints'
  | 'schedules';
export type InspectorTab = 'details' | 'review';
export type DescriptionRenderMode = 'markdown' | 'plain';

export interface ClearShelfNotice {
  archivedCount: number;
  skippedActiveParentCount: number;
}

export interface WorkshopState {
  projects: Project[];
  activeProjectId: string;
  activeProject: Project | undefined;
  tasks: Task[];
  filteredTasks: Task[];
  archiveScope: TaskArchiveFilter;
  tasksPageTasks: Task[];
  filteredTasksPageTasks: Task[];
  tasksPageView: TasksPageView;
  artisans: Artisan[];
  viewMode: WorkspaceView;
  descriptionRenderMode: DescriptionRenderMode;
  streamStatus: 'connected' | 'reconnecting';
  /** Dashboard credential in use: admin (Foreman), viewer (full-read), or none (open mode). */
  credentialKind: WorkshopCredentialKind | null;
  sceneProjection: WorkshopSceneProjection;
  statusFilter: TaskStatus | '';
  searchText: string;
  errorMessage: string | null;
  selectedTask: TaskDetail | null;
  activeModal: WorkshopModalId | null;
  canClearShelf: boolean;
  isClearingShelf: boolean;
  clearShelfNotice: ClearShelfNotice | null;
  telemetry: ProjectTelemetrySummary | null;
  reviewQueueOpen: boolean;
  awaitingReviewCount: number;
  inspectorTab: InspectorTab;
  /** Handle of the Artisan whose Stream drawer is open, if any. */
  artisanStreamHandle: string | null;
  replay: WorkshopReplay;
  hasInitialBootSucceeded: boolean;
}

export interface WorkshopActions {
  selectProject: (projectId: string) => Promise<void>;
  setViewMode: (mode: WorkspaceView) => void;
  setArchiveScope: (scope: TaskArchiveFilter) => void;
  setTasksPageView: (mode: TasksPageView) => void;
  setDescriptionRenderMode: (mode: DescriptionRenderMode) => void;
  setStatusFilter: (status: TaskStatus | '') => void;
  setSearchText: (text: string) => void;
  dismissError: () => void;
  reconnectStream: () => void;
  setCredential: (token: string | null, kind: WorkshopCredentialKind) => Promise<void>;
  openModal: (modal: WorkshopModalId) => void;
  closeModal: () => void;
  closeAllOverlays: () => void;
  selectStation: (station: WorkshopStation) => void;
  selectArtisanFromStage: (artisanId: string, activeTaskId: string | null) => void;
  createProject: (input: CreateProjectInput) => Promise<boolean>;
  updateProject: (projectId: string, input: UpdateProjectInput) => Promise<void>;
  openReviewQueue: () => void;
  closeReviewQueue: () => void;
  openArtisanStream: (handle: string) => void;
  closeArtisanStream: () => void;
  fetchArtisanActivities: (handle: string) => Promise<ArtisanActivityFeedResponse | null>;
  /** Subscribe to live SSE envelopes (Artisan Stream drawer). */
  subscribeWorkshopEvents: (listener: (envelope: WorkshopEventEnvelope) => void) => () => void;
  fetchPendingReviews: () => Promise<PendingReviewItem[] | null>;
  fetchPlaybooks: (projectId: string) => Promise<ProjectPlaybook[] | null>;
  createPlaybook: (input: CreatePlaybookInput) => Promise<ProjectPlaybook>;
  updatePlaybook: (id: string, input: UpdatePlaybookInput) => Promise<ProjectPlaybook>;
  deletePlaybook: (id: string) => Promise<void>;
  fetchProjectGraph: (projectId: string) => Promise<ProjectTaskGraphResponse | null>;
  fetchBlueprints: (projectId: string) => Promise<TaskBlueprint[] | null>;
  createBlueprint: (input: CreateBlueprintInput) => Promise<TaskBlueprint>;
  updateBlueprint: (id: string, input: UpdateBlueprintInput) => Promise<TaskBlueprint>;
  deleteBlueprint: (id: string) => Promise<void>;
  instantiateBlueprint: (
    idOrSlug: string,
    input: InstantiateBlueprintInput,
  ) => Promise<InstantiateBlueprintResult>;
  fetchSchedules: (projectId: string) => Promise<RecurringTaskSchedule[] | null>;
  createSchedule: (
    projectId: string,
    input: CreateRecurringScheduleInput,
  ) => Promise<RecurringTaskSchedule>;
  updateSchedule: (
    id: string,
    input: UpdateRecurringScheduleInput,
  ) => Promise<RecurringTaskSchedule>;
  deleteSchedule: (id: string) => Promise<void>;
  triggerSchedule: (id: string) => Promise<ScheduleTriggerResult>;
  setInspectorTab: (tab: InspectorTab) => void;
  createTask: (input: CreateTaskInput) => Promise<boolean>;
  openTask: (taskId: string, tab?: InspectorTab) => Promise<void>;
  closeTask: () => void;
  updateTask: (taskId: string, input: UpdateTaskInput) => Promise<void>;
  addSubtask: (parentTaskId: string, projectId: string, title: string) => Promise<boolean>;
  assignTask: (taskId: string, assigneeId: string) => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  requeueTask: (taskId: string) => Promise<void>;
  resolveReview: (taskId: string, input: ResolveReviewInput) => Promise<void>;
  archiveTask: (taskId: string) => Promise<ArchiveTaskResult | null>;
  unarchiveTask: (taskId: string) => Promise<UnarchiveTaskResult | null>;
  clearCompletedShelf: () => Promise<ArchiveCompletedResult | null>;
  dismissClearShelfNotice: () => void;
  addWebhook: (projectId: string, input: WebhookSubscriptionInput) => Promise<void>;
  deleteWebhook: (projectId: string, webhookId: string) => Promise<void>;
  registerArtisan: (input: RegisterArtisanInput) => Promise<void>;
  rotateArtisanKey: (id: string) => Promise<string | null>;
  revokeArtisanKey: (id: string) => Promise<void>;
  updateArtisan: (id: string, input: UpdateArtisanInput) => Promise<void>;
  refreshTelemetry: () => Promise<void>;
}

export interface WorkshopMeta {
  capabilities: {
    canAssignTask: boolean;
    canCancelTask: boolean;
    canRequeueTask: boolean;
    canResolveReview: boolean;
    canArchiveTask: boolean;
    canUnarchiveTask: boolean;
    canClearShelf: boolean;
    canUpdateProject: boolean;
  };
}

export interface WorkshopContextValue {
  state: WorkshopState;
  actions: WorkshopActions;
  meta: WorkshopMeta;
}

export function matchesTaskFilter(
  task: Task,
  normalizedQuery: string,
  statusFilter: TaskStatus | '',
): boolean {
  if (statusFilter && task.status !== statusFilter) return false;
  if (!normalizedQuery) return true;
  const hay =
    `${task.title} ${task.description} ${task.tags.join(' ')} ${task.requiredCapabilities.join(' ')}`.toLowerCase();
  return hay.includes(normalizedQuery);
}

export const WorkshopContext = createContext<WorkshopContextValue | null>(null);

export function useWorkshop(): WorkshopContextValue {
  const ctx = use(WorkshopContext);
  if (!ctx) {
    throw new Error('useWorkshop must be used within a WorkshopContext provider');
  }
  return ctx;
}
