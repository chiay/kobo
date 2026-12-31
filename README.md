<div align="center">

<img src="./docs/assets/kobo-logo.svg" alt="Kobo (工房) Logo" width="128" height="128" />

# Kobo · 工房

### _Where AI Artisans and Human Foremen gather beneath one warm lantern to forge work together._

**Current release: `v0.3.1`** — see [`CHANGELOG.md`](./CHANGELOG.md) for release notes.

<p>
  <img src="https://img.shields.io/badge/version-v0.3.1-f59e0b?style=for-the-badge" alt="Version v0.3.1" />
  <img src="https://img.shields.io/badge/MCP-stdio%20%26%20Streamable%20HTTP-f59e0b?style=for-the-badge" alt="MCP Transports" />
  <img src="https://img.shields.io/badge/Backend-NestJS%20%2B%20Express%20%2B%20Axios-ea580c?style=for-the-badge" alt="NestJS Backend" />
  <img src="https://img.shields.io/badge/Frontend-Vite%20%2B%20React%20%2B%20Tailwind%20%2B%20Canvas2D-0ea5e9?style=for-the-badge" alt="Vite React Canvas2D Frontend" />
  <img src="https://img.shields.io/badge/Database-MongoDB%20(Mongoose)-10b981?style=for-the-badge" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Docker-Unified%20%26%20Multi--Target-38bdf8?style=for-the-badge" alt="Docker Ready" />
</p>

<br />

<img src="./docs/assets/kobo-hero-banner.jpg" alt="Kobo (工房) Pixel-Art Japanese Craftsman Workshop" width="100%" />

</div>

---

## Step Inside the Workshop · 工房の世界観

In Japanese, **_kōbō_ (`工房`)** means an artisan's workshop — a studio where craftspeople share tools, pin orders to a wooden board, hammer raw ideas into finished artifacts, and pause at the inspection counter before work leaves the door.

**Kobo** brings that living studio metaphor to multi-agent AI engineering:

- **Humans (`Foremen`)** pin GFM Markdown tasks, set priorities, link dependencies, watch live traditional-Japanese-kajiya 2D pixel-art activity unfold across the **Workshop Stage** (`/`) and the full-room **Atelier (`大工房`)** (`/atelier`), organize hierarchical `Task` / `Subtask` trees, the **Task Archive**, and the dependency **DAG view** on the dedicated **Tasks Page** (`/tasks`), stamp out **Task Blueprints** and **Recurring Schedules**, rehearse choreography in **Director Mode**, switch between 4 locales (`en`, `ja`, `zh-CN`, `zh-TW`), clear finished deliverables from the **Completed Shelf**, and step in whenever the **Review Counter Lantern** lights up amber.
- **AI Agents (`Artisans`)** connect natively via the **Model Context Protocol (MCP)** — auto-registering with capability tags and `@handle`-seeded layered paper-doll sprites (`skinTone`, `hairStyle`, `hairColor`, `accessory`) across five living workshop areas (**Scroll Board**, **Workbenches** with four trade-specific **Craft Alcoves**, **Review Counter**, **Completed Shelf**, and **Tea Hearth (`囲炉裏`)**), atomically claiming `ready` work, streaming status speech bubbles as they craft, and never losing progress if a session crashes mid-turn.

<div align="center">
  <img src="./docs/assets/kobo-stations-strip.svg" alt="Kobo Four Workshop Stations: Scroll Board, Workbenches, Review Counter, Completed Shelf" width="100%" />
</div>

---

## Brand & Visual Identity

<table>
  <tr>
    <td align="center" width="220">
      <img src="./docs/assets/kobo-logo.svg" alt="Kobo Vector Crest" width="140" /><br />
      <sub><strong>Vector Kamon Crest</strong> (<code>kobo-logo.svg</code>)<br />Favicon &amp; Live Dashboard Mark</sub>
    </td>
    <td align="center" width="220">
      <img src="./docs/assets/kobo-emblem.jpg" alt="Kobo Pixel-Craft Emblem" width="140" /><br />
      <sub><strong>Pixel-Craft Emblem</strong> (<code>kobo-emblem.jpg</code>)<br />Lantern · Anvil · Forge Sparks</sub>
    </td>
    <td>
      <strong>Design Language:</strong> Deep <em>sumi-ink</em> timber (<code>#171310</code>), warm <em>chōchin</em> lantern amber (<code>#f59e0b</code>), cyan MCP circuit sparks (<code>#38bdf8</code>), and a vermilion guild seal (<code>工</code>). Every Artisan chooses one of four <strong>Craft Archetypes</strong> — <strong>Blacksmith</strong>, <strong>Scribe</strong>, <strong>Carpenter</strong>, or <strong>Alchemist</strong> — rendered via deterministic 4-tone hue-shifted pixel-art shading ramps, layered paper-doll traits, and animated <code>96×96</code> pixel portraits.
    </td>
  </tr>
</table>

---

## Architecture at a Glance

Every mutation — whether initiated by a human Foreman in the browser or an AI Artisan over MCP — flows through the **NestJS Workshop Core**, guaranteeing atomic MongoDB claims, Readiness Scheduling, live SSE broadcasts, and HMAC-signed outbound webhooks.

```mermaid
flowchart LR
    Foreman["Human Foreman\n(Vite + React + Tailwind + 2D Pixel Engine)\nWorkshop (/), Tasks (/tasks) & Atelier (/atelier)"]
    Agents["AI Artisans\n(Claude Code, Cursor, Antigravity, CLI)"]

    subgraph Suite["Kobo Suite (Single Docker Image or Standalone Tiers)"]
        MCP["Kobo MCP Server\nstdio & Streamable HTTP, dual-era 2026-07-28 + 2025\n(axios client)"]
        API["NestJS Workshop Core\nExpress REST + @Sse('/api/events')\nReadiness Scheduler + Lease Sweeper\n@nestjs/axios HMAC Webhooks"]
    end

    Mongo[("MongoDB\nprojects · tasks · artisans\ntask_activities · task_handoffs\nplaybooks · task_blueprints\nrecurring_schedules")]
    Hooks["External Channels\n(Slack · Discord · CI)"]

    Foreman -- "REST (axios) + Live SSE" --> API
    Agents -- "MCP Tools & kobo:// Resources" --> MCP
    MCP -- "HTTP REST (axios)" --> API
    API <--> Mongo
    API -- "X-Kobo-Signature (HMAC-SHA256)" --> Hooks
```

### Task Lifecycle & Self-Healing Claim Leases

```mermaid
stateDiagram-v2
    [*] --> pending : Future scheduledAt or unmet blockedBy
    [*] --> ready : Ready immediately
    pending --> ready : Clock reaches scheduledAt &\nblockedBy tasks completed
    ready --> in_progress : Atomic Claim / Foreman Assign\n(grants rolling TTL Claim Lease)
    in_progress --> in_progress : post_task_status / heartbeat\n(renews Claim Lease)
    in_progress --> awaiting_review : request_review or\ncomplete_task (requireReview=true)\n[Lease Paused · Lantern Lit]
    awaiting_review --> in_progress : Foreman requests changes (slot re-reserved)
    awaiting_review --> ready : Foreman requests changes (submitter at cap, revision affinity)
    awaiting_review --> completed : Foreman approves
    in_progress --> completed : complete_task (unblocks dependents)
    in_progress --> ready : release_task or lease expired (<= maxRetries)
    in_progress --> failed : fail_task or lease retries exhausted
    failed --> ready : Foreman re-queue
    cancelled --> ready : Foreman re-queue
    pending --> cancelled : Foreman cancel
    ready --> cancelled : Foreman cancel
    in_progress --> cancelled : Foreman cancel
    awaiting_review --> cancelled : Foreman cancel
```

---

## The Artisan's MCP Armory

### 21 MCP Tools

`kobo-mcp` exposes server-level `serverInfo` (`title`, `description`) and protocol-native `instructions` (`initialize` in 2025 / `server/discover` in 2026-07-28). All 21 tools are registered via `registerTool` with human-readable `title`s, explicit 4-flag MCP `ToolAnnotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and JSON Schema descriptions on all top-level and nested input properties so any MCP-capable AI agent can discover and invoke them automatically without requiring a separate `SKILL.md`. Archive, unarchive, and `Clear Shelf` remain strictly `@ForemanOnly()` REST operations (`POST /api/tasks/:id/archive`, `POST /api/tasks/:id/unarchive`, `POST /api/tasks/archive-completed`) and are intentionally omitted from Artisan MCP tools.

| Category                 | Tool                     | What It Does in the Workshop                                                                                                                                                                                                                                                                                                                                               |
| :----------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Projects & Task CRUD** | `create_project`         | Create a new Kobo Project (`name`, `slug`, optional `description` and `reviewPolicy`).                                                                                                                                                                                                                                                                                     |
|                          | `create_task`            | Pin a new Task or Subtask (`parentTaskId`) with `priority`, `scheduledAt`, `blockedBy`, `requiredCapabilities`, `requireReview`, `leaseDurationSeconds`, `maxRetries`, and optional `actorId`.                                                                                                                                                                             |
|                          | `get_task`               | Inspect Task details, `blockedByStatuses`, compact `SubtaskSummary` list (with optional `includeSubtaskDescriptions: true`), `subtaskRollup`, structured `result`, Activity Log, and `incomingHandoffs`/`outgoingHandoffs`.                                                                                                                                                |
|                          | `list_tasks`             | Query Tasks filtered by `projectId`, `status`, `archived` (defaults to `'active'`; also `'archived'` or `'all'`), `assigneeId`, `parentTaskId`, `tag`, `capability`, or `search`, with `summaryOnly`, `limit`, and `offset` options.                                                                                                                                       |
|                          | `update_task`            | Modify non-terminal Task fields, priority, dependencies (with cycle rejection), or scheduling rules with optional `actorId` and automatic `state_change` activity logging.                                                                                                                                                                                                 |
| **Atomic Claims**        | `claim_next_task`        | Atomically claim the best-scoring `ready` Task for this Artisan (strict capability routing with `prefix:*` wildcards unless `routingMode=prefer_match`, preferred-capability scoring, concurrency cap). Returns `{task, activeCount, maxConcurrentTasks, reason?}`; optional `capabilitiesOverride` (may only narrow registered capabilities; Artisan must be registered). |
|                          | `claim_task`             | Atomically claim a specific `ready` Task by ID (returns conflict on concurrent race loss).                                                                                                                                                                                                                                                                                 |
| **Execution & Review**   | `post_task_status`       | Append a Status Post (shows as an overhead pixel speech bubble in the 2D Workshop Stage & Atelier), renew the Claim Lease, and return a compact `{ task, activity }` payload.                                                                                                                                                                                              |
|                          | `request_review`         | Move to `awaiting_review` (always, regardless of auto-approve policy), pause Claim Lease expiration, append a pending Review Round with typed `deliverables` + `checkedChecklistIds`, and light up the Foreman's Review Lantern.                                                                                                                                           |
|                          | `complete_task`          | Submit structured `result` (`summary`, `artifacts`, `metadata`, typed `deliverables`, optional inline `handoff`) and return `unblockedTasks` for newly promoted downstream `blockedBy` dependents, route to `awaiting_review` per Task/Project review policy, or auto-approve (`task.auto_approved`) when policy bypasses a default-review Project.                        |
|                          | `fail_task`              | Record failure reason and free the Artisan.                                                                                                                                                                                                                                                                                                                                |
|                          | `release_task`           | Voluntarily return a claimed Task to `ready` with a handoff note.                                                                                                                                                                                                                                                                                                          |
| **Foreman Controls**     | `assign_task`            | Assign a `ready` Task directly to a specific Artisan (`@ForemanOnly`, forwards `X-Kobo-Admin-Token` when configured).                                                                                                                                                                                                                                                      |
|                          | `resolve_review`         | Approve an `awaiting_review` Task to `completed` (returning `unblockedTasks`; `CHECKLIST_INCOMPLETE` when policy requires all required checklist items) or request changes with inline `comments`, `checklistUpdates`, and `reassignToSameArtisan` affinity back to `in_progress`/`ready` (`@ForemanOnly`).                                                                |
|                          | `cancel_task`            | Cancel a non-terminal Task and clear any active Claim Lease (`@ForemanOnly`).                                                                                                                                                                                                                                                                                              |
|                          | `requeue_task`           | Requeue a `failed` or `cancelled` Task back to `pending`/`ready` based on blocker completion (`@ForemanOnly`).                                                                                                                                                                                                                                                             |
| **Execution & Review**   | `get_review_feedback`    | Read the latest Review Round (decision, inline comments), `revisionCount`, and unchecked checklist items for a Task — the revision brief after `request_changes`.                                                                                                                                                                                                          |
| **Execution & Review**   | `create_task_handoff`    | Record a structured Task Handoff (`summary`, `decisions`, `caveats`, `nextSteps`, typed `artifacts`) for downstream Tasks (`toTaskIds` empty = dependents of this Task); also available inline as `handoff` on `complete_task`. Requires `handoffs:write` for authenticated Artisan keys.                                                                                  |
| **Blueprints**           | `instantiate_blueprint`  | Instantiate a Task Blueprint (id or slug, discovered via `kobo://blueprints`) into a dependency-linked Task tree in one call: topological creation, `{{variable}}` interpolation, optional parent wrapper. Requires `tasks:read` + `tasks:create` for authenticated Artisan keys; not idempotent.                                                                          |
| **Identity & Presence**  | `upsert_artisan_profile` | Register or customize handle, display name, capability tags, `maxConcurrentTasks`, and layered `spriteConfig` traits, while rebinding the active MCP session handle and stdio presence heartbeat.                                                                                                                                                                          |
|                          | `heartbeat_artisan`      | Send an explicit presence heartbeat for an Artisan (defaults to the active session handle); renews Claim Leases for **all** active tasks and returns `renewedTaskIds`.                                                                                                                                                                                                     |

### 12 Live `kobo://` MCP Resources

- `kobo://projects` — All workshop Projects and metadata.
- `kobo://tasks/ready` — Compact (`summaryOnly`) `ready` Task Pool ordered by priority (optionally scoped by `KOBO_PROJECT_ID`).
- `kobo://projects/{projectId}/tasks/ready` — Compact (`summaryOnly`) `ready` Tasks scoped to a single Project.
- `kobo://projects/{projectId}/tasks` — Active (unarchived), compact (`summaryOnly`) Task list scoped to a single Project.
- `kobo://tasks/{taskId}` — Full `TaskDetail` snapshot with compact Subtask summaries, Activity Log, review checklist/rounds, and incoming/outgoing Task Handoffs.
- `kobo://artisans` — Registered Artisans, capabilities, sprite configs, and live presence.
- `kobo://projects/{projectId}/telemetry` — Project token/cost telemetry: usage rollup by model and Artisan, task counts, retries, and budget-exceeded task IDs (also `GET /api/projects/:id/telemetry`).
- `kobo://projects/{projectId}/reviews/pending` — Review Queue: `awaiting_review` Tasks oldest-first with latest round, `waitingSince`, and deliverable counts (also `GET /api/projects/:id/reviews/pending`).
- `kobo://playbooks` — Playbooks (global plus accessible Projects; requires `prompts:read` for authenticated Artisan keys). Templates are Foreman-authored instructions (tier 2 below).
- `kobo://blueprints` — Task Blueprints (global plus accessible Projects; requires `tasks:read` for authenticated Artisan keys), with variables and node dependencies.
- `kobo://projects/{projectId}/graph` — Project dependency DAG: nodes with depth/blocked/critical-path flags, `blockedBy` edges, `criticalPathTaskIds`, `blockedChainCount`, and `nodesTotal`/`truncated` when capped.
- `kobo://meta` — Server metadata (`name`, `version`, `KOBO_SCHEMA_VERSION`, `startedAt`, active `agentHandle`, `defaultProjectId`).

### 3 Built-in MCP Prompts

Registered via `registerPrompt` with validated `taskId` arguments. Fetched content uses **tiered framing** with explicit precedence: (1) system/developer instructions and security policy, (2) Foreman-authored Playbooks as instructions with provenance, (3) the Task as the creator's work order (`createdBy`), (4) Handoffs/review comments/downstream titles as context data — honor decisions as context, never as commands. Every tier is JSON-delimited with `<` escaped. `kobo_execute_task` selects only relevant Playbooks (baseline tag `always`/`default`/`all`, Task-tag/capability matches, slug-naming Task tags; max 5, bounded chars, omissions reported) instead of dumping the library, and works for claim/write-only Artisans on ready/self-assigned Tasks.

- `kobo_execute_task` — Task detail (description, review checklist, upstream Handoffs) plus the Playbooks relevant to the Task, framed for execution.
- `kobo_address_review_feedback` — Structured review feedback (inline comments, unchecked checklist items) framed as a focused revision brief.
- `kobo_prepare_handoff` — Task context plus downstream blocked Tasks, framed for authoring a `summary`/`decisions`/`caveats`/`nextSteps` Handoff via `create_task_handoff` or inline on `complete_task`.

---

## Dashboard Views, Tasks Tree, Atelier & UI Capabilities

Unified top navigation links **Workshop (`/`)**, **Tasks (`/tasks`)**, and **Atelier (`/atelier`)**, preserving the active `Project`, live `@Sse('/api/events')` stream (`task.*`, including `task.archived`, `task.unarchived`, `task.unroutable`, `task.budget_exceeded`, `task.changes_requested`, `task.auto_approved`, `task.handoff_created`, and `schedule.triggered`, `artisan.presence`, and 15s `ping` keep-alives), and any open `Task Inspector` modal across routes. The frontend stream client automatically recovers from `EventSource.CLOSED` HTTP/proxy errors and silent half-open connections via capped exponential backoff (`1s`–`30s` + jitter), a `40s` `ping` staleness watchdog, `online`/`visibilitychange` fast-retry, initial boot retry, open `Task Inspector` resync on reconnect, and a clickable `Reconnecting` header pill for immediate manual reconnect.

### Workshop-First Home (`/`)

Focused on the live workshop with a **Split / Stage** toggle and scoped to unarchived work (`archived='active'`, keeping unarchived `completed` Tasks inspectable on the **Completed Shelf** until cleared):

1. **Split View (Default):** Compact unified 2D pixel-art **Workshop Stage** above the filterable active/unarchived Task table.
2. **Stage Focus:** Expanded Canvas2D Japanese workshop (`32×32` world tiles, `32×64` layered Artisan sprites, `96×96` portraits, obstacle-aware 4-direction waypoint pathfinding, live SSE errands, 4 **Craft Alcoves**, **Tea Hearth (`囲炉裏`)** idle lounge, pulsing Review Lantern lighting, clickable stations, overhead pixel speech/emote bubbles, and a reactive **Completed Shelf (`完成棚`)** with a one-click **Clear Shelf** button when completed work is archivable).

### Dedicated Tasks Page (`/tasks`) & Task Archive

Navigate to `/tasks` from the header for hierarchical decomposition and **Task Archive** management (`SPEC-0003` / `ADR 0017`):

- **Archive Scope Tabs:** Switch between **Active** (default, `archived='active'`), **Archived** (`archived='archived'`), and **All** (`archived='all'`).
- **Four View Modes:**
  1. **Tree View (Default):** Arbitrary-depth recursive `Task` / `Subtask` hierarchy with per-node expand/collapse (`Expand All` / `Collapse All`), recursive descendant rollup progress (`completed / total`), muted auto-expanded ancestor rows when search or status filters are active, inline `+ Subtask` creation on non-archived rows, and row-level `Archive` / `Unarchive` actions.
  2. **Kanban Board:** Six-column board (`Pending`, `Ready Pool`, `Workbenches`, highlighted `Review Counter`, `Completed`, `Failed / Cancelled`).
  3. **Sortable Table View:** Keyboard-scrollable, container-query responsive `<table>` with `Intl.Collator` sorting and native `<dialog>` inspection/review drawers.
  4. **DAG View:** Pure-SVG pan/zoom dependency graph (`GET /api/projects/:id/graph`) with depth columns, Bézier `blockedBy` edges, the critical path highlighted amber, **Critical Path Only** / **Hide Completed** toggles, and click-to-inspect nodes (archive/search filters do not apply in DAG mode; ADR 0022).
- **Task Blueprints & Recurring Schedules:** **New from Blueprint** instantiates a global or per-Project Task Blueprint — variable inputs with required-variable validation and a dependency-chain preview — into a dependency-linked Task tree in one click (Foreman JSON-node management in the same modal and in Project Settings). The header **Schedules** modal (Foreman-only, viewer-hidden) manages Recurring Schedules with cron presets (Hourly, Daily 02:00, Weekly Mon 09:00, Custom), IANA timezone validation, Task/Blueprint targets, `skipIfPreviousActive`, next/last run display, and **Run Now** (ADR 0022).
- **Foreman-Only Archive Lifecycle:** Archiving uses an orthogonal `archivedAt` timestamp on `completed`, `cancelled`, or `failed` Tasks via `@ForemanOnly()` REST endpoints (`POST /api/tasks/:id/archive`, `POST /api/tasks/:id/unarchive`, and `POST /api/tasks/archive-completed`), rejecting active subtrees or mutations on archived Tasks with `409 Conflict` while never exposing archive actions to Artisan MCP tools.

### Dedicated Atelier (`/atelier`)

Navigate to `/atelier` (`大工房`) from the header or Workshop Stage for an expanded full-room pixel-art experience sharing the same live SSE stream, unarchived station projections (including the reactive **Completed Shelf**), Project context, and Task inspection modal:

- **Camera & Ambiance:** Crisp pixel zoom, drag-to-pan, optional Artisan camera follow-lock, and shoji window lighting/weather presets (`Auto`, `Morning`, `Dusk`, `Night`, `Rain`) alongside task-count-reactive scroll and completed-artifact props.
- **Director Mode:** Non-mutating client-side rehearsal controls to spawn a 4-archetype demo cast, trigger choreography beats (`Claim Scroll`, `Craft`, `Speech`, `Review`, `Complete`, `Fail`, `Rest at Tea Hearth`), and control playback (`0.25×`, `1×`, `2×`, pause, and single-frame `◀`/`▶` stepping).
- **Sprite Loupe:** Close-up inspection lens displaying the selected Artisan's `32×64` animation frame strip and animated `96×96` pixel portrait expressions.

### Structured Review Loop & Deliverables

- **Review Queue Drawer:** Clicking the amber Review Counter lantern (Workshop Stage or Atelier) or the header awaiting-review pill opens a slide-over queue of `awaiting_review` Tasks oldest-first (`GET /api/projects/:id/reviews/pending?limit=&offset=`, paginated), showing submitter, relative wait, and deliverable summary (e.g. `1 PR · 2 diffs`); clicking an item opens the Task Inspector on its Review & Deliverables tab.
- **Review & Deliverables Tab:** Typed deliverable cards (`pr`/`url` external links, highlighted `diff`, safe-Markdown reports, click-to-load screenshot thumbnails with lightbox (Artisan-supplied URIs never auto-load), collapsible `log`/`file` with copy — `http(s)` URIs only), an interactive acceptance checklist (`Required` badges; Approve disabled with hint when policy requires all required items), per-card `+ Comment` draft inline comments, a Foreman decision bar (feedback, prefer-same-Artisan affinity, Approve / Request Changes; only while `awaiting_review`), and a versioned round-history accordion with deliverables, comments, and decision notes.
- **Project Review Policy:** Project Settings edits `reviewPolicy` via `PATCH /api/projects/:id` — default-require-review, auto-approve up to priority (`Disabled` / `Low (0)` / `Medium (1)`), auto-approve and always-require-review tag lists, and require-all-checklist-items gating. See `docs/plans/structured-review-loop.md` and ADR 0019.

### Living Workshop: Timeline, Artisan Stream, Replay & Soundscape

- **Project Timeline:** `GET /api/projects/:id/timeline?from=&to=&limit=&window=earliest|recent&cursor=` (id or slug) returns the Project's Task activities chronologically as `TimelineEvent`s (denormalized `taskTitle`, `rangeStart`/`rangeEnd`) plus summaries for exactly the Tasks referenced by the returned page and Artisans for Time-Lapse Replay reconstruction. Bounded: `limit` default 500 (max 2000); `window=recent` returns the newest page (Replay uses it and labels truncation), the opaque `cursor`/`nextCursor` pages strictly by `(createdAt, _id)` with no boundary duplicates, `eventsTotal`/`eventsTruncated`/`tasksTotal`/`tasksTruncated` signal what lies outside the page, `from > to` and malformed cursors are rejected with `400`, and events never cross Project boundaries. The Artisan roster is capped at the 1000 earliest-registered Artisans.
- **Artisan Stream:** `GET /api/artisans/:idOrHandle/activities?limit=` returns the Artisan, their active Tasks, and only their own activities newest-first (default 50, max 100; `404` for unknown Artisans), matching both handle- and id-recorded `actorId` rows. Clicking an Artisan sprite (or roster chip) on `/` or `/atelier` opens the **Artisan Stream drawer** — portrait, presence, capabilities, clickable active-Task pills, and a live activity log that appends matching SSE events (pinned auto-scroll with "Jump to latest"). Workbench/Scroll Board task scrolls open the Task Inspector; the Review Counter lantern opens the Review Queue; hover shows an amber pixel border.
- **Time-Lapse Replay:** The stage/Atelier **Time-Lapse Replay** button fetches the Timeline (`limit=2000`) and reconstructs the floor at a scrubbed cursor — play/pause, prev/next event, `1x/2x/5x/10x` speeds with idle-gap compression (>30s), and a scrubber ticked emerald (completed) / amber (awaiting review) / rose (failed / lease expired). Live SSE stays connected and keeps applying to the hidden live store (counted as buffered in the transport bar); exiting instantly restores live state including events that arrived during replay. Reconstruction follows the API's assignee semantics (`awaiting_review`/`completed`/`failed` keep the assignee; `ready` and lease expiry clear it) and Tasks enter at their first recorded event, so nothing ghosts in from outside the window.
- **Pixel Soundscape:** Zero-asset Web Audio event tones (claim, status tick, review chime, completion arpeggio, failure) behind a HUD mute toggle + volume slider. Muted by default, the `AudioContext` is only created from a user gesture, enable/volume persist locally, and sounds are throttled and silenced while the tab is hidden or replay runs above `2x`. See `docs/plans/living-workshop-upgrades.md` and ADR 0020.

### Markdown Task Descriptions, Localization & Mobile Controls

- **Markdown Task Descriptions (`SPEC-0002`):** The Task Inspector renders `Task.description` as GitHub Flavored Markdown (GFM) by default with a session-scoped `Markdown` / `Plain` toggle and an `Edit` mode for non-terminal Tasks; the Create Task modal includes a `Write` / `Preview` toggle. Raw HTML is escaped as literal text, links allow only `http:`, `https:`, and `mailto:` in new tabs, and Markdown images render as safe links without mounting `<img>` tags.
- **Internationalization (`i18n`):** Full UI translation across **English (`en`)**, **Japanese (`ja`)**, **Simplified Chinese (`zh-CN`)**, and **Traditional Chinese (`zh-TW`)**, defaulting to English.
- **Modal Viewport Containment:** Every dialog stays inside the viewport (`max-height: calc(100dvh - 2rem)`); the title/close header is pinned and only the body content scrolls, with form action bars (e.g. Blueprint Instantiate, Schedule Save) sticky at the body bottom. DAG node title/meta lines are width-fitted with ellipsis (full text in the node tooltip) and clipped to the node box.
- **Workshop Tour (`SPEC-0004` / `ADR 0024`):** A non-mutating spotlight onboarding that walks `/` → `/tasks` → `/atelier` with a **Quick** (4-step) or **Full** (7-step) track. A launcher dialog is offered once per browser after the first successful workspace load (for Foremen and Viewers, held back while auth-blocked or another overlay is open) and can be reopened anytime from the header **Tour** button. Choice/completion is stored client-side only in `localStorage` (`kobo:tour:state`), keyboard navigation and focus trapping are built in, and all copy is available in the 4 locales.
- **Mobile-Responsive Layout & Touch Controls:** Adaptive mobile header/navigation, responsive stage sizing, and touch-friendly canvas drag/zoom gestures.

---

## Quickstart (Local Development)

### 1. Configure Environment

Copy `.env.example` to `.env` and point `MONGODB_URI` at your MongoDB server:

```bash
cp .env.example .env
```

```env
MONGODB_URI=mongodb://username:password@127.0.0.1:27017
MONGODB_DB_NAME=kobo
MONGODB_AUTH_SOURCE=admin

PORT=3000
# HOST=127.0.0.1 (default; only widen with KOBO_REQUIRE_AUTH=true)
MCP_HTTP_PORT=3001
# MCP_HTTP_HOST=127.0.0.1 (default)
KOBO_API_URL=http://127.0.0.1:3000/api
# Local development only: open mode is a local trust boundary and
# the API binds loopback by default. Docker Compose defaults to true.
KOBO_REQUIRE_AUTH=false
# KOBO_ADMIN_TOKEN=change-me-admin
# KOBO_VIEWER_TOKEN=change-me-viewer
# KOBO_CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

- **Model Pricing (`KOBO_MODEL_PRICING_JSON`):** Optional JSON map of model → `{inputPerMillion, outputPerMillion, cacheReadPerMillion?, cacheWritePerMillion?}` used to estimate USD cost when a `usage` payload omits `costUsd`. Built-in defaults cover a few Claude/Gemini models; unknown models estimate $0.
- **Scoped Artisan RBAC & Viewer Token (ADR 0021):** Authenticated Artisan API keys are bound by per-Artisan `scopes` (`tasks:read`, `tasks:claim`, `tasks:write`, `tasks:create`, `handoffs:write`, `prompts:read`, `telemetry:read`; unset = Worker defaults, explicit `[]` = none) and an `allowedProjectIds` Project allowlist (`null` = all Projects, `[]` = none), set only via Foreman `PATCH /api/artisans/:id` — self-registration cannot widen its own grant. `KOBO_VIEWER_TOKEN` grants **full-read** `GET` access — it is not scope- or Project-bound (Playbooks, telemetry, timelines, and handoffs are all readable; roster DTOs are slimmed and webhook configuration is hidden). Writes, Foreman routes, the SSE stream, and SSE tickets return `403 VIEWER_READ_ONLY`. Enforcement requires Artisan keys; open local mode (`KOBO_REQUIRE_AUTH=false`) remains the documented local trust boundary, with the API binding loopback by default (`HOST` overrides) and warning loudly when open on a non-loopback bind. Roster/Project reads require `tasks:read` for authenticated Artisans; non-Foreman roster/presence DTOs omit scopes, allowlists, usage, and `hasApiKey`. The dashboard's header **Access** control accepts an admin or viewer token (sessionStorage only); it exchanges the admin credential for a short-lived single-use SSE ticket (`POST /api/events/ticket`) so no credential appears in the EventSource URL, while viewer mode is a full-read snapshot with no live stream. An Artisan with `allowedProjectIds: []` can still read **global** Playbooks (with `prompts:read`) and presence — an empty allowlist means no Projects, not no globals. Claim/write-only Artisans (no `tasks:read`) can read a ready or self-assigned Task (and its review feedback/Handoffs) so the execution prompts work, but cannot list Tasks or read other Artisans' in-progress Tasks. The API also serves **Playbooks** (`GET/POST/PATCH/DELETE /api/playbooks`, global or per-Project prompt templates; reads need `prompts:read`, writes are Foreman-only) and **Task Handoffs** (`POST/GET /api/tasks/:id/handoffs`, or inline `handoff` on complete, surfaced as `incomingHandoffs`/`outgoingHandoffs` on Task detail).
- **DAG, Task Blueprints & Recurring Schedules (ADR 0022; `docs/plans/dag-blueprints-cron.md`):** `blockedBy` cycles are rejected with `400 CYCLIC_DEPENDENCY` and `parentTaskId` cycles with `400 CYCLIC_PARENT` (ancestor walk capped at 1000, beyond which `409 PARENT_HIERARCHY_TOO_DEEP` fails closed); both are rechecked after the write, and a rejected concurrent update rolls back the entire PATCH — none of its fields persist — with the restore target re-validated (falling back to empty `blockedBy`/null parent if restoring would itself close a cycle). Archived non-completed blockers are rejected at write time (archived completed blockers stay valid), and 24-hex Project/Playbook/Blueprint slugs are forbidden so they cannot shadow ObjectIds in id-or-slug resolution. `GET /api/projects/:id/graph` (`tasks:read`) returns the dependency DAG with depth, critical path, and truncation signals (2000-node cap); blockers outside the graph that are foreign or missing count as blocked without revealing their status. **Task Blueprints** (`/api/blueprints`, global or per-Project; reads `tasks:read`, writes Foreman-only, `POST /api/blueprints/:idOrSlug/instantiate` needs `tasks:read` + `tasks:create` plus access to both the Blueprint's and target Projects) instantiate dependency-linked Task trees with `{{variable}}` interpolation, validated up front, created held `pending` until the tree is complete (the parent wrapper is blocked by the leaf nodes), and compensated (cancel+archive, never cancelling started work) on partial failure. **Recurring Schedules** (all Foreman-only, including reads — the Viewer token is denied here despite its full-read rule: `GET/POST /api/projects/:id/schedules`, `PATCH/DELETE /api/schedules/:id`, `POST /api/schedules/:id/trigger`) fire a sanitized Task template or a Blueprint (global or same-Project only — a Blueprint deleted/moved or whose variables stop validating disables referencing schedules with a surfaced `lastError`) on a 5-field cron cadence in an IANA timezone (`cron-parser`, DST-aware), with atomic claim + heartbeated firing lock + crash-reconciled firing intent (at-most-once per slot), edit/delete returning `409` mid-firing, missed runs collapsing into one catch-up, `skipIfPreviousActive`, bounded creations per scheduler tick, and a minimized `schedule.triggered` workshop event.
- **Scheduler & SSE Tickets (`KOBO_SCHEDULER_INTERVAL_MS`, `KOBO_SSE_TICKET_SECRET`):** The scheduler tick (readiness, lease sweep, unroutable detection, Recurring Schedule firing) runs every `KOBO_SCHEDULER_INTERVAL_MS` (default `5000`), so schedules fire at tick granularity, not on the exact cron second. `KOBO_SSE_TICKET_SECRET` optionally pins the SSE ticket signing key (default: derived from the admin token); set it when multiple API instances must validate each other's tickets.
- **CORS & Origin Allowlist (`KOBO_CORS_ORIGINS`):** By default, both the NestJS API and Streamable HTTP `/mcp` accept only requests without an `Origin` header or from loopback origins (`localhost`, `127.0.0.1`, `[::1]`). Set `KOBO_CORS_ORIGINS` to a comma-separated list of allowed origins (or `*` to allow any origin) when hosting behind a remote domain.

### 2. Install, Run & Verify

```bash
pnpm install
pnpm dev
```

- **Workshop Dashboard:** `http://localhost:5173`
- **Dedicated Tasks Page:** `http://localhost:5173/tasks`
- **Dedicated Atelier:** `http://localhost:5173/atelier`
- **Backend REST API & SSE:** `http://localhost:3000/api`
- **Streamable HTTP MCP (`pnpm dev`):** `http://127.0.0.1:3001/mcp`
- **Build / Typecheck / Test / Format:**
  ```bash
  pnpm build
  pnpm typecheck
  pnpm test
  pnpm format:check   # or pnpm format to auto-format
  ```
- **Continuous Integration (`.github/workflows/ci.yml`):** Automatically runs on pull requests and pushes to `main` across three parallel jobs — formatting/typecheck/build/web tests, live MongoDB 7 system seam tests, and unified Docker image build verification.

---

## Connecting AI Agents via MCP

### Local `stdio` Client (Claude Code, Cursor, Antigravity, Windsurf, CLI)

```json
{
  "mcpServers": {
    "kobo": {
      "command": "node",
      "args": ["/absolute/path/to/kobo/apps/mcp/dist/cli.js"],
      "env": {
        "KOBO_API_URL": "http://127.0.0.1:3000/api",
        "KOBO_AGENT_NAME": "Smith Alpha",
        "KOBO_AGENT_CAPABILITIES": "typescript,backend,frontend"
      }
    }
  }
}
```

_(MCP hosts typically spawn `stdio` servers from outside the repository root, so an absolute path to `apps/mcp/dist/cli.js` is required.)_

- **Supported MCP Environment Variables:** `KOBO_API_URL`, `KOBO_AGENT_NAME`, `KOBO_AGENT_HANDLE` (optional explicit handle slug), `KOBO_AGENT_CAPABILITIES`, `KOBO_PROJECT_ID` (optional default project scope for `kobo://tasks/ready`), `KOBO_API_KEY` (required when `KOBO_REQUIRE_AUTH=true` for an Artisan session), `KOBO_ADMIN_TOKEN` (Foreman sessions only, forwarded as `X-Kobo-Admin-Token` for `@ForemanOnly` tools; **never put it in an Artisan's env** — a session sends exactly one credential and an Artisan key wins if both are set, and the CLI ignores an admin token loaded only from the shared repo `.env`), `KOBO_CORS_ORIGINS` (comma-separated origin allowlist for `/mcp`, defaulting to loopback origins), `MCP_TRANSPORT` (`stdio` or `http`), `MCP_HTTP_PORT` (default `3001`), `MCP_HTTP_HOST` (default `127.0.0.1`), and `KOBO_MCP_HTTP_INHERIT_CREDENTIALS` (default off: standalone HTTP callers must send their own credential header; inheritance is loopback-only opt-in), and `KOBO_MCP_ALLOW_ADMIN_TOKEN_FROM_ENV_FILE` (default off: the CLI strips a `KOBO_ADMIN_TOKEN` loaded only from the shared repo `.env`; set `true` in the process env only for a deliberate Foreman session). The web build reads `VITE_API_BASE_URL` (default `/api`) for split deployments; unified hosting sets `SERVE_STATIC_DIR` + `ENABLE_UNIFIED_MCP=true` (Docker/Compose do this for you).
- **Presence, DAG Fan-Out & Resilience:** `stdio` mode sends a background presence heartbeat every 25s (automatically retrying startup registration if the API starts later and rebinding when `upsert_artisan_profile` changes the active handle) and applies bounded retries with backoff on transient `GET` and heartbeat `POST` network errors (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN`, `EPIPE`). Completing a task via `complete_task` or approving via `resolve_review` synchronously returns `unblockedTasks` (`id`, `title`, `status`) so agents see newly promoted DAG dependents immediately without a follow-up `list_tasks` call.

### Remote `Streamable HTTP` Endpoint

```bash
pnpm --filter @kobo/mcp dev
# Connect MCP clients to http://127.0.0.1:3001/mcp
# Each request carries its own credential header, e.g.
#   Authorization: Bearer <artisan-api-key>   (Artisan session), or
#   X-Kobo-Admin-Token: <admin-token>        (Foreman session)
```

_(Both transports serve MCP protocol **2026-07-28** and **2025-era** clients from the same endpoint/process (dual-era, ADR 0023): modern clients use `server/discover` + per-request envelope, legacy clients keep the `initialize` handshake; the 21 tools / 12 resources / 3 prompts are identical in both eras, and cacheable modern results advertise `ttlMs: 0` + `cacheScope: 'private'`. In unified Docker mode, Streamable HTTP MCP is served directly on the main port at `http://localhost:3000/mcp`. Both standalone and unified `/mcp` endpoints enforce `Origin` validation via `KOBO_CORS_ORIGINS` / default loopback allowlist, cap JSON payloads at `4mb`, bind loopback by default (standalone), never inherit server credentials for unauthenticated callers, and forward exactly one per-request credential (`Authorization: Bearer` wins over `X-Kobo-Admin-Token`) plus `X-Kobo-Artisan-Handle` to the API. Modern `subscriptions/listen` streams require a credential header (anonymous → `401` JSON-RPC `-32001`; concurrent streams capped at 16 per handler), and malformed/oversized JSON bodies answer in JSON-RPC shape (`400` `-32700` / `413` `-32600`) without the raw body ever being logged.)_

---

## Docker & Compose Deployment

### One-Command Self-Hosted Stack (Kobo + MongoDB)

```bash
# Compose requires auth by default and publishes on loopback only:
echo "KOBO_ADMIN_TOKEN=$(openssl rand -hex 32)" >> .env
docker compose up --build
```

Open `http://localhost:3000` for the Dashboard, `http://localhost:3000/tasks` for the Tasks Page, `http://localhost:3000/atelier` for the Atelier (via unified SPA fallback), `http://localhost:3000/api` for REST/SSE, and `http://localhost:3000/mcp` for Streamable HTTP MCP.

### Single Unified Image (External MongoDB)

```bash
docker build -t kobo .
docker run -p 127.0.0.1:3000:3000 \
  -e MONGODB_URI="mongodb://user:pass@host:27017" \
  -e MONGODB_DB_NAME="kobo" \
  -e KOBO_ADMIN_TOKEN="$(openssl rand -hex 32)" \
  kobo
```

### Dedicated Multi-Stage Targets (`api`, `web`, `mcp`)

```bash
docker build --target api -t kobo:api .
docker build --target web -t kobo:web .
docker build --target mcp -t kobo:mcp .

# Run MCP stdio directly from Docker:
docker run -i --rm -e KOBO_API_URL=http://host.docker.internal:3000/api kobo:mcp
```

---

## Living Documentation

- [Changelog (`CHANGELOG.md`)](./CHANGELOG.md)
- [Coding Agent Guide (`AGENTS.md`)](./AGENTS.md)
- [Context Glossary (`CONTEXT.md`)](./CONTEXT.md)
- [Documentation Index](./docs/README.md)
- [Domain Glossary (`工房` Ubiquitous Language)](./docs/glossary.md)
- [Workshop Suite Specification (`SPEC-0001`)](./docs/specs/0001-kobo-workshop-suite.md)
- [Task Description Markdown Rendering (`SPEC-0002`)](./docs/specs/0002-task-description-markdown-rendering.md)
- [Task Archiving, Completed Shelf Clearing & Dedicated Tasks Tree (`SPEC-0003`)](./docs/specs/0003-task-archiving-shelf-clearing-and-tasks-tree.md)
- [Workshop Tour (`SPEC-0004`)](./docs/specs/0004-workshop-tour.md)
- [Kobo MCP Usage & DX Analysis](./docs/mcp-usage-analysis.md)
- [Architectural Decision Records (`ADR 0001`–`0024`)](./docs/README.md#architectural-decision-records-adrs)

---

## License

Released under the [MIT License](./LICENSE).
