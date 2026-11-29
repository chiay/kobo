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
