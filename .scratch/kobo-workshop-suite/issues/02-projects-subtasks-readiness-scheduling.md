# 02 — Projects, Subtask Decomposition & Readiness Scheduling

**What to build:** Enable multi-Project organization, parent-child Subtask decomposition (`parentTaskId`), and automated Readiness Scheduling (`scheduledAt` time gating and `blockedBy` Task dependency gating) so Foremen and Artisans can structure complex multi-step workflows that stay `pending` until their scheduled window and prerequisite Tasks are satisfied.

**Blocked by:** 01 — Walking Skeleton: Default Project & Task Pool Tracer Bullet

**Status:** ready-for-agent

- [ ] A Foreman (via dashboard) or Artisan (via MCP/HTTP) can create additional named Projects, list Projects, switch the active Project in the dashboard, and filter Tasks by Project.
- [ ] Creating or updating a Task with `parentTaskId` links it as a Subtask of the parent Task; fetching or viewing a parent Task returns its Subtasks and a subtask completion rollup count without automatically forcing parent completion.
- [ ] Creating or updating a Task with a future `scheduledAt` timestamp or with one or more non-completed `blockedBy` Task IDs places (or returns) the Task into the `pending` state rather than `ready`.
- [ ] Self-dependencies and circular `blockedBy` dependency chains of any depth are detected and rejected with a clear validation error across both HTTP and MCP calls.
- [ ] Advancing time past `scheduledAt` (via an injectable `Clock` interface) promotes `pending` Tasks with no unmet `blockedBy` dependencies to `ready` automatically.
- [ ] Workshop System Seam and Dashboard Seam tests verify Project switching, Subtask rollup display, dependency cycle rejection, and `Clock`-driven `pending` → `ready` promotion.
