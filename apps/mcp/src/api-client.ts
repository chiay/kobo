import axios, { type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import type {
  Artisan,
  ClaimNextTaskResult,
  HeartbeatArtisanResult,
  ProjectTelemetrySummary,
  UsageMetricsInput,
  CreateProjectInput,
  DeliverableArtifactInput,
  PendingReviewItem,
  ReviewFeedbackSummary,
  CreateTaskInput,
  CreateTaskHandoffInput,
  InstantiateBlueprintInput,
  InstantiateBlueprintResult,
  GetTaskQuery,
  ListTasksQuery,
  PostTaskStatusResponse,
  Project,
  ProjectPlaybook,
  ProjectTaskGraphResponse,
  RegisterArtisanInput,
  ResolveReviewInput,
  Task,
  TaskCompletionResult,
  TaskDetail,
  TaskHandoff,
  TaskHandoffsResponse,
  TaskResult,
  TaskBlueprint,
  TaskSummary,
  UpdateTaskInput,
} from '@kobo/shared';

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
]);

/** Strip trailing forward slashes in linear time to avoid regex backtracking. */
export function stripTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === url.length ? url : url.slice(0, end);
}

export interface KoboApiClientOptions {
  apiUrl: string;
  apiKey?: string;
  adminToken?: string;
  agentHandle?: string;
  getRetries?: number;
  getRetryBaseDelayMs?: number;
}

export class KoboApiClient {
  private readonly http: AxiosInstance;
  private agentHandle?: string;

  constructor(options: KoboApiClientOptions) {
    this.agentHandle = options.agentHandle;
    const headers: Record<string, string> = {};
    // H2 single credential: a bearer credential (Artisan API key, or a
    // viewer token) wins and the admin token is never co-forwarded —
    // co-forwarding silently upgraded scoped Artisan sessions to
    // Foreman. Never put KOBO_ADMIN_TOKEN in an Artisan's env.
    const apiKey = options.apiKey?.trim() || undefined;
    const adminToken = options.adminToken?.trim() || undefined;
    if (apiKey && adminToken) {
      console.error(
        'Kobo MCP: both KOBO_API_KEY and KOBO_ADMIN_TOKEN are set; ignoring the admin token ' +
          '(single credential: the Artisan key wins). Remove KOBO_ADMIN_TOKEN from this process env.',
      );
    }
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    } else if (adminToken) {
      headers['X-Kobo-Admin-Token'] = adminToken;
    }
    if (options.agentHandle) {
      headers['X-Kobo-Artisan-Handle'] = options.agentHandle;
    }
    this.http = axios.create({
      baseURL: stripTrailingSlashes(options.apiUrl),
      headers,
      timeout: 15000,
    });

    const maxGetRetries = options.getRetries ?? 2;
    const baseDelayMs = options.getRetryBaseDelayMs ?? 100;

    this.http.interceptors.response.use(undefined, async (error: unknown) => {
      if (!axios.isAxiosError(error) || error.response || !error.config) {
        return Promise.reject(error);
      }
      const config = error.config as InternalAxiosRequestConfig & { __koboRetryCount?: number };
      const method = (config.method ?? 'get').toLowerCase();
      const code = error.code;
      const attempt = (config.__koboRetryCount ?? 0) + 1;
      const isRetryableMethod =
        method === 'get' ||
        (method === 'post' &&
          typeof config.url === 'string' &&
          config.url.startsWith('/artisans/') &&
          config.url.endsWith('/heartbeat'));

      if (
        !isRetryableMethod ||
        !code ||
        !RETRYABLE_NETWORK_CODES.has(code) ||
        attempt > maxGetRetries
      ) {
        return Promise.reject(error);
      }

      config.__koboRetryCount = attempt;
      const delayMs = attempt === 1 ? baseDelayMs : Math.round(baseDelayMs * 2.5);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      return this.http.request(config);
    });
  }

  getAgentHandle(): string | undefined {
    return this.agentHandle;
  }

  setAgentHandle(handle: string | undefined): void {
    this.agentHandle = handle;
    if (handle) {
      this.http.defaults.headers.common['X-Kobo-Artisan-Handle'] = handle;
    } else {
      delete this.http.defaults.headers.common['X-Kobo-Artisan-Handle'];
    }
  }

  /**
   * Claimed-identity header must agree with the body actorId (H2): the
   * API rejects an Artisan actor submitting as someone else. An API-key
   * identity still wins server-side; mismatches are rejected there.
   */
  private actorHeaders(actorId?: string): { headers: Record<string, string> } | undefined {
    return actorId ? { headers: { 'X-Kobo-Artisan-Handle': actorId } } : undefined;
  }

  async listProjects(): Promise<Project[]> {
    const { data } = await this.http.get<Project[]>('/projects');
    return data;
  }

  async createProject(input: CreateProjectInput): Promise<Project> {
    const { data } = await this.http.post<Project>('/projects', input);
    return data;
  }

  async createTask(input: CreateTaskInput): Promise<Task> {
    const { data } = await this.http.post<Task>('/tasks', input, this.actorHeaders(input.actorId));
    return data;
  }

  async getTask(taskId: string, query?: GetTaskQuery): Promise<TaskDetail> {
    const { data } = await this.http.get<TaskDetail>(`/tasks/${encodeURIComponent(taskId)}`, {
      params: query,
    });
    return data;
  }

  async listTasks(query: ListTasksQuery = {}): Promise<Array<Task | TaskSummary>> {
    const { data } = await this.http.get<Array<Task | TaskSummary>>('/tasks', { params: query });
    return data;
  }

  async updateTask(taskId: string, input: UpdateTaskInput): Promise<Task> {
    const { data } = await this.http.patch<Task>(
      `/tasks/${encodeURIComponent(taskId)}`,
      input,
      this.actorHeaders(input.actorId),
    );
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

  async heartbeatArtisan(artisanId: string): Promise<HeartbeatArtisanResult & Artisan> {
    const { data } = await this.http.post<HeartbeatArtisanResult & Artisan>(
      `/artisans/${encodeURIComponent(artisanId)}/heartbeat`,
    );
    return data;
  }

  async claimNextTask(payload: {
    projectId?: string;
    artisanId?: string;
    capabilitiesOverride?: string[];
  }): Promise<ClaimNextTaskResult> {
    const { data } = await this.http.post<ClaimNextTaskResult>('/tasks/claim-next', payload, {
      // Body and claimed-identity header must agree (H4); an API-key
      // identity still wins server-side and mismatches are rejected there.
      headers: payload.artisanId ? { 'X-Kobo-Artisan-Handle': payload.artisanId } : undefined,
    });
    return data;
  }

  async claimTask(taskId: string, artisanId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/claim`,
      { artisanId },
      {
        headers: artisanId ? { 'X-Kobo-Artisan-Handle': artisanId } : undefined,
      },
    );
    return data;
  }

  async assignTask(taskId: string, assigneeId: string): Promise<Task> {
    const { data } = await this.http.post<Task>(`/tasks/${encodeURIComponent(taskId)}/assign`, {
      assigneeId,
    });
    return data;
  }

  async postTaskStatus(
    taskId: string,
    message: string,
    actorId?: string,
    actorType: 'artisan' | 'foreman' | 'system' = 'artisan',
    usage?: UsageMetricsInput,
  ): Promise<PostTaskStatusResponse> {
    const { data } = await this.http.post<PostTaskStatusResponse>(
      `/tasks/${encodeURIComponent(taskId)}/status`,
      { message, actorId, actorType, usage },
      this.actorHeaders(actorId),
    );
    return data;
  }

  async requestReview(
    taskId: string,
    message: string,
    actorId?: string,
    usage?: UsageMetricsInput,
    options?: {
      deliverables?: DeliverableArtifactInput[];
      checkedChecklistIds?: string[];
    },
  ): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/request-review`,
      {
        message,
        actorId,
        usage,
        deliverables: options?.deliverables,
        checkedChecklistIds: options?.checkedChecklistIds,
      },
      this.actorHeaders(actorId),
    );
    return data;
  }

  async getReviewFeedback(taskId: string): Promise<ReviewFeedbackSummary> {
    const { data } = await this.http.get<ReviewFeedbackSummary>(
      `/tasks/${encodeURIComponent(taskId)}/review-feedback`,
    );
    return data;
  }

  async listPendingReviews(projectId: string): Promise<PendingReviewItem[]> {
    const { data } = await this.http.get<PendingReviewItem[]>(
      `/projects/${encodeURIComponent(projectId)}/reviews/pending`,
    );
    return data;
  }

  async resolveReview(taskId: string, input: ResolveReviewInput): Promise<TaskCompletionResult> {
    const { data } = await this.http.post<TaskCompletionResult>(
      `/tasks/${encodeURIComponent(taskId)}/resolve-review`,
      input,
    );
    return data;
  }

  async completeTask(
    taskId: string,
    result: TaskResult,
    actorId?: string,
    usage?: UsageMetricsInput,
    options?: {
      deliverables?: DeliverableArtifactInput[];
      checkedChecklistIds?: string[];
      handoff?: Omit<CreateTaskHandoffInput, 'actorId'>;
    },
  ): Promise<TaskCompletionResult> {
    const { data } = await this.http.post<TaskCompletionResult>(
      `/tasks/${encodeURIComponent(taskId)}/complete`,
      {
        result,
        actorId,
        usage,
        deliverables: options?.deliverables,
        checkedChecklistIds: options?.checkedChecklistIds,
        ...(options?.handoff ? { handoff: options.handoff } : {}),
      },
      this.actorHeaders(actorId),
    );
    return data;
  }

  async listPlaybooks(
    projectId?: string,
    query?: { tag?: string; slug?: string; limit?: number; offset?: number },
  ): Promise<ProjectPlaybook[]> {
    const params = {
      ...(projectId ? { projectId } : {}),
      ...(query?.tag ? { tag: query.tag } : {}),
      ...(query?.slug ? { slug: query.slug } : {}),
      ...(query?.limit !== undefined ? { limit: query.limit } : {}),
      ...(query?.offset !== undefined ? { offset: query.offset } : {}),
    };
    const { data } = await this.http.get<ProjectPlaybook[]>('/playbooks', {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return data;
  }

  async getPlaybook(idOrSlug: string, projectId?: string): Promise<ProjectPlaybook> {
    const { data } = await this.http.get<ProjectPlaybook>(
      `/playbooks/${encodeURIComponent(idOrSlug)}`,
      { params: projectId ? { projectId } : undefined },
    );
    return data;
  }

  async createTaskHandoff(taskId: string, input: CreateTaskHandoffInput): Promise<TaskHandoff> {
    const { data } = await this.http.post<TaskHandoff>(
      `/tasks/${encodeURIComponent(taskId)}/handoffs`,
      input,
      this.actorHeaders(input.actorId),
    );
    return data;
  }

  /**
   * L9: surface truncation explicitly — the resource caps at the
   * requested limit, so callers get total/hasMore/truncated instead
   * of a silently partial list.
   */
  async listBlueprints(
    projectId?: string,
    query?: { limit?: number; offset?: number },
  ): Promise<{
    blueprints: TaskBlueprint[];
    total: number;
    hasMore: boolean;
    truncated: boolean;
  }> {
    const params = {
      ...(projectId ? { projectId } : {}),
      ...(query?.limit !== undefined ? { limit: query.limit } : {}),
      ...(query?.offset !== undefined ? { offset: query.offset } : {}),
    };
    const { data, headers } = await this.http.get<TaskBlueprint[]>('/blueprints', {
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    const total = Number(headers['x-total-count'] ?? data.length);
    const hasMore = String(headers['x-has-more'] ?? 'false') === 'true';
    return { blueprints: data, total, hasMore, truncated: hasMore };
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

  async getProjectGraph(projectId: string): Promise<ProjectTaskGraphResponse> {
    const { data } = await this.http.get<ProjectTaskGraphResponse>(
      `/projects/${encodeURIComponent(projectId)}/graph`,
    );
    return data;
  }

  async getTaskHandoffs(taskId: string): Promise<TaskHandoffsResponse> {
    const { data } = await this.http.get<TaskHandoffsResponse>(
      `/tasks/${encodeURIComponent(taskId)}/handoffs`,
    );
    return data;
  }

  async failTask(
    taskId: string,
    reason: string,
    actorId?: string,
    usage?: UsageMetricsInput,
  ): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/fail`,
      { reason, actorId, usage },
      this.actorHeaders(actorId),
    );
    return data;
  }

  async releaseTask(taskId: string, note: string, actorId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/release`,
      { note, actorId },
      this.actorHeaders(actorId),
    );
    return data;
  }

  async cancelTask(taskId: string): Promise<Task> {
    const { data } = await this.http.post<Task>(`/tasks/${encodeURIComponent(taskId)}/cancel`);
    return data;
  }

  async getProjectTelemetry(projectId: string): Promise<ProjectTelemetrySummary> {
    const { data } = await this.http.get<ProjectTelemetrySummary>(
      `/projects/${encodeURIComponent(projectId)}/telemetry`,
    );
    return data;
  }

  async requeueTask(taskId: string): Promise<Task> {
    const { data } = await this.http.post<Task>(`/tasks/${encodeURIComponent(taskId)}/requeue`);
    return data;
  }
}

export function formatAxiosError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status;
    const body = error.response?.data;
    const msg =
      typeof body === 'object' && body !== null && 'message' in body
        ? JSON.stringify((body as { message: unknown }).message)
        : error.message;
    return status ? `Kobo API error (${status}): ${msg}` : `Kobo API network error: ${msg}`;
  }
  return error instanceof Error ? error.message : String(error);
}
