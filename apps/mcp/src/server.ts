import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { SPRITE_ARCHETYPES, TASK_STATUSES } from '@kobo/shared';
import { KoboApiClient, formatAxiosError } from './api-client.js';

export interface KoboMcpServerOptions {
  apiUrl: string;
  agentHandle?: string;
  agentName?: string;
  capabilities?: string[];
  apiKey?: string;
}

function okResult(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  };
}

function errResult(error: unknown) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: formatAxiosError(error) }],
  };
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
    {
      projectId: z.string().optional(),
      parentTaskId: z.string().nullable().optional(),
      title: z.string().min(1),
      description: z.string().optional(),
      priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).optional(),
      tags: z.array(z.string()).optional(),
      requiredCapabilities: z.array(z.string()).optional(),
      blockedBy: z.array(z.string()).optional(),
      scheduledAt: z.string().nullable().optional(),
      requireReview: z.boolean().optional(),
      leaseDurationSeconds: z.number().int().optional(),
      maxRetries: z.number().int().optional(),
    },
    async (args) => {
      try {
        const task = await api.createTask(args);
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'get_task',
    'Fetch full details of a Task including subtasks, subtask rollup, and chronological activity log.',
    {
      taskId: z.string().min(1),
    },
    async ({ taskId }) => {
      try {
        const task = await api.getTask(taskId);
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'list_tasks',
    'List Tasks in the Kobo Task Pool with optional project, status, assignee, tag, or capability filters.',
    {
      projectId: z.string().optional(),
      status: z.enum(TASK_STATUSES).optional(),
      assigneeId: z.string().optional(),
      parentTaskId: z.string().optional(),
      tag: z.string().optional(),
      capability: z.string().optional(),
      search: z.string().optional(),
    },
    async (args) => {
      try {
        const tasks = await api.listTasks(args);
        return okResult(tasks);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'update_task',
    'Modify non-terminal Task fields, priority, tags, capabilities, dependencies, or scheduling rules.',
    {
      taskId: z.string().min(1),
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]).optional(),
      tags: z.array(z.string()).optional(),
      requiredCapabilities: z.array(z.string()).optional(),
      blockedBy: z.array(z.string()).optional(),
      parentTaskId: z.string().nullable().optional(),
      scheduledAt: z.string().nullable().optional(),
      requireReview: z.boolean().optional(),
      leaseDurationSeconds: z.number().int().optional(),
      maxRetries: z.number().int().optional(),
    },
    async ({ taskId, ...rest }) => {
      try {
        const updated = await api.updateTask(taskId, rest);
        return okResult(updated);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'claim_next_task',
    'Atomically claim the highest-priority ready Task whose requiredCapabilities match this Artisan.',
    {
      projectId: z.string().optional(),
      artisanId: z.string().optional(),
    },
    async (args) => {
      try {
        const res = await api.claimNextTask({
          projectId: args.projectId,
          artisanId: args.artisanId || options.agentHandle,
        });
        return okResult(res);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'claim_task',
    'Atomically claim a specific ready Task by ID.',
    {
      taskId: z.string().min(1),
      artisanId: z.string().optional(),
    },
    async ({ taskId, artisanId }) => {
      try {
        const task = await api.claimTask(taskId, artisanId || options.agentHandle);
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'post_task_status',
    'Append a progress status update to a Task and extend its active Claim Lease.',
    {
      taskId: z.string().min(1),
      message: z.string().min(1),
      actorId: z.string().optional(),
    },
    async ({ taskId, message, actorId }) => {
      try {
        const detail = await api.postTaskStatus(taskId, message, actorId || options.agentHandle);
        return okResult(detail);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'request_review',
    'Pause an in_progress Task into awaiting_review with a question or summary for a human Foreman (pauses Claim Lease expiration).',
    {
      taskId: z.string().min(1),
      message: z.string().min(1),
      actorId: z.string().optional(),
    },
    async ({ taskId, message, actorId }) => {
      try {
        const task = await api.requestReview(taskId, message, actorId || options.agentHandle);
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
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
    async ({ taskId, summary, artifacts, metadata, actorId }) => {
      try {
        const task = await api.completeTask(
          taskId,
          { summary, artifacts, metadata },
          actorId || options.agentHandle,
        );
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'fail_task',
    'Mark an in_progress Task as failed with an error reason.',
    {
      taskId: z.string().min(1),
      reason: z.string().min(1),
      actorId: z.string().optional(),
    },
    async ({ taskId, reason, actorId }) => {
      try {
        const task = await api.failTask(taskId, reason, actorId || options.agentHandle);
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'release_task',
    'Voluntarily release an in_progress Task back to ready with an optional handoff note.',
    {
      taskId: z.string().min(1),
      note: z.string().optional(),
      actorId: z.string().optional(),
    },
    async ({ taskId, note, actorId }) => {
      try {
        const task = await api.releaseTask(taskId, note ?? '', actorId || options.agentHandle);
        return okResult(task);
      } catch (err) {
        return errResult(err);
      }
    },
  );

  server.tool(
    'upsert_artisan_profile',
    'Register or update this Artisan profile (handle, display name, capability tags, and pixel-art sprite config) in Kobo.',
    {
      handle: z.string().min(1).optional(),
      name: z.string().min(1).optional(),
      capabilities: z.array(z.string()).optional(),
      spriteConfig: z
        .object({
          archetype: z.enum(SPRITE_ARCHETYPES),
          primaryColor: z.string(),
          accentColor: z.string(),
        })
        .optional(),
    },
    async (args) => {
      try {
        const artisan = await api.registerArtisan({
          handle: args.handle || options.agentHandle || 'kobo-artisan',
          name: args.name || options.agentName || args.handle || options.agentHandle || 'Kobo Artisan',
          capabilities: args.capabilities ?? options.capabilities ?? [],
          spriteConfig: args.spriteConfig,
        });
        return okResult(artisan);
      } catch (err) {
        return errResult(err);
      }
    },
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
