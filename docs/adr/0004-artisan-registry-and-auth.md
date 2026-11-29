# ADR 0004: First-Class Artisan Registry with Auto-Registration and Optional API Keys

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Kobo serves both frictionless local AI agent workflows (where spinning up MCP clients in IDEs/CLIs should work out-of-the-box) and structured multi-agent setups where each agent has distinct capabilities, task history, and a persistent visual character in the Three.js pixel-art workshop.

## Decision

1. **Persisted `Artisan` Entity:** AI agents are stored as first-class `Artisan` records containing:
   - `id`, `slug` / unique handle, `name`
   - `capabilities` (string tags used for matching/filtering `ready` tasks)
   - `spriteConfig` (pixel-art character archetype/palette rendered in the Three.js workshop)
   - `status` / presence (`idle`, `working`, `offline`) and `lastSeenAt`
   - Optional hashed `apiKey` (`kobo_...`)
2. **Dual Authentication Modes:**
   - **Local / Open Mode (default for local dev):** MCP clients can auto-register or upsert their `Artisan` profile on connect/first call using configured identity metadata (`KOBO_AGENT_NAME`, `KOBO_AGENT_CAPABILITIES`), or still use an API key if provided.
   - **API-Key Enforced Mode (`KOBO_REQUIRE_AUTH=true`):** Requests require a valid dashboard-issued API key (`Authorization: Bearer kobo_...`) or human admin token.

## Consequences

- **Zero-Friction Local Onboarding:** Pointing an MCP client at Kobo immediately materializes a named Artisan on the workshop floor.
- **Persistent Visual & Audit Identity:** Tasks, status logs, and Three.js character sprites consistently tie back to a stable Artisan record rather than ephemeral strings.
