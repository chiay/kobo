# Kobo Feature Extension Spec: Scoped Artisan RBAC, MCP Prompts (Playbooks) & Agent Handoffs

Target repository: `chiay/kobo` (v0.2.0-alpha pnpm monorepo)
Recommended file path in repo: `docs/plans/rbac-prompts-handoffs.md`

---

## Antigravity Execution Prompt

Copy this prompt into Antigravity after placing this file in your repo:

```text
Read @docs/plans/rbac-prompts-handoffs.md and implement it in this repository on a new branch `feat/rbac-prompts-handoffs`.

Follow the phases in strict order, preserving existing KoboAuthGuard (@ForemanOnly, open local mode, ARTISAN_MISMATCH, FOREMAN_ONLY_FIELD) behavior:
1. packages/shared: add ArtisanScope, ProjectPlaybook, TaskHandoff types and Zod schemas in domain.ts and schemas.ts, then rebuild @kobo/shared.
2. apps/api: extend KoboAuthGuard with @RequireScopes, KOBO_VIEWER_TOKEN, and project-access checks; update ArtisanModel/ArtisansService; add PlaybooksModule; add TaskHandoffModel and handoff endpoints + TaskDetail enrichment.
3. apps/mcp: update api-client.ts and server.ts to register built-in MCP Prompts (kobo_execute_task, kobo_address_review_feedback, kobo_prepare_handoff), create_task_handoff tool, complete_task handoff support, and kobo://playbooks resource.
4. apps/web: add Scopes & Allowed Projects UI in Artisans Modal, Playbooks Manager in Project Settings, Upstream Handoffs panel in Task Inspector, and en/ja/zh-CN/zh-TW i18n keys.
5. tests/system: add Vitest tests covering scope rejection, project isolation, viewer token read-only enforcement, playbook CRUD, and upstream-to-downstream handoffs.

Run typecheck and tests after each package and fix any mismatches with current HEAD.
```

## Implementation Checklist

- [ ] Phase 1: `packages/shared/src/domain.ts` and `packages/shared/src/schemas.ts` updated and `@kobo/shared` builds cleanly
- [ ] Phase 2: `KoboAuthGuard` scopes/viewer/project isolation, `PlaybooksModule`, and `TaskHandoff` endpoints/enrichment complete
- [ ] Phase 3: `apps/mcp` client methods, MCP Prompts, `create_task_handoff` tool, `complete_task` handoff support, and `kobo://playbooks` resource complete
- [ ] Phase 4: `apps/web` Artisans RBAC controls, Playbooks Manager, Task Inspector Upstream Handoffs banner, and i18n keys complete
- [ ] Phase 5: Vitest system tests pass and `pnpm typecheck` / `pnpm test` are green

---

## Phase 1: Shared Domain & Zod Schemas (`packages/shared`)

### 1.1 `packages/shared/src/domain.ts`

```ts
export const ARTISAN_SCOPES = [
  'tasks:read',
  'tasks:claim',
  'tasks:write',
  'tasks:create',
  'handoffs:write',
  'prompts:read',
  'telemetry:read',
] as const;
export type ArtisanScope = (typeof ARTISAN_SCOPES)[number];

export const DEFAULT_ARTISAN_SCOPES: ArtisanScope[] = [
  'tasks:read',
  'tasks:claim',
  'tasks:write',
  'handoffs:write',
  'prompts:read',
];

export interface PlaybookVariable {
  name: string;
  description: string;
  required: boolean;
  defaultValue?: string;
}

export interface ProjectPlaybook {
  id: string;
  projectId: string | null;
  slug: string;
  title: string;
  description: string;
  template: string;
  variables: PlaybookVariable[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TaskHandoff {
  id: string;
  projectId: string;
  fromTaskId: string;
  toTaskIds: string[];
  fromArtisan: string;
  summary: string;
  decisions: string[];
  caveats: string[];
  nextSteps: string[];
  artifacts: DeliverableArtifact[];
  createdAt: string;
}

export interface TaskHandoffsResponse {
  incoming: TaskHandoff[];
  outgoing: TaskHandoff[];
}
```

**Extend existing types in `packages/shared/src/domain.ts`:**

- Add `'task.handoff_created'` to `WORKSHOP_EVENT_TYPES`.
- Add `'handoff_created'` to `ACTIVITY_KINDS`.
- Add `scopes: ArtisanScope[]` and `allowedProjectIds: string[] | null` to `Artisan`.
- Add `incomingHandoffs: TaskHandoff[]` and `outgoingHandoffs: TaskHandoff[]` to `TaskDetail`.

### 1.2 `packages/shared/src/schemas.ts`

Import `ARTISAN_SCOPES` and `DEFAULT_ARTISAN_SCOPES` from `./domain.js` and add:

```ts
export const ArtisanScopeSchema = z.enum(ARTISAN_SCOPES);

export const PlaybookVariableSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_]+$/),
  description: z.string().max(300).default(''),
  required: z.boolean().default(false),
  defaultValue: z.string().max(500).optional(),
});

export const CreatePlaybookSchema = z.object({
  projectId: z.string().min(1).nullable().optional(),
  slug: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_-]+$/),
  title: z.string().min(1).max(160),
  description: z.string().max(500).default(''),
  template: z.string().min(1).max(20000),
  variables: z.array(PlaybookVariableSchema).default([]),
  tags: z.array(z.string().min(1)).default([]),
});

export const UpdatePlaybookSchema = CreatePlaybookSchema.partial();

export const CreateTaskHandoffSchema = z.object({
  toTaskIds: z.array(z.string().min(1)).default([]),
  summary: z.string().min(1).max(4000),
  decisions: z.array(z.string().min(1).max(1000)).default([]),
  caveats: z.array(z.string().min(1).max(1000)).default([]),
  nextSteps: z.array(z.string().min(1).max(1000)).default([]),
  artifacts: z.array(DeliverableArtifactSchema).default([]),
  actorId: z.string().min(1).optional(),
});
```

**Update existing schemas in `packages/shared/src/schemas.ts`:**

- `UpdateArtisanSchema`: add `scopes: z.array(ArtisanScopeSchema).optional()` and `allowedProjectIds: z.array(z.string().min(1)).nullable().optional()`.
- `CompleteTaskSchema`: add `handoff: CreateTaskHandoffSchema.omit({ actorId: true }).optional()`.
- Register `artisanScope`, `createPlaybook`, `updatePlaybook`, `createTaskHandoff`, and `artisanScopes: ARTISAN_SCOPES` in `computeSchemaFingerprint()`.

---

## Phase 2: NestJS API (`apps/api`)

### 2.1 Scoped RBAC & Viewer Token (`apps/api/src/artisans/kobo-auth.guard.ts`)

Extend `KoboAuthGuard` while keeping `@ForemanOnly()` and open local mode unchanged:

```ts
export const REQUIRED_SCOPES_KEY = 'kobo:required_scopes';
export const RequireScopes = (...scopes: ArtisanScope[]) =>
  SetMetadata(REQUIRED_SCOPES_KEY, scopes);

export interface KoboAuthenticatedRequest extends Request {
  koboActor?: {
    actorType: 'artisan' | 'foreman' | 'viewer';
    actorId: string;
    artisanHandle?: string;
    authenticated?: boolean;
    scopes?: ArtisanScope[];
    allowedProjectIds?: string[] | null;
  };
}
```

Inside `KoboAuthGuard.canActivate`:

1. **Viewer token check (after admin token check):**
   ```ts
   const expectedViewerToken = process.env.KOBO_VIEWER_TOKEN?.trim() || null;
   if (
     expectedViewerToken &&
     bearer &&
     !bearer.startsWith('kobo_') &&
     safeTokenEquals(bearer, expectedViewerToken)
   ) {
     req.koboActor = { actorType: 'viewer', actorId: 'viewer', authenticated: true };
     if (foremanOnly || req.method !== 'GET') {
       throw new ForbiddenException({
         code: 'VIEWER_READ_ONLY',
         message: 'Viewer credentials allow read-only GET requests only',
       });
     }
     return true;
   }
   ```
2. **Authenticated Artisan scope check (`bearer.startsWith('kobo_')`):**
   ```ts
   const grantedScopes = artisan.scopes?.length ? artisan.scopes : DEFAULT_ARTISAN_SCOPES;
   req.koboActor = {
     actorType: 'artisan',
     actorId: artisan.handle,
     artisanHandle: artisan.handle,
     authenticated: true,
     scopes: grantedScopes,
     allowedProjectIds: artisan.allowedProjectIds ?? null,
   };
   if (foremanOnly) {
     throw new ForbiddenException('Foreman credentials required for this operation');
   }
   const requiredScopes =
     this.reflector.getAllAndOverride<ArtisanScope[]>(REQUIRED_SCOPES_KEY, [
       context.getHandler(),
       context.getClass(),
     ]) ?? [];
   const missingScopes = requiredScopes.filter((s) => !grantedScopes.includes(s));
   if (missingScopes.length > 0) {
     throw new ForbiddenException({
       code: 'INSUFFICIENT_SCOPE',
       message: `Artisan "${artisan.handle}" lacks required scopes: ${missingScopes.join(', ')}`,
       requiredScopes,
       missingScopes,
     });
   }
   return true;
   ```
3. **Project access guard helper:**
   ```ts
   export function assertProjectAccess(
     actor: KoboAuthenticatedRequest['koboActor'] | undefined,
     projectId: string,
   ): void {
     if (
       actor?.actorType === 'artisan' &&
       actor.authenticated &&
       actor.allowedProjectIds !== null &&
       actor.allowedProjectIds !== undefined &&
       !actor.allowedProjectIds.includes(projectId)
     ) {
       throw new ForbiddenException({
         code: 'PROJECT_ACCESS_DENIED',
         message: `Artisan "${actor.actorId}" is not allowed to access project "${projectId}"`,
         projectId,
       });
     }
   }
   ```
4. **Apply `@RequireScopes(...)` to controllers:**
   - `TasksController`: `GET` routes -> `tasks:read`; `claim` / `claim-next` -> `tasks:claim`; `status` / `complete` / `fail` / `release` / `request-review` -> `tasks:write`; `POST /tasks` -> `tasks:create`; `POST /:id/handoffs` -> `handoffs:write`.
   - `ProjectsController`: `GET projects/:id/telemetry` -> `telemetry:read`.
   - `PlaybooksController`: `GET` routes -> `prompts:read`; `POST` / `PATCH` / `DELETE` -> `@ForemanOnly()`.
5. **Privilege-escalation protection:** In `ArtisansService.registerOrUpsert`, never overwrite `scopes` or `allowedProjectIds` from self-registration; only `PATCH /api/artisans/:id` (`@ForemanOnly()`) updates them. In `TasksService.claimNextTask`, intersect `filter.projectId` with `actor.allowedProjectIds` when restricted.

### 2.2 `ArtisanModel` Updates (`apps/api/src/artisans/artisan.schema.ts`)

Add:

```ts
@Prop({ type: [String], default: () => [...DEFAULT_ARTISAN_SCOPES] })
scopes!: ArtisanScope[];

@Prop({ type: [String], default: null })
allowedProjectIds!: string[] | null;
```

Update `toArtisanDto` to return `scopes: doc.scopes?.length ? doc.scopes : [...DEFAULT_ARTISAN_SCOPES]` and `allowedProjectIds: doc.allowedProjectIds ?? null`.

### 2.3 Playbooks Module (`apps/api/src/playbooks/`)

Create `playbook.schema.ts`, `playbooks.service.ts`, `playbooks.controller.ts`, and `playbooks.module.ts` (registered in `AppModule`):

- `PlaybookModel` (`collection: 'playbooks'`, `timestamps: true`, unique index `{ projectId: 1, slug: 1 }`).
- `GET /api/playbooks?projectId=...` (`@RequireScopes('prompts:read')`): returns global playbooks (`projectId: null`) plus playbooks for `projectId` (verifying `assertProjectAccess` if `projectId` is provided).
- `GET /api/playbooks/:idOrSlug` (`@RequireScopes('prompts:read')`).
- `POST /api/playbooks`, `PATCH /api/playbooks/:id`, `DELETE /api/playbooks/:id` (`@ForemanOnly()`).

### 2.4 Task Handoffs (`apps/api/src/tasks/task-handoff.schema.ts` & `TasksService`)

- `TaskHandoffModel` (`collection: 'task_handoffs'`, `timestamps: { createdAt: true, updatedAt: false }`) with indexes `{ fromTaskId: 1, createdAt: -1 }`, `{ toTaskIds: 1, createdAt: -1 }`, `{ projectId: 1, createdAt: -1 }`.
- `TasksService.createHandoff(taskId, raw, actor)`:
  - Validates `CreateTaskHandoffSchema`, verifies task exists and `assertProjectAccess`, verifies Artisan is the task's assignee (or Foreman).
  - Normalizes artifact IDs, saves `TaskHandoffModel`, logs `handoff_created` activity, emits `'task.handoff_created'`.
- `TasksService.getTaskHandoffs(taskId)`:
  - `outgoing`: `find({ fromTaskId: taskId }).sort({ createdAt: -1 })`.
  - `incoming`: `find({ $or: [{ toTaskIds: taskId }, { fromTaskId: { $in: doc.blockedBy ?? [] }, toTaskIds: { $size: 0 } }] }).sort({ createdAt: 1 })`.
- Update `getTaskDetail(taskId)` to include `incomingHandoffs` and `outgoingHandoffs`.
- Update `completeTask(taskId, raw, actor)`: if `parsed.data.handoff` is provided, call `createHandoff` before unblocking downstream dependents.

---

## Phase 3: MCP Server (`apps/mcp`)

### 3.1 `apps/mcp/src/api-client.ts`

- Add `listPlaybooks(projectId?: string): Promise<ProjectPlaybook[]>` (`GET /api/playbooks`)
- Add `getPlaybook(idOrSlug: string): Promise<ProjectPlaybook>` (`GET /api/playbooks/:idOrSlug`)
- Add `createTaskHandoff(taskId: string, input: CreateTaskHandoffInput): Promise<TaskHandoff>` (`POST /api/tasks/:id/handoffs`)
- Add `getTaskHandoffs(taskId: string): Promise<TaskHandoffsResponse>` (`GET /api/tasks/:id/handoffs`)
- Update `completeTask` to forward optional `handoff`.

### 3.2 `apps/mcp/src/server.ts`

1. **Built-in MCP Prompts (`server.registerPrompt`):**
   - `kobo_execute_task` (`{ taskId }`): fetches `TaskDetail` (description, `reviewChecklist`, `incomingHandoffs`) + project playbooks and returns a structured system/user message guiding the Artisan to execute the task while honoring upstream `decisions` and `caveats`.
   - `kobo_address_review_feedback` (`{ taskId }`): fetches `get_review_feedback` and formats a focused revision prompt listing each inline `ReviewComment` and unchecked checklist item.
   - `kobo_prepare_handoff` (`{ taskId }`): prompts the Artisan to author a concise `TaskHandoff` (`summary`, `decisions`, `caveats`, `nextSteps`) for downstream blocked tasks.
2. **Tools & Resources:**
   - Register `create_task_handoff` tool (`taskId`, `summary`, `decisions`, `caveats`, `nextSteps`, `toTaskIds`, `artifacts`).
   - Update `complete_task` tool to accept optional `handoff`.
   - Register `kobo://playbooks` resource (`GET /api/playbooks`) and include `incomingHandoffs` in `kobo://tasks/{taskId}`.

---

## Phase 4: React Dashboard (`apps/web`)

1. **Artisans Modal — Access & Scopes Section:**
   - Preset buttons: **Worker** (`DEFAULT_ARTISAN_SCOPES`), **Planner** (`+ tasks:create, telemetry:read`), **Read-Only** (`tasks:read, prompts:read, telemetry:read`).
   - Checkbox list for `ARTISAN_SCOPES` and multi-select **Allowed Projects** (`All projects` toggle vs. specific project checkboxes), saved via `PATCH /api/artisans/:id`.
2. **Project Settings — Playbooks Manager:**
   - List/create/edit/delete `ProjectPlaybook` entries (`slug`, `title`, `template`, `variables`, `tags`) with a live `{{variable}}` interpolation preview.
3. **Task Inspector — Upstream Handoffs Panel:**
   - When `task.incomingHandoffs.length > 0`, show a prominent collapsible **Upstream Handoffs** banner above the task description listing `fromArtisan`, `summary`, `decisions`, `caveats`, `nextSteps`, and clickable `DeliverableCard` artifacts.
4. **i18n Keys (`apps/web/src/i18n/`):**
   Add across `en`, `ja`, `zh-CN`, and `zh-TW`:
   - `artisan.rbac.{title,scopes,allowedProjects,allProjects,presets.worker,presets.planner,presets.readOnly}`
   - `playbooks.{title,create,edit,slug,template,variables,preview,empty}`
   - `handoffs.{upstreamTitle,fromArtisan,decisions,caveats,nextSteps}`

---

## Phase 5: Verification & System Tests (`tests/system/`)

Add Vitest test cases covering:

1. **Scope enforcement:** Artisan key with `['tasks:read', 'tasks:claim']` (no `tasks:create` / `tasks:write`) succeeds on `claim_next_task`, gets `403 INSUFFICIENT_SCOPE` on `POST /api/tasks` and `POST /api/tasks/:id/complete`.
2. **Project isolation:** Artisan key restricted to `allowedProjectIds: [projectA.id]` gets `403 PROJECT_ACCESS_DENIED` accessing `projectB` tasks/telemetry, and `claim_next_task` only claims from `projectA`.
3. **Privilege escalation guard:** Self-registering via `POST /api/artisans/register` cannot elevate `scopes` or widen `allowedProjectIds`.
4. **Viewer token:** `Bearer <KOBO_VIEWER_TOKEN>` succeeds on `GET /api/projects` and `GET /api/tasks`, gets `403 VIEWER_READ_ONLY` on any `POST`/`PATCH`/`DELETE`.
5. **Playbooks & Handoffs:** Foreman creates a playbook, Artisan fetches via `GET /api/playbooks`; Artisan A completes Task A with `handoff: { summary, decisions, caveats, nextSteps }`, unblocking Task B; `GET /api/tasks/:taskBId` returns `incomingHandoffs` containing Task A's handoff.

### Verification Commands

```bash
pnpm --filter @kobo/shared build
pnpm typecheck
pnpm test
```
