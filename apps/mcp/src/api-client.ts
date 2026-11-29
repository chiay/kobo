import axios, { type AxiosInstance } from 'axios';
import type {
  Artisan,
  CreateProjectInput,
  CreateTaskInput,
  ListTasksQuery,
  Project,
  RegisterArtisanInput,
  Task,
  TaskDetail,
  TaskResult,
  UpdateTaskInput,
} from '@kobo/shared';

export interface KoboApiClientOptions {
  apiUrl: string;
  apiKey?: string;
  agentHandle?: string;
}

export class KoboApiClient {
  private readonly http: AxiosInstance;

  constructor(options: KoboApiClientOptions) {
    const headers: Record<string, string> = {};
    if (options.apiKey) {
      headers.Authorization = `Bearer ${options.apiKey}`;
    }
    if (options.agentHandle) {
      headers['X-Kobo-Artisan-Handle'] = options.agentHandle;
    }
    this.http = axios.create({
      baseURL: options.apiUrl.replace(/\/+$/, ''),
      headers,
      timeout: 15000,
    });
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
    const { data } = await this.http.post<Task>('/tasks', input);
    return data;
  }

  async getTask(taskId: string): Promise<TaskDetail> {
    const { data } = await this.http.get<TaskDetail>(`/tasks/${encodeURIComponent(taskId)}`);
    return data;
  }

  async listTasks(query: ListTasksQuery = {}): Promise<Task[]> {
    const { data } = await this.http.get<Task[]>('/tasks', { params: query });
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

  async heartbeatArtisan(artisanId: string): Promise<Artisan> {
    const { data } = await this.http.post<Artisan>(
      `/artisans/${encodeURIComponent(artisanId)}/heartbeat`,
    );
    return data;
  }

  async claimNextTask(payload: { projectId?: string; artisanId?: string }): Promise<{ task: Task | null }> {
    const { data } = await this.http.post<{ task: Task | null }>('/tasks/claim-next', payload);
    return data;
  }

  async claimTask(taskId: string, artisanId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/claim`,
      { artisanId },
    );
    return data;
  }

  async postTaskStatus(taskId: string, message: string, actorId?: string): Promise<TaskDetail> {
    const { data } = await this.http.post<TaskDetail>(
      `/tasks/${encodeURIComponent(taskId)}/status`,
      { message, actorId, actorType: 'artisan' },
    );
    return data;
  }

  async requestReview(taskId: string, message: string, actorId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/request-review`,
      { message, actorId },
    );
    return data;
  }

  async completeTask(taskId: string, result: TaskResult, actorId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/complete`,
      { result, actorId },
    );
    return data;
  }

  async failTask(taskId: string, reason: string, actorId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/fail`,
      { reason, actorId },
    );
    return data;
  }

  async releaseTask(taskId: string, note: string, actorId?: string): Promise<Task> {
    const { data } = await this.http.post<Task>(
      `/tasks/${encodeURIComponent(taskId)}/release`,
      { note, actorId },
    );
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
