# 05 — Human-in-the-Loop Review Gate & Signed Lifecycle Webhooks

**What to build:** Enable human-agent collaboration through the `awaiting_review` Review Counter workflow—allowing Tasks to pause safely for Foreman sign-off or clarification without expiring their lease—and allow Projects to subscribe external systems to HMAC-signed outbound Lifecycle Webhooks on key task milestones.

**Blocked by:** 04 — Atomic Task Claiming, Status Activity Logs & Self-Healing Claim Leases

**Status:** ready-for-agent

- [ ] An Artisan working on an `in_progress` Task can call `request_review` with a question or review summary to transition the Task to `awaiting_review`, clearing `leaseExpiresAt` so the Task never times out while waiting on a human Foreman.
- [ ] Calling `complete_task` on a Task configured with `requireReview` stores the submitted `result` payload and routes the Task into `awaiting_review` rather than `completed`, holding any downstream `blockedBy` dependents in `pending` until human approval.
- [ ] From the dashboard Review controls, a Foreman can either **Approve** an `awaiting_review` Task (transitioning it to `completed` and immediately unblocking newly satisfied `blockedBy` dependents) or **Request Changes / Reply** with feedback (recording the message in the Activity Log and returning the Task to `in_progress` with a fresh Claim Lease, or `ready` if unassigned).
- [ ] Foremen can configure Project-level Lifecycle Webhooks (target URL, shared secret, enabled toggle, and subscribed event types such as `task.awaiting_review`, `task.completed`, and `task.failed`) from the dashboard.
- [ ] When a subscribed lifecycle event occurs, the backend asynchronously dispatches the JSON event envelope via its HTTP client with an `X-Kobo-Signature` (`sha256=<hmac>`) header and bounded retry/timeout handling so slow or failing webhook endpoints never block Task mutations.
- [ ] Workshop System Seam tests (using a local in-process HTTP webhook sink) and Dashboard Seam tests verify `requireReview` interception, `request_review` lease pausing across `Clock` advancement, Foreman approve vs reply flows, and valid HMAC webhook signatures.
