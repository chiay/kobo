# ADR 0014: Multi-Target Docker Packaging with Unified `kobo` Image and `docker-compose.yml`

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

All components of the Kobo suite (Vite + Three.js Frontend, NestJS Backend API, and MCP Server) must be shippable as a single easy-to-run Docker image while preserving clean separation of concerns, `stdio` container usage for local MCP clients, and multi-service orchestration with MongoDB.

## Decision

We will provide a **multi-stage, multi-target root `Dockerfile`**, `.dockerignore`, and **`docker-compose.yml`**:

1. **Default Target (`unified` / `kobo` single-container image):**
   - Compiles `packages/shared`, `apps/web`, `apps/api`, and `apps/mcp` in a `node:22-alpine` / `node:24-alpine` build stage with `pnpm`.
   - In the slim production runtime stage:
     - **NestJS Express (`apps/api`)** serves `/api/*` (REST + SSE) and statically serves the built Vite SPA (`apps/web/dist`) with client-side router fallback.
     - **MCP Server (`apps/mcp`)** runs in `Streamable HTTP` mode (reachable on `/mcp` or dedicated MCP port, calling `http://127.0.0.1:3000/api` via `axios` to preserve the strict API boundary).
   - Launchable with a single command: `docker run -p 3000:3000 -e MONGODB_URI=... kobo`.
2. **Dedicated Per-Service Build Targets:**
   - `--target api`: Standalone NestJS REST + SSE server.
   - `--target web`: Standalone Nginx static frontend image.
   - `--target mcp`: Standalone MCP image usable via `docker run -i --rm -e KOBO_API_URL=... kobo:mcp` (`stdio` mode) or `--http` (`Streamable HTTP` mode).
3. **`docker-compose.yml`:**
   - Pairs `kobo` with `mongo:7` (with persistent volume `kobo_mongo_data` and healthcheck) for one-command self-hosted startup (`docker compose up --build`).

## Consequences

- **Single-Image Simplicity + Microservice Flexibility:** Operators can deploy one `kobo` image anywhere with a `MONGODB_URI`, run `docker compose up` locally with MongoDB included, or scale/run `api`, `web`, and `mcp` independently from the same `Dockerfile`.
- **Relative API URLs in Production Web Build:** Vite frontend defaults `VITE_API_BASE_URL` to `/api` in production (and proxies `/api` in Vite dev server) so zero rebuild is needed across hostnames/ports.

## Update (2026-12-02)

- **Node 24 Unified Image & SPA Route Coverage:** The root `Dockerfile` builds on `node:24-alpine` with `pnpm@10.20.0`, serves the unified Canvas2D SPA (`/` / `/tasks` / `/atelier` client-side fallback), `/api/*`, and `/mcp` (with `Origin` validation via `KOBO_CORS_ORIGINS` and a `1mb` JSON body limit) on port `3000`, and is verified in CI via Buildx (`docker-build`).
