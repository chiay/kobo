import axios, { type AxiosInstance } from 'axios';
import type {
  ArchiveCompletedResult,
  ArchiveTaskResult,
  Artisan,
  ArtisanActivityFeedResponse,
  CreateBlueprintInput,
  CreatePlaybookInput,
  CreateProjectInput,
  CreateRecurringScheduleInput,
  CreateTaskInput,
  InstantiateBlueprintInput,
  InstantiateBlueprintResult,
  ListTasksQuery,
  PendingReviewItem,
  Project,
  ProjectPlaybook,
  ProjectTaskGraphResponse,
  ProjectTelemetrySummary,
  ProjectTimelineResponse,
  RecurringTaskSchedule,
  RegisterArtisanInput,
  ResolveReviewInput,
  ScheduleTriggerResult,
  Task,
  TaskBlueprint,
  TaskDetail,
  UnarchiveTaskResult,
  UpdateArtisanInput,
  UpdateBlueprintInput,
  UpdatePlaybookInput,
  UpdateRecurringScheduleInput,
  UpdateProjectInput,
  UpdateTaskInput,
  WebhookSubscription,
  WebhookSubscriptionInput,
  WorkshopEventEnvelope,
} from '@kobo/shared';

/**
 * Surface the API's actual error text. Nest wraps structured bodies as
 * `{ message: { code, message } }` and Zod validation as
 * `{ message: { formErrors, fieldErrors } }` (e.g. Playbook variable
 * validation) — both used to collapse into axios's generic
 * "Request failed with status code 400".
 */
export function getWorkshopErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { message?: unknown } | undefined;
    const message = data?.message;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message) && message.length > 0) return message.join(', ');
    if (message && typeof message === 'object') {
      const nested = message as {
        message?: unknown;
        formErrors?: unknown;
        fieldErrors?: Record<string, unknown>;
      };
      if (typeof nested.message === 'string' && nested.message.trim()) return nested.message;
      const parts: string[] = [];
      if (Array.isArray(nested.formErrors)) {
        parts.push(...nested.formErrors.filter((e): e is string => typeof e === 'string'));
      }
      if (nested.fieldErrors && typeof nested.fieldErrors === 'object') {
        for (const [field, errors] of Object.entries(nested.fieldErrors)) {
          if (Array.isArray(errors)) {
            for (const entry of errors) {
              if (typeof entry === 'string') parts.push(`${field}: ${entry}`);
            }
          }
        }
      }
      if (parts.length > 0) return parts.join('; ');
    }
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

export type WorkshopCredentialKind = 'admin' | 'viewer';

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
  listPlaybooks?(projectId?: string): Promise<ProjectPlaybook[]>;
  getProjectGraph?(projectId: string): Promise<ProjectTaskGraphResponse>;
  listBlueprints?(projectId?: string): Promise<TaskBlueprint[]>;
  createBlueprint?(input: CreateBlueprintInput): Promise<TaskBlueprint>;
  updateBlueprint?(id: string, input: UpdateBlueprintInput): Promise<TaskBlueprint>;
  deleteBlueprint?(id: string): Promise<void>;
  instantiateBlueprint?(
    idOrSlug: string,
    input: InstantiateBlueprintInput,
  ): Promise<InstantiateBlueprintResult>;
  listSchedules?(projectId: string): Promise<RecurringTaskSchedule[]>;
  createSchedule?(
    projectId: string,
    input: CreateRecurringScheduleInput,
  ): Promise<RecurringTaskSchedule>;
  updateSchedule?(id: string, input: UpdateRecurringScheduleInput): Promise<RecurringTaskSchedule>;
  deleteSchedule?(id: string): Promise<void>;
  triggerSchedule?(id: string): Promise<ScheduleTriggerResult>;
  createPlaybook?(input: CreatePlaybookInput): Promise<ProjectPlaybook>;
  updatePlaybook?(id: string, input: UpdatePlaybookInput): Promise<ProjectPlaybook>;
  deletePlaybook?(id: string): Promise<void>;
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
  setCredential?(token: string | null, kind: WorkshopCredentialKind): void;
  fetchEventsTicket?(
    projectId: string | null,
  ): Promise<{ ticket: string; expiresAt: string; projectId: string | null }>;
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
  private credential: { token: string; kind: WorkshopCredentialKind } | null = null;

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
      if (this.credential?.kind === 'admin') {
        config.headers['X-Kobo-Admin-Token'] = this.credential.token;
      } else if (this.credential?.kind === 'viewer') {
        config.headers.Authorization = `Bearer ${this.credential.token}`;
      }
      return config;
    });
  }

  setAdminToken(token: string | null) {
    this.setCredential(token, 'admin');
  }

  /**
   * Dashboard credential (chunk C): admin (Foreman; SSE via ticket) or
   * viewer (full-read GET; SSE denied server-side, so no stream is
   * opened). Held in memory by the transport; the provider persists it
   * in sessionStorage only, never localStorage or a URL.
   */
  setCredential(token: string | null, kind: WorkshopCredentialKind) {
    const trimmed = token?.trim() || null;
    this.credential = trimmed ? { token: trimmed, kind } : null;
  }

  get credentialKind(): WorkshopCredentialKind | null {
    return this.credential?.kind ?? null;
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

  async listPlaybooks(projectId?: string): Promise<ProjectPlaybook[]> {
    // Explicit page size: the API default (100) would silently hide
    // Playbooks in the manager. 500 is the API maximum.
    const { data } = await this.http.get<ProjectPlaybook[]>('/playbooks', {
      params: { ...(projectId ? { projectId } : {}), limit: 500 },
    });
    return data;
  }

  async createPlaybook(input: CreatePlaybookInput): Promise<ProjectPlaybook> {
    const { data } = await this.http.post<ProjectPlaybook>('/playbooks', input);
    return data;
  }

  async updatePlaybook(id: string, input: UpdatePlaybookInput): Promise<ProjectPlaybook> {
    const { data } = await this.http.patch<ProjectPlaybook>(
      `/playbooks/${encodeURIComponent(id)}`,
      input,
    );
    return data;
  }

  async deletePlaybook(id: string): Promise<void> {
    await this.http.delete(`/playbooks/${encodeURIComponent(id)}`);
  }

  async getProjectGraph(projectId: string): Promise<ProjectTaskGraphResponse> {
    const { data } = await this.http.get<ProjectTaskGraphResponse>(
      `/projects/${encodeURIComponent(projectId)}/graph`,
    );
    return data;
  }

  private async listAllPages<T>(
    url: string,
    baseParams: Record<string, unknown>,
    startOffset = 0,
  ): Promise<T[]> {
    const pageSize = 500;
    const first = await this.http.get<T[]>(url, {
      params: { ...baseParams, limit: pageSize, offset: startOffset },
    });
    const all: T[] = [...first.data];
    const hasMore = String(first.headers['x-has-more'] ?? '') === 'true';
    if (!hasMore || first.data.length === 0 || startOffset >= 10_000) return all;

    const totalHeader = Number(first.headers['x-total-count']);
    if (Number.isFinite(totalHeader) && totalHeader > startOffset + first.data.length) {
      const targetEnd = Math.min(totalHeader, 10_000 + pageSize);
      const offsets: number[] = [];
      for (let off = startOffset + first.data.length; off < targetEnd; off += pageSize) {
        if (off > 10_000) break;
        offsets.push(off);
      }
      if (offsets.length > 0) {
        const rest = await Promise.all(
          offsets.map((offset) =>
            this.http.get<T[]>(url, {
              params: { ...baseParams, limit: pageSize, offset },
            }),
          ),
        );
        for (const res of rest) {
          all.push(...res.data);
        }
      }
      return all;
    }

    let offset = startOffset + first.data.length;
    for (;;) {
      const response = await this.http.get<T[]>(url, {
        params: { ...baseParams, limit: pageSize, offset },
      });
      all.push(...response.data);
      const more = String(response.headers['x-has-more'] ?? '') === 'true';
      if (!more || response.data.length === 0 || offset >= 10_000) return all;
      offset += response.data.length;
    }
  }

  async listBlueprints(projectId?: string): Promise<TaskBlueprint[]> {
    // Page past the API default (100) via X-Has-More, like listTasks,
    // so the manager never silently hides Blueprints.
    return this.listAllPages<TaskBlueprint>('/blueprints', projectId ? { projectId } : {});
  }

  async createBlueprint(input: CreateBlueprintInput): Promise<TaskBlueprint> {
    const { data } = await this.http.post<TaskBlueprint>('/blueprints', input);
    return data;
  }

  async updateBlueprint(id: string, input: UpdateBlueprintInput): Promise<TaskBlueprint> {
    const { data } = await this.http.patch<TaskBlueprint>(
      `/blueprints/${encodeURIComponent(id)}`,
      input,
    );
    return data;
  }

  async deleteBlueprint(id: string): Promise<void> {
    await this.http.delete(`/blueprints/${encodeURIComponent(id)}`);
  }

  async instantiateBlueprint(
    idOrSlug: string,
    input: InstantiateBlueprintInput,
  ): Promise<InstantiateBlueprintResult> {
    const { data } = await this.http.post<InstantiateBlueprintResult>(
      `/blueprints/${encodeURIComponent(idOrSlug)}/instantiate`,
      input,
    );
    return data;
  }

  async listSchedules(projectId: string): Promise<RecurringTaskSchedule[]> {
    return this.listAllPages<RecurringTaskSchedule>(
      `/projects/${encodeURIComponent(projectId)}/schedules`,
      {},
    );
  }

  async createSchedule(
    projectId: string,
    input: CreateRecurringScheduleInput,
  ): Promise<RecurringTaskSchedule> {
    const { data } = await this.http.post<RecurringTaskSchedule>(
      `/projects/${encodeURIComponent(projectId)}/schedules`,
      input,
    );
    return data;
  }

  async updateSchedule(
    id: string,
    input: UpdateRecurringScheduleInput,
  ): Promise<RecurringTaskSchedule> {
    const { data } = await this.http.patch<RecurringTaskSchedule>(
      `/schedules/${encodeURIComponent(id)}`,
      input,
    );
    return data;
  }

  async deleteSchedule(id: string): Promise<void> {
    await this.http.delete(`/schedules/${encodeURIComponent(id)}`);
  }

  async triggerSchedule(id: string): Promise<ScheduleTriggerResult> {
    const { data } = await this.http.post<ScheduleTriggerResult>(
      `/schedules/${encodeURIComponent(id)}/trigger`,
    );
    return data;
  }

  async listTasks(query: ListTasksQuery = {}): Promise<Task[]> {
    if (query.limit !== undefined) {
      const { data } = await this.http.get<Task[]>('/tasks', { params: query });
      return data;
    }
    // The API defaults to a 500-Task page (M7) and reports
    // X-Total-Count/X-Has-More headers. The dashboard needs the whole
    // Project, so page through instead of silently truncating at 500.
    return this.listAllPages<Task>('/tasks', query, query.offset ?? 0);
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
      // Replay wants the most recent window (still chronological), with
      // eventsTruncated/eventsTotal signalling any older history cut off.
      { params: { limit, window: 'recent' } },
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

  /**
   * Exchange the configured admin credential for a short-lived,
   * single-use SSE ticket (M11). EventSource cannot send headers, and
   * the admin token itself must never appear in a URL.
   */
  async fetchEventsTicket(
    projectId: string | null,
  ): Promise<{ ticket: string; expiresAt: string; projectId: string | null }> {
    const { data } = await this.http.post<{
      ticket: string;
      expiresAt: string;
      projectId: string | null;
    }>('/events/ticket', projectId ? { projectId } : {});
    return data;
  }

  subscribeEvents(
    projectId: string | null,
    onEvent: (event: WorkshopEventEnvelope) => void,
    onStatus?: (status: 'connected' | 'reconnecting') => void,
  ): () => void {
    if (typeof EventSource === 'undefined') {
      return () => {};
    }
    if (this.credential?.kind === 'viewer') {
      // Viewer credentials are denied the SSE stream (403); opening an
      // EventSource would reconnect-loop forever. The dashboard shows
      // the loaded snapshot and manual reconnect reloads it.
      onStatus?.('reconnecting');
      return () => {};
    }
    const buildUrl = (ticket?: string, ticketProjectId?: string | null) => {
      const params = new URLSearchParams();
      const effectiveProjectId = ticketProjectId ?? projectId;
      if (effectiveProjectId) params.set('projectId', effectiveProjectId);
      if (ticket) params.set('ticket', ticket);
      const query = params.toString();
      return query ? `${this.baseUrl}/events?${query}` : `${this.baseUrl}/events`;
    };
    const heartbeatTimeoutMs =
      this.reconnectOptions.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;

    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let lastActivityAt = 0;
    let isConnected = false;
    let connectGeneration = 0;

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
      connectGeneration += 1;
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
      const generation = ++connectGeneration;
      // With an admin credential configured (require-auth dashboard),
      // fetch a fresh single-use ticket for every (re)connect. Without
      // one, open local mode connects directly as before.
      if (this.credential?.kind === 'admin') {
        void this.fetchEventsTicket(projectId)
          .then(({ ticket, projectId: ticketProjectId }) => {
            if (closed || generation !== connectGeneration) return;
            openSource(buildUrl(ticket, ticketProjectId));
          })
          .catch(() => {
            if (closed || generation !== connectGeneration) return;
            scheduleReconnect(false);
          });
        return;
      }
      openSource(buildUrl());
    };

    const openSource = (url: string) => {
      if (closed) return;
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
      connectGeneration += 1;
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
