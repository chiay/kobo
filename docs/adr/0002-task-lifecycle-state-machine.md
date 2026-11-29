# ADR 0002: Workshop Task Lifecycle State Machine

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

In Kobo (`工房`), tasks may be completed autonomously by AI agents or require human collaboration (answering a blocker question or approving output before downstream dependent tasks unblock). We needed a canonical state machine shared across the NestJS API, MCP tools, and Three.js dashboard.

## Decision

Tasks follow a **7-state workshop lifecycle** with re-queue capability:

```mermaid
stateDiagram-v2
    [*] --> pending : Has unmet scheduledAt or blockedBy
    [*] --> ready : No unmet constraints
    pending --> ready : Constraints satisfied
    ready --> in_progress : Claimed / Assigned
    in_progress --> awaiting_review : Needs human input or sign-off
    awaiting_review --> in_progress : Human responds / requests changes
    awaiting_review --> completed : Human approves
    in_progress --> completed : Finished (when review not required)
    in_progress --> failed : Error reported
    in_progress --> ready : Released / Unclaimed
    failed --> ready : Re-queued
    cancelled --> ready : Re-opened
    pending --> cancelled : Cancelled
    ready --> cancelled : Cancelled
    in_progress --> cancelled : Cancelled
    awaiting_review --> cancelled : Cancelled
```

## Consequences

- **Human-in-the-Loop Support:** `awaiting_review` doubles cleanly as a review gate (`requireReview: true` on task creation) and an "agent needs clarification" pause state without failing the task.
- **Dependency Unblocking:** Only `completed` satisfies `blockedBy` dependencies on downstream `pending` tasks; `awaiting_review` holds downstream dependents safely until approved.
- **Visual Clarity:** Each active state maps naturally to distinct stations/zones in the Kobo dashboard visualization.
