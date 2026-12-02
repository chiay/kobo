# ADR 0007: Server-Sent Events (SSE) for Live Dashboard Synchronization

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

When AI agents create tasks, claim work, or post status updates via MCP, the Kobo dashboard—and especially its Three.js pixel-art workshop scene—must react in real time without laggy polling. All mutations already flow through REST endpoints on the NestJS Express server.

## Decision

We will use **Server-Sent Events (`@Sse('/api/events')`)** paired with `@nestjs/event-emitter` (`EventEmitter2`):

1. Domain services emit typed internal events whenever state changes (`task.created`, `task.ready`, `task.claimed`, `task.status_posted`, `task.awaiting_review`, `task.completed`, `task.failed`, `artisan.presence`).
2. An Express `@Sse` controller streams these events (with optional `projectId` filtering and periodic keep-alive pings) to subscribed frontend clients via browser `EventSource`.
3. All writes from both the Dashboard and the MCP Server continue to use standard Express REST endpoints.

## Consequences

- **Simpler Infrastructure than WebSockets:** Runs over standard HTTP on the same Express port with automatic browser reconnection (`EventSource`).
- **Animation-Ready Event Bus:** Discrete domain events (`task.claimed`, `task.completed`) map 1-to-1 onto Three.js Artisan animation triggers (e.g., walking to the task board, hammering at a workbench, delivering finished work).

## Update (2026-12-02)

- **Expanded Event Types & Keep-Alive Framing:** `GET /api/events` (`apps/api/src/events/events.service.ts`) streams `task.created`, `task.updated`, `task.ready`, `task.claimed`, `task.status_posted`, `task.awaiting_review`, `task.completed`, `task.failed`, `task.cancelled`, `task.archived`, `task.unarchived`, and `artisan.presence`, plus named `event: ping` keep-alive frames every `15_000` ms.
- **Unified 2D Pixel-Grid Renderer:** Stream events now drive the unified Canvas2D pixel-grid engine across `Workshop Stage` (`/`) and `Atelier` (`/atelier`) (`ADR 0015`) rather than Three.js.
- **Resilient Frontend Reconnection & Boot Recovery:** Relying solely on native browser `EventSource` auto-retry leaves clients permanently stuck whenever a proxy or API restart produces a non-200 HTTP response or non-`text/event-stream` `Content-Type` (which transitions `EventSource` to `EventSource.CLOSED`) or when a TCP drop leaves a half-open socket silent. `AxiosSseWorkshopTransport.subscribeEvents` (`apps/web/src/api/transport.ts`) now owns the reconnect lifecycle directly:
  - Closes failing or `EventSource.CLOSED` instances immediately in `onerror` and retries with capped exponential backoff + jitter (`computeBackoffDelayMs`: `1s` initial delay, `30s` cap, `±20%` jitter, reset to `0` on `onopen`).
  - Listens for named `event: ping` frames and enforces a `40s` inactivity watchdog to tear down half-open/zombie connections or hung handshakes and enter the backoff loop.
  - Short-circuits any pending cooldown immediately on `window` `'online'`, `document` `'visibilitychange'` (`visible`), or clicking the `Reconnecting` status button in `WorkspaceHeader` (`actions.reconnectStream`).
  - `WorkshopProvider` (`apps/web/src/workspace/WorkshopProvider.tsx`) retries failed initial workspace boot and reconnect resyncs with the same exponential backoff, clears transient error banners on recovery, and refreshes any open `TaskInspectorModal` (`selectedTask`) on reconnection.
