# ADR 0018: Capability-Matched Routing, Concurrency Caps & Token/Cost Telemetry

## Status

Accepted — implemented on `feat/routing-concurrency-telemetry` from
`docs/plans/routing-concurrency-telemetry.md`.

## Context

`requiredCapabilities` were only enforced by the exact-subset `claimNextTask`
query: direct claims bypassed them, there was no wildcard or preference
scoring, and unroutable ready tasks sat silently. Artisans tracked a single
`currentTaskId`, so a second claim overwrote it and heartbeat/lease sweeping
lost track of earlier tasks. Token/cost spend only existed as untyped
`metadata` and was lost on failure or lease expiry.

## Decision

- **Routing:** Tasks carry `preferredCapabilities` and
  `routingMode: 'strict' | 'prefer_match'` (default `strict`). Capability
  matching supports `*` and `prefix:*` wildcards via shared
  `matchesCapability` / `getMissingCapabilities`. Strict direct claims reject
  with `409 MISSING_CAPABILITIES`; `claim_next_task` filters strict tasks,
  scores candidates (priority, preferred ratio, specialization, age,
  missing-required penalty), and accepts `capabilitiesOverride`. The scheduler
  periodically emits `task.unroutable` once per ready strict task with no
  matching online Artisan (`unroutableNotifiedAt`, cleared when capabilities
  change or a matching Artisan registers/updates).
- **Concurrency:** Artisans carry `maxConcurrentTasks` (default 1) and
  `activeTaskIds[]`; `currentTaskId` is derived from `activeTaskIds[0]` for
  backward compatibility. Slots are reserved atomically
  (`tryReserveTaskSlot`, `$expr` size check) before the atomic task claim and
  rolled back on race loss; full Artisans reject with
  `CONCURRENCY_CAP_REACHED` / `reason: 'concurrency_cap_reached'`. Heartbeat
  renews leases for **all** active tasks and returns `renewedTaskIds`
  (Artisan fields are also spread at the top level for older clients).
  Lease sweeping releases only the expired task's slot.
- **Telemetry:** Structured `usage` (`UsageMetrics`) is accepted on status,
  review-request, complete, and fail. `TelemetryService` resolves cost
  (explicit `costUsd`, else built-in model rates overridable via
  `KOBO_MODEL_PRICING_JSON`), atomically increments `usageTotals` rollups on
  both Task and Artisan (including failed attempts), attaches `usage` to the
  activity, and emits `task.budget_exceeded` once when a task crosses
  `budgetUsd`. Over-budget tasks fail instead of retrying on lease expiry.
  `GET /api/projects/:id/telemetry` and the MCP resource
  `kobo://projects/{projectId}/telemetry` expose project rollups.
- All schema additions are optional/defaulted, so existing REST/MCP clients
  keep working.

## Consequences

- MCP resources grow from 7 to 8; tools stay at 18 with new optional fields.
- Dashboard gains slot bars/badges, unroutable/budget alerts, a telemetry
  modal, and routing/budget fields in task creation, across all four locales.
- Model pricing defaults are estimates; operators should override them via
  `KOBO_MODEL_PRICING_JSON` or send explicit `costUsd`.

## Addendum (2026-12-11, PR #11 review fixes)

An adversarial pre-merge review found defects in the first implementation;
the following hardening decisions supersede the looser behavior above:

- **Registered claimants only (H4):** `claim_task`, `claim_next_task`, and
  Foreman `assign_task` reject unregistered Artisans
  (`409 UNREGISTERED_ARTISAN`) — ghost claimants previously bypassed routing
  and caps. An Artisan actor may only claim as itself (`403
ARTISAN_MISMATCH`); a Foreman may still name the Artisan.
  `capabilitiesOverride` may only narrow the registered capability set.
- **Atomic lifecycle transitions (H1/H3):** release, complete,
  request/resolve review, fail, cancel, and requeue are single
  status+assignee-conditioned updates; only the winner releases slots,
  records usage, or writes activity. `request_changes` re-reserves a slot
  and returns the Task to `ready` unassigned when the assignee is at cap.
  Stale slot ids are pruned on heartbeat and before slot reservation.
- **Legacy backfill (H2):** pre-concurrency Artisan rows are repaired via
  the raw collection (Mongoose defaults previously masked the missing
  fields), seeding `activeTaskIds` from `currentTaskId`.
- **Telemetry integrity (M1–M3):** reserved model names (`__proto__`,
  `toString`, …) are namespaced in rollups and never resolve through
  `Object.prototype`; rates live in a `Map`. Usage `$inc` is part of the
  atomic transition (or one atomic update for status posts), budget
  crossing is derived from the update before-image so it fires once, and
  `usage.idempotencyKey` makes resubmission record once. Project
  `byArtisan` cost is aggregated from usage activities by actor, so it
  sums to the project total across retries (pre-activity legacy spend is
  reported as `unattributed`).
- **Unroutable flags (M4):** registration/heartbeat clear only flags the
  Artisan can actually route; detection clears stale matched flags;
  claim/release/requeue/sweep-to-ready reset the flag. No re-notification
  spam for still-unmatched Tasks.
- **Budget enforcement (M5):** heartbeat stops renewing over-budget Tasks
  and the scheduler fails in-progress over-budget Tasks promptly. Ready
  over-budget Tasks are claim-blocked (`409 BUDGET_EXCEEDED`, skipped by
  claim-next) until a Foreman raises `budgetUsd`.
- **Presence (M6):** releasing a slot never updates `lastSeenAt` and only
  emits presence when a slot was actually held.
- Claim-next scans up to 500 ready candidates (was 50) so matchable Tasks
  are not starved behind unmatchable ones (L1).
- **Slot-reservation grace (2026-12-11, CI race):** stale-slot pruning
  treated a just-reserved slot as stale because its Task was still
  `ready`/unassigned before the atomic claim landed, so parallel
  claim-next could bypass `maxConcurrentTasks`. Reservations now stamp
  `slotReservedAt[taskId]` atomically with the slot (internal field, not
  in the Artisan DTO); pruning only reclaims ready/pending/
  awaiting-review-under-this-Artisan slots once the reservation is older
  than 60s (a leaked slot), while missing/terminal/other-assignee slots
  still prune immediately.
