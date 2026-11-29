# 04 — Atomic Task Claiming, Status Activity Logs & Self-Healing Claim Leases

**What to build:** Deliver the complete autonomous execution loop (`ready` → `in_progress` → `completed` | `failed` | `cancelled`, plus voluntary release and Foreman re-queueing) with standalone-safe atomic claiming, capability matching, chronological Status Posts / Activity Logs, and rolling Claim Leases that automatically recover stalled work when an Artisan crashes or disconnects.

**Blocked by:** 02 — Projects, Subtasks & Readiness Scheduling; 03 — Artisan Registry, Capability Profiles & Optional API-Key Auth

**Status:** ready-for-agent

- [ ] An Artisan calling `claim_next_task` atomically claims the highest-priority (and oldest on tie) `ready` Task whose `requiredCapabilities` are all present in that Artisan's capability tags, transitioning the Task to `in_progress`, marking the Artisan `working`, and setting a rolling `leaseExpiresAt`.
- [ ] Concurrent `claim_task` or `claim_next_task` calls by multiple Artisans against the same `ready` Task never assign the same Task to two Artisans simultaneously; losers of a specific `claim_task` race receive a clear conflict response, while `claim_next_task` seamlessly claims the next eligible `ready` Task if available.
- [ ] Foremen can manually assign a `ready` Task from the dashboard, cancel non-completed Tasks (`cancelled`), and re-queue `failed` or `cancelled` Tasks back to `ready`.
- [ ] An Artisan calling `post_task_status` appends a timestamped entry to the Task's Status Post / Activity Log (visible in `get_task` and the dashboard Task detail timeline) and extends `leaseExpiresAt` forward by `leaseDurationSeconds`.
- [ ] An Artisan can voluntarily return an `in_progress` Task to `ready` via `release_task`, fail it with reason details via `fail_task`, or complete it via `complete_task` with a structured `result` (summary, artifact references, metadata); completing a Task immediately promotes any downstream `pending` Tasks whose `blockedBy` prerequisites are now all `completed` (and whose `scheduledAt` has passed) to `ready`.
- [ ] When an `in_progress` Task's Claim Lease expires (`Clock` advances past `leaseExpiresAt` without status posts or heartbeats), Kobo automatically logs a `lease_expired` activity entry, increments `retryCount`, clears the assignee, and returns the Task to `ready` if `retryCount <= maxRetries` or transitions it to `failed` once `maxRetries` is exceeded.
- [ ] Workshop System Seam and Dashboard Seam tests verify concurrent claim safety, capability-filtered `claim_next_task`, status lease renewal, `Clock`-driven lease expiration recovery and `maxRetries` exhaustion, `blockedBy` completion unblocking, and dashboard timeline/recovery actions.
