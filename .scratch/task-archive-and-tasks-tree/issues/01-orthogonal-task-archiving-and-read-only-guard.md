# 01 — Orthogonal Task Archiving, Subtree Archive/Unarchive & Read-Only Guard

**Kobo MCP Task:** `6b10214d1e9a49b25b3666e5` (Parent Epic: `6b1021431e9a49b25b3666da`, Project: `kobo-dev`)

**What to build:** Enable orthogonal `archivedAt` task archiving end-to-end across Shared Domain Contracts, Workshop Backend, MCP Server, `Scene Projection`, and `Task Inspector Modal`. Foremen can archive archivable `Tasks` (`completed`, `cancelled`, `failed`) with safe subtree cascading (`409 Conflict` if any descendant is active) and unarchive archived `Tasks` (restoring archived descendants and auto-restoring archived ancestors). Archived `Tasks` become strictly read-only, log `'archived'`/`'unarchived'` activity entries, emit `task.archived`/`task.unarchived` SSE & webhook events, enforce `@ForemanOnly()` auth and `parentTaskId` same-project/cycle integrity, and disappear from default `GET /api/tasks`, MCP `list_tasks`, Home (`/`), and `Scene Projection` (`Workshop Stage` & live `Atelier`).

**Blocked by:** None — can start immediately.

**Status:** ready-for-agent

- [ ] Shared Domain Contracts add `archivedAt: string | null` on `Task`, `TaskSummary`, `SubtaskSummary`, and `TaskDetail`; add `TASK_ARCHIVE_FILTERS`, `ARCHIVABLE_TASK_STATUSES`, and `isArchivableTaskStatus`; add `archived` (`'active' | 'archived' | 'all'`, default `'active'`) to `ListTasksQuerySchema`; add `'task.archived'` / `'task.unarchived'` events and `'archived'` / `'unarchived'` activity kinds; and define archive/unarchive result schemas while updating `KOBO_SCHEMA_VERSION`.
- [ ] Workshop Backend persists `archivedAt` (indexed for `{ projectId, archivedAt, status }`), defaults `GET /api/tasks` to `archived='active'`, enforces `@ForemanOnly()` on `POST /api/tasks/:id/archive` and `POST /api/tasks/:id/unarchive`, validates subtree cascade (`409 Conflict` on active descendants), restores archived descendants + ancestors on unarchive, rejects mutations and new `Subtasks` on archived `Tasks` with `409 Conflict`, enforces same-project/cycle `parentTaskId` rules, logs activity, and emits `task.archived` / `task.unarchived` SSE & webhook events.
- [ ] MCP `list_tasks` and `kobo://projects/{projectId}/tasks` exclude archived `Tasks` by default (`archived='active'`) while permitting explicit `archived='archived' | 'all'` inspection, and archive/unarchive are intentionally omitted from Artisan MCP tools.
- [ ] `Scene Projection` (`Workshop Stage` and live `Atelier`), Home (`/`), `Workshop Event Stream` client, and `Task Inspector Modal` exclude archived work from active scenes, display an archived banner with read-only controls when inspecting an archived `Task`, expose `Archive` / `Unarchive` actions with inline `409 Conflict` feedback, and ship 4-locale i18n (`en`, `ja`, `zh-CN`, `zh-TW`).
- [ ] Workshop System Seam and Dashboard Seam tests cover default-active queries, subtree archive/unarchive, read-only guards, `@ForemanOnly()` auth, SSE updates, and `Task Inspector` flows.
