# Kobo Feature Extension Spec: Visual DAG View, Task Blueprints & Recurring Cron Tasks

Target repository: `chiay/kobo` (v0.2.0-alpha pnpm monorepo)

> **Status: implemented** on `feat/dag-blueprints-cron` (ADR 0022, incl. adversarial-review hardening addendum). Deviations from this spec as written: cycle detection is iterative/stack-safe; DAG is a fourth view mode beside Tree/Kanban/Table (not a List|DAG toggle); instantiate requires `tasks:read` + `tasks:create`; schedules are fully Foreman-only including reads; missed cron runs collapse to one catch-up firing (at-most-once per slot). Where this plan and ADR 0022 disagree, the ADR wins.
> Recommended file path in repo: `docs/plans/dag-blueprints-cron.md`

---

## Antigravity Execution Prompt

Copy this prompt into Antigravity after placing this file in your repo:

```text
Read @docs/plans/dag-blueprints-cron.md and implement it in this repository on a new branch `feat/dag-blueprints-cron`.

Follow the phases in strict order, adapting to local helper names and conventions where needed:
1. packages/shared: add DAG graph types, TaskBlueprint, RecurringTaskSchedule, detectDependencyCycle(), and Zod schemas in domain.ts and schemas.ts, then rebuild @kobo/shared.
2. apps/api: add cycle guard to createTask/updateTask, add GET /api/projects/:id/graph, create BlueprintsModule (CRUD + topological instantiation), create SchedulesModule (CRUD + manual trigger), and integrate triggerDueSchedules() into WorkshopSchedulerService.
3. apps/mcp: update api-client.ts and server.ts to add instantiate_blueprint tool, kobo://blueprints resource, and kobo://projects/{projectId}/graph resource.
4. apps/web: add List | DAG toggle and TaskDagView.tsx on /tasks, add BlueprintsModal.tsx and SchedulesModal.tsx, and add en/ja/zh-CN/zh-TW i18n keys.
5. tests/system: add Vitest tests covering cycle rejection, critical-path graph computation, blueprint topological instantiation, and cron schedule firing + skipIfPreviousActive.

Run typecheck and tests after each package and fix any mismatches with current HEAD.
```

## Implementation Checklist

- [x] Phase 1: `packages/shared/src/domain.ts` and `packages/shared/src/schemas.ts` updated and `@kobo/shared` builds cleanly
- [x] Phase 2: Cycle guard, `GET /api/projects/:id/graph`, `BlueprintsModule`, `SchedulesModule`, and `WorkshopSchedulerService.triggerDueSchedules()` complete
- [x] Phase 3: `apps/mcp` client methods, `instantiate_blueprint` tool, `kobo://blueprints`, and `kobo://projects/{projectId}/graph` complete
- [x] Phase 4: `apps/web` `TaskDagView.tsx`, `BlueprintsModal.tsx`, `SchedulesModal.tsx`, and i18n keys complete
- [x] Phase 5: Vitest system tests pass and `pnpm typecheck` / `pnpm test` are green

---

## Phase 1: Shared Domain & Zod Schemas (`packages/shared`)

### 1.1 `packages/shared/src/domain.ts`

```ts
export interface TaskGraphNode {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  parentTaskId: string | null;
  blockedBy: string[];
  depth: number;
  isCriticalPath: boolean;
  isBlocked: boolean;
}

export interface TaskGraphEdge {
  fromTaskId: string;
  toTaskId: string;
  isCriticalPath: boolean;
}

export interface ProjectTaskGraphResponse {
  projectId: string;
  nodes: TaskGraphNode[];
  edges: TaskGraphEdge[];
  criticalPathTaskIds: string[];
  blockedChainCount: number;
}

export interface BlueprintTaskNode {
  key: string;
  title: string;
  description: string;
  priority: TaskPriority;
  tags: string[];
  requiredCapabilities: string[];
  preferredCapabilities: string[];
  routingMode: RoutingMode;
  requireReview: boolean;
  budgetUsd: number | null;
  dependsOnKeys: string[];
  reviewChecklist: Array<{ label: string; required: boolean }>;
}

export interface TaskBlueprint {
  id: string;
  projectId: string | null;
  slug: string;
  name: string;
  description: string;
  variables: PlaybookVariable[];
  nodes: BlueprintTaskNode[];
  createParentWrapper: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InstantiateBlueprintResult {
  parentTask: Task | null;
  tasks: Task[];
}

export interface RecurringTaskSchedule {
  id: string;
  projectId: string;
  name: string;
  cronExpression: string;
  timezone: string;
  enabled: boolean;
  targetKind: 'task' | 'blueprint';
  taskTemplate: Record<string, unknown> | null;
  blueprintId: string | null;
  blueprintVariables: Record<string, string>;
  skipIfPreviousActive: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastCreatedTaskId: string | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Returns the cycle node path (e.g. ['a', 'b', 'a']) if the directed graph
 * contains a cycle, or null when acyclic.
 */
export function detectDependencyCycle(edges: Array<{ from: string; to: string }>): string[] | null {
  const adj = new Map<string, string[]>();
  const nodes = new Set<string>();
  for (const { from, to } of edges) {
    nodes.add(from);
    nodes.add(to);
    const list = adj.get(from) ?? [];
    list.push(to);
    adj.set(from, list);
  }

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];

  function dfs(u: string): string[] | null {
    state.set(u, 1);
    stack.push(u);
    for (const v of adj.get(u) ?? []) {
      const s = state.get(v) ?? 0;
      if (s === 1) {
        const idx = stack.indexOf(v);
        return [...stack.slice(idx), v];
      }
      if (s === 0) {
        const found = dfs(v);
        if (found) return found;
      }
    }
    stack.pop();
    state.set(u, 2);
    return null;
  }

  for (const node of nodes) {
    if ((state.get(node) ?? 0) === 0) {
      const cycle = dfs(node);
      if (cycle) return cycle;
    }
  }
  return null;
}
```

Add `'schedule.triggered'` to `WORKSHOP_EVENT_TYPES` in `domain.ts`.

### 1.2 `packages/shared/src/schemas.ts`

```ts
export const BlueprintTaskNodeSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/i),
  title: z.string().min(1).max(200),
  description: z.string().max(10000).default(''),
  priority: TaskPrioritySchema.default(1),
  tags: z.array(z.string().min(1)).default([]),
  requiredCapabilities: z.array(z.string().min(1)).default([]),
  preferredCapabilities: z.array(z.string().min(1)).default([]),
  routingMode: RoutingModeSchema.default('strict'),
  requireReview: z.boolean().default(false),
  budgetUsd: z.number().positive().nullable().default(null),
  dependsOnKeys: z.array(z.string().min(1)).default([]),
  reviewChecklist: z
    .array(z.object({ label: z.string().min(1).max(300), required: z.boolean().default(true) }))
    .default([]),
});

export const CreateBlueprintSchema = z.object({
  projectId: z.string().min(1).nullable().optional(),
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/),
  name: z.string().min(1).max(160),
  description: z.string().max(1000).default(''),
  variables: z.array(PlaybookVariableSchema).default([]),
  nodes: z.array(BlueprintTaskNodeSchema).min(1).max(50),
  createParentWrapper: z.boolean().default(false),
});

export const UpdateBlueprintSchema = CreateBlueprintSchema.partial();

export const InstantiateBlueprintSchema = z.object({
  projectId: z.string().min(1),
  variables: z.record(z.string(), z.string()).default({}),
  parentTaskId: z.string().min(1).nullable().optional(),
  titlePrefix: z.string().max(80).optional(),
});

const CRON_5_FIELD_REGEX = /^(\S+\s+){4}\S+$/;

export const CreateRecurringScheduleSchema = z
  .object({
    name: z.string().min(1).max(160),
    cronExpression: z.string().trim().regex(CRON_5_FIELD_REGEX, 'Expected 5-field cron expression'),
    timezone: z.string().min(1).max(64).default('UTC'),
    enabled: z.boolean().default(true),
    targetKind: z.enum(['task', 'blueprint']),
    taskTemplate: CreateTaskSchema.omit({ projectId: true }).nullable().optional(),
    blueprintId: z.string().min(1).nullable().optional(),
    blueprintVariables: z.record(z.string(), z.string()).default({}),
    skipIfPreviousActive: z.boolean().default(true),
  })
  .refine((v) => (v.targetKind === 'task' ? Boolean(v.taskTemplate) : Boolean(v.blueprintId)), {
    message:
      'Provide taskTemplate when targetKind="task" or blueprintId when targetKind="blueprint"',
  });

export const UpdateRecurringScheduleSchema = z.object({
  name: z.string().min(1).max(160).optional(),
  cronExpression: z.string().trim().regex(CRON_5_FIELD_REGEX).optional(),
  timezone: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
  taskTemplate: CreateTaskSchema.omit({ projectId: true }).nullable().optional(),
  blueprintId: z.string().min(1).nullable().optional(),
  blueprintVariables: z.record(z.string(), z.string()).optional(),
  skipIfPreviousActive: z.boolean().optional(),
});
```

Register the new schemas in `computeSchemaFingerprint()`.

---

## Phase 2: NestJS API (`apps/api`)

### 2.1 Cycle Guard & Project DAG Endpoint (`TasksService` & `ProjectsController`)

1. **Cycle guard in `createTask` / `updateTask`:**
   When `blockedBy` is non-empty, query existing project tasks (`_id`, `blockedBy`), build directed edges `{ from: blockerId, to: dependentId }`, include the proposed edges, and call `detectDependencyCycle(edges)`. If non-null, throw `BadRequestException({ code: 'CYCLIC_DEPENDENCY', cyclePath })`.
2. **`GET /api/projects/:id/graph`** (`@RequireScopes('tasks:read')`):
   - Query non-archived tasks for `resolvedProjectId`.
   - Compute `depth[id]` via memoized DFS (`0` for tasks with no in-project blockers; `max(depth[b]) + 1` otherwise).
   - Compute longest path over **unfinished** tasks (`status !== 'completed' && status !== 'cancelled'`) to populate `criticalPathTaskIds`, `node.isCriticalPath`, and `edge.isCriticalPath`.
   - Set `node.isBlocked = node.blockedBy.some((b) => statusById.get(b) !== 'completed')`.
   - Return `ProjectTaskGraphResponse`.

### 2.2 Blueprints Module (`apps/api/src/blueprints/`)

Create `task-blueprint.schema.ts`, `blueprints.service.ts`, `blueprints.controller.ts`, and `blueprints.module.ts`:

- `TaskBlueprintModel` (`collection: 'task_blueprints'`, `timestamps: true`, unique compound index `{ projectId: 1, slug: 1 }`).
- Validate `nodes` on create/update:
  - All `key` values unique.
  - Every `dependsOnKeys` entry references an existing `key` in `nodes`.
  - `detectDependencyCycle` returns `null`.
- **Endpoints:**
  - `GET /api/blueprints?projectId=...` (`@RequireScopes('tasks:read')`)
  - `POST /api/blueprints`, `PATCH /api/blueprints/:id`, `DELETE /api/blueprints/:id` (`@ForemanOnly()`)
  - `POST /api/blueprints/:idOrSlug/instantiate` (`@RequireScopes('tasks:create')`):
    1. Resolve variables (validate all `required` variables are provided; apply `defaultValue`).
    2. Interpolate `{{var}}` in each node's `title` and `description`.
    3. Optionally create a parent wrapper task if `createParentWrapper` is true.
    4. Sort `nodes` in topological order and create each task via `TasksService.createTask`, replacing `dependsOnKeys` with the newly created MongoDB `_id`s in `blockedBy`.
    5. Return `{ parentTask, tasks }`.

### 2.3 Recurring Cron Schedules (`apps/api/src/schedules/` & `WorkshopSchedulerService`)

- Add `cron-parser` to `apps/api/package.json` (or implement a 5-field UTC/IANA `computeNextCronDate(expr, fromDate, tz)` helper).
- `RecurringScheduleModel` (`collection: 'recurring_schedules'`, `timestamps: true`, index `{ enabled: 1, nextRunAt: 1 }`).
- **Endpoints (`@ForemanOnly()`):**
  - `GET /api/projects/:id/schedules`
  - `POST /api/projects/:id/schedules` (computes initial `nextRunAt`)
  - `PATCH /api/schedules/:id` (recomputes `nextRunAt` if `cronExpression`, `timezone`, or `enabled` changes)
  - `DELETE /api/schedules/:id`
  - `POST /api/schedules/:id/trigger` (manual "Run Now")
- **`WorkshopSchedulerService.triggerDueSchedules()`:**
  Called inside `tick()` alongside `promoteReadyTasks()`, `sweepExpiredLeases()`, and `detectUnroutableTasks()`:
  1. Find schedules where `{ enabled: true, nextRunAt: { $ne: null, $lte: now } }`.
  2. For each schedule, compute `followingRunAt = computeNextCronDate(schedule.cronExpression, now, schedule.timezone)` and atomically claim the firing:
     ```ts
     const claimed = await this.scheduleModel.findOneAndUpdate(
       { _id: schedule._id, enabled: true, nextRunAt: schedule.nextRunAt },
       { $set: { nextRunAt: followingRunAt } },
       { returnDocument: 'after' },
     );
     if (!claimed) continue;
     ```
  3. If `claimed.skipIfPreviousActive && claimed.lastCreatedTaskId`: check if that task's status is in `['pending', 'ready', 'in_progress', 'awaiting_review']`; if so, skip creating a duplicate.
  4. Otherwise create the task (`taskTemplate`) or instantiate `blueprintId` (`blueprintVariables`), update `lastRunAt: now`, `lastCreatedTaskId`, `$inc: { runCount: 1 }`, and emit `'schedule.triggered'`.

---

## Phase 3: MCP Server (`apps/mcp`)

### 3.1 `apps/mcp/src/api-client.ts`

- `listBlueprints(projectId?: string): Promise<TaskBlueprint[]>` (`GET /api/blueprints`)
- `instantiateBlueprint(idOrSlug: string, input: InstantiateBlueprintInput): Promise<InstantiateBlueprintResult>` (`POST /api/blueprints/:idOrSlug/instantiate`)
- `getProjectGraph(projectId: string): Promise<ProjectTaskGraphResponse>` (`GET /api/projects/:id/graph`)

### 3.2 `apps/mcp/src/server.ts`

| Primitive        | Name                                | Details                                                                                                                              |
| :--------------- | :---------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **New Tool**     | `instantiate_blueprint`             | Input `{ blueprintIdOrSlug, projectId, variables?, parentTaskId?, titlePrefix? }` -> creates dependency-linked task tree in one call |
| **New Resource** | `kobo://blueprints`                 | Lists available global & project blueprints with variables and node keys                                                             |
| **New Resource** | `kobo://projects/{projectId}/graph` | Returns `ProjectTaskGraphResponse` (nodes, edges, `criticalPathTaskIds`)                                                             |

---

## Phase 4: React Dashboard (`apps/web`)

### 4.1 Visual DAG View (`apps/web/src/components/TaskDagView.tsx`)

- Add a **`List` | `DAG`** toggle on `/tasks` (and fetch `GET /api/projects/:id/graph` when `DAG` is active, refreshing on task SSE events).
- Pure SVG + CSS pan/zoom layout (no external graph library):
  - Group nodes into X-columns by `node.depth` (`colWidth = 260`, `rowHeight = 96`).
  - Draw cubic Bézier `<path>` edges from `fromTaskId` right-center to `toTaskId` left-center with arrowhead markers.
  - Highlight `isCriticalPath` nodes and edges in warm amber (`#f59e0b`); provide **"Critical Path Only"** and **"Hide Completed"** filter toggles.
  - Clicking any node opens `TaskInspectorModal`.

### 4.2 Blueprints Modal (`apps/web/src/components/BlueprintsModal.tsx`)

- Triggered from a **"New from Blueprint"** button on `/tasks` (and CRUD management in Project Settings).
- Shows blueprint cards, dynamic variable inputs (`variables`), a compact preview of the node dependency chain, and one-click **Instantiate** button.

### 4.3 Recurring Schedules Modal (`apps/web/src/components/SchedulesModal.tsx`)

- Triggered from the Project bar / Settings.
- Lists schedules with cron expression, `nextRunAt`, `lastRunAt`, enable/disable toggle, and **"Run Now"** button.
- Create/edit form with presets (`Hourly` `0 * * * *`, `Daily 02:00` `0 2 * * *`, `Weekly Mon 09:00` `0 9 * * 1`, `Custom`), target selector (`Single Task` vs. `Blueprint`), and `skipIfPreviousActive` toggle.

### 4.4 i18n Keys (`apps/web/src/i18n/`)

Add across `en`, `ja`, `zh-CN`, and `zh-TW`:

- `dag.{toggleList,toggleDag,criticalPathOnly,hideCompleted,blockedChains,empty}`
- `blueprints.{title,newFromBlueprint,instantiate,variables,createParentWrapper,empty}`
- `schedules.{title,create,cronExpression,timezone,nextRun,lastRun,runNow,skipIfActive,presets.hourly,presets.daily,presets.weekly}`

---

## Phase 5: Verification & System Tests (`tests/system/`)

Add Vitest test cases covering:

1. **Cycle guard:** Creating/updating Task A `blockedBy: [B]` when B is `blockedBy: [A]` returns `400 CYCLIC_DEPENDENCY` with `cyclePath`.
2. **DAG graph & critical path:** Create a 3-node chain `A -> B -> C` plus independent node `D`; verify `GET /api/projects/:id/graph` returns `depth: 0, 1, 2` for `A, B, C` and `criticalPathTaskIds: [A, B, C]`.
3. **Blueprint instantiation:** Create a 3-node blueprint (`design -> impl -> qa`) with `{{feature}}` variable; call `POST /api/blueprints/:slug/instantiate` -> verify interpolated titles, `design` is `'ready'`, `impl` and `qa` are `'pending'` with resolved MongoDB `blockedBy` IDs.
4. **Recurring cron schedules:** Create a due schedule with `skipIfPreviousActive: true`; call `scheduler.tick()` -> verifies 1 task created and `nextRunAt` advanced; advance clock past next firing while first task is still `ready` -> verifies second tick skips duplicate creation; complete first task and tick again -> verifies next task is created.

### Verification Commands

```bash
pnpm --filter @kobo/shared build
pnpm typecheck
pnpm test
```
