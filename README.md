# Kobo (`工房`) — Human & AI Artisan Task Workshop Suite

**Kobo** is a self-hosted task workshop suite designed for real-time collaboration between human **Foremen** and MCP-connected AI **Artisans**.

## Architecture

- **`packages/shared` (`@kobo/shared`)** — Canonical domain types, 7-state Task lifecycle rules, SSE event envelopes, and Zod validation schemas.
- **`apps/api` (`@kobo/api`)** — NestJS (Express + Mongoose + `@nestjs/axios` + `@Sse`) backend owning Projects, Tasks, Subtasks, Readiness Scheduling (`scheduledAt` + `blockedBy`), atomic Claims, rolling Claim Leases, Artisan registry & optional API-key auth, live SSE `Workshop Event Stream` (`/api/events`), and HMAC-signed outbound `Lifecycle Webhooks`.
- **`apps/mcp` (`@kobo/mcp`)** — Standalone Model Context Protocol server (`@modelcontextprotocol/sdk` + `axios`) supporting both `stdio` (default) and `Streamable HTTP` (`/mcp`), routing every operation through the NestJS REST API.
- **`apps/web` (`@kobo/web`)** — Vite + React + TypeScript + Tailwind CSS + Three.js interactive 2.5D pixel-art Japanese workshop stage (`Scroll Board`, `Workbenches`, `Review Counter`, `Completed Shelf`) paired with Split, Stage Focus, Kanban, and accessible sortable Table views.

See [docs/README.md](./docs/README.md) for the Domain Glossary, Architectural Decision Records (`ADR 0001`–`0014`), and Specification (`SPEC-0001`).

## Quickstart (Local Development)

1. Copy `.env.example` to `.env` and set `MONGODB_URI` (plus `MONGODB_DB_NAME=kobo` and `MONGODB_AUTH_SOURCE=admin` if using root credentials).
2. Install dependencies and start the API + Web dashboard:

```bash
pnpm install
pnpm dev
```

- Dashboard: `http://localhost:5173`
- REST API & SSE: `http://localhost:3000/api`
- Build & Test: `pnpm typecheck && pnpm build && pnpm test`

## Connecting AI Agents via MCP

### 1. Local `stdio` MCP Client Config (Claude Code, Cursor, Antigravity, etc.)

```json
{
  "mcpServers": {
    "kobo": {
      "command": "node",
      "args": ["apps/mcp/dist/cli.js"],
      "env": {
        "KOBO_API_URL": "http://127.0.0.1:3000/api",
        "KOBO_AGENT_NAME": "Smith Alpha",
        "KOBO_AGENT_CAPABILITIES": "typescript,backend,frontend"
      }
    }
  }
}
```

### 2. Remote `Streamable HTTP` MCP Endpoint

```bash
pnpm --filter @kobo/mcp dev
# Connect MCP clients to http://127.0.0.1:3001/mcp
```

In unified Docker mode, Streamable HTTP MCP is also served directly at `http://localhost:3000/mcp`.

## Docker & Compose Deployment

### One-Command Self-Hosted Stack (Kobo + MongoDB)

```bash
docker compose up --build
```

Open `http://localhost:3000` for the Workshop Dashboard, `http://localhost:3000/api` for REST/SSE, and `http://localhost:3000/mcp` for Streamable HTTP MCP.

### Single Unified Image (External MongoDB)

```bash
docker build -t kobo .
docker run -p 3000:3000 \
  -e MONGODB_URI="mongodb://user:pass@host:27017" \
  -e MONGODB_DB_NAME="kobo" \
  kobo
```

### Dedicated Per-Tier Targets (`api`, `web`, `mcp`)

```bash
docker build --target api -t kobo:api .
docker build --target web -t kobo:web .
docker build --target mcp -t kobo:mcp .

# Run MCP stdio inside Docker:
docker run -i --rm -e KOBO_API_URL=http://host.docker.internal:3000/api kobo:mcp
```
