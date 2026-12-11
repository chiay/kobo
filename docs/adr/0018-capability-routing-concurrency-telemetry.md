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
