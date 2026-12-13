# ADR 0022: Visual DAG View, Task Blueprints & Recurring Schedules

## Status

Accepted — all phases of `docs/plans/dag-blueprints-cron.md` (shared
contracts, API cycle guard/graph/Blueprints/Schedules, MCP
tool/resources, dashboard DAG view and modals, system tests)
implemented on `feat/dag-blueprints-cron`. MCP surface: 21 tools
(incl. `instantiate_blueprint`), 12 `kobo://` resources (incl.
`kobo://blueprints` and `kobo://projects/{projectId}/graph`), and 3
built-in Prompts (unchanged). Dashboard: `Tree`/`Kanban`/`Table`/`DAG`
views on `/tasks`, `New from Blueprint` modal, header `Schedules`
modal.

## Context

`blockedBy` dependencies were only visible as per-Task lists: there
was no Project-wide view of the dependency graph or its critical
path, no way to stamp out a recurring multi-Task workflow (design →
implement → QA) in one call, and no recurring work — every periodic
Task had to be created by hand or by an external cron hitting the
API. The cycle guard also only covered the update path a client
happened to take; concurrent dependency updates could still form a
cycle neither writer observed alone.

## Decision

- **Canonical terms:** `Task Blueprint` (global or per-Project
  template of dependency-linked Task nodes with `{{variable}}`
  placeholders), `Recurring Schedule` (Foreman-owned 5-field cron
  cadence that creates a Task or instantiates a Blueprint), and
  `DAG view` (the `/tasks` dependency-graph projection with depth
  columns and an amber critical path). The spec's "Recurring Cron
  Task" wording is not used; the schedule, not the Task, recurs.
- **Shared contracts:** `TaskGraphNode`/`TaskGraphEdge`/
  `ProjectTaskGraphResponse`, `BlueprintTaskNode`/`TaskBlueprint`/
  `InstantiateBlueprintResult`, `RecurringTaskSchedule`/
  `ScheduleTriggerResult`, `detectDependencyCycle()`, and
  `validateBlueprintDefinition()` in `@kobo/shared`;
  `schedule.triggered` joins `WORKSHOP_EVENT_TYPES`. Zod schemas for
  Blueprints and Schedules are registered in
  `computeSchemaFingerprint()`, so `KOBO_SCHEMA_VERSION` moves.
- **Cycle guard:** a proposed `blockedBy` set that would close a
  cycle is rejected with `400 CYCLIC_DEPENDENCY` and a `cyclePath`
  reading as a dependency chain (`[task, blocker, …, task]`; capped
  at 200 entries with `cyclePathTruncated`). The check walks only
  the reachable subgraph from the proposed blockers. A fresh Task
  has no dependents, so create can only self-block; update is where
  cycles form, and a post-write recheck rolls back when two
  concurrent updates form a cycle neither pre-check saw (see the
  hardening addendum: the rollback covers the entire PATCH and
  reports `CYCLIC_DEPENDENCY_PERSISTED` only if it loses to a
  third write).
- **Project graph:** `GET /api/projects/:id/graph` (`tasks:read`,
  Project isolation applies) returns non-archived Tasks capped at
  2000 nodes with `nodesTotal`/`truncated` signals. Depth is
  iterative over the SCC-condensed DAG (hardening addendum); the critical path is the longest chain
  over unfinished Tasks (Kahn DP, deterministic `(createdAt, _id)`
  tie-breaking); `isBlocked` counts out-of-graph blockers (archived,
  missing, truncated) as blocking unless completed, while edges
  exist only between in-graph Tasks. Legacy cyclic data cannot hang
  the projection: back-edges are ignored for depth and cycle-trapped
  Tasks are excluded from the critical path.
- **Task Blueprints:** `task_blueprints` collection, unique
  `{projectId, slug}` with global-null semantics and Playbook-style
  slug resolution (preferred Project, then global, then a single
  accessible Project; inaccessible matches are 404, never 403).
  Reads need `tasks:read`, writes are Foreman-only, and
  `POST /api/blueprints/:idOrSlug/instantiate` needs `tasks:read` + `tasks:create` (see hardening addendum)
  plus access to both the Blueprint's Project and the target
  Project. Definitions are validated on write and again at
  instantiation: unique node keys, known `dependsOnKeys`, acyclic,
  every `{{variable}}` declared. Instantiation resolves variables
  up front (unknown/missing-required are 400s, defaults fill the
  rest, values are inserted verbatim and never re-scanned),
  validates interpolated title/description lengths and auto-approve
  tags before creating anything, then creates Tasks in topological
  order with `dependsOnKeys` resolved to real `blockedBy` ids and
  an optional parent wrapper. Partial failure compensates
  best-effort (cancel + archive, children before wrapper) and
  reports `BLUEPRINT_INSTANTIATE_FAILED` with created/compensated
  ids; instantiation is not idempotent and, like other
  cross-collection writes, not transactional on standalone MongoDB.
- **Recurring Schedules:** `recurring_schedules` collection; every
  route is Foreman-only, including reads, because schedule
  configuration (templates, variables, cadence) is operator state —
  the Viewer token is denied even `GET` here, an exception to its
  full-read rule. Cadence is a 5-field cron expression evaluated by
  `cron-parser` in an IANA timezone (DST-aware; invalid expression
  or timezone is a 400 at write time, `@daily`-style aliases and
  seconds fields are rejected by the shared schema). A schedule
  targets either a sanitized Task template (strict allowlist:
  `projectId`/`parentTaskId`/`blockedBy`/`scheduledAt`/`actorId`
  can never be smuggled in, checklist ids/checked flags are dropped)
  or a Blueprint whose variables are validated at schedule-write
  time, not first at firing. `WorkshopSchedulerService.tick()` fires
  due schedules via the `SCHEDULE_TRIGGER` token (feature modules
  share one TasksService/scheduler through `WorkshopCoreModule`; no
  provider cycle). Firing atomically claims the slot by advancing
  `nextRunAt` to the first run after now — missed runs collapse
  into one catch-up firing, never a burst — plus a firing lock so a
  manual trigger cannot race a tick. `skipIfPreviousActive` checks
  every Task the previous firing created (wrapper included);
  a skip moves only `lastSkippedAt`, while `runCount`/`lastRunAt`
  describe actual creations. Manual `POST /api/schedules/:id/trigger`
  ("Run Now") respects the skip rule, does not advance the cadence,
  and works on a disabled schedule as an explicit Foreman action; a
  concurrent firing is `409 SCHEDULE_FIRING_IN_PROGRESS`. Firing
  failures record `lastError` without aborting the tick; a stored
  expression that no longer parses disables the schedule instead of
  erroring every tick. The `schedule.triggered` event payload is
  minimized (ids, name, run count, manual flag — no template or
  variables) because Project Artisans receive SSE for their Project.
- **MCP:** `instantiate_blueprint` tool (Blueprint id/slug plus the
  shared `InstantiateBlueprintSchema` fields; `tasks:read` +
  `tasks:create`, not idempotent), `kobo://blueprints`
  (`{blueprints,total,hasMore,truncated}`, global plus accessible
  Project Blueprints, limit 500), and `kobo://projects/{projectId}/graph`
  (with project-slug `list` callback). Schedule management stays
  REST/Foreman-only and is not exposed over MCP.
- **Dashboard:** `/tasks` gains a `DAG` view beside
  `Tree`/`Kanban`/`Table`: pure-SVG pan/zoom depth columns, cubic
  Bézier edges, amber (`#f59e0b`) critical path, Critical Path Only
  and Hide Completed toggles, 500-node render cap, debounced SSE
  refetch, node click opens the Task Inspector; archive/search
  filters do not apply in DAG mode. `New from Blueprint`
  (`BlueprintsModal`) offers variable inputs with required-variable
  validation, a plain-text dependency-chain preview, and Foreman
  JSON-node management (also from Project Settings). The header
  `Schedules` modal (viewer-hidden) lists schedules with next/last
  run, enable/disable, and Run Now with skipped-result surfacing,
  and creates/edits with cron presets (Hourly, Daily 02:00, Weekly
  Mon 09:00, Custom), client-side IANA timezone validation, and
  Task/Blueprint targets. All new strings ship in
  en/ja/zh-CN/zh-TW.

## Consequences

- Dependency structure is now a first-class, queryable projection
  for humans (DAG view) and agents (`kobo://projects/{id}/graph`),
  and `blockedBy` cycles are rejected with an actionable
  `cyclePath` instead of silently deadlocking readiness scheduling.
- Recurring work no longer needs an external cron: cadence,
  timezone, skip semantics, and failure state live with the
  schedule and are visible in the dashboard. The scheduler tick is
  the only firer, so a stopped API means missed runs collapse into
  a single catch-up firing on restart rather than replaying.
- Blueprint instantiation and schedule firing create Tasks through
  the same `TasksService.createTask` path as every other client, so
  routing, review policy, and attribution rules apply unchanged;
  schedule firings are attributed to the system scheduler.
- Known limits: graph responses cap at 2000 nodes and the DAG view
  renders at most 500 (both signalled, neither paginated);
  Blueprint instantiation compensation is best-effort, not
  transactional; schedules fire at tick granularity
  (`KOBO_SCHEDULER_INTERVAL_MS`, default 5s), not on the exact cron
  second.

## Hardening addendum (adversarial review M1–M12, cheap lows)

- **Graph-write integrity (M1–M3, M11):** `blockedBy` and
  `parentTaskId` updates are both rechecked after the write (whenever
  the field is present, even unchanged, so a same-value retry cannot
  mask a persisted cycle). Any recheck failure — cycle, DB error,
  graph-too-large — rolls back the **entire** written `$set`, so a
  rejected PATCH persists none of its fields and emits no event. The
  rollback is conditioned on the exact `stateVersion` just written
  and `archivedAt: null`, and the restore target is re-validated: if
  restoring the previous `blockedBy`/parent would itself close a
  cycle against the current graph, the safe empty `blockedBy`/null
  parent is restored instead. Parent cycles reject with
  `400 CYCLIC_PARENT`; the ancestor walk is capped at 1000 and fails
  closed beyond it (`409 PARENT_HIERARCHY_TOO_DEEP`). Archived
  non-completed blockers are rejected at write time (readiness only
  counts `completed`, so they would pin a Task `pending` forever);
  archived completed blockers stay valid. Graph/cycle-guard `$in`
  fan-out is chunked, and external blockers that are foreign or
  missing count as blocked in the graph without revealing their
  status to this Project's readers.
- **Slug shadowing (L1):** 24-hex Project/Playbook/Blueprint slugs
  are forbidden — id-or-slug resolution tries the ObjectId first, so
  such a slug would be shadowed by (and could shadow) another
  document's id. The web Blueprint/Playbook slug inputs mirror this.
- **Dashboard drafts and DAG cadence (M12, L6/L7/L13):** the
  Blueprints/Schedules modals reset only on the closed → open
  transition; a language switch never wipes a draft, and a Project
  switch while open reloads the list, keeps the draft/selection, and
  warns that instantiate/create (and project-scoped Blueprint saves)
  now target the current Project. DAG SSE refetch is filtered to the
  active Project and debounced with a 2s max-wait (no starvation
  under bursty events); a failed refetch keeps the rendered graph
  behind a refresh notice. Pan/zoom are bounded, fit-to-view
  replaces identity reset, DAG nodes show a visible focus ring, and
  modal validation strings are localized in all four locales. Pinch
  zoom remains deferred (a second pointer no longer hijacks a pan).

- **Schedule Blueprint scope (M4):** a Recurring Schedule may only
  target a global Blueprint or one in its own Project, enforced at
  schedule create/update and again on the resolved document at
  firing (the system actor otherwise bypasses both-Projects access).
  Deleting/moving a Blueprint, or editing its variables so a
  schedule's values no longer validate, disables referencing
  schedules with a surfaced `lastError`; deterministic firing
  failures (missing/moved Blueprint, invalid variables/template)
  likewise disable instead of failing every cadence. The Foreman
  fixes the target and re-enables.
- **Firing lifecycle (M5/M6):** schedule edit/delete (and Blueprint
  delete/move invalidating a schedule) return `409` while a fresh
  firing lock is held; bookkeeping that loses the lock emits no
  `schedule.triggered` and never reports `triggered: true`. The lock
  is heartbeated during firing, and the claim records a firing
  intent with incrementally-appended created Task ids, reconciled
  into `lastCreated*`/`runCount` by the next claim after a crash.
  Delivery is **at-most-once per slot**: a crash after claiming but
  before creating loses that slot (logged, not replayed); the
  residual duplicate window is a firer creating while its heartbeat
  cannot reach MongoDB for over 10 minutes.
- **Instantiation atomicity (M7):** nodes and wrapper are created
  held `pending` (sentinel `scheduledAt`) and activated only once
  the whole tree exists, so nothing is claimable mid-instantiation;
  the wrapper is `blockedBy` the leaf nodes and cannot be
  claimed/completed before its children finish. Compensation never
  cancels a Task that already started/finished; it is reported in
  `compensationFailedTaskIds`. A crash mid-instantiation leaves the
  partial tree pending/unclaimable rather than half-live.
- **Tick bounds (M8/M9):** per-schedule failures (claim and
  disable paths included) never abort the batch; Task creations per
  tick are bounded (200) with the backlog firing on later ticks;
  overlapping ticks are dropped by a reentrancy guard. PATCHing an
  unchanged cron/timezone no longer recomputes `nextRunAt`, and an
  enabled schedule with `nextRunAt: null` is repaired on PATCH/tick.
- **Dashboard containment (post-review UI fixes):** DAG node
  title/meta text is width-fitted with ellipsis (full text in the
  node tooltip) and clipped to the node box, so long meta lines
  cannot overflow. The shared `ModalDialog` shell keeps every
  dialog inside the viewport (`max-h-[calc(100dvh-2rem)]`) with a
  pinned title/close header; only the body scrolls and form action
  bars stay sticky at the body bottom.
- **Scopes/oracles (M10):** instantiate requires `tasks:read` in
  addition to `tasks:create` (the response contains the Blueprint
  contents), and parent-Task validation errors are generic for
  Artisans. Manual Run Now attributes created Tasks and the event
  to the triggering Foreman; scheduled firings remain
  `system/scheduler`.
