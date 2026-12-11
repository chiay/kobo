import axios, { type AxiosInstance } from 'axios';
import type {
  ArchiveCompletedResult,
  ArchiveTaskResult,
  Artisan,
  ArtisanActivityFeedResponse,
  CreateProjectInput,
  CreateTaskInput,
  ListTasksQuery,
  PendingReviewItem,
  Project,
  ProjectTelemetrySummary,
  ProjectTimelineResponse,
  RegisterArtisanInput,
  ResolveReviewInput,
  Task,
  TaskDetail,
  UnarchiveTaskResult,
  UpdateArtisanInput,
  UpdateProjectInput,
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

export interface WorkshopErrorDetails {
  code?: string;
  missingItemIds?: string[];
}

/** Extract structured API error fields (e.g. CHECKLIST_INCOMPLETE) when present. */
export function getWorkshopErrorDetails(error: unknown): WorkshopErrorDetails {
  if (!axios.isAxiosError(error)) return {};
  const data = error.response?.data as
    { code?: unknown; missingItemIds?: unknown; message?: unknown } | undefined;
  const nested =
    data?.message && typeof data.message === 'object'
      ? (data.message as { code?: unknown; missingItemIds?: unknown })
      : undefined;
  const code = data?.code ?? nested?.code;
  const missing = data?.missingItemIds ?? nested?.missingItemIds;
  return {
    ...(typeof code === 'string' ? { code } : {}),
    ...(Array.isArray(missing)
      ? { missingItemIds: missing.filter((id): id is string => typeof id === 'string') }
      : {}),
  };
}

export interface WorkshopTransport {
  listProjects(): Promise<Project[]>;
  createProject(input: CreateProjectInput): Promise<Project>;
  updateProject?(projectId: string, input: UpdateProjectInput): Promise<Project>;
  listPendingReviews?(projectId: string): Promise<PendingReviewItem[]>;
  listTasks(query?: ListTasksQuery): Promise<Task[]>;
  getTask(taskId: string): Promise<TaskDetail>;
  createTask(input: CreateTaskInput): Promise<Task>;
  updateTask(taskId: string, input: UpdateTaskInput): Promise<Task>;
  listArtisans(): Promise<Artisan[]>;
  registerArtisan?(input: RegisterArtisanInput): Promise<Artisan>;
  updateArtisan?(id: string, input: UpdateArtisanInput): Promise<Artisan>;
  getProjectTelemetry?(projectId: string): Promise<ProjectTelemetrySummary>;
  getProjectTimeline?(projectId: string, limit?: number): Promise<ProjectTimelineResponse>;
  getArtisanActivities?(idOrHandle: string, limit?: number): Promise<ArtisanActivityFeedResponse>;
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

export interface ReconnectBackoffOptions {
  initialDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  heartbeatTimeoutMs?: number;
  random?: () => number;
}

const DEFAULT_RECONNECT_INITIAL_DELAY_MS = 1_000;
const DEFAULT_RECONNECT_MAX_DELAY_MS = 30_000;
const DEFAULT_RECONNECT_JITTER_RATIO = 0.2;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 40_000;

export function computeBackoffDelayMs(
  attempt: number,
  options: ReconnectBackoffOptions = {},
): number {
  const initialDelayMs = options.initialDelayMs ?? DEFAULT_RECONNECT_INITIAL_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_RECONNECT_MAX_DELAY_MS;
  const jitterRatio = options.jitterRatio ?? DEFAULT_RECONNECT_JITTER_RATIO;
  const random = options.random ?? Math.random;

  const capped = Math.min(maxDelayMs, initialDelayMs * 2 ** Math.max(0, attempt));
  if (jitterRatio <= 0) {
    return Math.round(capped);
  }
  const factor = 1 + (random() * 2 - 1) * jitterRatio;
  return Math.max(1, Math.min(maxDelayMs, Math.round(capped * factor)));
}

export class AxiosSseWorkshopTransport implements WorkshopTransport {
  private readonly http: AxiosInstance;
  private readonly baseUrl: string;
  private adminToken: string | null = null;

  constructor(
    baseUrl = import.meta.env.VITE_API_BASE_URL || '/api',
    private readonly reconnectOptions: ReconnectBackoffOptions = {},
  ) {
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

  async updateProject(projectId: string, input: UpdateProjectInput): Promise<Project> {
    const { data } = await this.http.patch<Project>(
      `/projects/${encodeURIComponent(projectId)}`,
      input,
    );
    return data;
  }

  async listPendingReviews(projectId: string): Promise<PendingReviewItem[]> {
    const { data } = await this.http.get<PendingReviewItem[]>(
      `/projects/${encodeURIComponent(projectId)}/reviews/pending`,
    );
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

  async getProjectTelemetry(projectId: string): Promise<ProjectTelemetrySummary> {
    const { data } = await this.http.get<ProjectTelemetrySummary>(
      `/projects/${encodeURIComponent(projectId)}/telemetry`,
    );
    return data;
  }

  async getProjectTimeline(projectId: string, limit = 2000): Promise<ProjectTimelineResponse> {
    const { data } = await this.http.get<ProjectTimelineResponse>(
      `/projects/${encodeURIComponent(projectId)}/timeline`,
      { params: { limit } },
    );
    return data;
  }

  async getArtisanActivities(idOrHandle: string, limit = 50): Promise<ArtisanActivityFeedResponse> {
    const { data } = await this.http.get<ArtisanActivityFeedResponse>(
      `/artisans/${encodeURIComponent(idOrHandle)}/activities`,
      { params: { limit } },
    );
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
    const heartbeatTimeoutMs =
      this.reconnectOptions.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;

    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let lastActivityAt = 0;
    let isConnected = false;

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (heartbeatTimer !== null) {
        clearTimeout(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    const handlePing = () => {
      if (!closed) {
        resetHeartbeat();
      }
    };

    const closeSource = () => {
      if (!source) {
        isConnected = false;
        return;
      }
      const current = source;
      source = null;
      isConnected = false;
      current.onopen = null;
      current.onerror = null;
      current.onmessage = null;
      current.removeEventListener('ping', handlePing);
      current.close();
    };

    const resetHeartbeat = () => {
      lastActivityAt = Date.now();
      if (heartbeatTimer !== null) {
        clearTimeout(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (!closed && heartbeatTimeoutMs > 0) {
        heartbeatTimer = setTimeout(() => {
          heartbeatTimer = null;
          if (!closed) {
            scheduleReconnect(false);
          }
        }, heartbeatTimeoutMs);
      }
    };

    const scheduleReconnect = (immediate: boolean) => {
      if (closed) return;
      closeSource();
      clearTimers();
      onStatus?.('reconnecting');
      if (immediate) {
        attempt = 0;
        connect();
        return;
      }
      const delayMs = computeBackoffDelayMs(attempt, this.reconnectOptions);
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!closed) {
          connect();
        }
      }, delayMs);
    };

    const connect = () => {
      if (closed) return;
      closeSource();
      clearTimers();
      const nextSource = new EventSource(url);
      source = nextSource;
      resetHeartbeat();

      nextSource.onopen = () => {
        if (closed || source !== nextSource) return;
        attempt = 0;
        isConnected = true;
        resetHeartbeat();
        onStatus?.('connected');
      };

      nextSource.addEventListener('ping', handlePing);

      nextSource.onmessage = (ev) => {
        if (closed || source !== nextSource) return;
        resetHeartbeat();
        try {
          const parsed = JSON.parse(ev.data) as WorkshopEventEnvelope;
          if (parsed && parsed.type) {
            onEvent(parsed);
          }
        } catch {
          // Ignore keep-alive or malformed frames
        }
      };

      nextSource.onerror = () => {
        if (closed || source !== nextSource) return;
        scheduleReconnect(false);
      };
    };

    const needsRecovery = () =>
      !isConnected ||
      reconnectTimer !== null ||
      !source ||
      source.readyState === EventSource.CLOSED ||
      (heartbeatTimeoutMs > 0 && Date.now() - lastActivityAt >= heartbeatTimeoutMs);

    const handleOnline = () => {
      if (closed) return;
      if (needsRecovery()) {
        scheduleReconnect(true);
      }
    };

    const handleVisibilityChange = () => {
      if (closed || typeof document === 'undefined' || document.visibilityState !== 'visible') {
        return;
      }
      if (needsRecovery()) {
        scheduleReconnect(true);
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    connect();

    return () => {
      closed = true;
      clearTimers();
      closeSource();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }
}
