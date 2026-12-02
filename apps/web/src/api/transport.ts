import axios, { type AxiosInstance } from 'axios';
import type {
  ArchiveCompletedResult,
  ArchiveTaskResult,
  Artisan,
  CreateProjectInput,
  CreateTaskInput,
  ListTasksQuery,
  Project,
  RegisterArtisanInput,
  ResolveReviewInput,
  Task,
  TaskDetail,
  UnarchiveTaskResult,
  UpdateArtisanInput,
  UpdateTaskInput,
  WebhookSubscription,
  WebhookSubscriptionInput,
  WorkshopEventEnvelope,
} from '@kobo/shared';

export function getWorkshopErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { message?: string | string[] } | undefined;
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message;
    }
    if (Array.isArray(data?.message) && data.message.length > 0) {
      return data.message.join(', ');
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export interface WorkshopTransport {
  listProjects(): Promise<Project[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  listTasks(query?: ListTasksQuery): Promise<Task[]>;
  getTask(taskId: string): Promise<TaskDetail>;
  createTask(input: CreateTaskInput): Promise<Task>;
  updateTask(taskId: string, input: UpdateTaskInput): Promise<Task>;
  listArtisans(): Promise<Artisan[]>;
  registerArtisan?(input: RegisterArtisanInput): Promise<Artisan>;
  updateArtisan?(id: string, input: UpdateArtisanInput): Promise<Artisan>;
  rotateArtisanApiKey?(id: string): Promise<{ apiKey: string; artisan: Artisan }>;
  revokeArtisanApiKey?(id: string): Promise<Artisan>;
  assignTask?(taskId: string, assigneeId: string): Promise<Task>;
  cancelTask?(taskId: string): Promise<Task>;
  requeueTask?(taskId: string): Promise<Task>;
  resolveReview?(taskId: string, input: ResolveReviewInput): Promise<Task>;
  archiveTask?(taskId: string): Promise<ArchiveTaskResult>;
  unarchiveTask?(taskId: string): Promise<UnarchiveTaskResult>;
  archiveCompleted?(projectId?: string): Promise<ArchiveCompletedResult>;
  addWebhook?(projectId: string, input: WebhookSubscriptionInput): Promise<WebhookSubscription>;
  deleteWebhook?(projectId: string, webhookId: string): Promise<void>;
  setAdminToken?(token: string | null): void;
  subscribeEvents(
    projectId: string | null,
    onEvent: (event: WorkshopEventEnvelope) => void,
    onStatus?: (status: 'connected' | 'reconnecting') => void,
  ): () => void;
}

export class AxiosSseWorkshopTransport implements WorkshopTransport {
  private readonly http: AxiosInstance;
  private readonly baseUrl: string;
  private adminToken: string | null = null;

  constructor(baseUrl = import.meta.env.VITE_API_BASE_URL || '/api') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.http = axios.create({
      baseURL: this.baseUrl,
      timeout: 15000,
    });
    this.http.interceptors.request.use((config) => {
      if (this.adminToken) {
        config.headers['X-Kobo-Admin-Token'] = this.adminToken;
      }
      return config;
    });
  }

  setAdminToken(token: string | null) {
    this.adminToken = token?.trim() || null;
  }

  async listProjects(): Promise<Project[]> {
    const { data } = await this.http.get<Project[]>('/projects');
    return data;
  }

  async createProject(input: CreateProjectInput): Promise<Project> {
    const { data } = await this.http.post<Project>('/projects', input);
    return data;
  }

  async listTasks(query: ListTasksQuery = {}): Promise<Task[]> {
    const { data } = await this.http.get<Task[]>('/tasks', { params: query });
    return data;
  }

  async getTask(taskId: string): Promise<TaskDetail> {
    const { data } = await this.http.get<TaskDetail>(`/tasks/${encodeURIComponent(taskId)}`);
    return data;
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const { data } = await this.http.post<Task>('/tasks', input);
    return data;
  }

  async updateTask(taskId: string, input: UpdateTaskInput): Promise<Task> {
    const { data } = await this.http.patch<Task>(`/tasks/${encodeURIComponent(taskId)}`, input);
    return data;
  }

  async listArtisans(): Promise<Artisan[]> {
    const { data } = await this.http.get<Artisan[]>('/artisans');
    return data;
  }

  async registerArtisan(input: RegisterArtisanInput): Promise<Artisan> {
    const { data } = await this.http.post<Artisan>('/artisans/register', input);
    return data;
  }

  async updateArtisan(id: string, input: UpdateArtisanInput): Promise<Artisan> {
    const { data } = await this.http.patch<Artisan>(`/artisans/${encodeURIComponent(id)}`, input);
    return data;
  }

  async rotateArtisanApiKey(id: string): Promise<{ apiKey: string; artisan: Artisan }> {
    const { data } = await this.http.post<{ apiKey: string; artisan: Artisan }>(
      `/artisans/${encodeURIComponent(id)}/api-key`,
    );
    return data;
  }

  async revokeArtisanApiKey(id: string): Promise<Artisan> {
    const { data } = await this.http.delete<Artisan>(`/artisans/${encodeURIComponent(id)}/api-key`);
    return data;
  }

  async assignTask(taskId: string, assigneeId: string): Promise<Task> {
    const { data } = await this.http.post<Task>(`/tasks/${encodeURIComponent(taskId)}/assign`, {
      assigneeId,
    });
    return data;
  }

  async cancelTask(taskId: string): Promise<Task> {
    const { data } = await this.http.post<Task>(`/tasks/${encodeURIComponent(taskId)}/cancel`);
    return data;
  }

  async requeueTask(taskId: string): Promise<Task> {
    const { data } = await this.http.post<Task>(`/tasks/${encodeURIComponent(taskId)}/requeue`);
    return data;
  }

  async resolveReview(taskId: string, input: ResolveReviewInput): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/resolve-review`,
      input,
    );
    return data;
  }

  async archiveTask(taskId: string): Promise<ArchiveTaskResult> {
    const { data } = await this.http.post<ArchiveTaskResult>(
      `/tasks/${encodeURIComponent(taskId)}/archive`,
    );
    return data;
  }

  async unarchiveTask(taskId: string): Promise<UnarchiveTaskResult> {
    const { data } = await this.http.post<UnarchiveTaskResult>(
      `/tasks/${encodeURIComponent(taskId)}/unarchive`,
    );
    return data;
  }

  async archiveCompleted(projectId?: string): Promise<ArchiveCompletedResult> {
    const { data } = await this.http.post<ArchiveCompletedResult>(
      '/tasks/archive-completed',
      projectId ? { projectId } : {},
    );
    return data;
  }

  async addWebhook(
    projectId: string,
    input: WebhookSubscriptionInput,
  ): Promise<WebhookSubscription> {
    const { data } = await this.http.post<WebhookSubscription>(
      `/projects/${encodeURIComponent(projectId)}/webhooks`,
      input,
    );
    return data;
  }

  async deleteWebhook(projectId: string, webhookId: string): Promise<void> {
    await this.http.delete(
      `/projects/${encodeURIComponent(projectId)}/webhooks/${encodeURIComponent(webhookId)}`,
    );
  }

  subscribeEvents(
    projectId: string | null,
    onEvent: (event: WorkshopEventEnvelope) => void,
    onStatus?: (status: 'connected' | 'reconnecting') => void,
  ): () => void {
    if (typeof EventSource === 'undefined') {
      return () => {};
    }
    const url = projectId
      ? `${this.baseUrl}/events?projectId=${encodeURIComponent(projectId)}`
      : `${this.baseUrl}/events`;
    const source = new EventSource(url);
    source.onopen = () => onStatus?.('connected');
    source.onerror = () => onStatus?.('reconnecting');
    source.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as WorkshopEventEnvelope;
        if (parsed && parsed.type) {
          onEvent(parsed);
        }
      } catch {
        // Ignore keep-alive or malformed frames
      }
    };
    return () => {
      source.close();
    };
  }
}
