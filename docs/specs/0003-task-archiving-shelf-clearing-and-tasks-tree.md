---
id: SPEC-0003
title: 'Task Archiving, Completed Shelf Clearing & Dedicated Tasks Tree'
status: implemented
labels:
  - implemented
created: 2026-12-02
updated: 2026-12-13
---

# Task Archiving, Completed Shelf Clearing & Dedicated Tasks Tree

## Problem Statement

As work accumulates inside a Kobo `Project`, the Home (`/`) task list grows without bound because there is no `Task Archive` mechanism to retire finished `Tasks`. Both the task table and Kanban board flatten parent `Tasks` and `Subtasks` into a single undifferentiated list, obscuring hierarchical work breakdown and `Subtask` completion progress. Meanwhile, the 2D pixel-art `Workshop Stage` counts every `completed` `Task` in the active `Project`, causing the 12-slot `Completed Shelf` (`完成棚`) to saturate permanently after twelve completions and never clear when a Foreman wraps up one wave of work and starts the next.

## Solution

Introduce an orthogonal `Task Archive` lifecycle, reactive `Completed Shelf` clearing, a Workshop-first Home (`/`), and a dedicated hierarchical `Tasks Page` (`/tasks`):

1. **Orthogonal `archivedAt` Timestamp:** Add a nullable `archivedAt` timestamp on `Task` (plus `TaskSummary`, `SubtaskSummary`, and `TaskDetail`), preserving Kobo's 7-state lifecycle, `blockedBy` dependency satisfaction, and `subtaskRollup` counts without introducing an 8th `TaskStatus`.
2. **Reactive `Completed Shelf` (`完成棚`) & `Clear Shelf`:** Project only non-archived `completed` `Tasks` onto the `Completed Shelf` station across `Workshop Stage` and `Atelier`, and provide a one-click `Clear Shelf` action directly on `Workshop Stage` that archives eligible completed work and clears the pixel-art cabinet live via the `Workshop Event Stream`.
3. **Workshop-First Home (`/`):** Streamline `/` to focus on the live `Workshop Stage` (`Split` / `Stage` toggle) paired with active/unarchived work (including unarchived `completed` `Tasks` still sitting on the `Completed Shelf` so clicking the shelf station inspects them prior to clearing), while adding top navigation between **Workshop (`/`)**, **Tasks (`/tasks`)**, and **Atelier (`/atelier`)**.
4. **Dedicated `Tasks Page` (`/tasks`):** Provide a dedicated task management space owning `Tree` (default), `Kanban`, `Table`, and dependency `DAG` views (ADR 0022) alongside `Active`, `Archived`, and `All` archive scope tabs, featuring an arbitrary-depth recursive `Task` / `Subtask` tree, expand/collapse controls, `Subtask` rollup progress bars, muted ancestor context under search/status filters, inline `+ Subtask` creation, and subtree-safe Archive & Unarchive controls.

## User Stories

1. As a Foreman monitoring Home (`/`), I want archived `Tasks` excluded from the Home task list and `Workshop Stage` stations by default, so that the main workshop view stays focused on active and unarchived work rather than growing without bound.
2. As a Foreman inspecting the `Workshop Stage` after completing a batch of work, I want the `Completed Shelf` (`完成棚`) artifact stack to count only non-archived `completed` `Tasks`, so that clearing the shelf visually empties the pixel-art cabinet for the next wave of work.
3. As a Foreman clicking the `Completed Shelf` station on Home (`/`), I want unarchived `completed` `Tasks` to remain accessible in the Home list until cleared, so that I can inspect finished deliverables on the shelf before archiving them.
4. As a Foreman viewing the `Workshop Stage`, I want a one-click `Clear Shelf` button whenever at least one `completed` `Task` is eligible to archive (and hidden or disabled when none are archivable), so that I can sweep finished work into the `Task Archive` directly from the stage without accidental no-ops.
5. As a Foreman clicking `Clear Shelf` while an active parent `Task` has `completed` `Subtasks`, I want `Clear Shelf` to archive completed root trees and completed subtrees with no active ancestor, skip completed `Subtasks` under active parents, and show a clear notice reporting both archived and skipped counts, so that active parent trees are never fragmented prematurely.
6. As a Foreman archiving an individual `completed`, `cancelled`, or `failed` `Task`, I want it to move into the `Task Archive` while keeping its original `status` (`completed`, `cancelled`, or `failed`), so that final outcomes, analytics, and downstream `blockedBy` satisfaction remain intact.
7. As a Foreman attempting to archive an active `Task` (`pending`, `ready`, `in_progress`, or `awaiting_review`), I want the archive operation to be rejected with `409 Conflict`, so that unfinished work cannot disappear from the active `Task Pool`.
8. As a Foreman archiving a parent `Task` whose entire descendant subtree is archivable (`completed`, `cancelled`, or `failed`), I want archiving the parent to cascade cleanly across all unarchived descendants in one atomic operation, so that completed hierarchies archive together without manual child-by-child cleanup.
9. As a Foreman attempting to archive a parent `Task` that still has any active descendant (`pending`, `ready`, `in_progress`, or `awaiting_review`), I want the archive request to fail with `409 Conflict` and explain the blocking active descendant(s), so that active `Subtasks` are never hidden inside an archived parent.
10. As a Foreman viewing or interacting with an archived `Task`, I want it to be strictly read-only—rejecting field edits, claims, assignments, status posts, requeues, cancellations, review resolutions, and adding new `Subtasks` under it with `409 Conflict`—so that archived history remains immutable until explicitly restored.
11. As a Foreman unarchiving an archived parent `Task`, I want all archived descendants beneath it to be restored alongside it, so that the entire restored subtree becomes visible and actionable together in `Active` views.
12. As a Foreman unarchiving an archived child `Subtask`, I want any archived ancestor chain above it to be restored automatically as well, so that an active `Subtask` is never orphaned under an archived parent.
13. As a Foreman auditing a `Task`'s history, I want `'archived'` and `'unarchived'` events recorded in its chronological Activity Log, so that I have a complete record of when and by whom a `Task` entered or left the `Task Archive`.
14. As a Foreman inspecting an archived `Task` (via `/tasks` or a `blockedBy` reference in the `Task Inspector`), I want to see a clear archived banner with its `archivedAt` timestamp, read-only controls, and a one-click `Unarchive` button, so that its archived state is unmistakable and reversible.
15. As a Foreman navigating between **Workshop (`/`)**, **Tasks (`/tasks`)**, and **Atelier (`/atelier`)** via the header navigation, I want active-route indication, browser back/forward support, and direct-load SPA routing for `/tasks`, so that I can jump directly to any workspace space or bookmark `/tasks`.
16. As a Foreman switching between `/`, `/tasks`, and `/atelier`, I want my active `Project`, live `Workshop Event Stream` connection, and open `Task Inspector` modal to stay intact, so that navigating between spaces never loses context or drops real-time updates.
17. As a Foreman on Home (`/`), I want a streamlined `Split` / `Stage` toggle focused on the live `Workshop Stage` and active/unarchived list, while dedicated full-page `Kanban` and `Table` task browsing lives on `/tasks`, so that Home stays calm and stage-centric.
18. As a Foreman switching the active `Project` while on `/tasks`, I want the selected archive scope (`Active`, `Archived`, or `All`) and hierarchical view to refresh for the newly chosen `Project`, so that cross-project task inspection works seamlessly.
19. As a Foreman opening `/tasks`, I want the `Tree` view and `Active` scope selected by default, rendering root `Tasks` with recursive arbitrary-depth `Subtask` nesting, indentation, status/priority/assignee badges, and descendant rollup progress indicators (`completed / total`), so that multi-level work breakdown is immediately legible.
20. As a Foreman exploring a deep hierarchy in the `/tasks` `Tree` view, I want per-node expand/collapse toggles plus `Expand All` and `Collapse All` controls, so that I can zoom in on a single branch or inspect the full tree effortlessly.
21. As a Foreman filtering `/tasks` in `Tree` view by search text or `TaskStatus`, I want matching `Subtasks` to remain in-place beneath muted, auto-expanded ancestor rows (and any task whose parent lies outside the loaded scope to promote cleanly as a visible root), so that filter matches never lose structural context or vanish.
22. As a Foreman decomposing work inside the `/tasks` `Tree` view, I want an inline `+ Subtask` action on any non-archived row, so that I can create child `Subtasks` rapidly in context without opening a separate modal flow.
23. As a Foreman managing lifecycle retirement from `/tasks`, I want row-level `Archive` (for archivable subtrees) and `Unarchive` (for archived items) actions with inline error feedback if blocked, so that I can tidy lists directly from the tree or table.
24. As a Foreman switching views or scopes on `/tasks`, I want to toggle between `Tree`, `Kanban`, `Table`, and `DAG` layouts across `Active`, `Archived`, and `All` tabs, and see clear empty-state messages when a scope has no matching `Tasks`, so that every view mode remains informative.
25. As a Foreman opening the `Atelier` (`/atelier`) in live mode, I want the full-room pixel-art `Completed Shelf` and other stations to ignore archived `Tasks` just like `Workshop Stage`, while `Director Mode` rehearsal continues to operate independently without altering real `Tasks`, so that visual state stays consistent across both rooms.
26. As a Foreman with multiple Dashboard tabs open, I want `task.archived` and `task.unarchived` events on the `Workshop Event Stream` (SSE) to immediately clear the `Completed Shelf`, update active/archived lists, and refresh open `Task Inspector` modals, so that every open view stays synchronized without manual reloads.
27. As an Artisan querying `list_tasks` or reading `kobo://projects/{projectId}/tasks` via MCP, I want archived `Tasks` excluded by default (`archived = 'active'`) while retaining optional `archived = 'archived' | 'all'` filtering, and I want archive/unarchive/`Clear Shelf` actions excluded from Artisan MCP tools, so that Artisan context stays lean and archive governance remains strictly with Foremen.
28. As a Foreman operating Kobo with authentication enabled (`KOBO_REQUIRE_AUTH`), I want archive, unarchive, and `Clear Shelf` endpoints to enforce Foreman-only authorization, so that Artisan API keys cannot archive or clear workshop history.
29. As a Foreman using Kobo in English, Japanese, Simplified Chinese, or Traditional Chinese, I want all new navigation links, `Clear Shelf` controls, `Tree` / `Active` / `Archived` / `All` labels, rollup indicators, inline `+ Subtask` actions, archived banners, and conflict messages translated across all four locales (`en`, `ja`, `zh-CN`, `zh-TW`), so that the interface remains fully localized.

## Implementation Decisions

### 1. Shared Domain Contracts

- **Orthogonal `archivedAt` Property:** Extend `Task`, `TaskSummary`, `SubtaskSummary`, and `TaskDetail` with `archivedAt: string | null`. Active (unarchived) `Tasks` have `archivedAt: null`; archived `Tasks` carry an ISO-8601 timestamp string.
- **Preserved 7-State Lifecycle & Archive Eligibility:** Keep `TASK_STATUSES`, `ALLOWED_TASK_TRANSITIONS`, `isTerminalTaskStatus`, and `computeSubtaskRollup` unchanged. Add `ARCHIVABLE_TASK_STATUSES` (`['completed', 'cancelled', 'failed']`) and an `isArchivableTaskStatus(status)` helper.
- **Query, Event & Activity Contracts:**
  - Add `TASK_ARCHIVE_FILTERS` (`['active', 'archived', 'all']`) and `TaskArchiveFilter`, plus optional `archived?: TaskArchiveFilter` (defaulting to `'active'`) on `ListTasksQuerySchema`.
  - Add `'task.archived'` and `'task.unarchived'` to `WORKSHOP_EVENT_TYPES` (which automatically updates the computed `KOBO_SCHEMA_VERSION` fingerprint).
  - Add `'archived'` and `'unarchived'` to `ACTIVITY_KINDS`.
  - Define request/response schemas and TypeScript types for archive operations:
    - `ArchiveCompletedTasksSchema` (`{ projectId?: string }`) and `ArchiveCompletedResult` (`{ archivedCount: number; archivedIds: string[]; skippedActiveParentCount: number }`).
    - `ArchiveTaskResult` (`{ task: Task; archivedIds: string[] }`) and `UnarchiveTaskResult` (`{ task: Task; unarchivedIds: string[] }`).

### 2. Workshop Backend (Persistence, REST API, SSE & Webhooks)

- **Task Persistence Schema:** Add nullable `archivedAt` (`Date | null`, default `null`) to the MongoDB `TaskModel` schema, indexed with a compound `{ projectId: 1, archivedAt: 1, status: 1 }` index for fast active queries and `Clear Shelf` evaluations. Update DTO mappers (`toTaskDto`, `toTaskSummaryDto`, `SubtaskSummary`) to serialize `archivedAt` as ISO-8601 string or `null`.
- **Default-Active Query Filtering (`GET /api/tasks`):** Normalize the `archived` query parameter (defaulting to `'active'`):
  - `'active'` filters `archivedAt: null`.
  - `'archived'` filters `archivedAt: { $ne: null }`.
  - `'all'` applies no `archivedAt` filter.
- **Foreman-Only Archive Endpoints:** Expose three `@ForemanOnly()` REST actions on `TasksController`:
  - `POST /api/tasks/:id/archive`: Traverses the target `Task`'s descendant subtree via `parentTaskId`. If the target is already archived, returns idempotently without changing `archivedAt`. If any unarchived node in the target's subtree has a non-archivable status (`pending`, `ready`, `in_progress`, `awaiting_review`), throws `409 Conflict` listing blocking active descendant IDs/titles. Otherwise stamps `archivedAt = now` on every unarchived node in the subtree, records `'archived'` `TaskActivity` entries, emits `'task.archived'` events (driving SSE and outbound `Lifecycle Webhooks`), and returns `ArchiveTaskResult`.
  - `POST /api/tasks/:id/unarchive`: Traverses both the target's archived descendants and its archived ancestor chain (`parentTaskId` upward). Clears `archivedAt = null` across the target, all archived descendants, and all archived ancestors (guaranteeing no active child is orphaned under an archived parent), records `'unarchived'` `TaskActivity` entries, emits `'task.unarchived'` events, and returns `UnarchiveTaskResult`.
  - `POST /api/tasks/archive-completed`: Accepts optional `projectId` (resolving the `default` project when omitted). Evaluates unarchived `completed` `Tasks` in the `Project`, archives every eligible completed subtree whose descendants are all archivable and whose ancestor chain has no active (non-archivable) parent, skips any `completed` `Subtask` under an active parent (incrementing `skippedActiveParentCount`), emits `'task.archived'` events for archived items, and returns `ArchiveCompletedResult`.
- **Read-Only Guard & Parent Integrity:**
  - Reject mutations on archived `Tasks` (`updateTask`, `claimTask`, `claimNextTask`, `assignTask`, `postStatus`, `requestReview`, `resolveReview`, `completeTask`, `failTask`, `releaseTask`, `cancelTask`, `requeueTask`) with `409 Conflict`.
  - Reject creating a `Subtask` or reparenting a `Task` under an archived parent (`archivedAt !== null`) with `409 Conflict`.
  - Enforce same-project membership and cycle detection when assigning `parentTaskId` on creation or update.

### 3. MCP Server Boundary

- **Default-Active Listing & Resources:** `list_tasks` inherits the optional `archived` parameter from `ListTasksQuerySchema` and defaults to `'active'` when omitted, keeping `list_tasks` and `kobo://projects/{projectId}/tasks` free of archived clutter while still permitting explicit `archived: 'archived' | 'all'` queries.
- **Foreman-Only Archive Boundary:** Archive, unarchive, and `Clear Shelf` remain strictly `@ForemanOnly()` REST operations in the Workshop Backend and are intentionally not added as Artisan MCP tools.

### 4. Scene Projection, `Workshop Stage` & `Atelier`

- **Unarchived Scene Projection:** Filter out any `Task` with `archivedAt !== null` at the entry of `projectWorkshopScene` so `scroll_board`, `workbenches`, `review_counter`, and `completed_shelf` counts and station `taskIds` reflect unarchived work only. `stackedArtifactCount` computes `Math.min(12, unarchivedCompletedTasks.length)`, causing the cached `Completed Shelf` pixel atlas to shrink or empty cleanly to `0` upon archiving.
- **One-Click `Clear Shelf` on `Workshop Stage`:** Display a `Clear Shelf` action button on `Workshop Stage` whenever at least one unarchived `completed` `Task` is archivable (completed root or completed subtree with no active parent). Invoking it calls `archiveCompleted` for the active `Project` and presents an accessible, localized status banner summarizing how many `Tasks` were cleared (and how many completed `Subtasks` under active parents were skipped when `skippedActiveParentCount > 0`).
- **Atelier Parity:** Live `Atelier` mode shares the updated `Scene Projection` automatically while `Director Mode` remains isolated and non-mutating.

### 5. Navigation, Home (`/`) & Dedicated `Tasks Page` (`/tasks`)

- **Client-Side Routing & Header Navigation:** Extend the pathname router (`KoboRoute`) to `'/' | '/tasks' | '/atelier'` (relying on the existing unified static SPA fallback for direct `/tasks` loads). Add header navigation links for **Workshop (`/`)**, **Tasks (`/tasks`)**, and **Atelier (`/atelier`)** with `aria-current="page"` state.
- **Workshop-First Home (`/`):** Simplify Home (`/`) to a `Split` / `Stage` toggle pairing `Workshop Stage` with the active/unarchived task list (loading `archived: 'active'` so unarchived `completed` `Tasks` remain inspectable from the `Completed Shelf` station until cleared). Clicking `Tasks` in the header navigates to `/tasks`.
- **Dedicated `Tasks Page` (`/tasks`):**
  - **Archive Scope Tabs:** `Active` (default, `archived: 'active'`), `Archived` (`archived: 'archived'`), and `All` (`archived: 'all'`). Switching tabs or switching the active `Project` refreshes the task list for that scope through `Workshop Context & Provider`.
  - **View Mode Switcher:** `Tree` (default), `Kanban`, `Table`, and `DAG` (ADR 0022; archive/search filters do not apply in DAG mode), sharing the search and `TaskStatus` filter bar otherwise.
  - **Recursive `Task Tree`:** Builds an arbitrary-depth forest via `parentTaskId` (promoting items whose parent is outside the loaded scope to visible roots). Displays per-node expand/collapse (`aria-expanded`), `Expand All` / `Collapse All` toolbar actions, depth indentation, status/priority/assignee badges, recursive descendant rollup progress (`completed / total`), inline `+ Subtask` creation on non-archived rows, and row-level `Archive` / `Unarchive` actions.
  - **Muted Ancestor Filter Context:** When search text or a status filter is active in `Tree` view, auto-expands ancestor paths to matching descendants and renders non-matching ancestors in a muted visual treatment so hierarchy context remains clear.
- **Task Inspector, Live SSE & 4-Locale i18n:**
  - `Task Inspector Modal` displays an archived banner with `archivedAt`, disables editing/requeue/assign/cancel/subtask-creation when archived, and exposes `Archive` (for unarchived archivable tasks) and `Unarchive` (for archived tasks) with inline `409 Conflict` error reporting.
  - `Workshop Event Stream` client handles `task.archived` and `task.unarchived` SSE events to remove newly archived tasks from `'active'` views (immediately clearing the `Completed Shelf`), retain/update them in `'archived'` or `'all'` scopes, and sync any open `Task Inspector Modal`.
  - Ship complete translations across all four Dashboard locales (`en`, `ja`, `zh-CN`, `zh-TW`).

## Testing Decisions

### What Makes a Good Test

- **Test External Behavior Only:** Assert observable HTTP status codes and payloads, MongoDB-backed API/MCP contracts, emitted SSE `Workshop Event Stream` events, outbound webhook deliveries, accessible DOM roles/text/buttons (`aria-expanded`, `aria-current`, `disabled`), and deterministic `Scene Projection` outputs—never internal service helpers, Mongoose query internals, or Canvas pixel buffers.
- **Minimal Boundary Substitution:** Keep real MongoDB (isolated per-suite database), Express routing, `@modelcontextprotocol/client`/`server` v2 framing, and React component trees intact; substitute only the wall-clock `Clock` adapter and ephemeral local webhook listener at the system seam, and only the Workshop Transport adapter at the frontend seam.

### Agreed Testing Seams & Modules Under Test

1. **Workshop System Seam** _(MCP Client + Foreman HTTP/SSE → Live Workshop Backend + Isolated Test MongoDB)_:
   - Exercises **Shared Domain Contracts**, **Workshop Backend**, and **MCP Server** together.
   - Covers:
     - Default exclusion of archived `Tasks` in `GET /api/tasks` and MCP `list_tasks` (`archived = 'active'`), plus `archived = 'archived'` and `archived = 'all'` queries.
     - `POST /api/tasks/:id/archive` subtree cascading for archivable trees (`completed`, `cancelled`, `failed`), `409 Conflict` rejection when any descendant is active (`pending`, `ready`, `in_progress`, `awaiting_review`), and `'archived'` activity logging.
     - `POST /api/tasks/archive-completed` archiving completed root trees while skipping completed `Subtasks` under active parents and reporting `skippedActiveParentCount`.
     - `POST /api/tasks/:id/unarchive` restoring archived descendants and auto-restoring archived ancestors when unarchiving a child.
     - Read-only `409 Conflict` enforcement on archived `Tasks` (edits, claims, status posts, requeues, and subtask creation) and same-project / cycle validation on `parentTaskId`.
     - `@ForemanOnly()` authorization enforcement on archive endpoints when auth is enabled, plus `task.archived` and `task.unarchived` SSE & webhook emissions.
2. **Dashboard, Workshop Stage, Tasks Page & Atelier Seam** _(Top-level React `<App />` against a Fake Workshop Transport + Deterministic `Scene Projection`)_:
   - Exercises **Workshop Web Dashboard**, **Workshop Stage**, **Tasks Page**, **Atelier**, **Scene Projection**, and **Shared Domain Contracts** together.
   - Covers:
     - `Scene Projection` excluding archived `Tasks` and resetting `stackedArtifactCount` / `completed_shelf.count` to `0` upon archiving.
     - Clicking `Clear Shelf` on `Workshop Stage`, clearing the shelf projection, and displaying skipped-subtask feedback when `skippedActiveParentCount > 0`.
     - Navigation across `/`, `/tasks`, and `/atelier` preserving active `Project` and live SSE state, with `/` showing active/unarchived work (`Split` / `Stage`).
     - `/tasks` defaulting to `Tree` view + `Active` tab, rendering recursive multi-level `Subtask` nesting with rollup progress badges, `Expand All` / `Collapse All`, muted ancestor context under search/status filtering, and inline `+ Subtask` creation.
     - Switching between `Active | Archived | All` tabs and `Tree | Kanban | Table | DAG` views, Project switching on `/tasks`, row-level and `Task Inspector` Archive/Unarchive flows, read-only enforcement on archived `Tasks`, live `task.archived` / `task.unarchived` SSE reactivity, and 4-locale localization (`en`, `ja`, `zh-CN`, `zh-TW`).

### Prior Art

- Extends Kobo's two established high-level integration seams (the live MongoDB/Express/MCP **Workshop System Seam** and the top-level React `<App />` + projection **Dashboard, Workshop Stage & Atelier Seam**) without introducing any new test seams.

## Out of Scope

- Time-based automatic archiving (cron/TTL auto-archiving after N days).
- `Project`-level archiving or deleting `Projects`.
- Hard-deleting `Tasks` or `TaskActivity` documents from MongoDB.
- Exposing archive, unarchive, or `Clear Shelf` tools in the `@kobo/mcp` server for AI `Artisans`.
- Drag-and-drop reparenting of `Tasks` inside the `/tasks` `Tree` view.
- Modifying the 7-state `Task` lifecycle machine (`ADR 0002`).

## Further Notes

- **Domain Glossary & ADR Alignment:** Introduces `Task Archive` and `Tasks Page` in the Context Glossary and Domain Glossary, clarifies `Completed Shelf` (`完成棚`) as displaying unarchived `completed` `Tasks` until cleared, and is backed by `ADR 0017` alongside `ADR 0002`, `ADR 0005`, `ADR 0007`, `ADR 0010`, `ADR 0012`, and `ADR 0015`.
