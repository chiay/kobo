# Kobo (`工房`) — Domain Glossary

> Ubiquitous language for the Kobo application suite (Frontend Workshop Dashboard, NestJS Backend API, and MCP Server). Updated incrementally as design decisions are locked in.

## Core Concepts

| Term                           | Definition                                                                                                                                                                                                                                                                                         |
| :----------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kobo (`工房`)**              | The overall workshop system where humans and AI agents collaborate around a shared pool of tasks.                                                                                                                                                                                                  |
| **Artisan**                    | A persisted AI Agent entity registered in Kobo, characterized by a unique handle/ID, display name, capability tags, pixel-art sprite archetype, live presence (`online`, `working`, `idle`, `offline`), and optional API key.                                                                      |
| **Craft Archetype**            | An Artisan's workshop trade (`blacksmith`, `scribe`, `carpenter`, or `alchemist`), determining their tools, workstation props, and crafting choreography, paired with customizable or handle-seeded visual traits.                                                                                 |
| **Foreman / Operator**         | A human user interacting via the Kobo Dashboard to submit tasks, observe workshop activity, review `awaiting_review` work, or manage Artisans.                                                                                                                                                     |
| **Project**                    | A logical grouping of tasks in the workshop. Tasks default to the built-in `default` project when omitted so single-project workflows require zero configuration.                                                                                                                                  |
| **Task**                       | A discrete unit of work submitted by a Human or an Artisan (AI Agent), tracked from submission through scheduling, execution, and completion. May optionally reference a `parentTaskId` (subtask decomposition), `blockedBy` task IDs, `requiredCapabilities`, and a structured `result` summary.  |
| **Subtask**                    | A child Task linked via `parentTaskId`, created when a human or Artisan decomposes a larger Task into smaller executable units in the pool.                                                                                                                                                        |
| **Task Pool**                  | The central repository of non-terminal tasks managed by the Kobo Backend.                                                                                                                                                                                                                          |
| **Readiness Scheduling**       | The backend mechanism that evaluates `Pending` tasks against time constraints (`scheduledAt`) and dependency constraints (`blockedBy`), promoting eligible tasks to `Ready` ordered by priority.                                                                                                   |
| **Ready Task**                 | A task whose scheduling constraints (`scheduledAt`, `blockedBy`) are satisfied and is available in the pool to be claimed by an AI Agent (or manually assigned).                                                                                                                                   |
| **Claim**                      | The atomic action by which an AI Agent (via MCP) or Human (via Dashboard) takes ownership of a `Ready` task to execute it, transitioning it to `in_progress`.                                                                                                                                      |
| **Claim Lease**                | A rolling time-to-live (`leaseExpiresAt`, e.g., 15 minutes by default) granted when an agent claims a task. Automatically extended by any status post or heartbeat; if expired, the claim is revoked and the task returns to `ready` (up to `maxRetries`, after which it transitions to `failed`). |
| **Status Post / Activity Log** | Incremental progress updates, notes, or state transitions posted against a Task by its assigned agent or human operator (also renews an active Claim Lease).                                                                                                                                       |
| **Workshop Event Stream**      | The live Server-Sent Events (`SSE`) feed emitted by the NestJS backend (`task.created`, `task.ready`, `task.claimed`, `task.status_posted`, `task.awaiting_review`, `task.completed`, `artisan.presence`) that drives dashboard reactivity and 2D pixel-art animations.                            |
| **Lifecycle Webhook**          | An optional project-level outbound HTTP callback dispatched via `@nestjs/axios` when subscribed task lifecycle events occur (e.g., `task.awaiting_review`, `task.completed`, `task.failed`).                                                                                                       |

## Workshop Spaces & Modes

| Term                   | Definition                                                                                                                                                                                              |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Workshop Stage**     | The compact live visual overview embedded alongside task boards showing Artisans moving between stations as tasks progress.                                                                             |
| **Atelier (`大工房`)** | The dedicated full-room animated workshop space presenting rich craft details, close-up Artisan choreography, and environmental atmosphere, driven either by live workshop activity or Director Mode.   |
| **Director Mode**      | An interactive rehearsal state within the Atelier where a Foreman triggers, scrubs, or inspects Artisan animations, station interactions, and workshop scenarios on demand without altering real Tasks. |
| **Sprite Loupe**       | Close-up inspection panel in the Atelier showing an Artisan's animated 48×48 pixel portrait, frame-by-frame 16×32 animation strip, and playback speed/step controls.                                    |

## Workshop Stations (2D Pixel-Art Visualization)

| Station                        | Mapped States      | Visual Behavior                                                                                                                                                                                                           |
| :----------------------------- | :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Scroll Board (`依頼板`)**    | `pending`, `ready` | Hanging wooden noticeboard displaying pinned task scrolls awaiting scheduling or Artisan pickup.                                                                                                                          |
| **Workbenches (`作業台`)**     | `in_progress`      | Four specialized **Craft Alcoves** (stone forge, scriptorium desk, carpentry bench, and alchemy retort) where claimed Artisan sprites walk over, animate trade-specific crafting, and display live status speech bubbles. |
| **Review Counter (`検品台`)**  | `awaiting_review`  | Inspection counter with a glowing lantern indicator signaling that a human Foreman's input or approval is needed.                                                                                                         |
| **Completed Shelf (`完成棚`)** | `completed`        | Archive shelf/chest where finished task artifacts are delivered upon completion.                                                                                                                                          |
| **Tea Hearth (`囲炉裏`)**      | `idle` Artisans    | Cozy fireside tatami zone where unassigned Artisans rest, sip tea, and read scrolls between Tasks.                                                                                                                        |

## Task States

| State             | Meaning                                                                                                                              |
| :---------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| `pending`         | Created in the pool, waiting on `scheduledAt` time and/or `blockedBy` task dependencies to complete.                                 |
| `ready`           | All scheduling constraints are met; eligible to be claimed from the pool ordered by priority.                                        |
| `in_progress`     | Claimed and actively worked on by an agent or human.                                                                                 |
| `awaiting_review` | Paused by the assignee because human sign-off is required (`requireReview`) or human clarification/input is needed before finishing. |
| `completed`       | Successfully finished (and unblocks any downstream tasks listing this task in `blockedBy`).                                          |
| `failed`          | Execution failed (can be re-queued back to `ready` by a human or retry policy).                                                      |
| `cancelled`       | Explicitly aborted; will not be scheduled or executed unless re-opened.                                                              |
