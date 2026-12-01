# `kobo-mcp` Usage & Developer Experience Analysis (SPEC-0001 Execution)

> **Status:** Finalized Post-Execution Report (2026-11-30T16:29Z)
> **Scope:** End-to-end read-only observability and DX analysis of `apps/mcp` (`kobo-mcp` v0.1.0-alpha) and `apps/api` during the 5-slice implementation of **SPEC-0001** (_Stardew-Style 2D Pixel-Art Workshop Stage & Dedicated Atelier_) in project `kobo-dev` (`6b0c67686005a9f4cb5b44fa`).
> **Target Epic:** `6b0d9be6c8a2439cd2bbc3c9` (5 child vertical slices: `01`–`05`, diamond DAG with `requireReview: true` gate on Slice 05).
> **Total Execution Window:** `16:06:32Z` → `16:28:26Z` (**21m 54s** wall-clock across all 5 slices; **34 artifacts** recorded; `subtaskRollup`: `4 completed`, `1 awaiting_review`, `0 failed`).
>
> **Resolution Status Update (2026-12-01 — commit `b25daf2`):** All **P0** and **P2** items plus **P1 Resource Templates & Error Hygiene** below have been resolved in `apps/mcp`, `apps/api`, and `packages/shared`. Specifically: `upsert_artisan_profile` now dynamically rebinds the active session handle and stdio heartbeat target; `create_task` and `update_task` accept optional `actorId`; `get_task` returns compact `SubtaskSummary` records (with opt-in `includeSubtaskDescriptions`); `list_tasks` supports `summaryOnly`, `limit`, and `offset`; `post_task_status` returns `{ task, activity }`; `runTool` uses compact JSON; `kobo://projects/{projectId}/tasks/ready`, `kobo://projects/{projectId}/tasks`, and `kobo://meta` (`KOBO_SCHEMA_VERSION`) are registered; `KoboApiClient` performs bounded retries on transient `GET` network errors and `runResource` wraps errors with `formatAxiosError`; and `TasksService.updateTask` logs `state_change` activity entries on `ready ↔ pending` transitions. Two **P1** enhancements (`unblockedTasks` in `complete_task` and additional MCP tool parity) remain open.
>
> **Resolution Status Update (2026-12-01 — Final Parity & Hardening):** The remaining two **P1** items (`unblockedTasks` returned on `complete_task` and `resolve_review` approval for zero-round-trip DAG fan-out, and full **18-tool** MCP parity adding `create_project`, `heartbeat_artisan`, `assign_task`, `resolve_review`, `cancel_task`, and `requeue_task`) plus protocol modernization and transport hardening are now resolved: tools use `registerTool` with `ToolAnnotations`, `serverInfo.version` resolves dynamically from `package.json`, `KOBO_SCHEMA_VERSION` hashes full JSON Schemas (`z.toJSONSchema`) across all exported contracts and enums, Streamable HTTP `/mcp` enforces `Origin` validation (`KOBO_CORS_ORIGINS` / default loopback allowlist) with a 1 MB JSON body limit and `X-Kobo-Admin-Token` forwarding (alongside `KOBO_ADMIN_TOKEN` in stdio), project resource templates expose `list` callbacks, and stdio startup retries Artisan registration if the API boots after the MCP server.

---

## 1. Executive Summary

Across the full 5-slice execution of SPEC-0001, **`kobo-mcp`'s core task-orchestration state machine performed reliably**: atomic claiming (`claim_next_task` / `claim_task`), synchronous dependency unblocking (including diamond fan-out and diamond-join gating), lease extension via `post_task_status`, and `requireReview: true` interception on `complete_task` all behaved deterministically with **24–37 ms** DAG promotion latencies and zero race conditions.

However, live telemetry and source cross-referencing (`apps/mcp/src/` and `apps/api/src/`) uncovered **nine concrete DX, efficiency, and observability gaps** that materially affect agent token budgets, audit accuracy, and live Workshop Stage presence:

1. **Session Identity Split-Brain (`upsert_artisan_profile` vs. `X-Kobo-Artisan-Handle`):** Upserting `@atelier-architect` did not rebind `KoboApiClient`'s `X-Kobo-Artisan-Handle` header or `cli.ts`'s heartbeat target. All 6 tasks created via `create_task` were misattributed to `smith-alpha`, and every subsequent mutating call had to pass explicit `artisanId`/`actorId: "atelier-architect"`.
2. **Repeated Presence Drops (`PRESENCE_STALE_MS = 60s`):** Across all 5 slices, the gap between task claim and the first `post_task_status` ranged from **2m 40s to 4m 46s** (mean **3m 47s**). With no background heartbeat bound to `@atelier-architect`, the Artisan repeatedly dropped to `offline` on the live Workshop Stage while actively implementing code.
3. **Severe Context-Window Payload Bloat & Growth:** Both `list_tasks({ projectId: "kobo-dev" })` (**16,392 B → 20,441 B**, +24.7%) and `get_task` on Epic `6b0d9be6c8a2439cd2bbc3c9` (**17,497 B → 21,662 B**, +23.8%) exceeded the client harness's inline output limit and spilled to disk. `post_task_status` also returns the entire `TaskDetail` payload on every progress ping.
4. **Unscoped Resource URIs (`kobo://tasks/ready`):** Hardcoded global ready query returned 3 unrelated `default`-project test tasks (`test1`, `test2`, `task 3`), forcing agents to use `list_tasks` instead of resources.
5. **Missing MCP Tool Parity:** `KoboApiClient.createProject` and `heartbeatArtisan` already exist in `apps/mcp/src/api-client.ts` but are not registered as MCP tools; Foreman review/admin endpoints (`resolve-review`, `assign`, `cancel`, `requeue`) are intentionally omitted, leaving Slice 05's `awaiting_review` gate resolvable only via Dashboard UI or raw REST.
6. **Stale Tool Schema Caching in Long-Lived MCP Processes:** Extending `@kobo/shared`'s `SpriteConfigSchema` in Slice 01 did not update the already-running external `kobo-mcp` process until restart, with no `notifications/tools/list_changed` reload or schema-version hint.
7. **Missing `unblockedTasks` in `complete_task` Response:** Although `TasksService.completeTask` synchronously unblocks dependents, it returns only the completed `Task`, forcing an extra `list_tasks` call to observe DAG fan-out.
8. **Silent `update_task` Status Transitions:** Updating `blockedBy` on Epic `6b0d9be6c8a2439cd2bbc3c9` transitioned it `ready → pending` without writing a `TaskActivity` entry, leaving its activity log inconsistent with its current status.
9. **No Retry/Backoff on Idempotent `GET` Calls & Unformatted Resource Errors:** During finalization, a transient `ECONNREFUSED 127.0.0.1:3000` immediately failed concurrent `get_task`/`list_tasks`/`kobo://artisans` reads, and `server.resource` handlers leaked raw Axios errors instead of using `formatAxiosError`.

---

## 2. Baseline & Final Topology + MCP Inventory

### 2.1 Workshop State Transition (Baseline → Final)

| Entity                              | Baseline (`16:06:32Z`)                                                   | Final (`16:28:26Z`)                                                                        |
| :---------------------------------- | :----------------------------------------------------------------------- | :----------------------------------------------------------------------------------------- |
| **Projects (`kobo://projects`)**    | `default` (3 legacy `ready` tasks), `kobo-dev` (Epic + 5 slices)         | Unchanged                                                                                  |
| **Artisans (`kobo://artisans`)**    | `@smith-alpha` (`offline`), `@atelier-architect` (`working` on Slice 01) | `@smith-alpha` (`offline`), `@atelier-architect` (`idle` after Slice 05 `awaiting_review`) |
| **Epic `6b0d9be6c8a2439cd2bbc3c9`** | `pending` (`0 completed, 1 in_progress, 4 pending`)                      | `pending` (`4 completed, 1 awaiting_review`, blocked by Slice 05 `awaiting_review`)        |
| **Artifacts Recorded**              | 0                                                                        | **34** across Slices 01–05                                                                 |

### 2.2 MCP Tool & Resource Inventory (`apps/mcp/src/server.ts`)

| Category         | Name / URI               | Backing API Route                | Identity Resolution                       | Observed Gaps                                                                                            |
| :--------------- | :----------------------- | :------------------------------- | :---------------------------------------- | :------------------------------------------------------------------------------------------------------- |
| **Tool (Read)**  | `list_tasks`             | `GET /tasks`                     | N/A                                       | No pagination (`limit`/`offset`) or summary projection; spilled to disk (16.4 KB → 20.4 KB)              |
| **Tool (Read)**  | `get_task`               | `GET /tasks/:id`                 | N/A                                       | Embeds full `Task` DTOs for all `subtasks`; Epic response spilled to disk (17.5 KB → 21.7 KB)            |
| **Tool (Write)** | `create_task`            | `POST /tasks`                    | Header `X-Kobo-Artisan-Handle` only       | **Missing `actorId` arg**; misattributed all 6 SPEC-0001 tasks to `smith-alpha`                          |
| **Tool (Write)** | `update_task`            | `PATCH /tasks/:id`               | None                                      | Does not write `TaskActivity` audit entry on `ready ↔ pending` transitions                               |
| **Tool (Write)** | `claim_next_task`        | `POST /tasks/claim-next`         | `args.artisanId \|\| options.agentHandle` | Reliable atomic claim; requires explicit `artisanId` after handle switch                                 |
| **Tool (Write)** | `claim_task`             | `POST /tasks/:id/claim`          | `args.artisanId \|\| options.agentHandle` | Reliable targeted claim (used for Slices 03 & 04 after diamond fan-out)                                  |
| **Tool (Write)** | `post_task_status`       | `POST /tasks/:id/status`         | `args.actorId \|\| options.agentHandle`   | Cleanly extends lease & refreshes presence, but returns full `TaskDetail`                                |
| **Tool (Write)** | `request_review`         | `POST /tasks/:id/request-review` | `args.actorId \|\| options.agentHandle`   | Not exercised directly (Slice 05 used `complete_task` with `requireReview: true`)                        |
| **Tool (Write)** | `complete_task`          | `POST /tasks/:id/complete`       | `args.actorId \|\| options.agentHandle`   | Auto-unblocks dependents in 24–37 ms; intercepts `requireReview: true`; omits `unblockedTasks`           |
| **Tool (Write)** | `fail_task`              | `POST /tasks/:id/fail`           | `args.actorId \|\| options.agentHandle`   | Not exercised (0 failures)                                                                               |
| **Tool (Write)** | `release_task`           | `POST /tasks/:id/release`        | `args.actorId \|\| options.agentHandle`   | Not exercised (0 releases)                                                                               |
| **Tool (Write)** | `upsert_artisan_profile` | `POST /artisans/register`        | `args.handle \|\| options.agentHandle`    | Does **not** rebind session `agentHandle`, Axios header, or heartbeat timer; cached schema until restart |
| **Resource**     | `kobo://projects`        | `GET /projects`                  | N/A                                       | Compact (~490 B); raw error formatting on network failure                                                |
| **Resource**     | `kobo://artisans`        | `GET /artisans`                  | N/A                                       | Compact (~980 B); raw error formatting on network failure                                                |
| **Resource**     | `kobo://tasks/ready`     | `GET /tasks?status=ready`        | N/A                                       | No per-project URI template; mixes `default` and `kobo-dev`                                              |
| **Resource**     | `kobo://tasks/{taskId}`  | `GET /tasks/:id`                 | N/A                                       | `{ list: undefined }` omits template from `list_resources`                                               |

**Unexposed Backend Capabilities (REST exists, no MCP tool):**

- `POST /projects` (`KoboApiClient.createProject` already implemented at `apps/mcp/src/api-client.ts:44-47`)
- `POST /artisans/:id/heartbeat` (`KoboApiClient.heartbeatArtisan` already implemented at `apps/mcp/src/api-client.ts:79-84`)
- `POST /tasks/:id/resolve-review`, `POST /tasks/:id/assign`, `POST /tasks/:id/cancel`, `POST /tasks/:id/requeue` (`@ForemanOnly()`)

---

## 3. Slice-by-Slice Execution Telemetry Log

| Slice        | Task ID                    | Final Status      |      Wall Duration (Claim → Done)      | Claim → First Status Gap  | Activities / Artifacts | DAG & Review Mechanics                                                                                                                                      |
| :----------- | :------------------------- | :---------------- | :------------------------------------: | :-----------------------: | :--------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Epic**     | `6b0d9be6c8a2439cd2bbc3c9` | `pending`         |                   —                    |             —             |         1 / 0          | Created `ready` (by `smith-alpha`), silently became `pending` on `update_task`; stayed `pending` while Slice 05 is `awaiting_review`                        |
| **Slice 01** | `6b0d9bf2c8a2439cd2bbc3d6` | `completed`       | **5m 32s** (`16:06:32Z` → `16:12:04Z`) | **4m 46s** _(>60s stale)_ |         4 / 8          | `claim_next_task`; auto-promoted Slice 02 in **+33 ms** (`16:12:04.611Z` → `16:12:04.644Z`)                                                                 |
| **Slice 02** | `6b0d9bfec8a2439cd2bbc3e2` | `completed`       | **5m 04s** (`16:12:17Z` → `16:17:22Z`) | **4m 41s** _(>60s stale)_ |         5 / 6          | `claim_next_task`; diamond fan-out promoted Slice 03 (**+24 ms**) & Slice 04 (**+37 ms**) synchronously                                                     |
| **Slice 03** | `6b0d9c0fc8a2439cd2bbc3fa` | `completed`       | **3m 44s** (`16:17:34Z` → `16:21:17Z`) | **3m 28s** _(>60s stale)_ |         5 / 5          | `claim_task`; diamond-join gate held cleanly (Slice 05 stayed `pending` awaiting Slice 04)                                                                  |
| **Slice 04** | `6b0d9c11c8a2439cd2bbc402` | `completed`       | **3m 35s** (`16:21:20Z` → `16:24:54Z`) | **3m 18s** _(>60s stale)_ |         5 / 6          | `claim_task`; diamond-join satisfied — Slice 05 auto-promoted in **+27 ms** (`16:24:54.919Z` → `16:24:54.946Z`)                                             |
| **Slice 05** | `6b0d9c1dc8a2439cd2bbc414` | `awaiting_review` | **3m 11s** (`16:25:15Z` → `16:28:26Z`) | **2m 40s** _(>60s stale)_ |         5 / 9          | `claim_next_task`; `complete_task` intercepted `requireReview: true` → `awaiting_review`, cleared `leaseExpiresAt`, preserved `result`, kept Epic `pending` |

### 3.1 DAG Auto-Promotion Latency Summary

| Transition                          | Trigger Event                                | Dependent Promoted                                     |  Latency  | Correctness |
| :---------------------------------- | :------------------------------------------- | :----------------------------------------------------- | :-------: | :---------- |
| Linear (`01 → 02`)                  | Slice 01 `completed` (`16:12:04.611Z`)       | Slice 02 `pending → ready` (`16:12:04.644Z`)           | **33 ms** | Pass        |
| Diamond Fan-Out (`02 → 03`)         | Slice 02 `completed` (`16:17:22.315Z`)       | Slice 03 `pending → ready` (`16:17:22.339Z`)           | **24 ms** | Pass        |
| Diamond Fan-Out (`02 → 04`)         | Slice 02 `completed` (`16:17:22.315Z`)       | Slice 04 `pending → ready` (`16:17:22.352Z`)           | **37 ms** | Pass        |
| Diamond Join Hold (`03 ↛ 05`)       | Slice 03 `completed` (`16:21:17.962Z`)       | Slice 05 remained `pending` (04 still `in_progress`)   |    N/A    | Pass        |
| Diamond Join Release (`03+04 → 05`) | Slice 04 `completed` (`16:24:54.919Z`)       | Slice 05 `pending → ready` (`16:24:54.946Z`)           | **27 ms** | Pass        |
| Review Gate Hold (`05 ↛ Epic`)      | Slice 05 `awaiting_review` (`16:28:26.368Z`) | Epic remained `pending` (blocked by `awaiting_review`) |    N/A    | Pass        |

---

## 4. Quantitative Payload & Ergonomics Findings

### 4.1 Baseline vs. Final Response Size Measurements

| MCP Call                                | Baseline Size |  Final Size  |   Growth   | Est. Final Tokens (~4 B/tok) | Spilled to Disk? | Primary Bloat Driver                                                                            |
| :-------------------------------------- | :-----------: | :----------: | :--------: | :--------------------------: | :--------------: | :---------------------------------------------------------------------------------------------- |
| `kobo://projects`                       |    ~490 B     |    ~490 B    |     0%     |             ~125             |        No        | Minimal                                                                                         |
| `kobo://artisans`                       |    ~980 B     |    ~980 B    |     0%     |             ~245             |        No        | Minimal                                                                                         |
| `kobo://tasks/ready`                    |   ~1,750 B    |   ~1,750 B   |     0%     |             ~440             |        No        | Cross-project noise (`default` test tasks)                                                      |
| `list_tasks({ projectId: "kobo-dev" })` | **16,392 B**  | **20,441 B** | **+24.7%** |            ~5,110            |     **Yes**      | Full `description` + `result.summary` + 34 `artifacts` across 6 tasks + 2-space pretty-printing |
| `get_task("6b0d9be6c8a2439cd2bbc3c9")`  | **17,497 B**  | **21,662 B** | **+23.8%** |            ~5,415            |     **Yes**      | Embeds full `toTaskDto` (descriptions + results + artifacts) for all 5 `subtasks`               |

### 4.2 Presence & Transport Ergonomics

- **Presence Stale Window (`apps/api/src/artisans/artisans.service.ts:18`):** `PRESENCE_STALE_MS` is `60_000` ms (60s). Across Slices 01–05, the mean interval between `claim_*` and `post_task_status` was **3m 47s** (min 2m 40s, max 4m 46s), meaning `@atelier-architect` spent **~73% of active coding time marked `offline`** on the live Workshop Stage because no background heartbeat targeted `atelier-architect`.
- **Pretty-Printing Tax (`apps/mcp/src/server.ts:23`):** `JSON.stringify(payload, null, 2)` adds ~15–25% whitespace overhead to every tool response.
- **Redundant `post_task_status` Payload (`apps/api/src/tasks/tasks.service.ts:431`):** Returns `this.getTask(taskId)` (full `TaskDetail`) instead of `{ task, activity }`, penalizing agents that post frequent status heartbeats to stay online.
- **Transport Asymmetry (`apps/mcp/src/cli.ts` vs. `apps/mcp/src/http.ts`):** Stdio mode starts a 25s heartbeat loop pinned to the startup handle; Streamable HTTP mode creates a stateless `McpServer` per request with no heartbeat loop.

---

## 5. Discovered Edge Cases & Friction Points

1. **Identity Split-Brain After `upsert_artisan_profile` (`apps/mcp/src/server.ts:34-38, 167-186` & `cli.ts:67-78`):** `KoboApiClient` freezes `X-Kobo-Artisan-Handle` at construction time, and `upsert_artisan_profile` never updates the active session handle or heartbeat target. Result: all 6 SPEC-0001 tasks show `created` by `smith-alpha`, and agents must pass `artisanId`/`actorId` manually on every call.
2. **Missing `actorId` on `create_task` (`apps/mcp/src/server.ts:45-50`):** Unlike all other lifecycle tools, `create_task` cannot override the startup header actor.
3. **Unlogged `update_task` Status Transitions (`apps/api/src/tasks/tasks.service.ts:251-265`):** Changing `blockedBy` on Epic `6b0d9be6c8a2439cd2bbc3c9` silently transitioned it `ready → pending` with no `TaskActivity` row.
4. **No Per-Project Ready Resource (`apps/mcp/src/server.ts:201-212`):** `kobo://tasks/ready` ignores project scope.
5. **Missing Foreman & Admin MCP Tools:** `create_project` and `heartbeat_artisan` exist in `KoboApiClient` but not `server.ts`; Foreman `resolve_review` / `assign_task` / `cancel_task` / `requeue_task` are unexposed (blocking MCP-only sign-off on `requireReview: true` tasks like Slice 05).
6. **Stale Compiled Zod Schemas in Long-Lived MCP Processes (Slice 01):** Updating `@kobo/shared`'s `SpriteConfigSchema` is invisible to running external `kobo-mcp` processes until restart, with no `notifications/tools/list_changed` reload or schema-version indicator.
7. **`complete_task` Omits Newly Unblocked Dependents (Slice 02):** Synchronous `unblockDependents` runs inside `completeTask`, but the response omits the unblocked task IDs/titles, forcing an extra `list_tasks` call.
8. **Zero Retry on Transient `GET` Failures & Raw Resource Errors (Finalization):** Concurrent reads during a brief API bounce failed immediately with `connect ECONNREFUSED 127.0.0.1:3000`, and `server.resource` handlers lacked `formatAxiosError` wrapping.

---

## 6. Prioritized Architectural & DX Improvement Roadmap

| Priority | Area                                      | Status                    | Concrete Recommendation                                                                                                                                                                                                                                                                                                                   | Target Files                                                                                                            | Expected Impact                                                                                                                  |
| :------: | :---------------------------------------- | :------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
|  **P0**  | **Session Identity & Heartbeat Binding**  | **Resolved (`b25daf2`)**  | Add mutable `setAgentHandle(handle)` to `KoboApiClient`; have `upsert_artisan_profile` update `options.agentHandle`, `X-Kobo-Artisan-Handle`, and the stdio 25s heartbeat target. Add optional `actorId` to `create_task`.                                                                                                                | `apps/mcp/src/api-client.ts`, `apps/mcp/src/server.ts`, `apps/mcp/src/cli.ts`, `apps/api/src/tasks/tasks.controller.ts` | Fixes actor misattribution (`smith-alpha` vs `atelier-architect`) and eliminates ~73% false `offline` time during active coding. |
|  **P0**  | **Payload Efficiency & Projections**      | **Resolved (`b25daf2`)**  | Return compact subtask summaries (`id`, `title`, `status`, `priority`, `assigneeId`, `blockedBy`) in `get_task` (with optional `includeSubtaskDescriptions?: boolean`); add `summaryOnly`, `limit`, `offset` to `list_tasks`; return `{ task, activity }` from `post_task_status`; switch `runTool` to compact `JSON.stringify(payload)`. | `apps/api/src/tasks/tasks.service.ts`, `packages/shared/src/schemas.ts`, `apps/mcp/src/server.ts`                       | Cuts `get_task` / `list_tasks` payloads from ~21 KB to ~3–5 KB (~75–85% token reduction) and eliminates harness disk-spilling.   |
|  **P1**  | **DAG Fan-Out Ergonomics**                | **Resolved (2026-12-01)** | Have `TasksService.completeTask` (and `resolveReview` on approve) return `unblockedTasks: Array<{ id, title, status }>` alongside the completed `task`.                                                                                                                                                                                   | `apps/api/src/tasks/tasks.service.ts`, `packages/shared/src/domain.ts`                                                  | Eliminates follow-up `list_tasks` round-trips after completing a task in a DAG.                                                  |
|  **P1**  | **Resource Templates & Error Hygiene**    | **Resolved (`b25daf2`)**  | Add `kobo://projects/{projectId}/tasks/ready` and `kobo://projects/{projectId}/tasks`; wrap `server.resource` handlers with `formatAxiosError`; add bounded retry/backoff (e.g., 2 retries on `ECONNREFUSED`/`ECONNRESET`) for idempotent `GET` calls in `KoboApiClient`.                                                                 | `apps/mcp/src/server.ts`, `apps/mcp/src/api-client.ts`                                                                  | Project-scoped zero-noise discovery and resilience against local dev-server restarts.                                            |
|  **P1**  | **MCP Tool Parity**                       | **Resolved (2026-12-01)** | Register `create_project` and `heartbeat_artisan` (already in `KoboApiClient`), plus optional Foreman-scoped tools (`resolve_review`, `assign_task`, `requeue_task`, `cancel_task`) enforced by `@ForemanOnly()`.                                                                                                                         | `apps/mcp/src/server.ts`                                                                                                | Enables end-to-end project bootstrapping, stateless HTTP heartbeats, and optional MCP Foreman workflows.                         |
|  **P2**  | **Audit Trail Integrity**                 | **Resolved (`b25daf2`)**  | Emit a `TaskActivity` (`kind: 'state_change'`) in `TasksService.updateTask` whenever `status` transitions (`ready ↔ pending`) or `blockedBy` changes.                                                                                                                                                                                     | `apps/api/src/tasks/tasks.service.ts`                                                                                   | Guarantees chronological activity logs always reconcile with live task status.                                                   |
|  **P2**  | **Schema Version / Hot-Reload Discovery** | **Resolved (`b25daf2`)**  | Expose server/schema version metadata (e.g., `kobo://meta` or `serverInfo.version` build hash) and document restart/reload semantics when `@kobo/shared` evolves.                                                                                                                                                                         | `apps/mcp/src/server.ts`, `apps/mcp/src/cli.ts`                                                                         | Prevents silent schema drift between `@kobo/shared` updates and long-lived MCP processes.                                        |
