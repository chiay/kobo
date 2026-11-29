# ADR 0008: Outbound Lifecycle Webhooks (`@nestjs/axios`) and Suite HTTP Clients

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The suite comprises three decoupled applications—NestJS Backend (Express), MCP Server, and Vite Dashboard—and benefits from notifying external developer workflows (Slack/Discord, CI pipelines, custom automations) when tasks reach key milestones like `awaiting_review`, `completed`, or `failed`.

## Decision

1. **Backend Outbound Webhooks (`@nestjs/axios`):**
   - Projects can configure optional webhook subscriptions (target URL, secret for HMAC signature header `X-Kobo-Signature`, subscribed event types).
   - A NestJS webhook listener reacts to internal domain events and dispatches signed JSON payloads asynchronously using `@nestjs/axios` (`HttpService`) with timeout and bounded retry backoff.
2. **MCP Server & Frontend HTTP Client (`axios`):**
   - Both the standalone MCP Server and the Vite Frontend communicate with the NestJS Express REST API via typed `axios` client instances (handling base URLs, `Authorization` headers, Artisan identity headers, and structured error mapping).

## Consequences

- **Strict Boundary Preservation:** The MCP Server never touches MongoDB directly; all business rules, atomic claims, SSE broadcasts, and webhooks trigger consistently through the NestJS REST API.
- **Extensible Automation:** External systems can subscribe to human-review gates or task completions without polling Kobo.
