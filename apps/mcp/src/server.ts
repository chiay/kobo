import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  AssignTaskSchema,
  ClaimNextTaskSchema,
  ClaimTaskSchema,
  CompleteTaskSchema,
  CreateProjectSchema,
  CreateTaskSchema,
  FailTaskSchema,
  GetTaskQuerySchema,
  KOBO_SCHEMA_VERSION,
  ListTasksQuerySchema,
  PostTaskStatusSchema,
  RegisterArtisanSchema,
  ReleaseTaskSchema,
  RequestReviewSchema,
  ResolveReviewSchema,
  TaskResultSchema,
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
  adminToken?: string;
  defaultProjectId?: string;
  apiClient?: KoboApiClient;
  onArtisanRegistered?: (artisan: Artisan) => void;
}

function resolveMcpVersion(): string {
  const fallback = KOBO_SCHEMA_VERSION.split('+')[0] || '0.2.0-alpha';
  try {
    const currentDir =
      typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(currentDir, '../package.json');
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.length > 0) {
        return parsed.version;
      }
    }
  } catch {
    // Fall back to schema version prefix when package.json cannot be read
  }
  return fallback;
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
      adminToken: options.adminToken,
      agentHandle: options.agentHandle,
    });
  let activeHandle = options.agentHandle ?? api.getAgentHandle();
  const startedAt = new Date().toISOString();
  const version = resolveMcpVersion();

  const server = new McpServer({
    name: 'kobo-mcp',
    version,
  });

  server.registerTool(
    'create_project',
    {
      description: 'Create a new Project in Kobo.',
      inputSchema: CreateProjectSchema.shape,
      annotations: { openWorldHint: false },
    },
    async (args) => runTool(() => api.createProject(args)),
  );

  server.registerTool(
    'create_task',
    {
      description:
        'Create a new Task or Subtask in the Kobo Task Pool (defaults to the "default" Project). projectId accepts a Project ObjectId or slug (e.g., "kobo-dev").',
      inputSchema: CreateTaskSchema.shape,
      annotations: { openWorldHint: false },
    },
    async (args) =>
      runTool(() =>
        api.createTask({
          ...args,
          ...(args.actorId || activeHandle ? { actorId: args.actorId || activeHandle } : {}),
        }),
      ),
  );

  server.registerTool(
    'get_task',
    {
      description:
        'Fetch details of a Task including blockedBy statuses, compact subtask summaries, subtask rollup, and chronological activity log.',
      inputSchema: {
        taskId: z.string().min(1),
        ...GetTaskQuerySchema.shape,
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ taskId, includeSubtaskDescriptions }) =>
      runTool(() =>
        api.getTask(
          taskId,
          includeSubtaskDescriptions ? { includeSubtaskDescriptions } : undefined,
        ),
      ),
  );

  server.registerTool(
    'list_tasks',
    {
      description:
        'List Tasks in the Kobo Task Pool with optional project, status, assignee, tag, or capability filters. projectId accepts a Project ObjectId or slug (e.g., "kobo-dev").',
      inputSchema: ListTasksQuerySchema.shape,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => runTool(() => api.listTasks(args)),
  );

  server.registerTool(
    'update_task',
    {
      description:
        'Modify non-terminal Task fields, priority, tags, capabilities, dependencies, or scheduling rules.',
      inputSchema: {
        taskId: z.string().min(1),
        ...UpdateTaskSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId, ...rest }) =>
      runTool(() =>
        api.updateTask(taskId, {
          ...rest,
          ...(rest.actorId || activeHandle ? { actorId: rest.actorId || activeHandle } : {}),
        }),
      ),
  );

  server.registerTool(
    'claim_next_task',
    {
      description:
        'Atomically claim the best-scoring ready Task for this Artisan (strict capability routing unless routingMode=prefer_match; wildcards like lang:* supported; concurrency cap enforced; Artisan must be registered, capabilitiesOverride may only narrow registered capabilities, over-budget Tasks are skipped). Returns {task, activeCount, maxConcurrentTasks, reason?}. projectId accepts a Project ObjectId or slug.',
      inputSchema: ClaimNextTaskSchema.shape,
      annotations: { openWorldHint: false },
    },
    async (args) =>
      runTool(() =>
        api.claimNextTask({
          projectId: args.projectId,
          artisanId: args.artisanId || activeHandle,
          capabilitiesOverride: args.capabilitiesOverride,
        }),
      ),
  );

  server.registerTool(
    'claim_task',
    {
      description:
        'Atomically claim a specific ready Task by ID. Strict tasks reject with MISSING_CAPABILITIES; a full Artisan rejects with CONCURRENCY_CAP_REACHED; unregistered Artisans reject with UNREGISTERED_ARTISAN and over-budget Tasks with BUDGET_EXCEEDED.',
      inputSchema: {
        taskId: z.string().min(1),
        ...ClaimTaskSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId, artisanId }) =>
      runTool(() => api.claimTask(taskId, artisanId || activeHandle)),
  );

  server.registerTool(
    'assign_task',
    {
      description: 'Assign a ready Task directly to a specific Artisan (Foreman-scoped).',
      inputSchema: {
        taskId: z.string().min(1),
        ...AssignTaskSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId, assigneeId }) => runTool(() => api.assignTask(taskId, assigneeId)),
  );

  server.registerTool(
    'post_task_status',
    {
      description: 'Append a progress status update to a Task and extend its active Claim Lease.',
      inputSchema: {
        taskId: z.string().min(1),
        ...PostTaskStatusSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId, message, actorId, actorType, usage }) =>
      runTool(() => api.postTaskStatus(taskId, message, actorId || activeHandle, actorType, usage)),
  );

  server.registerTool(
    'request_review',
    {
      description:
        'Pause an in_progress Task into awaiting_review with a question or summary for a human Foreman (pauses Claim Lease expiration). Accepts typed deliverables and checkedChecklistIds self-checks; always awaits review regardless of project auto-approve policy.',
      inputSchema: {
        taskId: z.string().min(1),
        ...RequestReviewSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId, message, actorId, usage, deliverables, checkedChecklistIds }) =>
      runTool(() =>
        api.requestReview(taskId, message, actorId || activeHandle, usage, {
          deliverables,
          checkedChecklistIds,
        }),
      ),
  );

  server.registerTool(
    'resolve_review',
    {
      description:
        'Resolve an awaiting_review Task by approving it to completed or requesting changes back to in_progress/ready (Foreman-scoped). Supports inline comments (artifactId/checklistItemId), checklistUpdates, and reassignToSameArtisan affinity.',
      inputSchema: {
        taskId: z.string().min(1),
        ...ResolveReviewSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({
      taskId,
      decision,
      message,
      foremanId,
      comments,
      checklistUpdates,
      reassignToSameArtisan,
    }) =>
      runTool(() =>
        api.resolveReview(taskId, {
          decision,
          message,
          foremanId,
          comments,
          checklistUpdates,
          reassignToSameArtisan,
        }),
      ),
  );

  server.registerTool(
    'get_review_feedback',
    {
      description:
        'Fetch structured review feedback for a Task: latest review round (decision message, inline comments, deliverables), revisionCount, status, and unchecked checklist items. Call this after task.changes_requested before revising.',
      inputSchema: {
        taskId: z.string().min(1),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ taskId }) => runTool(() => api.getReviewFeedback(taskId)),
  );

  server.registerTool(
    'complete_task',
    {
      description:
        'Mark an in_progress Task completed with a structured result summary (routes to awaiting_review when the Task or project review policy requires review; auto-approve rules may bypass). Accepts typed deliverables and checkedChecklistIds self-checks.',
      inputSchema: {
        taskId: z.string().min(1),
        summary: TaskResultSchema.shape.summary,
        artifacts: TaskResultSchema.shape.artifacts,
        metadata: TaskResultSchema.shape.metadata,
        actorId: CompleteTaskSchema.shape.actorId,
        usage: CompleteTaskSchema.shape.usage,
        deliverables: CompleteTaskSchema.shape.deliverables,
        checkedChecklistIds: CompleteTaskSchema.shape.checkedChecklistIds,
      },
      annotations: { openWorldHint: false },
    },
    async ({
      taskId,
      summary,
      artifacts,
      metadata,
      actorId,
      usage,
      deliverables,
      checkedChecklistIds,
    }) =>
      runTool(() =>
        api.completeTask(taskId, { summary, artifacts, metadata }, actorId || activeHandle, usage, {
          deliverables,
          checkedChecklistIds,
        }),
      ),
  );

  server.registerTool(
    'fail_task',
    {
      description: 'Mark an in_progress Task as failed with an error reason.',
      inputSchema: {
        taskId: z.string().min(1),
        ...FailTaskSchema.shape,
      },
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    async ({ taskId, reason, actorId, usage }) =>
      runTool(() => api.failTask(taskId, reason, actorId || activeHandle, usage)),
  );

  server.registerTool(
    'release_task',
    {
      description:
        'Voluntarily release an in_progress Task back to ready with an optional handoff note.',
      inputSchema: {
        taskId: z.string().min(1),
        ...ReleaseTaskSchema.shape,
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId, note, actorId }) =>
      runTool(() => api.releaseTask(taskId, note ?? '', actorId || activeHandle)),
  );

  server.registerTool(
    'cancel_task',
    {
      description: 'Cancel a non-terminal Task and clear any active Claim Lease (Foreman-scoped).',
      inputSchema: {
        taskId: z.string().min(1),
      },
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    async ({ taskId }) => runTool(() => api.cancelTask(taskId)),
  );

  server.registerTool(
    'requeue_task',
    {
      description:
        'Requeue a failed or cancelled Task back to pending/ready based on blocker completion (Foreman-scoped).',
      inputSchema: {
        taskId: z.string().min(1),
      },
      annotations: { openWorldHint: false },
    },
    async ({ taskId }) => runTool(() => api.requeueTask(taskId)),
  );

  server.registerTool(
    'upsert_artisan_profile',
    {
      description:
        'Register or update this Artisan profile (handle, display name, capability tags, and pixel-art sprite config) in Kobo.',
      inputSchema: {
        handle: RegisterArtisanSchema.shape.handle.optional(),
        name: RegisterArtisanSchema.shape.name.optional(),
        capabilities: RegisterArtisanSchema.shape.capabilities.unwrap().optional(),
        maxConcurrentTasks: RegisterArtisanSchema.shape.maxConcurrentTasks.unwrap().optional(),
        spriteConfig: RegisterArtisanSchema.shape.spriteConfig,
      },
      annotations: { idempotentHint: true, openWorldHint: false },
    },
    async (args) =>
      runTool(async () => {
        const targetHandle = args.handle || activeHandle || 'kobo-artisan';
        const artisan = await api.registerArtisan({
          handle: targetHandle,
          name: args.name || options.agentName || targetHandle,
          capabilities: args.capabilities ?? options.capabilities ?? [],
          ...(args.maxConcurrentTasks !== undefined
            ? { maxConcurrentTasks: args.maxConcurrentTasks }
            : {}),
          spriteConfig: args.spriteConfig,
        });
        activeHandle = artisan.handle;
        api.setAgentHandle(artisan.handle);
        options.onArtisanRegistered?.(artisan);
        return artisan;
      }),
  );

  server.registerTool(
    'heartbeat_artisan',
    {
      description:
        'Send a presence heartbeat for an Artisan (defaults to the active session handle); renews leases for all active tasks and returns renewedTaskIds.',
      inputSchema: {
        artisanId: z.string().min(1).optional(),
      },
      annotations: { idempotentHint: true, openWorldHint: false },
    },
    async ({ artisanId }) =>
      runTool(() => api.heartbeatArtisan(artisanId || activeHandle || 'kobo-artisan')),
  );

  server.registerResource(
    'kobo-projects',
    'kobo://projects',
    {
      description: 'List all Projects in Kobo.',
      mimeType: 'application/json',
    },
    async (uri) => runResource(uri, () => api.listProjects()),
  );

  server.registerResource(
    'kobo-ready-tasks',
    'kobo://tasks/ready',
    {
      description: 'List ready Tasks in the Kobo Task Pool (or scoped to defaultProjectId).',
      mimeType: 'application/json',
    },
    async (uri) =>
      runResource(uri, () =>
        api.listTasks({
          status: 'ready',
          ...(options.defaultProjectId ? { projectId: options.defaultProjectId } : {}),
          summaryOnly: true,
        }),
      ),
  );

  server.registerResource(
    'kobo-project-ready-tasks',
    new ResourceTemplate('kobo://projects/{projectId}/tasks/ready', {
      list: async () => {
        try {
          const projects = await api.listProjects();
          return {
            resources: projects.map((project) => ({
              uri: `kobo://projects/${project.slug}/tasks/ready`,
              name: `${project.name} ready tasks`,
              description: `Ready Tasks in project ${project.slug}`,
              mimeType: 'application/json',
            })),
          };
        } catch {
          return { resources: [] };
        }
      },
    }),
    {
      description: 'List ready Tasks for a specific Project (by ObjectId or slug).',
      mimeType: 'application/json',
    },
    async (uri, { projectId }) => {
      const id = Array.isArray(projectId) ? projectId[0] : String(projectId);
      return runResource(uri, () =>
        api.listTasks({ projectId: id, status: 'ready', summaryOnly: true }),
      );
    },
  );

  server.registerResource(
    'kobo-project-tasks',
    new ResourceTemplate('kobo://projects/{projectId}/tasks', {
      list: async () => {
        try {
          const projects = await api.listProjects();
          return {
            resources: projects.map((project) => ({
              uri: `kobo://projects/${project.slug}/tasks`,
              name: `${project.name} tasks`,
              description: `All Tasks in project ${project.slug}`,
              mimeType: 'application/json',
            })),
          };
        } catch {
          return { resources: [] };
        }
      },
    }),
    {
      description: 'List all Tasks for a specific Project (by ObjectId or slug).',
      mimeType: 'application/json',
    },
    async (uri, { projectId }) => {
      const id = Array.isArray(projectId) ? projectId[0] : String(projectId);
      return runResource(uri, () => api.listTasks({ projectId: id, summaryOnly: true }));
    },
  );

  server.registerResource(
    'kobo-task-detail',
    new ResourceTemplate('kobo://tasks/{taskId}', { list: undefined }),
    {
      description: 'Read full Task details, dependencies, subtasks, and activity log.',
      mimeType: 'application/json',
    },
    async (uri, { taskId }) => {
      const id = Array.isArray(taskId) ? taskId[0] : String(taskId);
      return runResource(uri, () => api.getTask(id));
    },
  );

  server.registerResource(
    'kobo-artisans',
    'kobo://artisans',
    {
      description: 'List registered Artisans and their current presence and task state.',
      mimeType: 'application/json',
    },
    async (uri) => runResource(uri, () => api.listArtisans()),
  );

  server.registerResource(
    'kobo-project-telemetry',
    new ResourceTemplate('kobo://projects/{projectId}/telemetry', {
      list: async () => {
        try {
          const projects = await api.listProjects();
          return {
            resources: projects.map((project) => ({
              uri: `kobo://projects/${project.slug}/telemetry`,
              name: `${project.name} telemetry`,
              description: `Token/cost telemetry for project ${project.slug}`,
              mimeType: 'application/json',
            })),
          };
        } catch {
          return { resources: [] };
        }
      },
    }),
    {
      title: 'Project Telemetry & Cost Summary',
      description:
        'Live token usage, estimated USD cost by model and Artisan, retry counts, and budget-exceeded tasks.',
      mimeType: 'application/json',
    },
    async (uri, { projectId }) => {
      const resolvedId = Array.isArray(projectId) ? projectId[0] : String(projectId);
      return runResource(uri, () => api.getProjectTelemetry(resolvedId));
    },
  );

  server.registerResource(
    'kobo-project-pending-reviews',
    new ResourceTemplate('kobo://projects/{projectId}/reviews/pending', {
      list: async () => {
        try {
          const projects = await api.listProjects();
          return {
            resources: projects.map((project) => ({
              uri: `kobo://projects/${project.slug}/reviews/pending`,
              name: `${project.name} pending reviews`,
              description: `Pending reviews in project ${project.slug}`,
              mimeType: 'application/json',
            })),
          };
        } catch {
          return { resources: [] };
        }
      },
    }),
    {
      description:
        'List awaiting_review Tasks for a specific Project (by ObjectId or slug), oldest first, with latest round and deliverable count.',
      mimeType: 'application/json',
    },
    async (uri, { projectId }) => {
      const id = Array.isArray(projectId) ? projectId[0] : String(projectId);
      return runResource(uri, () => api.listPendingReviews(id));
    },
  );

  server.registerResource(
    'kobo-meta',
    'kobo://meta',
    {
      description:
        'Read Kobo MCP server metadata, version, schema version, and active session handle.',
      mimeType: 'application/json',
    },
    async (uri) =>
      runResource(uri, async () => ({
        name: 'kobo-mcp',
        version,
        schemaVersion: KOBO_SCHEMA_VERSION,
        startedAt,
        agentHandle: activeHandle ?? null,
        defaultProjectId: options.defaultProjectId ?? null,
      })),
  );

  return server;
}
