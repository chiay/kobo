# ADR 0003: Rolling Claim Leases (TTL) for Crash Recovery

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Because AI agents connect externally via MCP, an agent process may crash, hit token/rate limits, or lose connectivity after claiming a `ready` task (`in_progress`). Without automatic lease recovery, orphaned tasks would stay permanently stuck unless manually intervened by a human. Conversely, a rigid fixed execution deadline would prematurely kill legitimate long-running tasks where an agent is actively making progress.

## Decision

We will enforce **rolling claim leases (TTL)** on `in_progress` tasks:

1. Claiming a task sets `leaseExpiresAt = now + leaseDurationSeconds` (configurable per task or server default, e.g., 900s / 15 min).
2. Any status update, progress note, or explicit heartbeat from the assignee resets `leaseExpiresAt` forward by `leaseDurationSeconds`.
3. Moving a task into `awaiting_review` pauses lease expiration (since the task is waiting on human input, not an active agent process).
4. A periodic NestJS background sweep checks for expired leases on `in_progress` tasks:
   - Increments `retryCount` and appends a `lease_expired` system activity event.
   - If `retryCount <= maxRetries`, clears the assignee/lease and returns the task to `ready`.
   - Otherwise, transitions the task to `failed`.

## Consequences

- **Self-Healing Pool:** Crashed MCP sessions automatically return work to the pool without losing the history of partial status posts.
- **Long-Task Friendly:** Agents working on lengthy tasks stay leased naturally just by posting periodic progress updates (as encouraged in MCP tool descriptions).
