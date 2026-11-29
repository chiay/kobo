# ADR 0005: Default Project Scope, Subtask Decomposition, and Structured Results

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

AI agents frequently decompose broad goals into smaller parallel or sequential units of work, and humans may eventually run multiple initiatives in Kobo. At the same time, requiring mandatory project/workspace boilerplate before adding a quick task creates unnecessary friction for MCP tool calls.

## Decision

1. **Projects with Built-in `default`:** Every task belongs to a `Project`, seeded automatically with a `default` project so callers omitting `projectId` work out of the box. Additional projects can be created via the dashboard or API/MCP.
2. **Optional Subtask Hierarchy (`parentTaskId`):** Tasks can specify `parentTaskId` to form a parent-child decomposition tree, orthogonal to execution-order dependencies (`blockedBy`).
3. **Capability Tags & Structured Output:**
   - Tasks support `requiredCapabilities: string[]` (for filtering/matching against Artisan capabilities) and general `tags: string[]`.
   - Completing a task records an optional structured `result` (`summary`, `artifacts` / file paths / links, `metadata`) alongside its chronological status post log.

## Consequences

- **Agentic Task Decomposition:** An Artisan working on a parent task can spawn child subtasks via MCP and optionally link them with `blockedBy` chains.
- **Zero-Config Defaults:** Simple `create_task(title, description)` calls succeed immediately under the `default` project.
