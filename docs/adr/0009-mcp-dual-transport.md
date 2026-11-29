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
