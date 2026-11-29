# 08 — Multi-Target Docker Packaging & Compose Stack

**What to build:** Package the entire Kobo suite for self-hosted container deployment with a unified single-image default build (serving the production Web Dashboard, Backend REST/SSE endpoints, and Streamable HTTP MCP endpoint from one container port connected to `MONGODB_URI`), dedicated per-tier Docker targets (`api`, `web`, and `stdio`-capable `mcp`), and a one-command Docker Compose configuration paired with MongoDB.

**Blocked by:** 07 — Interactive 2.5D Three.js Pixel-Art Kobo Workshop Stage

**Status:** ready-for-agent

- [ ] In unified production mode, the backend server serves `/api` (REST + SSE), statically serves the compiled production frontend SPA with client-side fallback, and exposes/routes `/mcp` (`Streamable HTTP` MCP transport still communicating with `/api` over HTTP via `axios` so all backend invariants remain intact) on a single configurable `PORT`.
- [ ] The root multi-stage `Dockerfile` builds a default `unified` image runnable with a single `docker run -p 3000:3000 -e MONGODB_URI=...` command, with zero hardcoded secrets or development `.env` files included in image layers (`.dockerignore` enforced).
- [ ] The same `Dockerfile` provides standalone `api`, `web`, and `mcp` build targets, where the `mcp` target supports both `stdio` mode (`docker run -i --rm -e KOBO_API_URL=...`) and `Streamable HTTP` mode (`--http`).
- [ ] A `docker-compose.yml` configuration pairs Kobo with `mongo:7` (configured with persistent volume storage and readiness healthchecks) alongside clear operator startup and MCP client connection instructions in project documentation.
- [ ] Automated integration/smoke verification confirms unified production mode serves the built dashboard HTML/assets at `/`, REST + SSE health/events under `/api`, and working MCP `Streamable HTTP` tool execution at `/mcp` on a single port.
