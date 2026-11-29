# ADR 0001: Pull-Based Task Pool with Readiness Scheduling

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Kobo (`工房`) allows both humans (via web dashboard) and AI agents (via MCP) to create, inspect, modify, and list tasks in a shared pool "awaiting to be scheduled / posting status." We needed to decide whether Kobo actively dispatches/spawns external agents (push model), exposes a flat claim-only list, or manages readiness scheduling while letting MCP-connected agents pull work.

## Decision

We will use a **pull-based task pool with backend readiness scheduling**:

1. Tasks added by humans or AI agents enter the pool with optional scheduling rules:
   - **Priority** (ordering among eligible tasks)
   - **Dependencies (`blockedBy`)** (tasks that must complete before this task becomes eligible)
   - **Scheduled Time (`scheduledAt`)** (earliest timestamp at which the task becomes eligible)
2. Kobo's NestJS backend evaluates readiness rules and promotes eligible tasks to a `Ready` state.
3. External AI agents connect to the Kobo MCP Server to list/claim `Ready` tasks (and humans may optionally pre-assign tasks from the dashboard) and post status updates as they work.
4. Kobo does **not** spawn or host LLM agent runtimes itself; agents remain autonomous MCP clients.

## Consequences

- **Decoupled Agent Runtimes:** Any MCP-capable agent (Claude Code, Cursor, Antigravity, custom scripts) can join the workshop without Kobo needing credentials or process management for agent runtimes.
- **Deterministic Ordering & Gating:** Multi-step agent workflows can be expressed cleanly via `blockedBy` chains and `scheduledAt` timers without premature pickup.
- **Atomic Claiming Required:** Because multiple MCP agents may poll or request work concurrently, the backend must guarantee atomic claim semantics so two agents cannot claim the same `Ready` task simultaneously.
