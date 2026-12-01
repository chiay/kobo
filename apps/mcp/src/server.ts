import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CreateTaskSchema,
  KOBO_SCHEMA_VERSION,
  ListTasksQuerySchema,
  SpriteConfigSchema,
  UpdateTaskSchema,
  type Artisan,
} from '@kobo/shared';
import { KoboApiClient, formatAxiosError } from './api-client.js';

export interface KoboMcpServerOptions {
  apiUrl: string;
  agentHandle?: string;
  agentName?: string;
  capabilities?: string[];
  apiKey?: string;
  defaultProjectId?: string;
  apiClient?: KoboApiClient;
  onArtisanRegistered?: (artisan: Artisan) => void;
}

async function runTool(fn: () => Promise<unknown>) {
  try {
    const payload = await fn();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: formatAxiosError(err) }],
    };
  }
}

async function runResource(uri: URL, fn: () => Promise<unknown>) {
  try {
    const payload = await fn();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(payload),
        },
      ],
    };
  } catch (err) {
    throw new Error(formatAxiosError(err));
  }
}

export function createKoboMcpServer(options: KoboMcpServerOptions): McpServer {
  const api =
    options.apiClient ??
    new KoboApiClient({
      apiUrl: options.apiUrl,
      apiKey: options.apiKey,
      agentHandle: options.agentHandle,
    });
  let activeHandle = options.agentHandle ?? api.getAgentHandle();
  const startedAt = new Date().toISOString();

  const server = new McpServer({
    name: 'kobo-mcp',
    version: '0.1.0-alpha',
  });

  server.tool(
    'create_task',
    'Create a new Task or Subtask in the Kobo Task Pool (defaults to the "default" Project).',
    CreateTaskSchema.shape,
    async (args) =>
      runTool(() =>
        api.createTask({
          ...args,
          ...(args.actorId || activeHandle ? { actorId: args.actorId || activeHandle } : {}),
        }),
      ),
  );

  server.tool(
    'get_task',
    'Fetch details of a Task including blockedBy statuses, compact subtask summaries, subtask rollup, and chronological activity log.',
    {
      taskId: z.string().min(1),
      includeSubtaskDescriptions: z.boolean().optional(),
    },
    async ({ taskId, includeSubtaskDescriptions }) =>
      runTool(() =>
        api.getTask(
          taskId,
          includeSubtaskDescriptions ? { includeSubtaskDescriptions } : undefined,
        ),
      ),
  );

  server.tool(
    'list_tasks',
    'List Tasks in the Kobo Task Pool with optional project, status, assignee, tag, or capability filters.',
    ListTasksQuerySchema.shape,
    async (args) => runTool(() => api.listTasks(args)),
  );

  server.tool(
    'update_task',
    'Modify non-terminal Task fields, priority, tags, capabilities, dependencies, or scheduling rules.',
    {
      taskId: z.string().min(1),
      ...UpdateTaskSchema.shape,
    },
    async ({ taskId, ...rest }) =>
      runTool(() =>
        api.updateTask(taskId, {
          ...rest,
          ...(rest.actorId || activeHandle ? { actorId: rest.actorId || activeHandle } : {}),
        }),
      ),
  );

  server.tool(
    'claim_next_task',
    'Atomically claim the highest-priority ready Task whose requiredCapabilities match this Artisan.',
    {
      projectId: z.string().optional(),
      artisanId: z.string().optional(),
    },
    async (args) =>
      runTool(() =>
        api.claimNextTask({
          projectId: args.projectId,
          artisanId: args.artisanId || activeHandle,
        }),
      ),
  );

  server.tool(
    'claim_task',
    'Atomically claim a specific ready Task by ID.',
    {
      taskId: z.string().min(1),
      artisanId: z.string().optional(),
    },
    async ({ taskId, artisanId }) =>
      runTool(() => api.claimTask(taskId, artisanId || activeHandle)),
  );

  server.tool(
    'post_task_status',
    'Append a progress status update to a Task and extend its active Claim Lease.',
    {
      taskId: z.string().min(1),
      message: z.string().min(1),
      actorId: z.string().optional(),
    },
    async ({ taskId, message, actorId }) =>
      runTool(() => api.postTaskStatus(taskId, message, actorId || activeHandle)),
  );

  server.tool(
    'request_review',
    'Pause an in_progress Task into awaiting_review with a question or summary for a human Foreman (pauses Claim Lease expiration).',
    {
      taskId: z.string().min(1),
      message: z.string().min(1),
      actorId: z.string().optional(),
    },
    async ({ taskId, message, actorId }) =>
      runTool(() => api.requestReview(taskId, message, actorId || activeHandle)),
  );

  server.tool(
    'complete_task',
    'Mark an in_progress Task completed with a structured result summary (or route to awaiting_review if requireReview is set).',
    {
      taskId: z.string().min(1),
      summary: z.string().min(1),
      artifacts: z.array(z.string()).optional(),
      metadata: z.record(z.string(), z.unknown()).optional(),
      actorId: z.string().optional(),
    },
    async ({ taskId, summary, artifacts, metadata, actorId }) =>
      runTool(() =>
        api.completeTask(taskId, { summary, artifacts, metadata }, actorId || activeHandle),
      ),
  );

  server.tool(
    'fail_task',
    'Mark an in_progress Task as failed with an error reason.',
    {
      taskId: z.string().min(1),
      reason: z.string().min(1),
      actorId: z.string().optional(),
    },
    async ({ taskId, reason, actorId }) =>
      runTool(() => api.failTask(taskId, reason, actorId || activeHandle)),
  );

  server.tool(
    'release_task',
    'Voluntarily release an in_progress Task back to ready with an optional handoff note.',
    {
      taskId: z.string().min(1),
      note: z.string().optional(),
      actorId: z.string().optional(),
    },
    async ({ taskId, note, actorId }) =>
      runTool(() => api.releaseTask(taskId, note ?? '', actorId || activeHandle)),
  );

  server.tool(
    'upsert_artisan_profile',
    'Register or update this Artisan profile (handle, display name, capability tags, and pixel-art sprite config) in Kobo.',
    {
      handle: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      capabilities: z.array(z.string()).optional(),
      spriteConfig: SpriteConfigSchema.optional(),
    },
    async (args) =>
      runTool(async () => {
        const targetHandle = args.handle || activeHandle || 'kobo-artisan';
        const artisan = await api.registerArtisan({
          handle: targetHandle,
          name: args.name || options.agentName || targetHandle,
          capabilities: args.capabilities ?? options.capabilities ?? [],
          spriteConfig: args.spriteConfig,
        });
        activeHandle = artisan.handle;
        api.setAgentHandle(artisan.handle);
        options.onArtisanRegistered?.(artisan);
        return artisan;
      }),
  );

  server.resource('kobo-projects', 'kobo://projects', async (uri) =>
    runResource(uri, () => api.listProjects()),
  );

  server.resource('kobo-ready-tasks', 'kobo://tasks/ready', async (uri) =>
    runResource(uri, () =>
      api.listTasks({
        status: 'ready',
        ...(options.defaultProjectId ? { projectId: options.defaultProjectId } : {}),
        summaryOnly: true,
      }),
    ),
  );

  server.resource(
    'kobo-project-ready-tasks',
    new ResourceTemplate('kobo://projects/{projectId}/tasks/ready', { list: undefined }),
    async (uri, { projectId }) => {
      const id = Array.isArray(projectId) ? projectId[0] : String(projectId);
      return runResource(uri, () =>
        api.listTasks({ projectId: id, status: 'ready', summaryOnly: true }),
      );
    },
  );

  server.resource(
    'kobo-project-tasks',
    new ResourceTemplate('kobo://projects/{projectId}/tasks', { list: undefined }),
    async (uri, { projectId }) => {
      const id = Array.isArray(projectId) ? projectId[0] : String(projectId);
      return runResource(uri, () => api.listTasks({ projectId: id, summaryOnly: true }));
    },
  );

  server.resource(
    'kobo-task-detail',
    new ResourceTemplate('kobo://tasks/{taskId}', { list: undefined }),
    async (uri, { taskId }) => {
      const id = Array.isArray(taskId) ? taskId[0] : String(taskId);
      return runResource(uri, () => api.getTask(id));
    },
  );

  server.resource('kobo-artisans', 'kobo://artisans', async (uri) =>
    runResource(uri, () => api.listArtisans()),
  );

  server.resource('kobo-meta', 'kobo://meta', async (uri) =>
    runResource(uri, async () => ({
      name: 'kobo-mcp',
      version: '0.1.0-alpha',
      schemaVersion: KOBO_SCHEMA_VERSION,
      startedAt,
      agentHandle: activeHandle ?? null,
      defaultProjectId: options.defaultProjectId ?? null,
    })),
  );

  return server;
}
