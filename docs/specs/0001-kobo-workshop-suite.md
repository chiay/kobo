---
id: SPEC-0001
title: 'Kobo (工房) — Human & AI Artisan Task Workshop Suite'
status: implemented
labels:
  - implemented
created: 2026-11-29
updated: 2026-12-13
---

# Kobo (`工房`) — Human & AI Artisan Task Workshop Suite

## Problem Statement

Developers and operators orchestrating multiple AI coding agents alongside human contributors lack a unified, observable task workshop built natively around the Model Context Protocol (MCP). Today, coordinating work across autonomous AI agents and humans suffers from five recurring pain points:

1. **No shared agent-native Task Pool with Readiness Scheduling:** Humans and AI agents cannot easily drop tasks and decomposed subtasks into a single shared pool where priority, scheduled start times, and task-to-task dependencies automatically govern when work becomes eligible to pick up.
2. **Unsafe concurrency and silent agent stalls:** When multiple AI agents pull from a shared backlog, race conditions cause duplicate work, while crashed or disconnected agent sessions leave claimed tasks stuck indefinitely without automatic lease recovery.
3. **Friction at human-in-the-loop checkpoints:** Agents that need human clarification or sign-off lack a structured way to pause a task for human review, notify external channels, and resume cleanly once a human responds.
4. **Opaque multi-agent activity and flat placeholder visuals:** Watching raw logs, static tables, or untextured 3D geometric boxes with minimal 2-frame bobbing sprites makes it difficult for a human operator to build rich situational awareness of which Artisans are online, what trade each Artisan practices, what each Artisan is crafting right now, which items are awaiting review, and how work flows through the workshop in real time.
5. **No dedicated close-up animation & choreography space:** Operators who want to appreciate detailed _Stardew Valley_-grade pixel craftsmanship, inspect individual Artisan sprites and expressions up close, or rehearse and showcase workshop animations on demand (even when no external AI agents are actively claiming tasks) have no full-room animated space or rehearsal controls.

## Solution

**Kobo (`工房`)** is a self-hosted workshop application suite consisting of three coordinated applications—a **Frontend Workshop Dashboard & Atelier**, a **Backend REST & SSE Server**, and an **MCP Server**—shippable together as a unified Docker image or independently per tier:

- **Shared Task Pool & Readiness Scheduling:** Both human Foremen (via the web dashboard) and AI Artisans (via MCP) can create, inspect, modify, decompose, and list Tasks inside Projects (with a zero-configuration `default` project). Kobo automatically promotes `pending` tasks to `ready` once their `scheduledAt` timestamp and `blockedBy` task dependencies are satisfied.
- **Atomic Claims & Self-Healing Claim Leases:** External AI Artisans connect over MCP (`stdio` or `Streamable HTTP`) to atomically claim `ready` tasks matching their capabilities. Each claim grants a rolling Claim Lease automatically renewed whenever the Artisan posts status updates or heartbeats; if an Artisan crashes or disconnects, Kobo revokes the expired lease and returns the task to `ready` (up to `maxRetries`, then `failed`).
- **Human-in-the-Loop Review Counter:** Tasks that require human sign-off or encounter ambiguity transition to `awaiting_review`, pausing lease expiration, lighting up the workshop's **Review Counter (`検品台`)**, and optionally firing signed outbound Lifecycle Webhooks until a Foreman approves completion or replies to resume `in_progress` work.
- **Unified 2D Pixel-Grid Japanese Workshop (`Workshop Stage` + Dedicated `Atelier`) & Hierarchical `Tasks Page`:** Real-time Server-Sent Events (**Workshop Event Stream**) drive a single _Stardew Valley_-inspired **2D 3/4 top-down oblique pixel-grid engine** (`16×16` world tiles, `16×32` tall layered Artisans, `32×32`–`48×48` stations, `48×48` animated close-up portraits, Y-depth sorting, and 4-tone hue-shifted pixel shading ramps). The Workshop-first Home (`/`) embeds the compact **Workshop Stage** alongside the active/unarchived task list (`Split | Stage`) with reactive **Completed Shelf** clearing (`SPEC-0003` / `ADR 0017`), the dedicated `/tasks` **Tasks Page** owns **Tree** (default), **Kanban**, **Table**, and dependency **DAG** views (ADR 0022, with Task Blueprints and Recurring Schedules) alongside **Active | Archived | All** archive tabs, and the dedicated full-room **Atelier (`大工房`)** page at `/atelier` showcases four specialized **Craft Alcoves**, a cozy **Tea Hearth (`囲炉裏`)** idle zone, task-count-reactive scroll and shelf props, shoji window lighting/weather ambiance, full multi-step errand choreography with overhead pixel speech/emote bubbles, interactive **Director Mode** rehearsal controls, and a **Sprite Loupe**—all sharing live workshop state and 4-locale internationalization (`en`, `ja`, `zh-CN`, `zh-TW`).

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

### Artisan Identity, Capabilities, Appearance & Authentication

18. As an Artisan connecting in local open mode, I want Kobo's MCP module to automatically register or update my Artisan profile (name, handle, capability tags, Craft Archetype, and `idle` presence) on startup, so that local IDE and CLI agents join the workshop with zero manual provisioning.
19. As a Foreman, I want to view all registered Artisans on the dashboard along with their live presence (`idle`, `working`, `offline`), capability tags, active Task, last-seen timestamp, and animated `48×48` pixel portrait, so that I can recognize who is active on the workshop floor at a glance.
20. As a Foreman, I want to create or customize an Artisan profile on the dashboard with a **Craft Archetype**, custom `primaryColor` and `accentColor`, and optional _Stardew Valley_-style layered traits (`skinTone`, `hairStyle`, `hairColor`, `accessory`) accompanied by a live `48×48` pixel portrait preview—while any omitted traits are deterministically seeded from `@handle`—so that every Artisan looks like a distinct individual without breaking minimal MCP registrations.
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
33. As a Foreman, I want `awaiting_review` Tasks to be visually highlighted on both the 2D pixel-art **Review Counter (`検品台`)** (with a pulsing glowing paper lantern and overhead emote) and the Kanban/Table workspace, so that blocked agents get prompt human attention.
34. As a Foreman, I want to approve an `awaiting_review` Task from the dashboard or Atelier to transition it to `completed` (unblocking dependents), so that verified agent work lands cleanly.
35. As a Foreman, I want to reply to an `awaiting_review` Task with clarification feedback and return it to `in_progress` (or `ready` if unassigned), so that the Artisan can incorporate my answer and finish the task.
36. As an Artisan, I want to mark an `in_progress` Task as `failed` via MCP with structured error details, so that unrecoverable blockers are surfaced transparently to the Foreman.
37. As a Foreman, I want to cancel any non-completed Task (`cancelled`) or re-queue a `failed` or `cancelled` Task back to `ready` from the dashboard, so that I have full operational recovery control over the pool.

### Live Workshop Event Stream & Outbound Webhooks

38. As a Foreman viewing the dashboard or Atelier, I want all Task creations, readiness promotions, claims, status posts, review requests, completions, failures, and Artisan presence changes to stream live via Server-Sent Events (**Workshop Event Stream**) without refreshing the page, so that the UI and pixel-art workshop stay continuously synchronized.
39. As a Foreman, I want the frontend SSE client to automatically reconnect with capped exponential backoff (recovering even from proxy/HTTP `EventSource.CLOSED` failures and silent half-open connections via heartbeat watchdogs and browser `online`/`visibilitychange` fast-retry), offer a manual click-to-reconnect trigger, retry failed initial workspace boots, and reconcile state (including any open Task Inspector modal) without requiring a page refresh.
40. As a Foreman, I want to configure optional outbound **Lifecycle Webhooks** on a Project (target URL, shared HMAC secret, and subscribed event types such as `task.awaiting_review`, `task.completed`, and `task.failed`), so that external chat rooms or automation pipelines receive signed HTTP notifications via the backend's HTTP client.

### Frontend Dashboard, 2D Pixel-Art Workshop Stage & Dedicated Atelier

41. As a Foreman, I want both the compact dashboard **Workshop Stage** and the dedicated **Atelier (`大工房`)** to render on a single unified 2D 3/4 top-down oblique pixel grid (`16×16` world tiles, `16×32` tall layered Artisan sprites, `32×32`–`48×48` craft stations, crisp integer/nearest-neighbor scaling, and Y-depth sorting so Artisans walk cleanly behind and in front of furniture), so that Kobo delivers cohesive _Stardew Valley_-grade pixel art with zero 3D box edges or rotated-pixel "mixels".
42. As a Foreman, I want every Artisan's custom `primaryColor` and `accentColor` to expand automatically into 4-tone hue-shifted pixel-art shading ramps (warm highlight, midtone, cool shadow, deep outline), so that robes, aprons, headgear, and accessories display rich cloth folds and depth instead of flat fills.
43. As a Foreman, I want two Artisans sharing the same **Craft Archetype** (e.g., two `scribe` agents auto-registered via MCP) to render with distinct `@handle`-seeded hair, skin tone, and accessories unless explicitly customized, so that every agent in the room is immediately distinguishable.
44. As a Foreman, I want Artisans to animate with 4-directional walk cycles (`up`, `down`, `left`, `right`) following obstacle-aware grid waypoints around tables, benches, and counters, so that movement feels natural and grounded rather than sliding diagonally through furniture.
45. As a Foreman, I want the **Workbenches (`作業台`)** area to house four trade-specific **Craft Alcoves**—a Blacksmith's stone forge & anvil with glowing embers and flying sparks, a Scribe's scriptorium desk with unrolled washi and sumi-ink brush strokes, a Carpenter's timber bench with saw/plane and curling wood shavings, and an Alchemist's bubbling alembic retort & brazier with rising colored vapor—so that each **Craft Archetype** performs unmistakable, multi-frame trade animations while crafting.
46. As a Foreman, I want Artisans to perform physical lifecycle errands as Task states transition—walking to the **Scroll Board (`依頼板`)** to pluck a scroll when claiming a Task, carrying materials to their **Craft Alcove**, and carrying finished artifacts to the **Review Counter (`検品台`)** (lighting the paper lantern and displaying a `?`/`...` pixel emote) or the **Completed Shelf (`完成棚`)** (playing a joy jump with star/music-note celebration)—so that the entire task lifecycle tells a readable visual story.
47. As a Foreman, I want an Artisan whose Task transitions to `failed` to display a brief flustered / smoke-puff failure emote before returning to rest, so that failures are immediately noticeable in the workshop rather than silently snapping to idle.
48. As a Foreman, I want unassigned `idle` Artisans to gather at a cozy **Tea Hearth (`囲炉裏`)** break zone—blinking, warming their hands, sipping tea, or reading scrolls—rather than lining up mechanically beside the Scroll Board, so that the workshop feels warm and lived-in between Tasks.
49. As a Foreman, I want live `task.status_posted` updates and lifecycle reactions to appear as crisp overhead pixel speech and emote bubbles directly above Artisans inside the canvas (in addition to accessible overlay summaries), so that I can follow progress directly on the workshop floor.
50. As a Foreman, I want clicking on an Artisan sprite or station inside either the **Workshop Stage** or the **Atelier** to open its interactive inspection controls (the shared Task inspection/review modal or an Atelier character/station card with an animated `48×48` pixel portrait), so that spatial observation connects directly to actionable task controls.
51. As a Foreman, I want to toggle between **Split** and **Stage** on Home (`/`) while accessing **Tree**, **Kanban**, **Table**, and **DAG** views plus **Task Archive** scopes on `/tasks`, so that I can balance ambient spatial monitoring with deep task management.
52. As a Foreman, I want a dedicated full-room **Atelier (`大工房`)** page served at the `/atelier` URL route—accessible via prominent navigation controls in the workspace header and on the **Workshop Stage**, with a clean return link back to `/`—sharing the same live SSE connection, active Project selection, and Task inspection modal, so that switching between operational tables and the immersive animated workshop never drops live state.
53. As a Foreman viewing the **Atelier (`大工房`)**, I want the room environment to react dynamically to workshop activity and atmosphere—with pinned scroll density on the **Scroll Board** scaling with `pending`/`ready` Tasks, stacked crafted artifacts on the **Completed Shelf** scaling with `completed` Tasks, and back-wall shoji windows casting Morning, Golden Dusk, Warm Night Lantern, or Gentle Rain light shafts and ambient particles—so that the Atelier feels alive with graphic detail.
54. As a Foreman in the **Atelier (`大工房`)**, I want to zoom crisply across pixel scales, drag-pan across the full room, and toggle camera follow-lock on a selected Artisan, so that I can inspect crafting details up close or track a busy Artisan across stations.
55. As a Foreman in the **Atelier (`大工房`)**, I want to toggle **Director Mode** to spawn a demo cast (covering all four **Craft Archetypes**) or select any Artisan and trigger one-click choreography beats (`Claim Scroll`, `Craft`, `Speech`, `Review`, `Complete`, `Fail`, `Rest at Tea Hearth`) plus lighting/weather presets without mutating any real Tasks or Artisans on the backend, so that I can showcase, test, and enjoy every pixel-art animation on demand.
56. As a Foreman in **Director Mode**, I want animation playback controls (`0.25×` slow-motion, `1×`, `2×` speed, pause, and single-frame `◀`/`▶` stepping) paired with a toggleable **Sprite Loupe** displaying the selected Artisan's `16×32` animation frame strip and `48×48` portrait expressions pixel-by-pixel, so that I can examine fine pixel-art craftsmanship frame by frame.
57. As a Foreman working in English, Japanese, Simplified Chinese, or Traditional Chinese, I want all Dashboard, Workshop Stage, Atelier, Director Mode, Sprite Loupe, and Artisan customization controls to switch cleanly across `en`, `ja`, `zh-CN`, and `zh-TW` (defaulting to English), so that the workshop is accessible across languages.

### MCP Transports & Container Deployment

58. As an AI agent developer, I want to run Kobo's MCP Server over `stdio` by default for local IDE/CLI MCP clients and over `Streamable HTTP` when passed an HTTP transport flag, so that both local desktop agents and remote networked agents use the exact same MCP toolset.
59. As an operator, I want to build and run the entire Kobo suite from a single unified Docker image (serving the production Frontend Dashboard & `/atelier` SPA routes, Backend REST/SSE endpoints, and Streamable HTTP MCP endpoint behind one container port connected to an external `MONGODB_URI`), so that self-hosting Kobo requires a single `docker run` command.
60. As an operator, I want dedicated multi-stage Docker build targets for the API server, Web dashboard, and standalone MCP server (including `docker run -i` support for `stdio` MCP clients) plus a Compose configuration pairing Kobo with MongoDB, so that I can either spin up a full local stack in one command or deploy each tier independently.

## Implementation Decisions

### Monorepo & Module Architecture

- **Workspace Layout:** Kobo is organized as a `pnpm` workspaces monorepo containing four modules:
  1. **Shared Domain Contracts Module:** Houses canonical domain types, the 7-state Task lifecycle rules, transition validators, SSE event payload envelopes, webhook event types, layered `SpriteConfig` appearance traits, and Zod validation schemas shared across every tier.
  2. **Workshop Backend Module (NestJS on Express):** Owns persistence (Mongoose/MongoDB), Readiness Scheduling, atomic Claim & Claim Lease management, Artisan registry & authentication, the SSE Workshop Event Stream, outbound Lifecycle Webhooks (`@nestjs/axios`), and optional static SPA serving with client-side route fallback (`/` and `/atelier`) in unified production/container mode.
  3. **MCP Server Module (`@modelcontextprotocol/server` + `@modelcontextprotocol/node` v2 + `axios`):** A stateless/thin protocol adapter over `stdio` (`serveStdio`) and `Streamable HTTP` (`createMcpHandler` + `toNodeHandler`), serving MCP protocol 2026-07-28 and 2025-era clients dual-era from one factory (ADR 0023) that translates MCP tool calls and `kobo://` resource reads into HTTP requests to the Workshop Backend via `axios`. It never accesses MongoDB directly, guaranteeing that all state invariants, atomic claims, SSE broadcasts, and webhooks remain localized inside one deep backend module.
  4. **Workshop Web Dashboard & Atelier Module (Vite + React + TypeScript + Tailwind CSS + Canvas2D Pixel-Grid Engine + `i18next` + `axios`):** Supersedes Three.js 3D mesh rendering (`ADR 0015`) with a unified 2D 3/4 top-down oblique pixel-art compositor powering both the compact dashboard **Workshop Stage** and the dedicated `/atelier` **Atelier (`大工房`)** page, alongside the Kanban Board, Table View, Task/Review inspection modal, and Artisan/Webhook management panels.

### Domain Model & MongoDB Schema Design

- **Database Connection:** Configured via `MONGODB_URI`, `MONGODB_DB_NAME` (default `kobo`), and `MONGODB_AUTH_SOURCE` (default `admin` when credentials are provided without an explicit auth database), enabling clean connections to both root-authenticated MongoDB servers and MongoDB Atlas URIs.
- **Collections & Indexes:**
  - `projects`: `slug` (unique, with `default` seeded idempotently on boot), `name`, `description`, embedded `webhooks` configuration (`id`, `url`, `secret`, `events`, `enabled`), timestamps.
  - `artisans`: `handle` (unique slug), `name`, `capabilities` (string array), `spriteConfig` (`archetype`, `primaryColor`, `accentColor`, plus backward-compatible optional layered traits: `skinTone`, `hairStyle`, `hairColor`, and `accessory`), `presenceStatus` (`idle`, `working`, `offline`), `currentTaskId`, `apiKeyHash` (optional SHA-256/scrypt digest of `kobo_...` token), `lastSeenAt`, timestamps.
  - `tasks`: `projectId` (indexed), `parentTaskId` (optional indexed reference for Subtask trees), `title`, `description`, `status` (`pending` | `ready` | `in_progress` | `awaiting_review` | `completed` | `failed` | `cancelled`), `priority` (numeric rank: `0` low, `1` medium, `2` high, `3` urgent), `tags`, `requiredCapabilities`, `blockedBy` (array of Task IDs), `scheduledAt` (optional timestamp), `requireReview` (boolean), `assigneeId` (Artisan ID or human handle), `leaseDurationSeconds` (default 900), `leaseExpiresAt` (indexed with `status`), `retryCount`, `maxRetries` (default 3), `result` (`summary`, `artifacts`, `metadata`), `failureReason`, timestamps. Compound indexes cover `(projectId, status, priority, createdAt)` and `(status, leaseExpiresAt)` and `(status, scheduledAt)`.
  - `playbooks`, `task_blueprints`, `recurring_schedules`, `task_handoffs`: global-or-Project prompt templates and dependency-linked Task templates (unique `{projectId, slug}`), Foreman-owned cron schedules (index `{enabled, nextRunAt}`), and structured upstream→downstream Handoffs (ADR 0021/0022).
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
  - Health: exact `GET /api/health` only (unauthenticated liveness, `{status:'ok'}`; `health` slug reserved for Projects/Playbooks).
  - Projects: list, create, get, update, manage project Lifecycle Webhooks, telemetry (`GET /api/projects/:id/telemetry`, `telemetry:read`), Review Queue (`GET /api/projects/:id/reviews/pending`), Project Timeline (`GET /api/projects/:id/timeline`, window/cursor paging), and dependency graph (`GET /api/projects/:id/graph`, `tasks:read`, ADR 0022).
  - Playbooks: `GET/POST /api/playbooks`, `GET/PATCH/DELETE /api/playbooks/:idOrSlug` (reads `prompts:read`, writes Foreman-only, ADR 0021).
  - Task Blueprints: `GET/POST /api/blueprints`, `GET/PATCH/DELETE /api/blueprints/:idOrSlug`, `POST /api/blueprints/:idOrSlug/instantiate` (`tasks:read` + `tasks:create`, both-Project access, ADR 0022).
  - Recurring Schedules (all Foreman-only, including reads): `GET/POST /api/projects/:id/schedules`, `PATCH/DELETE /api/schedules/:id`, `POST /api/schedules/:id/trigger` (ADR 0022).
  - Artisans: list, upsert/auto-register (`POST /api/artisans`, `POST /api/artisans/register`), heartbeat (`POST /api/artisans/:id/heartbeat`), update profile/sprite traits, rotate/revoke API key.
  - Tasks: create (`POST /api/tasks`), list with filters including `archived` (`GET /api/tasks`, defaulting to `'active'`), get detail + subtasks + activity log (`GET /api/tasks/:id`), patch metadata/scheduling (`PATCH /api/tasks/:id`), claim next (`POST /api/tasks/claim-next`), claim by ID (`POST /api/tasks/:id/claim`), assign (`POST /api/tasks/:id/assign`), post status (`POST /api/tasks/:id/status`), request review (`POST /api/tasks/:id/request-review`), resolve review (`POST /api/tasks/:id/resolve-review` — approve to `completed` or return to `in_progress`/`ready` with Foreman message), complete (`POST /api/tasks/:id/complete`, optional inline `handoff`), Task Handoffs (`POST/GET /api/tasks/:id/handoffs`), review feedback (`GET /api/tasks/:id/review-feedback`), fail (`POST /api/tasks/:id/fail`), release (`POST /api/tasks/:id/release`), cancel (`POST /api/tasks/:id/cancel`), re-queue (`POST /api/tasks/:id/requeue`), and `@ForemanOnly()` archive lifecycle (`POST /api/tasks/:id/archive`, `POST /api/tasks/:id/unarchive`, `POST /api/tasks/archive-completed`).
- **Authentication Guard & CORS:**
  - When `KOBO_REQUIRE_AUTH=false` (default local mode), requests identify Artisans via `X-Kobo-Artisan-Handle` (or `Authorization: Bearer kobo_...` if supplied).
  - When `KOBO_REQUIRE_AUTH=true`, Artisan endpoints require a valid `Bearer kobo_...` key matching `artisans.apiKeyHash`, and Foreman admin mutations validate `KOBO_ADMIN_TOKEN`.
  - CORS origin checks (`KOBO_CORS_ORIGINS`, defaulting to loopback origins) govern cross-origin browser access.
- **Workshop Event Stream (`GET /api/events`, `POST /api/events/ticket` & Resilient Client):** `?projectId=` accepts a Project slug or id; the dashboard (header Access control, sessionStorage only) exchanges its admin credential for a short-lived single-use SSE ticket per reconnect so no credential appears in the EventSource URL. A viewer token is full-read GET with no live stream. Scoped RBAC (ADR 0021): claim/write-only Artisans may read ready/self-assigned/created single Tasks for MCP prompts; lists require `tasks:read`; `allowedProjectIds: []` still allows global Playbooks/presence.
  - NestJS `@Sse` stream emitting typed JSON envelopes (`eventId`, `type`, `projectId`, `timestamp`, `payload`) for `task.created`, `task.updated`, `task.ready`, `task.claimed`, `task.status_posted`, `task.awaiting_review`, `task.completed`, `task.failed`, `task.cancelled`, `task.archived`, `task.unarchived`, `task.unroutable`, `task.budget_exceeded`, `task.changes_requested`, `task.auto_approved`, `task.handoff_created`, `schedule.triggered`, and `artisan.presence`, plus named `event: ping` keep-alive frames every 15s.
  - The frontend transport (`AxiosSseWorkshopTransport.subscribeEvents`) owns reconnection rather than relying solely on native `EventSource`: on `onerror` (including `EventSource.CLOSED` HTTP 4xx/5xx responses) it closes the source and retries with capped exponential backoff + jitter (`1s` initial, `30s` cap, `±20%` jitter, reset on `onopen`), monitors `ping` frames and domain messages with a `40s` inactivity watchdog to recover silent half-open connections, short-circuits cooldowns immediately on `window` `'online'`, `document` `'visibilitychange'` (`visible`), or clicking the `Reconnecting` status button, while `WorkshopProvider` retries failed initial boots with backoff and resyncs open `TaskInspectorModal` state on reconnect.
- **Outbound Lifecycle Webhooks (`@nestjs/axios`):**
  - Subscribed project webhooks receive `POST` deliveries containing the event envelope and an `X-Kobo-Signature` (`sha256=<hmac>`) header computed with the webhook secret, using bounded timeouts and retry backoff so slow external receivers never block task mutations.

### MCP Server Interface

- **Transports:** Default CLI mode runs `serveStdio(factory)` — dual-era, opening exchange pins the era — (reading `KOBO_API_URL`, `KOBO_AGENT_NAME`, `KOBO_AGENT_HANDLE`, `KOBO_AGENT_CAPABILITIES`, `KOBO_PROJECT_ID`, `KOBO_ADMIN_TOKEN`, and optional `KOBO_API_KEY`, auto-registering on startup with automatic recovery if the API starts later and sending 25s background heartbeats with bounded retries on transient `GET` and heartbeat `POST` network failures). Calling `upsert_artisan_profile` dynamically rebinds the session handle, `X-Kobo-Artisan-Handle` header, and stdio heartbeat target. HTTP mode (`--http` / `MCP_TRANSPORT=http` on `MCP_HTTP_PORT`, default `3001`, loopback bind via `MCP_HTTP_HOST`, or mounted on `/mcp` in unified hosting) runs the dual-era `createMcpHandler` (legacy stateless fallback; GET/DELETE session operations → 405) on `/mcp` with `Origin` validation (`KOBO_CORS_ORIGINS` / default loopback allowlist), a `4mb` JSON payload limit, and exactly one per-request credential forwarded via `axios` (no silent server-credential inheritance; Artisan key wins over admin header).
- **21 Tools (`registerTool` + `ToolAnnotations`):** `create_project`, `create_task` (with optional `actorId`), `get_task` (returning compact `SubtaskSummary` records with opt-in `includeSubtaskDescriptions`), `list_tasks` (with `archived` filter defaulting to `'active'`, `summaryOnly`, `limit`, and `offset` projections), `update_task` (with optional `actorId` and `state_change` activity logging on `ready ↔ pending` transitions), `claim_next_task`, `claim_task`, `assign_task`, `post_task_status` (returning `{ task, activity }`), `request_review`, `resolve_review`, `complete_task` (returning `unblockedTasks` alongside `resolve_review` approval), `fail_task`, `release_task`, `cancel_task`, `requeue_task`, `get_review_feedback`, `create_task_handoff`, `instantiate_blueprint` (`tasks:read` + `tasks:create`, not idempotent), `upsert_artisan_profile` (supporting optional layered `spriteConfig` appearance fields), and `heartbeat_artisan`. Archive, unarchive, and `Clear Shelf` remain `@ForemanOnly()` REST operations and are omitted from MCP tools.
- **Prompts:** `kobo_execute_task`, `kobo_address_review_feedback`, `kobo_prepare_handoff` use tiered framing (system/security > Foreman Playbook instructions > Task work order with `createdBy` > Handoff/review context data), with bounded relevant Playbook selection via tag/slug narrowing (baseline `always`/`default`/`all`).
- **12 Resources:** `kobo://projects`, `kobo://tasks/ready`, `kobo://projects/{projectId}/tasks/ready`, `kobo://projects/{projectId}/tasks`, `kobo://tasks/{taskId}` (incl. Handoffs), `kobo://artisans`, `kobo://projects/{projectId}/telemetry`, `kobo://projects/{projectId}/reviews/pending`, `kobo://playbooks`, `kobo://blueprints`, `kobo://projects/{projectId}/graph`, and `kobo://meta` (exposing server version and `KOBO_SCHEMA_VERSION`), with project-slug `list` callbacks on project resource templates.

### Frontend Dashboard, Unified 2D Pixel-Art Engine & Atelier Architecture

- **Unified 2D 3/4 Top-Down Oblique Pixel-Grid Compositor (`ADR 0015`):**
  - Replaces Three.js 3D box meshes across the entire frontend with a shared HTML5 Canvas2D layered tilemap & Y-depth-sorted sprite renderer (`imageSmoothingEnabled = false`) locked to a single integer pixel grid: `16×16` world tiles, `32×32`–`48×48` multi-tile hand-shaded stations and props, `16×32` tall layered Artisan sprites, and `48×48` close-up animated pixel portraits.
  - Renders layered architectural floors (cedar planks, tatami borders, stone hearth surround), timber walls with shoji lattice windows, dynamic Y-sorted furniture & Artisan sprites, crisp overhead pixel speech/emote bubbles, ambient particle systems (forge embers/sparks, wood shavings, alchemical vapor, drifting dust motes, hearth warmth, rain streaks), and 2D additive/multiply lighting passes (pulsing Review Counter lantern, glowing forge coals, shoji sunlight/dusk/night shafts).
  - Supports screen-to-world hit-testing for Artisans and stations, crisp pixel zoom, drag-to-pan, and optional camera follow-lock on a selected Artisan.
- **Palette-Indexed Paper-Doll Atlases & 4-Tone Shading Compiler (`ADR 0016`):**
  - Environment tiles, Craft Alcoves, stations, `16×32` directional/crafting/carrying/idle character layers, and `48×48` portraits are authored as deterministic palette-indexed templates compiled once into cached offscreen Canvas atlases (zero external `.png` files, zero network race conditions, zero "mixels").
  - Custom hex colors (`primaryColor`, `accentColor`, `hairColor`, `skinTone`) automatically synthesize hue-shifted 4-tone pixel-art shading ramps (warm highlight, midtone, cool shadow, deep outline).
  - A deterministic `@handle` trait resolver fills any omitted optional `SpriteConfig` layer (`skinTone`, `hairStyle`, `hairColor`, `accessory`), ensuring visual individuality for auto-registered MCP Artisans while honoring explicit overrides from the Artisan modal or Atelier.
- **Deterministic Choreography, Grid Pathfinding & Scene Projection:**
  - A pure scene-projection and choreography module translates live `Tasks`, `Artisans`, and recent `Workshop Event Stream` transitions into:
    - Station states and task-count-reactive prop counts (**Scroll Board** pinned scrolls, **Completed Shelf** stacked artifacts, **Review Counter** lantern state);
    - Trade-specific **Craft Alcove** assignments within **Workbenches** (`forge`, `scriptorium`, `carpentry`, `alchemy`) and **Tea Hearth (`囲炉裏`)** resting spots for unassigned `idle` Artisans;
    - Obstacle-aware 4-direction grid waypoint paths and multi-stage lifecycle errands (`pluck_scroll` at Scroll Board → `carry_to_alcove` → archetype `crafting` → `carry_to_review` / `carry_to_shelf`, plus `celebrating`, `failed_flustered` reaction on `task.failed`, and `resting` micro-animations);
    - Timed overhead status speech bubbles and pixel emote icons (`?`, `...`, `!`, `★`, `♪`, sweat/smoke puff).
- **Dual Spatial Views, Client-Side Routing & Internationalization:**
  - The root `/` route serves the Workshop-first Home (`Split | Stage`, with `Workshop Stage` rendered by the upgraded 2D pixel engine and reactive `Completed Shelf` clearing), `/tasks` serves the dedicated hierarchical `Tasks Page` (`Tree | Kanban | Table | DAG` + `Active | Archived | All`, plus Blueprints/Schedules modals; dialogs stay in-viewport with pinned titles and scrolling bodies), and prominent navigation buttons in the header and on `Workshop Stage` connect `/`, `/tasks`, and `/atelier`.
  - The `/atelier` route renders the full-room **Atelier (`大工房`)** layout with expanded room architecture, shoji ambiance selector (`Auto`, `Morning`, `Dusk`, `Night`, `Rain`), Artisan/Station HUD inspector card with animated `48×48` portrait, and a clean return link to `/`.
  - All routes mount inside the single shared live Workshop context provider (retaining the active SSE stream, Project selection, and Task inspection/review modal across transitions) and use the existing backend SPA static fallback for direct `/tasks` and `/atelier` page loads.
  - All Dashboard, Workshop Stage, Atelier, Director Mode, Sprite Loupe, and Artisan customization strings ship with full 4-locale `i18next` translations (`en`, `ja`, `zh-CN`, `zh-TW`), defaulting to `en`.
- **Non-Mutating Director Mode & Sprite Loupe:**
  - Toggling **Director Mode** inside `/atelier` activates a purely client-side rehearsal overlay decoupled from backend mutations: Foremen can spawn a 4-archetype demo cast or override any Artisan's choreography beat (`Claim Scroll`, `Craft`, `Speech`, `Review`, `Complete`, `Fail`, `Rest at Tea Hearth`), switch ambiance presets, adjust simulation speed (`0.25×`, `1×`, `2×`), pause and single-frame step (`◀`/`▶`), and open the **Sprite Loupe** inspecting the selected Artisan's `16×32` animation frame strip and `48×48` portrait expressions. Exiting Director Mode restores live SSE-driven choreography immediately.

### Containerization & Unified Packaging

- **Multi-Stage Container Build:**
  - `unified` (default target): Single Node runtime container where NestJS serves `/api`, statically serves the compiled Vite frontend bundle with SPA fallback (supporting `/`, `/tasks`, and `/atelier`), and runs/mounts the Streamable HTTP `/mcp` server (which still routes all domain calls to `http://127.0.0.1:<PORT>/api` via `axios`), exposing everything on a single container port (`3000`).
  - `api`, `web`, and `mcp` targets: Dedicated slim images for decoupled deployments and `docker run -i --rm` `stdio` MCP usage.
- **Compose Orchestration:** Pairs the `kobo` container with `mongo:7`, persistent named storage, and healthchecks.

## Testing Decisions

### What Makes a Good Test

- **Test external behavior at high seams, never internal structure:** Tests assert observable state transitions, returned payloads, atomic concurrency guarantees, emitted SSE `Workshop Event Stream` events, delivered webhook HTTP requests, user-facing DOM interactions, and deterministic choreography projections—never spying on internal NestJS classes, Mongoose query builders, `axios` internals, or brittle Canvas pixel-buffer snapshots.
- **Replace only uncontrollable external edges:** Real MongoDB (using an isolated per-suite test database cleaned up on teardown), real Express HTTP/SSE routing, real `@modelcontextprotocol/client`/`server` v2 protocol framing (both eras), and real `axios` serialization run unmodified in system tests. Only wall-clock time (`Clock` adapter) and external webhook destinations (ephemeral local HTTP listener) are substituted at the system seam, while the frontend seam substitutes only the workshop HTTP/SSE transport adapter.

### Agreed Testing Seams & Modules Under Test

1. **Workshop System Seam (MCP `Client` + Foreman HTTP/SSE → Live NestJS Express + Isolated Test MongoDB):**
   - Exercises the **Shared Domain Contracts**, **Workshop Backend**, and **MCP Server** modules together as one deep system.
   - Covers: default Project seeding; Task & Subtask creation; `blockedBy` cycle rejection; Readiness Scheduling promotion via `Clock` advancement (`scheduledAt`) and dependency completion (`blockedBy`); Artisan auto-registration, capability filtering, backward-compatible persistence & round-tripping of both minimal and full layered `spriteConfig` traits (`skinTone`, `hairStyle`, `hairColor`, `accessory`), and optional API-key enforcement (`KOBO_REQUIRE_AUTH`); concurrent `claim_next_task` / `claim_task` race safety; rolling Claim Lease extension via `post_task_status` and automatic lease expiry recovery/failure via `Clock` advancement; `awaiting_review` pause & Foreman approve/reply flows; `kobo://` MCP resource reads; live SSE `Workshop Event Stream` assertions; and HMAC-signed `@nestjs/axios` `Lifecycle Webhook` delivery against a local HTTP sink.
2. **Dashboard, Workshop Stage, Tasks Page & Atelier Seam (User DOM Interactions across `/`, `/tasks`, & `/atelier` + Deterministic Choreography/Trait Projection + Frontend SSE Reconnect Seam):**
   - Exercises the **Workshop Web Dashboard, Tasks Page & Atelier**, **Scene & Choreography Projection**, **Axios/SSE Transport**, and **Shared Domain Contracts** modules through the top-level React `<App />` against a fake workshop transport adapter (and a controllable `EventSource` mock for `AxiosSseWorkshopTransport` reconnect tests).
   - Covers:
     - Existing operational workflows on `/` (`Split | Stage`) and `/tasks` (`Tree | Kanban | Table | DAG`, `Active | Archived | All`, creating/filtering/editing Tasks, Subtasks, canceling/re-queuing, approving `awaiting_review` items, SSE live updates and deduplication, Artisan registration & key rotation, and 4-locale `en`/`zh-CN`/`zh-TW`/`ja` switching);
     - Layered Artisan trait customization & live portrait preview in the Artisan modal, plus deterministic `@handle` trait seeding when optional traits are omitted;
     - Client-side navigation across `/`, `/tasks`, and `/atelier` preserving active Project, live SSE state, and shared Task inspection/review modals;
     - Resilient frontend SSE reconnection and boot recovery (`EventSource.CLOSED` capped exponential backoff & backoff reset on open, open `TaskInspectorModal` resync, `ping` heartbeat + inactivity watchdog, `online`/`visibilitychange`/button fast-retry, and initial boot failure backoff recovery);
     - **Director Mode** rehearsal workflows on `/atelier` (spawning demo Artisans, triggering lifecycle beats, switching ambiance presets, toggling `0.25×`/`1×`/`2×` speed, pause/single-frame stepping, and **Sprite Loupe** visibility) while asserting zero unintended backend transport mutations;
     - Deterministic projection assertions for obstacle-aware 4-direction grid waypoint paths, **Craft Alcove** assignments per Craft Archetype, **Tea Hearth (`囲炉裏`)** idle placement, physical scroll-pickup / artifact-carry / `task.failed` flustered reaction transitions, Review Counter lantern glow, task-count-reactive scroll and completed-artifact counts, and timed overhead speech/emote bubbles—without brittle Canvas pixel-buffer snapshots.

### Prior Art

- Kobo already establishes these exact two high-level seam suites (the live MongoDB/Express/MCP system seam and the React `<App />` + scene-projection frontend seam); this specification extends those two existing seams directly rather than introducing lower-level unit-test seams.

## Out of Scope

- **Hosting or executing LLM runtimes inside Kobo:** Kobo does not store LLM provider keys, run agent inference loops, or spawn external CLI coding agents; AI agents connect autonomously as external MCP clients.
- **Multi-user human OAuth / SSO:** Human dashboard access uses local/open mode by default or a shared operator/viewer token when auth is enforced, rather than multi-tenant user accounts and SSO. (Scoped Artisan RBAC — per-Artisan scopes and Project allowlists for API keys — is in scope since ADR 0021.)
- **Bidirectional third-party issue tracker sync:** Syncing tasks two-way with GitHub Issues, Linear, or Jira is out of scope for v1 (external integrations consume one-way signed outbound Lifecycle Webhooks or call the REST/MCP interfaces).
- **Embedded MongoDB inside the application container:** The unified `kobo` Docker image connects to an external `MONGODB_URI` (or the companion `mongo` container in Docker Compose) rather than running `mongod` inside the Node container.
- **Three.js / WebGL 3D meshes, external `.png` asset packs, and AI-diffused raster sprite sheets:** 3D polygon geometry and external binary image assets with inconsistent texel grids ("mixels") are out of scope in favor of deterministic palette-indexed 2D pixel atlases and 4-tone hue-shifted shading ramps.
- **Outdoor village/courtyard maps and background music:** Spatial scope remains focused on the indoor Japanese workshop and **Atelier (`大工房`)** diorama without scrollable outdoor town maps or background music. (Synthesized event tones — the muted-by-default Pixel Soundscape, ADR 0020 — are in scope.)

## Further Notes

- **Domain Glossary & ADR Alignment:** All terminology in this specification follows the project's Context Glossary, Domain Glossary, and Architectural Decision Records (`ADR 0001` through `ADR 0022`).
- **Companion Specifications:** Dashboard GFM Markdown rendering and authoring preview for `Task.description` are specified in [SPEC-0002: Task Description Markdown Rendering & Preview](./0002-task-description-markdown-rendering.md), and orthogonal Task Archiving, reactive Completed Shelf clearing, and the hierarchical Tasks Page are specified in [SPEC-0003: Task Archiving, Completed Shelf Clearing & Dedicated Tasks Tree](./0003-task-archiving-shelf-clearing-and-tasks-tree.md).
- **Credential Hygiene:** Development MongoDB credentials reside strictly in gitignored environment files (`MONGODB_URI`, `MONGODB_DB_NAME=kobo`, `MONGODB_AUTH_SOURCE=admin`) and must never be hardcoded into tracked source files, container files, or documentation.
