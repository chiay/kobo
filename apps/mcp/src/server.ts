import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  CreateTaskSchema,
  ListTasksQuerySchema,
  SpriteConfigSchema,
  UpdateTaskSchema,
} from '@kobo/shared';
import { KoboApiClient, formatAxiosError } from './api-client.js';

export interface KoboMcpServerOptions {
  apiUrl: string;
  agentHandle?: string;
  agentName?: string;
  capabilities?: string[];
  apiKey?: string;
}

async function runTool(fn: () => Promise<unknown>) {
  try {
    const payload = await fn();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: 'text' as const, text: formatAxiosError(err) }],
    };
  }
}

export function createKoboMcpServer(options: KoboMcpServerOptions): McpServer {
  const api = new KoboApiClient({
    apiUrl: options.apiUrl,
    apiKey: options.apiKey,
    agentHandle: options.agentHandle,
  });

  const server = new McpServer({
    name: 'kobo-mcp',
    version: '0.1.0',
  });

  server.tool(
    'create_task',
    'Create a new Task or Subtask in the Kobo Task Pool (defaults to the "default" Project).',
    CreateTaskSchema.shape,
    async (args) => runTool(() => api.createTask(args)),
  );

  server.tool(
    'get_task',
    'Fetch full details of a Task including blockedBy statuses, subtasks, subtask rollup, and chronological activity log.',
    { taskId: z.string().min(1) },
    async ({ taskId }) => runTool(() => api.getTask(taskId)),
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
    async ({ taskId, ...rest }) => runTool(() => api.updateTask(taskId, rest)),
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
          artisanId: args.artisanId || options.agentHandle,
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
      runTool(() => api.claimTask(taskId, artisanId || options.agentHandle)),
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
      runTool(() => api.postTaskStatus(taskId, message, actorId || options.agentHandle)),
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
      runTool(() => api.requestReview(taskId, message, actorId || options.agentHandle)),
  );

  server.tool(
    'complete_task',
    'Mark an in_progress Task completed with a structured result summary (or route to awaiting_review if requireReview is set).',
    {
      taskId: z.string().min(1),
      summary: z.string().min(1),
      artifacts: z.array(z.string()).optional(),
      metadata: z.record(z.unknown()).optional(),
      actorId: z.string().optional(),
    },
    async ({ taskId, summary, artifacts, metadata, actorId }) =>
      runTool(() =>
        api.completeTask(
          taskId,
          { summary, artifacts, metadata },
          actorId || options.agentHandle,
        ),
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
      runTool(() => api.failTask(taskId, reason, actorId || options.agentHandle)),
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
      runTool(() => api.releaseTask(taskId, note ?? '', actorId || options.agentHandle)),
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
      runTool(() =>
        api.registerArtisan({
          handle: args.handle || options.agentHandle || 'kobo-artisan',
          name: args.name || options.agentName || args.handle || options.agentHandle || 'Kobo Artisan',
          capabilities: args.capabilities ?? options.capabilities ?? [],
          spriteConfig: args.spriteConfig,
        }),
      ),
  );

  server.resource('kobo-projects', 'kobo://projects', async (uri) => {
    const projects = await api.listProjects();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(projects, null, 2),
        },
      ],
    };
  });

  server.resource('kobo-ready-tasks', 'kobo://tasks/ready', async (uri) => {
    const tasks = await api.listTasks({ status: 'ready' });
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(tasks, null, 2),
        },
      ],
    };
  });

  server.resource(
    'kobo-task-detail',
    new ResourceTemplate('kobo://tasks/{taskId}', { list: undefined }),
    async (uri, { taskId }) => {
      const id = Array.isArray(taskId) ? taskId[0] : String(taskId);
      const task = await api.getTask(id);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(task, null, 2),
          },
        ],
      };
    },
  );

  server.resource('kobo-artisans', 'kobo://artisans', async (uri) => {
    const artisans = await api.listArtisans();
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: 'application/json',
          text: JSON.stringify(artisans, null, 2),
        },
      ],
    };
  });

  return server;
}
