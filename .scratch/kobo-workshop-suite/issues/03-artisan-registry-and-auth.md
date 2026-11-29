# 03 — Artisan Registry, Capability Profiles & Optional API-Key Auth

**What to build:** Introduce persisted first-class `Artisan` identities across the workshop so MCP-connected agents automatically register and maintain live presence in open local mode, while Foremen can inspect and customize Artisans (capabilities and pixel-art sprite configurations), issue or revoke API keys (`kobo_...`), and optionally enforce authentication across the suite.

**Blocked by:** 01 — Walking Skeleton: Default Project & Task Pool Tracer Bullet

**Status:** ready-for-agent

- [ ] Starting the MCP server in open local mode automatically registers or updates the Artisan's persisted profile (unique handle, display name, capability tags, sprite configuration, `idle` presence, and `lastSeenAt`) and maintains presence via periodic heartbeats; Artisans can also update their profile via `upsert_artisan_profile` and inspect peers via `kobo://artisans`.
- [ ] Artisans whose heartbeat lapses past the presence threshold are reflected as `offline` when queried.
- [ ] Foremen can open an Artisans management panel in the dashboard to view registered Artisans, their live presence (`idle`, `working`, `offline`), capability tags, and last-seen time, as well as pre-create Artisans or customize their capability tags and pixel-art sprite archetype/palette.
- [ ] Foremen can generate, rotate, or revoke an Artisan API key (`kobo_...`, stored only as a secure hash while displaying the raw token once on creation).
- [ ] When authentication enforcement is enabled (`KOBO_REQUIRE_AUTH`), unauthenticated or revoked MCP/Artisan requests and unauthorized Foreman mutations are rejected with `401`/`403`, whereas valid `kobo_...` Artisan keys and operator credentials succeed.
- [ ] Workshop System Seam and Dashboard Seam tests cover auto-registration, presence staleness via `Clock`, sprite/capability editing, API-key rotation/revocation, and enforced vs open auth modes.
