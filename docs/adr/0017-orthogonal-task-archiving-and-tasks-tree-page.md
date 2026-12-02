# ADR 0017: Orthogonal Task Archiving, Reactive Shelf Clearing, and Dedicated Tasks Tree Page

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

In long-lived Kobo `Projects`, finished `Tasks` accumulate indefinitely in the Home (`/`) task list because the system has no archive boundary. Meanwhile, `TaskTable` and `KanbanBoard` flatten parent `Tasks` and `Subtasks` into a single list, obscuring multi-level decomposition and `Subtask` rollups. On the 2D pixel-art `Workshop Stage`, `projectWorkshopScene` counts every `completed` `Task` in the `Project` (`Math.min(12, completedTasks.length)`), causing the 12-slot `Completed Shelf` (`完成棚`) to saturate permanently and never clear for the next wave of work.

Adding an 8th `archived` value to `TaskStatus` (`ADR 0002`) would erase whether an archived `Task` ended as `completed`, `cancelled`, or `failed`, break `subtaskRollup` counts, and complicate `blockedBy` dependency satisfaction checks (since only `completed` satisfies downstream blockers).

## Decision

1. **Orthogonal `archivedAt` Timestamp:** Record archiving via a nullable `archivedAt` timestamp (`Date | null` in MongoDB, ISO `string | null` in `@kobo/shared`) rather than an 8th `TaskStatus`. Original terminal/failed outcomes (`completed`, `cancelled`, `failed`) remain intact for auditability, dependency checks, and `Subtask` rollups.
2. **Subtree-Safe Foreman Archiving & Unarchiving Invariants:**
   - Archivable statuses are `completed`, `cancelled`, and `failed`.
   - Archiving a parent `Task` cascades to its entire descendant subtree **only** if every descendant is archivable; otherwise the API rejects the operation with `409 Conflict`.
   - `Clear Shelf` (`POST /api/tasks/archive-completed`) archives completed root trees and completed subtrees whose ancestor chain has no active parent, while skipping `completed` `Subtasks` under an active parent and returning `skippedActiveParentCount`.
   - Archived `Tasks` are strictly read-only (`409 Conflict` on edits, claims, assignments, status posts, requeues, or adding new `Subtasks`).
   - Unarchiving a `Task` restores all archived descendants below it and auto-restores any archived ancestor chain above it so no active child is ever orphaned under an archived parent.
3. **Default-Active REST/MCP Queries & Foreman-Only Boundary:** `GET /api/tasks` and MCP `list_tasks` accept `archived = 'active' | 'archived' | 'all'`, defaulting to `'active'` (`archivedAt === null`). Archive, unarchive, and `Clear Shelf` endpoints are `@ForemanOnly()` REST actions emitting `task.archived` and `task.unarchived` SSE/webhook events and are intentionally omitted from the Artisan MCP toolset.
4. **Reactive `Completed Shelf` (`完成棚`):** `projectWorkshopScene` projects only non-archived `Tasks` onto all stations (`completed_shelf` reflects unarchived `completed` `Tasks` up to 12 slots), and `WorkshopStage` offers a one-click `Clear Shelf` button whenever archivable completed work is present.
5. **Workshop-First Home (`/`) & Dedicated `Tasks Page` (`/tasks`):** Home (`/`) stays focused on the live `Workshop Stage` (`Split` / `Stage` toggle) and unarchived work, while `/tasks` owns the recursive arbitrary-depth `Task` / `Subtask` `Tree` (default), `Kanban`, and `Table` views alongside `Active` / `Archived` / `All` tabs, rollup progress bars, muted ancestor filter context, and inline `+ Subtask` creation.

## Consequences

- **Preserved Semantics & Lean Payloads:** Existing lifecycle transitions, dependency unblocking, and `subtaskRollup` calculations stay untouched while default Dashboard and MCP queries remain bounded to active work.
- **Clearable Living Workshop:** Foremen can inspect completed deliverables on the `Completed Shelf` and sweep them cleanly into the `Task Archive` with one click, resetting the pixel-art cabinet for the next wave of work.
- **Deep Work Breakdown:** Multi-level `Task` / `Subtask` trees become first-class without cluttering the live stage view.
- **Traversal Trade-off:** Archive, unarchive, and `Clear Shelf` operations traverse `parentTaskId` trees inside `TasksService` to enforce subtree consistency and prevent orphaned active `Subtasks`.
