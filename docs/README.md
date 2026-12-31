# Kobo (`工房`) — Architecture & Domain Documentation

Living architecture, specification, and domain documentation index for **Kobo**, a human + AI agent task workshop suite. See also the top-level [Project README](../README.md) and [Coding Agent Guide (`AGENTS.md`)](../AGENTS.md).

## Ubiquitous Language

- [Context Glossary](../CONTEXT.md) — Concise bounded-context vocabulary for Kobo.
- [Domain Glossary](./glossary.md) — Canonical terms, task states, and 2D pixel-art workshop spaces and stations.

## Specifications

- [SPEC-0001: Kobo (`工房`) — Human & AI Artisan Task Workshop Suite](./specs/0001-kobo-workshop-suite.md) (`implemented`)
- [SPEC-0002: Task Description Markdown Rendering & Preview](./specs/0002-task-description-markdown-rendering.md) (`implemented`)
- [SPEC-0003: Task Archiving, Completed Shelf Clearing & Dedicated Tasks Tree](./specs/0003-task-archiving-shelf-clearing-and-tasks-tree.md) (`implemented`)
- [SPEC-0004: Workshop Tour — First-Time & Relaunchable Interactive Onboarding](./specs/0004-workshop-tour.md) (`implemented`)
- [Structured Review Loop & Deliverables Plan](./plans/structured-review-loop.md) (`implemented`, ADR 0019)
- [Living Workshop Upgrades Plan](./plans/living-workshop-upgrades.md) (ADR 0020)
- [Scoped RBAC, MCP Prompts & Handoffs Plan](./plans/rbac-prompts-handoffs.md) (ADR 0021; scoped RBAC, Playbooks, Handoffs, MCP prompts/tools/resources, and dashboard UI)
- [Visual DAG View, Task Blueprints & Recurring Cron Plan](./plans/dag-blueprints-cron.md) (ADR 0022; cycle guard, Project graph, Blueprints, Recurring Schedules, MCP tool/resources, and dashboard DAG/modals)
- [Workshop Tour Plan](./plans/workshop-tour.md) (ADR 0024; Quick/Full cross-route spotlight tour, launcher dialog, `localStorage` persistence)
- [Kobo MCP Usage & DX Analysis](./mcp-usage-analysis.md) — Empirical telemetry, payload/ergonomics findings, and prioritized MCP improvement roadmap collected during SPEC-0001 execution (P0 and P2 fixes resolved in `b25daf2`).

## Architectural Decision Records (ADRs)

1. [ADR 0001: Pull-Based Task Pool with Readiness Scheduling](./adr/0001-pull-based-readiness-scheduling.md)
2. [ADR 0002: Workshop Task Lifecycle State Machine](./adr/0002-task-lifecycle-state-machine.md)
3. [ADR 0003: Rolling Claim Leases (TTL) for Crash Recovery](./adr/0003-rolling-claim-leases.md)
4. [ADR 0004: First-Class Artisan Registry with Auto-Registration and Optional API Keys](./adr/0004-artisan-registry-and-auth.md)
5. [ADR 0005: Default Project Scope, Subtask Decomposition, and Structured Results](./adr/0005-projects-subtasks-and-structured-output.md)
6. [ADR 0006: MongoDB Persistence via NestJS Mongoose](./adr/0006-mongodb-mongoose-persistence.md)
7. [ADR 0007: Server-Sent Events (SSE) for Live Dashboard Synchronization](./adr/0007-sse-realtime-workshop-events.md) _(expanded with resilient client exponential backoff, ping watchdog, and boot recovery)_
8. [ADR 0008: Outbound Lifecycle Webhooks (`@nestjs/axios`) and Suite HTTP Clients](./adr/0008-outbound-webhooks-and-axios-clients.md)
9. [ADR 0009: Standalone MCP Server with Dual `stdio` and `Streamable HTTP` Transports](./adr/0009-mcp-dual-transport.md)
10. [ADR 0010: MCP CRUD + Explicit Workflow Tools and `kobo://` Resources](./adr/0010-mcp-domain-tools-and-resources.md) _(expanded to 18 tools and 8 resources by ADR 0018; 19 tools and 9 resources by ADR 0019; 20 tools, 10 resources, and 3 prompts by ADR 0021; 21 tools and 12 resources by ADR 0022)_
11. [ADR 0011: Vite + React + TypeScript + Tailwind CSS + Three.js Frontend Stack](./adr/0011-vite-react-tailwind-threejs-frontend.md) _(Three.js rendering superseded by ADR 0015)_
12. [ADR 0012: Interactive 2.5D Japanese Workshop Stage + Kanban/List Workspace](./adr/0012-workshop-stage-and-kanban-layout.md) _(Three.js rendering superseded by ADR 0015; Kanban/Table/Tree moved to `/tasks` by ADR 0017)_
13. [ADR 0013: `pnpm` Workspaces Monorepo with `@kobo/shared` Contracts](./adr/0013-pnpm-monorepo-and-shared-contracts.md)
14. [ADR 0014: Multi-Target Docker Packaging with Unified `kobo` Image and `docker-compose.yml`](./adr/0014-docker-packaging-topology.md)
15. [ADR 0015: Unified 2D Pixel-Grid Renderer and Dedicated Atelier Space](./adr/0015-unified-2d-pixel-grid-renderer-and-atelier.md)
16. [ADR 0016: Palette-Indexed Paper-Doll Pixel Atlases and Handle-Seeded Artisan Traits](./adr/0016-palette-indexed-paper-doll-sprites-and-artisan-traits.md)
17. [ADR 0017: Orthogonal Task Archiving, Reactive Shelf Clearing, and Dedicated Tasks Tree Page](./adr/0017-orthogonal-task-archiving-and-tasks-tree-page.md)
18. [ADR 0018: Capability-Matched Routing, Concurrency Caps & Token/Cost Telemetry](./adr/0018-capability-routing-concurrency-telemetry.md) — plan: [routing-concurrency-telemetry](./plans/routing-concurrency-telemetry.md)
19. [ADR 0019: Structured Review Loop & Deliverables](./adr/0019-structured-review-loop.md) — plan: [structured-review-loop](./plans/structured-review-loop.md)
20. [ADR 0020: Living Workshop Upgrades (Timeline, Artisan Stream, Replay, Soundscape)](./adr/0020-living-workshop-upgrades.md) — plan: [living-workshop-upgrades](./plans/living-workshop-upgrades.md)
21. [ADR 0021: Scoped Artisan RBAC, Playbooks & Task Handoffs](./adr/0021-scoped-rbac-playbooks-handoffs.md) — plan: [rbac-prompts-handoffs](./plans/rbac-prompts-handoffs.md)
22. [ADR 0022: Visual DAG View, Task Blueprints & Recurring Schedules](./adr/0022-visual-dag-task-blueprints-recurring-schedules.md) — plan: [dag-blueprints-cron](./plans/dag-blueprints-cron.md)
23. [ADR 0023: MCP v2 Packages with Dual-Era (2026-07-28 + 2025) Serving](./adr/0023-mcp-v2-dual-era-serving.md)
24. [ADR 0024: Workshop Tour Interactive Onboarding](./adr/0024-workshop-tour-onboarding.md) — plan: [workshop-tour](./plans/workshop-tour.md)
25. [ADR 0025: Kajiya Art Scale-Up on Canvas2D](./adr/0025-kajiya-art-scale-and-canvas2d.md) — doubled texel geometry (32px tiles, 32×64 Artisans, 120×96 alcoves), exact-fit scaling, no Three.js return
