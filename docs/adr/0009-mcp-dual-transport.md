# ADR 0009: Standalone MCP Server with Dual `stdio` and `Streamable HTTP` Transports

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Desktop and CLI coding agents (Claude Code, Cursor, Antigravity, Gemini CLI, Codex) typically spawn MCP servers locally via `stdio`, whereas remote, containerized, or shared agent workers connect over HTTP using the MCP `StreamableHTTPServerTransport`.

## Decision

The Kobo MCP Server will be built as a standalone TypeScript package using `@modelcontextprotocol/sdk` and `axios`, supporting two transport modes from the same core tool/resource registry:

1. **`stdio` Mode (Default):** Invoked via CLI (`kobo-mcp`), reading `KOBO_API_URL`, `KOBO_AGENT_NAME`, `KOBO_AGENT_CAPABILITIES`, and optional `KOBO_API_KEY` from environment variables. On startup, it auto-registers/heartbeats its Artisan identity with the NestJS backend.
2. **`Streamable HTTP` Mode (`--http` / `MCP_TRANSPORT=http`):** Exposes an `/mcp` HTTP endpoint allowing networked MCP clients to pass Artisan identity/auth headers per session while routing all operations through the NestJS REST API via `axios`.

## Consequences

- **Universal MCP Compatibility:** Works seamlessly in local IDE `mcpServers` configs and remote multi-agent orchestrators alike without duplicating tool definitions.

## Update (2026-12-02)

- **`stdio` Resilience & Rebinding:** `stdio` mode sends background presence heartbeats every 25s with automatic startup registration recovery if the API boots later, dynamically rebinds the active session handle and heartbeat target when `upsert_artisan_profile` runs, forwards `X-Kobo-Admin-Token` when `KOBO_ADMIN_TOKEN` is configured, and applies bounded retries on transient `GET` and heartbeat `POST` network errors (`ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `EAI_AGAIN`, `EPIPE`).
- **Hardened `Streamable HTTP` (`/mcp`):** HTTP mode (`--http` / `MCP_TRANSPORT=http` on `MCP_HTTP_PORT`, default `3001`, or mounted on `/mcp` in unified hosting) validates `Origin` headers against `KOBO_CORS_ORIGINS` (defaulting to loopback origins), caps JSON payloads at `1mb`, and forwards `Authorization`, `X-Kobo-Admin-Token`, and `X-Kobo-Artisan-Handle` headers to the REST API.

## Update (2026-12-14)

- **Superseded wiring, same decision:** ADR 0023 migrates to the MCP
  TypeScript SDK v2 split packages with dual-era serving
  (2026-07-28 + 2025) — `serveStdio(factory)` for stdio and
  `createMcpHandler` + `toNodeHandler` for Streamable HTTP. The dual
  transport modes and single tool/resource registry decided here are
  unchanged; `@modelcontextprotocol/sdk` (v1) is no longer used.
