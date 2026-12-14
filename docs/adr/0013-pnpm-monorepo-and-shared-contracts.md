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
│   ├── mcp/        # @modelcontextprotocol/server+node v2 dual-era (stdio & Streamable HTTP) + axios — see ADR 0023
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

## Update (2026-12-01)

- **Frontend Evolution:** `apps/web` replaced Three.js with the unified Canvas2D pixel-grid engine and Atelier (`ADR 0015` / `ADR 0016`), adding `i18next` (`en`, `ja`, `zh-CN`, `zh-TW`) and `react-markdown` / `remark-gfm` (`SPEC-0002`).
- **System Seam & Root Docs:** `tests/system/` hosts the live MongoDB + Express + MCP system seam suite (`vitest.system.config.ts`), root `AGENTS.md` and `CONTEXT.md` provide coding-agent and ubiquitous-language context, and `docs/adr/` spans `0001`–`0016`.

## Update (2026-12-02)

- **CI, Living Docs & Dev Workflow:** Added `.github/workflows/ci.yml` running three parallel jobs (`quality`, `system-tests` against `mongo:7`, and `docker-build`), added `SPEC-0003` and `ADR 0017` (`docs/adr/` spans `0001`–`0017`), and updated root `pnpm dev` to build `@kobo/shared` and `@kobo/mcp` then launch `api`, `mcp` (`--http`), and `web` concurrently.
