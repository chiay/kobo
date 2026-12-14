# ADR 0023: MCP v2 Packages with Dual-Era (2026-07-28 + 2025) Serving

## Status

Accepted — implemented on `feat/mcp-v2-dual-era`. MCP surface
unchanged: 21 tools, 12 `kobo://` resources, 3 built-in Prompts,
identical in both protocol eras. Supersedes the transport wiring of
ADR 0009 (dual `stdio` + Streamable HTTP transports remain; the SDK
packages and entry points change).

## Context

The MCP specification's current revision is **2026-07-28**: a
stateless core with the `initialize` handshake and `Mcp-Session-Id`
retired, per-request `_meta` envelope, required `server/discover`,
required `MCP-Protocol-Version`/`Mcp-Method`/`Mcp-Name` HTTP
headers, and `ttlMs`/`cacheScope` cache hints on cacheable results.
The TypeScript SDK v2 (split packages `@modelcontextprotocol/server`,
`/client`, `/node`, …) serves it; the v1 package
(`@modelcontextprotocol/sdk`, protocol 2025-11-25) is maintenance-only
with bug/security fixes for at least six months after the
2026-07-27 v2 release — a window closing around late January 2027.

Kobo was already stateless over HTTP (fresh server per request, no
session state) and used only the high-level registration API, so the
migration is entry-point rewiring, not an architectural change.
Clients are split across eras (some probe `server/discover` with
legacy fallback, others still open with `initialize`), so serving
only one era would break real Artisans.

## Decision

- **Packages, exact-pinned:** `apps/mcp` depends on
  `@modelcontextprotocol/server` 2.5.0 + `@modelcontextprotocol/node`
  2.1.2; the root (system tests) on `@modelcontextprotocol/client`
  2.5.0 + `@modelcontextprotocol/server` 2.5.0 (the `InMemoryTransport`
  pair halves come from the server package, matching `McpServer`).
  Exact pins across the era boundary; bump server+node+client as a
  group after review. `@modelcontextprotocol/sdk` is gone repo-wide.
- **HTTP dual-era entry:** `createMcpHandler(factory, { legacy:
'stateless' })` wrapped by `toNodeHandler` from
  `@modelcontextprotocol/node`. One factory backs both eras, so the
  surface cannot drift. Legacy GET/DELETE session operations answer
  `405`; modern `subscriptions/listen` streams are served over SSE
  (Kobo publishes no change events today — the surface is static).
  Unified hosting caches one handler per bound port so the
  subscription bus is shared; the factory still builds a fresh
  server per request.
- **stdio dual-era entry:** `serveStdio(factory)`; the opening
  exchange pins the connection's era. The factory may run once for a
  discarded discover-probe instance — it is side-effect-free
  (registration only; presence heartbeat and auto-registration live
  in the CLI, outside the factory), so probing cannot
  double-register.
- **Credentials stay Kobo's (H2/H3 invariants preserved):** the SDK
  handler validates no Origin/Host/token and `authInfo` is
  pass-through only — Kobo does not use it and adopts no SDK OAuth
  helpers (auth is API-key based; spec auth hardening does not
  apply). The factory reads the original headers from
  `ctx.requestInfo` and forwards exactly one credential: bearer
  Artisan key wins, admin token only when no bearer is present, base
  credentials/handle inherited only on the explicit loopback opt-in.
  Origin validation (`KOBO_CORS_ORIGINS` / loopback default) and the
  4 MiB JSON body bound stay in front of the handler; a non-JSON
  Content-Type POST reaches the handler unparsed so the modern
  era's `415` validation applies.
- **Conservative cache hints, explicit in code:** every cacheable
  result (`tools/list`, `prompts/list`, `resources/list`,
  `resources/templates/list`, `resources/read`, `server/discover`)
  advertises `ttlMs: 0`, `cacheScope: 'private'`. All results are
  credential-scoped (Project isolation / Artisan Scopes); advertising
  `public` or a nonzero TTL could let a shared intermediary serve
  one Artisan's Project data to another. Any future TTL is a
  reviewed design change, not a default drift.
- **Schema registration:** tool/prompt input schemas are wrapped
  with `z.object(shape)` (the deprecated raw-shape overloads are not
  used), preserving pre-v2 validation behavior exactly; the REST API
  remains the validating boundary for refinements.

## Consequences

- Modern-only and legacy-only clients both connect to the same
  `/mcp` endpoint and the same stdio CLI; Kobo never _requires_ the
  modern era anywhere, so rollback is a plain revert.
- Client-visible v2 behavior changes: unknown-tool calls reject with
  `-32602` instead of an `isError` result; advertised `inputSchema`
  JSON Schema uses 2020-12 idioms; modern requests with mismatched
  standard headers reject `-32020` and non-JSON Content-Type `415`
  (hand-rolled curl recipes must send the headers; SDK clients do).
- Legacy-era responses never carry cache fields; modern list/read
  results always carry `ttlMs: 0` + `cacheScope: 'private'`
  (asserted in the system seam suite, both eras, including the auth
  matrix per era and stdio child-process openings).
- Legacy-era sunset is deliberately undecided: both eras serve
  indefinitely until upstream or client reality forces a date.

## Addendum (2026-12-14, adversarial review M1/M2)

- `subscriptions/listen` requires a credential header (bearer or
  admin token; presence only — validity is enforced by the API on
  actual calls) unless credential inheritance was explicitly
  opted into, and concurrent subscriptions are capped at 16 per
  handler (SDK default 1024). Kobo publishes no change events, so
  listen streams are held sockets with no payload; anonymous
  callers must not pin them. Handler `close()` is wired to
  standalone CLI shutdown and unified-hosting handler replacement.
- Malformed/oversized JSON bodies on `/mcp` answer in JSON-RPC
  shape (`-32700` parse error / `-32600` too large) via
  `koboMcpJsonBodyParser()` at both mounts; the raw body is never
  logged (it may contain a credential).
