# ADR 0013: `pnpm` Workspaces Monorepo with `@kobo/shared` Contracts

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Kobo consists of three TypeScript applications—the NestJS Backend API, the MCP Server, and the Vite + React + Three.js Dashboard—that share identical domain concepts (task states, Artisan schemas, DTO payloads, SSE event envelopes, and webhook types).

## Decision

We will structure the repository as a **`pnpm` workspaces monorepo**:

```text
kobo/
├── apps/
│   ├── api/        # NestJS (Express + Mongoose + @nestjs/axios + SSE + EventEmitter)
│   ├── mcp/        # @modelcontextprotocol/sdk (stdio & Streamable HTTP) + axios
│   └── web/        # Vite + React + TypeScript + Tailwind CSS + Three.js + axios
├── packages/
│   └── shared/     # Shared TypeScript types, task state machine rules, and Zod schemas
├── docs/
│   ├── glossary.md # Domain ubiquitous language
│   └── adr/        # Architectural Decision Records (0001–0013)
├── pnpm-workspace.yaml
└── package.json    # Unified dev, build, test, and typecheck scripts
```

## Consequences

- **End-to-End Type Safety:** Updating a task field, status enum, or SSE event payload in `@kobo/shared` immediately type-checks across `apps/api`, `apps/mcp`, and `apps/web`.
- **Single-Command Developer Experience:** Root `pnpm dev` launches the shared watcher, NestJS API, and Vite frontend concurrently while building `@kobo/mcp` for immediate agent connections.
