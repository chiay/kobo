---
id: SPEC-0001
title: 'Kobo (工房) — Human & AI Artisan Task Workshop Suite'
status: ready-for-agent
labels:
  - ready-for-agent
created: 2026-11-29
---

# Kobo (`工房`) — Human & AI Artisan Task Workshop Suite

## Problem Statement

Developers and operators orchestrating multiple AI coding agents alongside human contributors lack a unified, observable task workshop built natively around the Model Context Protocol (MCP). Today, coordinating work across autonomous AI agents and humans suffers from four recurring pain points:

1. **No shared agent-native Task Pool with Readiness Scheduling:** Humans and AI agents cannot easily drop tasks and decomposed subtasks into a single shared pool where priority, scheduled start times, and task-to-task dependencies automatically govern when work becomes eligible to pick up.
2. **Unsafe concurrency and silent agent stalls:** When multiple AI agents pull from a shared backlog, race conditions cause duplicate work, while crashed or disconnected agent sessions leave claimed tasks stuck indefinitely without automatic lease recovery.
3. **Friction at human-in-the-loop checkpoints:** Agents that need human clarification or sign-off lack a structured way to pause a task for human review, notify external channels, and resume cleanly once a human responds.
4. **Opaque multi-agent activity:** Watching raw logs or static tables makes it difficult for a human operator to build instant situational awareness of which agents are online, what each agent is crafting right now, which items are waiting on human review, and how work is flowing through the workshop in real time.

## Solution

**Kobo (`工房`)** is a self-hosted workshop application suite consisting of three coordinated applications—a **Frontend Workshop Dashboard**, a **Backend REST & SSE Server**, and an **MCP Server**—shippable together as a unified Docker image or independently per tier:

- **Shared Task Pool & Readiness Scheduling:** Both human Foremen (via the web dashboard) and AI Artisans (via MCP) can create, inspect, modify, decompose, and list Tasks inside Projects (with a zero-configuration `default` project). Kobo automatically promotes `pending` tasks to `ready` once their `scheduledAt` timestamp and `blockedBy` task dependencies are satisfied.
- **Atomic Claims & Self-Healing Claim Leases:** External AI Artisans connect over MCP (`stdio` or `Streamable HTTP`) to atomically claim `ready` tasks matching their capabilities. Each claim grants a rolling Claim Lease automatically renewed whenever the Artisan posts status updates or heartbeats; if an Artisan crashes or disconnects, Kobo revokes the expired lease and returns the task to `ready` (up to `maxRetries`, then `failed`).
- **Human-in-the-Loop Review Counter:** Tasks that require human sign-off or encounter ambiguity transition to `awaiting_review`, pausing lease expiration, lighting up the dashboard's Review Counter, and optionally firing signed outbound Lifecycle Webhooks until a Foreman approves completion or replies to resume `in_progress` work.
- **Live 2.5D Pixel-Art Japanese Workshop + Kanban/Table Workspace:** Real-time Server-Sent Events (`Workshop Event Stream`) drive an interactive Three.js orthographic pixel-art `Kobo` workshop stage—where Artisan sprites walk between the **Scroll Board** (`pending`/`ready`), **Workbenches** (`in_progress`), **Review Counter** (`awaiting_review`), and **Completed Shelf** (`completed`) while displaying live status speech bubbles—paired seamlessly with a high-density Tailwind CSS Kanban board and filterable table view.

## User Stories

### Projects & Task Submission

1. As a Foreman, I want Kobo to provide a built-in `default` Project automatically on startup, so that humans and Artisans can create and claim tasks immediately with zero initial setup.
2. As a Foreman, I want to create additional named Projects with descriptions via the dashboard, so that I can logically separate distinct initiatives within the same Kobo instance.
3. As a Foreman, I want to create a Task from the dashboard with a title, markdown description, priority level, tags, and optional `requiredCapabilities`, so that qualified Artisans have clear instructions and matching criteria.
4. As an Artisan, I want to create a new Task via MCP in the Task Pool, so that discovered follow-up work or newly identified issues are captured for scheduling.
5. As an Artisan, I want to decompose a large Task into child Subtasks linked via `parentTaskId` via MCP, so that complex goals can be broken down and executed incrementally or in parallel by peer Artisans.
6. As a Foreman, I want to view parent-child Subtask relationships and subtask completion progress on a parent Task, so that I can track decomposed initiatives at a glance.
7. As a Foreman or Artisan, I want to specify `blockedBy` Task dependencies when creating or updating a Task, so that downstream work cannot be claimed until all prerequisite Tasks reach `completed`.
8. As a Foreman or Artisan, I want circular `blockedBy` dependency chains to be rejected upon creation or modification, so that tasks cannot deadlock the Readiness Scheduling engine.
9. As a Foreman or Artisan, I want to set an optional future `scheduledAt` timestamp on a Task, so that deferred work stays `pending` until its scheduled window arrives.
10. As a Foreman or Artisan, I want to flag a Task with `requireReview` upon creation or modification, so that an Artisan completing the work routes it through `awaiting_review` for human sign-off rather than marking it `completed` directly.
11. As a Foreman or Artisan, I want to configure `maxRetries` and optional custom `leaseDurationSeconds` on a Task, so that long-running or sensitive tasks have tailored crash-recovery behavior.

### Readiness Scheduling & Querying

12. As a Foreman or Artisan, I want newly created Tasks with no unmet `scheduledAt` or `blockedBy` constraints to enter the `ready` state immediately, so that eligible work is claimable without delay.
13. As a Foreman or Artisan, I want `pending` Tasks whose `scheduledAt` time arrives and whose `blockedBy` Tasks have all reached `completed` to transition automatically to `ready`, so that multi-step pipelines advance hands-free.
14. As an Artisan, I want to list Tasks via MCP filtered by Project, status, assignee, `parentTaskId`, tags, or `requiredCapabilities`, so that I can inspect relevant work in the pool.
15. As an Artisan, I want to fetch full details of a single Task via MCP—including its scheduling rules, `blockedBy` statuses, Subtasks, structured `result`, and chronological Status Post / Activity Log—so that I have complete context before or during execution.
16. As an Artisan, I want to read `kobo://` MCP resources for Projects, Ready Tasks, specific Task details, and registered Artisans, so that MCP hosts supporting resource context can attach live workshop state directly.
17. As a Foreman or Artisan, I want to modify a Task's title, description, priority, tags, `requiredCapabilities`, `scheduledAt`, or `blockedBy` rules while it is non-terminal, so that evolving requirements can be reflected without recreating tasks.

### Artisan Identity, Capabilities & Authentication

18. As an Artisan connecting in local open mode, I want Kobo's MCP module to automatically register or update my Artisan profile (name, handle, capability tags, sprite archetype, and `online` presence) on startup, so that local IDE and CLI agents join the workshop with zero manual provisioning.
19. As a Foreman, I want to view all registered Artisans on the dashboard along with their live presence (`idle`, `working`, `offline`), capability tags, active Task, and last-seen timestamp, so that I know who is active on the workshop floor.
20. As a Foreman, I want to pre-create or edit an Artisan profile on the dashboard—including its capability tags and pixel-art sprite customization—so that each agent has a distinct identity in Kobo.
21. As a Foreman, I want to generate or revoke an API key (`kobo_...`) for an Artisan and optionally enforce authentication (`KOBO_REQUIRE_AUTH`), so that networked or shared Kobo deployments only accept authorized MCP clients and operators.

### Atomic Claiming, Execution & Claim Leases

22. As an Artisan, I want to call an atomic `claim_next_task` MCP tool that selects and claims the highest-priority `ready` Task whose `requiredCapabilities` are satisfied by my Artisan capabilities, so that I always work on the most important eligible item without race conditions.
23. As an Artisan, I want to call an atomic `claim_task` MCP tool for a specific `ready` Task ID, so that I can pick up a targeted task when instructed by a user or workflow.
24. As an Artisan, I want concurrent claim attempts on the same `ready` Task by multiple Artisans to succeed for exactly one Artisan and return a clear conflict error to the others, so that two agents never duplicate execution of the same task.
25. As a Foreman, I want to manually assign or reassign a `ready` Task to a specific Artisan or human operator from the dashboard, so that I can direct work explicitly when needed.
26. As an Artisan, I want to post incremental Status Posts / Activity Logs against my `in_progress` Task via MCP, so that humans and peer agents can follow my progress in real time.
27. As an Artisan, I want every Status Post or explicit heartbeat on my `in_progress` Task to automatically extend my rolling Claim Lease TTL, so that active long-running work is never interrupted prematurely.
28. As a Foreman, I want Kobo to automatically detect expired Claim Leases on `in_progress` Tasks, record a lease-expiration activity event, increment `retryCount`, and return the Task to `ready` if within `maxRetries` (or transition it to `failed` once `maxRetries` is exceeded), so that crashed agent sessions heal automatically without losing prior status history.
29. As an Artisan, I want to voluntarily release an `in_progress` Task back to `ready` via MCP with a handoff note, so that another Artisan can pick it up if I cannot continue.

### Human Review Gate, Completion & Failure Handling

30. As an Artisan, I want to transition my `in_progress` Task to `awaiting_review` via MCP with a specific question or review summary, so that I can request human input or approval while pausing Claim Lease expiration.
31. As an Artisan, I want calling `complete_task` on a Task marked `requireReview` to automatically transition the Task into `awaiting_review` with my submitted `result` payload, so that mandatory human sign-off is never bypassed.
32. As an Artisan, I want calling `complete_task` on a Task without `requireReview` to transition it to `completed`, store my structured `result` (summary, artifact references, metadata), and immediately evaluate any downstream Tasks listing this Task in `blockedBy`, so that dependent work unblocks automatically.
33. As a Foreman, I want `awaiting_review` Tasks to be visually highlighted on both the Three.js Review Counter and the Kanban/Table workspace, so that blocked agents get prompt human attention.
34. As a Foreman, I want to approve an `awaiting_review` Task from the dashboard to transition it to `completed` (unblocking dependents), so that verified agent work lands cleanly.
35. As a Foreman, I want to reply to an `awaiting_review` Task with clarification feedback and return it to `in_progress` (or `ready` if unassigned), so that the Artisan can incorporate my answer and finish the task.
36. As an Artisan, I want to mark an `in_progress` Task as `failed` via MCP with structured error details, so that unrecoverable blockers are surfaced transparently to the Foreman.
37. As a Foreman, I want to cancel any non-completed Task (`cancelled`) or re-queue a `failed` or `cancelled` Task back to `ready` from the dashboard, so that I have full operational recovery control over the pool.

### Live Workshop Event Stream & Outbound Webhooks

38. As a Foreman viewing the dashboard, I want all Task creations, readiness promotions, claims, status posts, review requests, completions, failures, and Artisan presence changes to stream live via Server-Sent Events (`Workshop Event Stream`) without refreshing the page, so that the UI and pixel-art workshop stay continuously synchronized.
39. As a Foreman, I want the dashboard SSE client to automatically reconnect and reconcile state if network connectivity briefly drops, so that long-running wallboard sessions remain accurate.
40. As a Foreman, I want to configure optional outbound Lifecycle Webhooks on a Project (target URL, shared HMAC secret, and subscribed event types such as `task.awaiting_review`, `task.completed`, and `task.failed`), so that external chat rooms or automation pipelines receive signed HTTP notifications via the backend's HTTP client.

### Frontend Dashboard & Three.js Pixel-Art Workshop Visualization

41. As a Foreman, I want an interactive 2.5D orthographic Three.js pixel-art Japanese `Kobo` workshop stage with crisp nearest-neighbor pixel rendering, warm lantern lighting, and subtle crafting particles, so that multi-agent execution feels tangible and legible at a glance.
42. As a Foreman, I want the Three.js Workshop Stage to depict four spatial stations—**Scroll Board** (`pending`/`ready`), **Workbenches** (`in_progress`), **Review Counter** (`awaiting_review`), and **Completed Shelf** (`completed`)—with task scroll counts and visual indicators updating live from the Workshop Event Stream, so that bottlenecks are immediately visible.
43. As a Foreman, I want each online Artisan to appear in the Three.js workshop as a distinct pixel-art sprite that walks to a Workbench when claiming a Task, plays crafting animations while `in_progress`, displays transient pixel speech bubbles when posting status updates, and moves to the Review Counter (lighting its lantern) when entering `awaiting_review`, so that I can visually follow every agent's real-time behavior.
44. As a Foreman, I want clicking on an Artisan sprite, station, or task scroll inside the Three.js Workshop Stage to open the corresponding Tailwind inspection drawer, so that spatial observation connects directly to actionable task controls.
45. As a Foreman, I want to toggle or split between the Three.js Workshop Stage, a drag-or-action Kanban Board grouped by task state, and a dense filterable/sortable Table view, so that I can seamlessly switch between ambient monitoring and bulk task management.

### MCP Transports & Container Deployment

46. As an AI agent developer, I want to run Kobo's MCP Server over `stdio` by default for local IDE/CLI MCP clients and over `Streamable HTTP` when passed an HTTP transport flag, so that both local desktop agents and remote networked agents use the exact same MCP toolset.
47. As an operator, I want to build and run the entire Kobo suite from a single unified Docker image (serving the production Frontend Dashboard, Backend REST/SSE endpoints, and Streamable HTTP MCP endpoint behind one container port connected to an external `MONGODB_URI`), so that self-hosting Kobo requires a single `docker run` command.
48. As an operator, I want dedicated multi-stage Docker build targets for the API server, Web dashboard, and standalone MCP server (including `docker run -i` support for `stdio` MCP clients) plus a Compose configuration pairing Kobo with MongoDB, so that I can either spin up a full local stack in one command or deploy each tier independently.

## Implementation Decisions

### Monorepo & Module Architecture

- **Workspace Layout:** Kobo is organized as a `pnpm` workspaces monorepo containing four modules:
  1. **Shared Domain Contracts Module:** Houses canonical domain types, the 7-state Task lifecycle rules, transition validators, SSE event payload envelopes, webhook event types, and Zod validation schemas shared across every tier.
  2. **Workshop Backend Module (NestJS on Express):** Owns persistence (Mongoose/MongoDB), Readiness Scheduling, atomic Claim & Claim Lease management, Artisan registry & authentication, the SSE Workshop Event Stream, outbound Lifecycle Webhooks (`@nestjs/axios`), and optional static SPA serving in unified production/container mode.
  3. **MCP Server Module (`@modelcontextprotocol/sdk` + `axios`):** A stateless/thin protocol adapter over `stdio` and `Streamable HTTP` that translates MCP tool calls and `kobo://` resource reads into HTTP requests to the Workshop Backend via `axios`. It never accesses MongoDB directly, guaranteeing that all state invariants, atomic claims, SSE broadcasts, and webhooks remain localized inside one deep backend module.
  4. **Workshop Web Dashboard Module (Vite + React + TypeScript + Tailwind CSS + Three.js + `axios`):** Renders the split/switchable interactive 2.5D pixel-art `Kobo` Workshop Stage alongside the Kanban Board, Table View, Task/Review Drawers, and Artisan/Webhook management panels, consuming REST via `axios` and live events via `EventSource`.

### Domain Model & MongoDB Schema Design

- **Database Connection:** Configured via `MONGODB_URI`, `MONGODB_DB_NAME` (default `kobo`), and `MONGODB_AUTH_SOURCE` (default `admin` when credentials are provided without an explicit auth database), enabling clean connections to both root-authenticated MongoDB servers and MongoDB Atlas URIs.
- **Collections & Indexes:**
  - `projects`: `slug` (unique, with `default` seeded idempotently on boot), `name`, `description`, embedded `webhooks` configuration (`id`, `url`, `secret`, `events`, `enabled`), timestamps.
  - `artisans`: `handle` (unique slug), `name`, `capabilities` (string array), `spriteConfig` (archetype, primary/accent palette), `presenceStatus` (`idle`, `working`, `offline`), `currentTaskId`, `apiKeyHash` (optional SHA-256/scrypt digest of `kobo_...` token), `lastSeenAt`, timestamps.
  - `tasks`: `projectId` (indexed), `parentTaskId` (optional indexed reference for Subtask trees), `title`, `description`, `status` (`pending` | `ready` | `in_progress` | `awaiting_review` | `completed` | `failed` | `cancelled`), `priority` (numeric rank: `0` low, `1` medium, `2` high, `3` urgent), `tags`, `requiredCapabilities`, `blockedBy` (array of Task IDs), `scheduledAt` (optional timestamp), `requireReview` (boolean), `assigneeId` (Artisan ID or human handle), `leaseDurationSeconds` (default 900), `leaseExpiresAt` (indexed with `status`), `retryCount`, `maxRetries` (default 3), `result` (`summary`, `artifacts`, `metadata`), `failureReason`, timestamps. Compound indexes cover `(projectId, status, priority, createdAt)` and `(status, leaseExpiresAt)` and `(status, scheduledAt)`.
  - `task_activities`: `taskId` (indexed), `actorType` (`artisan` | `foreman` | `system`), `actorId`, `kind` (`created` | `status_post` | `state_change` | `lease_expired` | `review_requested` | `review_resolved` | `comment`), `message`, `fromStatus`, `toStatus`, `metadata`, `createdAt`.

### Task State Machine, Readiness Scheduling & Lease Recovery

- **Readiness Evaluation:**
  - On Task creation or scheduling-rule modification, the backend checks whether `scheduledAt` is null/past and every Task in `blockedBy` is currently `completed`. If satisfied, initial status is `ready`; otherwise `pending`. Cycles in `blockedBy` (or self-dependencies) are validated and rejected with HTTP `400`.
  - When any Task transitions to `completed`, the backend immediately queries `pending` Tasks referencing the completed Task in `blockedBy` and promotes newly satisfied Tasks to `ready` within the same workflow flow, emitting `task.ready` events.
  - A periodic background scheduler tick (using an injectable `Clock` interface) promotes `pending` Tasks whose `scheduledAt <= clock.now()` (provided all `blockedBy` dependencies are `completed`) to `ready`.
- **Standalone-Safe Atomic Claims:**
  - `claim_task` executes a single-document atomic MongoDB `findOneAndUpdate` matching `{ _id: taskId, status: 'ready' }` to set `status: 'in_progress'`, `assigneeId`, and `leaseExpiresAt = clock.now() + leaseDurationSeconds`.
  - `claim_next_task` queries candidate `ready` Tasks ordered by `(priority DESC, createdAt ASC)` whose `requiredCapabilities` is a subset of the Artisan's `capabilities` (`$not: { $elemMatch: { $nin: artisanCapabilities } }`), atomically claiming via `findOneAndUpdate` with retry if a concurrent Artisan wins the race on the top candidate.
- **Rolling Claim Leases:**
  - Posting a status update (`post_task_status`) or Artisan heartbeat on an `in_progress` Task resets `leaseExpiresAt` forward by `leaseDurationSeconds`.
  - Entering `awaiting_review` clears `leaseExpiresAt` so tasks awaiting human Foremen never expire.
  - Background sweep ticks query `{ status: 'in_progress', leaseExpiresAt: { $lte: clock.now() } }`, atomically transitioning expired tasks: incrementing `retryCount`, logging a `lease_expired` activity entry, clearing `assigneeId`/`leaseExpiresAt`, and moving to `ready` if `retryCount <= maxRetries` or `failed` if exceeded.

### HTTP, SSE, Webhook & Authentication Contracts

- **REST Endpoints (under `/api`):**
  - Projects: list, create, get, update, manage project Lifecycle Webhooks.
  - Artisans: list, upsert/auto-register (`POST /api/artisans/register`), heartbeat (`POST /api/artisans/:id/heartbeat`), update profile/sprite, rotate/revoke API key.
  - Tasks: create (`POST /api/tasks`), list with filters (`GET /api/tasks`), get detail + subtasks + activity log (`GET /api/tasks/:id`), patch metadata/scheduling (`PATCH /api/tasks/:id`), claim next (`POST /api/tasks/claim-next`), claim by ID (`POST /api/tasks/:id/claim`), post status (`POST /api/tasks/:id/status`), request review (`POST /api/tasks/:id/request-review`), resolve review (`POST /api/tasks/:id/resolve-review` — approve to `completed` or return to `in_progress`/`ready` with Foreman message), complete (`POST /api/tasks/:id/complete`), fail (`POST /api/tasks/:id/fail`), release (`POST /api/tasks/:id/release`), cancel (`POST /api/tasks/:id/cancel`), and re-queue (`POST /api/tasks/:id/requeue`).
- **Authentication Guard:**
  - When `KOBO_REQUIRE_AUTH=false` (default local mode), requests identify Artisans via `X-Kobo-Artisan-Handle` (or `Authorization: Bearer kobo_...` if supplied).
  - When `KOBO_REQUIRE_AUTH=true`, Artisan endpoints require a valid `Bearer kobo_...` key matching `artisans.apiKeyHash`, and Foreman admin mutations validate `KOBO_ADMIN_TOKEN`.
- **Workshop Event Stream (`GET /api/events`):**
  - NestJS `@Sse` stream emitting typed JSON envelopes (`eventId`, `type`, `projectId`, `timestamp`, `payload`) for `task.created`, `task.updated`, `task.ready`, `task.claimed`, `task.status_posted`, `task.awaiting_review`, `task.completed`, `task.failed`, `task.cancelled`, and `artisan.presence`, plus periodic keep-alive comments.
- **Outbound Lifecycle Webhooks (`@nestjs/axios`):**
  - Subscribed project webhooks receive `POST` deliveries containing the event envelope and an `X-Kobo-Signature` (`sha256=<hmac>`) header computed with the webhook secret, using bounded timeouts and retry backoff so slow external receivers never block task mutations.

### MCP Server Interface

- **Transports:** Default CLI mode runs `StdioServerTransport` (reading `KOBO_API_URL`, `KOBO_AGENT_NAME`, `KOBO_AGENT_CAPABILITIES`, and optional `KOBO_API_KEY`, auto-registering on startup and sending background heartbeats). HTTP mode (`--http` / `MCP_TRANSPORT=http`) runs `StreamableHTTPServerTransport` on `/mcp`, forwarding per-session Artisan headers/keys via `axios` to `/api`.
- **Tools:** `create_task`, `get_task`, `list_tasks`, `update_task`, `claim_next_task`, `claim_task`, `post_task_status`, `request_review`, `complete_task`, `fail_task`, `release_task`, and `upsert_artisan_profile`.
- **Resources:** `kobo://projects`, `kobo://tasks/ready`, `kobo://tasks/{taskId}`, and `kobo://artisans`.

### Frontend Dashboard & Three.js Workshop Stage Architecture

- **Pure Scene-Projection Seam:** A deterministic state-to-scene projection module translates current `Tasks`, `Artisans`, and recent `Workshop Event Stream` transitions into station occupancies (`Scroll Board`, `Workbenches`, `Review Counter`, `Completed Shelf`), target grid coordinates for each Artisan sprite, animation states (`idle`, `walking`, `crafting`, `waiting_review`, `celebrating`), lantern glow state, and active status speech bubbles (auto-fading after display duration).
- **Three.js Orthographic Renderer:** Consumes the projected scene state using crisp offscreen-canvas procedural pixel-art sprite sheets and tile textures (`NearestFilter`, zero external binary asset dependencies), warm point/ambient lantern lighting, subtle anvil/forge particle sparks on active Workbenches, and raycast/screen-space picking so clicking an Artisan or station opens its React detail drawer.
- **Workspace Modes:** Header switcher between **Split View** (Workshop Stage above/beside Kanban/Table), **Workshop Stage Focus**, **Kanban Board**, and **Table View**, accompanied by slide-over drawers for Task creation/editing, Dependency & Subtask inspection, Foreman Review sign-off/reply, Artisan management, and Project Webhook configuration.

### Containerization & Unified Packaging

- **Multi-Stage `Dockerfile`:**
  - `unified` (default target): Single Node runtime container where NestJS serves `/api`, statically serves the compiled Vite frontend bundle with SPA fallback, and runs/mounts or reverse-proxies the Streamable HTTP `/mcp` server (which still routes all domain calls to `http://127.0.0.1:<PORT>/api` via `axios`), exposing everything on a single container port (`3000`).
  - `api`, `web`, and `mcp` targets: Dedicated slim images for decoupled deployments and `docker run -i --rm` `stdio` MCP usage.
- **`docker-compose.yml`:** Orchestrates the `kobo` container alongside `mongo:7` with persistent named storage and healthchecks.

## Testing Decisions

### What Makes a Good Test

- **Test external behavior at high seams, never internal structure:** Tests assert observable state transitions, returned payloads, atomic concurrency guarantees, emitted SSE `Workshop Event Stream` events, and delivered webhook HTTP requests—never spying on internal NestJS classes, Mongoose query builders, or `axios` internals.
- **Replace only uncontrollable external edges:** Real MongoDB (using an isolated per-suite test database cleaned up on teardown), real Express HTTP/SSE routing, real `@modelcontextprotocol/sdk` protocol framing, and real `axios` serialization run unmodified in tests. Only wall-clock time (`Clock` adapter) and external webhook destinations (ephemeral local HTTP listener) are substituted.

### Agreed Testing Seams & Modules Under Test

1. **Workshop System Seam (MCP `Client` + Foreman HTTP/SSE → Live NestJS Express + Isolated Test MongoDB):**
   - Exercises the **Shared Domain Contracts**, **Workshop Backend**, and **MCP Server** modules together as one deep system.
   - Covers: default Project seeding; Task & Subtask creation; `blockedBy` cycle rejection; Readiness Scheduling promotion via `Clock` advancement (`scheduledAt`) and dependency completion (`blockedBy`); Artisan auto-registration, capability filtering, and optional API-key enforcement (`KOBO_REQUIRE_AUTH`); concurrent `claim_next_task` / `claim_task` race safety; rolling Claim Lease extension via `post_task_status` and automatic lease expiry recovery/failure via `Clock` advancement; `awaiting_review` pause & Foreman approve/reply flows; `kobo://` MCP resource reads; live SSE `Workshop Event Stream` assertions; and HMAC-signed `@nestjs/axios` `Lifecycle Webhook` delivery against a local HTTP sink.
2. **Dashboard & Workshop Stage Seam (User DOM Interactions + Scene-Projection Interface):**
   - Exercises the **Workshop Web Dashboard** and **Workshop Stage Projection** modules.
   - Covers: deterministic projection of `Tasks`, `Artisans`, and live SSE events onto the four workshop stations (`Scroll Board`, `Workbenches`, `Review Counter` lantern state, `Completed Shelf`), Artisan sprite target positions, animation states, and transient status speech bubbles (without brittle WebGL pixel-buffer snapshots); plus user-facing React workflows (creating Tasks, switching Split/Kanban/Table views, approving or replying to `awaiting_review` Tasks, and reflecting incoming `Workshop Event Stream` events in the UI) against a stubbed workshop client adapter.

### Prior Art

- Greenfield repository establishing these two testing seams as the baseline testing standard across the monorepo.

## Out of Scope

- **Hosting or executing LLM runtimes inside Kobo:** Kobo does not store LLM provider keys, run agent inference loops, or spawn external CLI coding agents; AI agents connect autonomously as external MCP clients.
- **Multi-user human OAuth / SSO / RBAC:** Human dashboard access uses local/open mode by default or a shared operator token when auth is enforced, rather than multi-tenant user accounts, roles, and SSO.
- **Bidirectional third-party issue tracker sync:** Syncing tasks two-way with GitHub Issues, Linear, or Jira is out of scope for v1 (external integrations consume one-way signed outbound Lifecycle Webhooks or call the REST/MCP interfaces).
- **Embedded MongoDB inside the application container:** The unified `kobo` Docker image connects to an external `MONGODB_URI` (or the companion `mongo` container in Docker Compose) rather than running `mongod` inside the Node container.
- **External 3D GLTF/sprite asset pipelines:** All workshop pixel-art tiles and Artisan sprite animations are generated procedurally on crisp pixel canvases rather than loading external binary game assets.

## Further Notes

- **Domain Glossary & ADR Alignment:** All terminology in this specification follows the project's Domain Glossary and Architectural Decision Records (`ADR 0001` through `ADR 0014`).
- **Credential Hygiene:** Development MongoDB credentials reside strictly in gitignored `.env` files (`MONGODB_URI`, `MONGODB_DB_NAME=kobo`, `MONGODB_AUTH_SOURCE=admin`) and must never be hardcoded into tracked source files, Dockerfiles, or documentation.
