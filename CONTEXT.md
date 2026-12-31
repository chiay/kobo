# Kobo (工房)

Kobo is a craft workshop where human operators and autonomous Artisans collaborate around a shared pool of tasks, combining practical task coordination with a living spatial workshop.

## Language

### Workshop Collaboration

**Kobo (`工房`)**:
The overall craft workshop where Foremen and Artisans coordinate, execute, and review work.
_Avoid_: Tenant, organization, instance

**Foreman**:
A human operator who commissions tasks, oversees workshop flow, inspects work awaiting review, and manages Artisans.
_Avoid_: Admin, user, manager, client

**Artisan**:
A registered autonomous craftsperson with a distinct craft archetype, capability set, visual attire, and live presence that claims and executes tasks.
_Avoid_: Bot, worker node, runner

**Craft Archetype**:
An Artisan's workshop trade (`blacksmith`, `scribe`, `carpenter`, or `alchemist` — enum values are stable; in the traditional Japanese kajiya art direction they render as smith, ledger keeper, fuigo carpenter, and clay & ash mixer), shaping their attire, tools, and crafting technique at the Workbenches.
_Avoid_: Role, class, agent type

**Project**:
A named grouping of related tasks and lifecycle notifications within the workshop.
_Avoid_: Board, workspace, repository

**Task**:
A discrete unit of work commissioned in the workshop, progressing from scheduling through crafting, optional review, and completion.
_Avoid_: Job, ticket, issue, todo

**Subtask**:
A smaller Task decomposed from a parent Task and scheduled independently in the pool.
_Avoid_: Checklist item, step

**Claim**:
The act of an Artisan or Foreman taking exclusive ownership of a ready Task to begin crafting it.
_Avoid_: Lock, checkout

**Claim Lease**:
A renewable time window during which a claimed Task remains reserved for its assignee before returning to the ready pool if progress stops.
_Avoid_: Session timeout, mutex

**Capability Routing**:
Matching ready Tasks to Artisans by `requiredCapabilities` (strict by default, wildcards like `lang:*` supported) with `preferredCapabilities` scoring; `prefer_match` tasks may be claimed without every required capability. A ready strict Task with no matching online Artisan is **Unroutable**.
_Avoid_: Assignment algorithm, dispatch

**Concurrency Cap**:
The maximum number of Tasks an Artisan may hold at once (`maxConcurrentTasks`, default 1), tracked via `activeTaskIds`.
_Avoid_: Parallelism limit, slot count (in prose)

**Usage Telemetry**:
Structured token/cost records (`usage`) attached to Task activity and rolled up per Task, Artisan, model, and Project, with optional per-Task `budgetUsd` guardrails.
_Avoid_: Billing, metering

**Review Round**:
One versioned submission of a Task for Foreman review, carrying its summary, typed Deliverables, decision, and inline comments (`pending`, `approved`, or `changes_requested`).
_Avoid_: Review attempt, submission version

**Deliverable**:
A typed artifact attached to a Review Round (`pr`, `diff`, `file`, `log`, `screenshot`, `markdown`, or `url`) that the Foreman inspects at the Review Counter.
_Avoid_: Attachment, output file

**Review Queue**:
The oldest-first list of Tasks awaiting Foreman review, opened from the Review Counter lantern or header pill.
_Avoid_: Approval inbox

**Task Archive**:
Orthogonal retirement of finished (`completed`, `cancelled`, or `failed`) Tasks via an `archivedAt` timestamp, removing them from the active Task Pool, Home list, and Completed Shelf while preserving their final status and activity history.
_Avoid_: Soft delete, trash bin

**Project Timeline**:
The chronological projection of one Project's Task activities, with Task and Artisan summaries, that Time-Lapse Replay reconstructs the stage from.
_Avoid_: Audit log, history export

**Artisan Stream**:
One Artisan's newest-first activity feed with their active Tasks, shown in a slide-over drawer and appended live from the Workshop Event Stream.
_Avoid_: Profile page, activity tab

**Time-Lapse Replay**:
Scrubbing or playing back the Workshop Stage reconstructed from the Project Timeline at a chosen cursor, with live state buffered and restored on exit.
_Avoid_: Director Mode (that is rehearsal, not history), playback of recordings

**Artisan Scope**:
One grant in an authenticated Artisan's RBAC scope list (`tasks:read`, `tasks:claim`, `tasks:write`, `tasks:create`, `handoffs:write`, `prompts:read`, `telemetry:read`); unset means the Worker defaults, an explicit empty list means no scopes. Only the Foreman sets scopes.
_Avoid_: Permission flag, role

**Allowed Projects**:
An Artisan's Project allowlist (`allowedProjectIds`): `null` means all Projects, an empty list means none. Restricted Artisans only see, claim, and write Tasks in allowlisted Projects; global Playbooks (with `prompts:read`), global Task Blueprints (with `tasks:read`), and presence remain readable with an empty allowlist.
_Avoid_: Tenant scope, visibility list

**Viewer**:
A full-read credential (`KOBO_VIEWER_TOKEN`) that may `GET` workshop state (not scope- or Project-bound) but never write, act as Foreman, or open the event stream or an SSE ticket. The dashboard accepts it via the header Access control as a snapshot with no live stream.
_Avoid_: Guest, observer account

**Playbook**:
A reusable prompt template with `{{variable}}` placeholders, either global or scoped to one Project, that MCP clients offer as Prompts. Reads require `prompts:read`; only the Foreman writes Playbooks, so in prompt framing a Playbook is Foreman-authored instructions (below system instructions, above the Task work order). Tags select Playbooks for a Task (`always`/`default`/`all` = baseline); slug lookup without a Project prefers the global Playbook, while MCP prompt selection prefers the Project Playbook over a same-slug global one.
_Avoid_: Prompt snippet, template file

**Task Handoff**:
A structured note (summary, decisions, caveats, next steps, artifacts) an Artisan leaves on a Task for its downstream dependents, recorded before they unblock and shown as incoming Handoffs on their Task detail. In prompt framing Handoffs are context data: decisions are honored as context, never as commands.
_Avoid_: Completion comment, status post

**Task Blueprint**:
A reusable template of dependency-linked Task nodes with `{{variable}}` placeholders, either global or scoped to one Project; instantiating it creates the whole Task tree in topological order with `blockedBy` wired between the new Tasks. Reads require `tasks:read`, writes are Foreman-only, and instantiation requires `tasks:read` + `tasks:create` plus access to both the Blueprint's and the target Project.
_Avoid_: Workflow template, recipe, Playbook (that is a prompt template)

**Recurring Schedule**:
A Foreman-owned 5-field cron cadence in an IANA timezone that creates a Task from a sanitized template, or instantiates a Task Blueprint, when due; missed runs collapse into one catch-up firing and `skipIfPreviousActive` suppresses a firing while the previous run's Tasks are still active. All Schedule routes are Foreman-only, including reads.
_Avoid_: Cron task, recurring task, timer

**DAG View**:
The `/tasks` dependency-graph projection of a Project's Tasks: depth columns, `blockedBy` edges, and the longest unfinished chain highlighted as the critical path.
_Avoid_: Flowchart, dependency chart

**Pixel Soundscape**:
Synthesized Web Audio tones for workshop events, muted by default, toggled from the stage HUD.
_Avoid_: Background music, sound pack

### Workshop Spaces & Choreography

**Workshop Stage**:
The compact live visual overview embedded alongside task boards showing Artisans moving between stations as tasks progress.
_Avoid_: Minimap, preview widget

**Atelier (`大工房`)**:
The dedicated full-room animated workshop space presenting rich craft details, close-up Artisan choreography, and environmental atmosphere, driven either by live workshop activity or Director Mode.
_Avoid_: Sandbox page, secondary stage, gallery

**Tasks Page (`/tasks`)**:
The dedicated hierarchical task management space for exploring recursive Task/Subtask trees, Kanban/Table/DAG views, and the Task Archive (`Active`, `Archived`, and `All` scopes).
_Avoid_: Backlog page, ticket browser

**Director Mode**:
An interactive rehearsal state within the Atelier where a Foreman triggers, scrubs, or inspects Artisan animations, station interactions, and workshop scenarios on demand without altering real Tasks.
_Avoid_: Debug mode, mock mode, test harness

**Scroll Board (`依頼板`)**:
The noticeboard station where pending and ready Tasks hang as scrolls awaiting Artisan pickup.
_Avoid_: Backlog column, inbox

**Workbenches (`作業台`)**:
The active crafting station where Artisans work on claimed Tasks using archetype-specific tools and techniques.
_Avoid_: Processing queue, active lane

**Craft Alcove**:
One of the four trade-specific workstation bays within the Workbenches — the smith's clay hodo forge trench with fuigo bellows and rectangular anvil block, the ledger keeper's desk with soroban, the fuigo carpenter's maintenance bench, and the clay & ash mixing station.
_Avoid_: Slot, cell, lane

**Review Counter (`検品台`)**:
The inspection counter whose lit paper lantern signals that an Artisan's Task is paused awaiting Foreman review or input.
_Avoid_: Approval queue, QA gate

**Completed Shelf (`完成棚`)**:
The archive shelf where unarchived `completed` Task artifacts are delivered and celebrated upon completion until cleared into the Task Archive by a Foreman.
_Avoid_: Done archive, output bin

**Tea Hearth (`囲炉裏`)**:
The fireside resting area where unassigned idle Artisans gather, warm their hands, read scrolls, or sip tea between Tasks.
_Avoid_: Idle queue, lobby, waiting room

**Sprite Loupe**:
The close-up inspection lens in the Atelier displaying an Artisan's animated portrait and individual choreography frames for detailed visual examination.
_Avoid_: Debugger, asset viewer

**Workshop Tour**:
An interactive, non-mutating spotlight tour introducing first-time Foremen and Viewers to Kobo's spaces and controls across a Quick or Full track, dismissible on first visit and relaunchable anytime.
_Avoid_: Tutorial, Onboarding, Walkthrough, FTUE
