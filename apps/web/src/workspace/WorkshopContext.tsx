import { createContext, use } from 'react';
import type {
  Artisan,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  RegisterArtisanInput,
  ResolveReviewInput,
  Task,
  TaskDetail,
  TaskStatus,
  UpdateTaskInput,
  WebhookSubscriptionInput,
  WorkshopStation,
} from '@kobo/shared';
import type { WorkshopSceneProjection } from '../workshop/sceneProjection';

export type WorkspaceView = 'split' | 'stage' | 'kanban' | 'table';
export type WorkshopModalId = 'createTask' | 'createProject' | 'artisans' | 'webhooks';
export type DescriptionRenderMode = 'markdown' | 'plain';

export interface WorkshopState {
  projects: Project[];
  activeProjectId: string;
  activeProject: Project | undefined;
  tasks: Task[];
  filteredTasks: Task[];
  artisans: Artisan[];
  viewMode: WorkspaceView;
  descriptionRenderMode: DescriptionRenderMode;
  streamStatus: 'connected' | 'reconnecting';
  sceneProjection: WorkshopSceneProjection;
  statusFilter: TaskStatus | '';
  searchText: string;
  errorMessage: string | null;
  selectedTask: TaskDetail | null;
  activeModal: WorkshopModalId | null;
}

export interface WorkshopActions {
  selectProject: (projectId: string) => Promise<void>;
  setViewMode: (mode: WorkspaceView) => void;
  setDescriptionRenderMode: (mode: DescriptionRenderMode) => void;
  setStatusFilter: (status: TaskStatus | '') => void;
  setSearchText: (text: string) => void;
  dismissError: () => void;
  openModal: (modal: WorkshopModalId) => void;
  closeModal: () => void;
  selectStation: (station: WorkshopStation) => void;
  selectArtisanFromStage: (artisanId: string, activeTaskId: string | null) => void;
  createProject: (input: CreateProjectInput) => Promise<boolean>;
  createTask: (input: CreateTaskInput) => Promise<boolean>;
  openTask: (taskId: string) => Promise<void>;
  closeTask: () => void;
  updateTask: (taskId: string, input: UpdateTaskInput) => Promise<void>;
  addSubtask: (parentTaskId: string, projectId: string, title: string) => Promise<boolean>;
  assignTask: (taskId: string, assigneeId: string) => Promise<void>;
  cancelTask: (taskId: string) => Promise<void>;
  requeueTask: (taskId: string) => Promise<void>;
  resolveReview: (taskId: string, input: ResolveReviewInput) => Promise<void>;
  addWebhook: (projectId: string, input: WebhookSubscriptionInput) => Promise<void>;
  deleteWebhook: (projectId: string, webhookId: string) => Promise<void>;
  registerArtisan: (input: RegisterArtisanInput) => Promise<void>;
  rotateArtisanKey: (id: string) => Promise<string | null>;
  revokeArtisanKey: (id: string) => Promise<void>;
}

export interface WorkshopMeta {
  capabilities: {
    canAssignTask: boolean;
    canCancelTask: boolean;
    canRequeueTask: boolean;
    canResolveReview: boolean;
  };
}

export interface WorkshopContextValue {
  state: WorkshopState;
  actions: WorkshopActions;
  meta: WorkshopMeta;
}

export const WorkshopContext = createContext<WorkshopContextValue | null>(null);

export function useWorkshop(): WorkshopContextValue {
  const ctx = use(WorkshopContext);
  if (!ctx) {
    throw new Error('useWorkshop must be used within a WorkshopContext provider');
  }
  return ctx;
}
