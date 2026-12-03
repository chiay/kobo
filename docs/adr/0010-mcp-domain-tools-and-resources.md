# ADR 0010: MCP CRUD + Explicit Workflow Tools and `kobo://` Resources

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

LLM agents are significantly more reliable when state-machine transitions and atomic claims are exposed as explicit, self-documenting tools with Zod schemas rather than overloaded raw field patches.

## Decision

Kobo's MCP Server will expose:

1. **Task CRUD Tools:**
   - `create_task` — Submit a task (or subtask via `parentTaskId`) with optional `priority`, `scheduledAt`, `blockedBy`, `requiredCapabilities`, and `requireReview`.
   - `get_task` — Fetch full task details, subtasks, dependency status, and chronological status logs.
   - `list_tasks` — Filter tasks by `projectId`, `status`, `assigneeId`, `tags`, `requiredCapabilities`, or `parentTaskId`.
   - `update_task` — Modify task metadata, scheduling rules, dependencies, or priority.
2. **Atomic Workflow Tools:**
   - `claim_next_task` — Atomically claim the highest-priority `ready` task matching the Artisan's capabilities.
   - `claim_task` — Atomically claim a specific `ready` task by ID.
   - `post_task_status` — Append a progress log/note and extend the active Claim Lease TTL.
   - `request_review` — Transition an `in_progress` task to `awaiting_review` with a message/question for a human Foreman.
   - `complete_task` — Mark `in_progress` task `completed` with a structured `result` summary (or route to `awaiting_review` if `requireReview` is set).
   - `fail_task` — Report execution failure with error details.
   - `release_task` — Voluntarily return a claimed task back to `ready`.
3. **Read-Only MCP Resources:**
   - `kobo://projects`, `kobo://tasks/ready`, `kobo://tasks/{taskId}`, and `kobo://artisans`.

## Consequences

- **Low Agent Error Rate:** Clear domain verbs prevent invalid state transitions and automatically renew claim leases during status updates.

## Update (2026-12-01)

- **Artisan Profile Tool (`upsert_artisan_profile`):** Added as the 12th MCP tool (`apps/mcp/src/server.ts`), registering or updating the Artisan's handle, capabilities, and layered `spriteConfig`, while dynamically rebinding the session's active handle and stdio presence heartbeat.
- **Payload-Efficiency & Attribution Enhancements:** Added optional `actorId` to `create_task` and `update_task`; added `summaryOnly`, `limit`, and `offset` to `list_tasks`; added `includeSubtaskDescriptions` (default compact `SubtaskSummary`) to `get_task`; and trimmed `post_task_status` responses to `{ task, activity }`.
- **Expanded `kobo://` Resources (7 total):** Added project-scoped `kobo://projects/{projectId}/tasks/ready` and `kobo://projects/{projectId}/tasks`, plus `kobo://meta` exposing server metadata and `KOBO_SCHEMA_VERSION`.

## Update (2026-12-02)

- **Expanded to 18 MCP Tools (`registerTool` + `ToolAnnotations`):** Added `create_project`, `assign_task`, `resolve_review`, `cancel_task`, `requeue_task`, and `heartbeat_artisan` alongside the 12 earlier tools (`@ForemanOnly` tools forward `X-Kobo-Admin-Token` when `KOBO_ADMIN_TOKEN` is set).
- **DAG Fan-Out, Archive Filtering & Resource Lists:** `complete_task` and `resolve_review` approval return `unblockedTasks` (`id`, `title`, `status`) for newly promoted downstream dependents; `list_tasks` accepts `archived` (`'active' | 'archived' | 'all'`, defaulting to `'active'`); and project-scoped resource templates expose project-slug `list` callbacks.
- **Foreman-Only Archive Boundary:** Archive, unarchive, and `Clear Shelf` remain strictly `@ForemanOnly()` REST operations and are intentionally omitted from Artisan MCP tools (`ADR 0017`).
