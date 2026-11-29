# Kobo (`工房`) — Architecture & Domain Documentation

Documentation produced during the `/grill-with-docs` design session for **Kobo**, a human + AI agent task workshop suite.

## Ubiquitous Language

- [Domain Glossary](./glossary.md) — Canonical terms, task states, and Three.js workshop stations.

## Specifications

- [SPEC-0001: Kobo (`工房`) — Human & AI Artisan Task Workshop Suite](./specs/0001-kobo-workshop-suite.md) (`ready-for-agent`)

## Architectural Decision Records (ADRs)

1. [ADR 0001: Pull-Based Task Pool with Readiness Scheduling](./adr/0001-pull-based-readiness-scheduling.md)
2. [ADR 0002: Workshop Task Lifecycle State Machine](./adr/0002-task-lifecycle-state-machine.md)
3. [ADR 0003: Rolling Claim Leases (TTL) for Crash Recovery](./adr/0003-rolling-claim-leases.md)
4. [ADR 0004: First-Class Artisan Registry with Auto-Registration and Optional API Keys](./adr/0004-artisan-registry-and-auth.md)
5. [ADR 0005: Default Project Scope, Subtask Decomposition, and Structured Results](./adr/0005-projects-subtasks-and-structured-output.md)
6. [ADR 0006: MongoDB Persistence via NestJS Mongoose](./adr/0006-mongodb-mongoose-persistence.md)
7. [ADR 0007: Server-Sent Events (SSE) for Live Dashboard Synchronization](./adr/0007-sse-realtime-workshop-events.md)
8. [ADR 0008: Outbound Lifecycle Webhooks (`@nestjs/axios`) and Suite HTTP Clients](./adr/0008-outbound-webhooks-and-axios-clients.md)
9. [ADR 0009: Standalone MCP Server with Dual `stdio` and `Streamable HTTP` Transports](./adr/0009-mcp-dual-transport.md)
10. [ADR 0010: MCP CRUD + Explicit Workflow Tools and `kobo://` Resources](./adr/0010-mcp-domain-tools-and-resources.md)
11. [ADR 0011: Vite + React + TypeScript + Tailwind CSS + Three.js Frontend Stack](./adr/0011-vite-react-tailwind-threejs-frontend.md)
12. [ADR 0012: Interactive 2.5D Japanese Workshop Stage + Kanban/List Workspace](./adr/0012-workshop-stage-and-kanban-layout.md)
13. [ADR 0013: `pnpm` Workspaces Monorepo with `@kobo/shared` Contracts](./adr/0013-pnpm-monorepo-and-shared-contracts.md)
14. [ADR 0014: Multi-Target Docker Packaging with Unified `kobo` Image and `docker-compose.yml`](./adr/0014-docker-packaging-topology.md)
