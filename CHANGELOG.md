# Changelog

All notable changes to **Kobo (`工房`)** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.1] - 2026-12-31

### Changed

- **Traditional Kajiya Pixel Art Upgrade** (`ADR 0025`, [#22](https://github.com/chiay/kobo/pull/22)): Upgraded the Canvas2D workshop to 32px texels, 1.5x props, irori hearth details, 96×96 portraits, and aisle-aware artisan routing.
- **Release Docker Hub Publishing Workflow** ([#27](https://github.com/chiay/kobo/pull/27), [#29](https://github.com/chiay/kobo/pull/29)): Added `.github/workflows/release-docker.yml` to build and publish multi-arch (`linux/amd64`, `linux/arm64`) `unified` images to Docker Hub on published GitHub Releases and manual `workflow_dispatch`.

### Fixed

- **Node 25/26 Web Test Storage Compatibility** ([#28](https://github.com/chiay/kobo/pull/28)): Added a `globalThis.localStorage`/`sessionStorage` bridge in `apps/web/src/test-setup.ts` so Vitest 4.1.12 binds JSDOM storage instances consistently on Node 25/26 (no-op on Node 24).

### Security

- **Dependency Vulnerability Remediation** ([#23](https://github.com/chiay/kobo/pull/23), [#24](https://github.com/chiay/kobo/pull/24), [#28](https://github.com/chiay/kobo/pull/28)): Bumped `axios` to `^1.22.0` (`GHSA-26pv-57r2-4g6r`), `mongoose` to `^9.13.5` (`GHSA-5cx5-32j5-vrmm`), and `jsdom` to `^29.1.1` (removing vulnerable `ws` and upgrading `parse5` to `8.1.1` to clear `GHSA-25qv-j4h4-x525`, `GHSA-w7p6-25gg-jppr`, `GHSA-rx28-c24h-x234`, `GHSA-8862-65x6-997w`, and `GHSA-wp8c-jm64-5g84`), and added a `pnpm-workspace.yaml` override for `hono@<4.13.26` (`>=4.13.26`, `GHSA-fchq-xxfc-3c5m`).

## [0.3.0] - 2026-12-13

### Added

- **Task Archiving, Shelf Clearing & Dedicated `/tasks` Tree** (`SPEC-0003`, `ADR 0017`, [#9](https://github.com/chiay/kobo/pull/9)): Orthogonal `archivedAt` archiving (`Active | Archived | All`), Foreman-only archive/unarchive & one-click `Clear Shelf` controls, and the dedicated `/tasks` hierarchical tree view with recursive descendant rollups, inline `+ Subtask`, and muted-ancestor filtering.
- **Capability Routing, Concurrency Caps & Telemetry** (`ADR 0018`, [#11](https://github.com/chiay/kobo/pull/11)): `routingMode` (`strict` vs `prefer_match`), wildcard & `preferredCapabilities` affinity scoring, atomic Artisan `maxConcurrentTasks` slot reservation, per-task token/cost `usage` tracking, `budgetUsd` caps, and `task.unroutable` / `task.budget_exceeded` lifecycle events.
- **Structured Review Loop & Deliverables** (`ADR 0019`, [#12](https://github.com/chiay/kobo/pull/12)): Versioned `reviewRounds` with typed `DeliverableCard` artifacts (`http(s)`-only URIs), `CHECKLIST_INCOMPLETE` gating, `ReviewQueueDrawer`, `ReviewDeliverablesTab`, inline reviewer comments, `request_changes` re-reservation/affinity, and per-Project `reviewPolicy` configuration.
- **Living Workshop Upgrades** (`ADR 0020`, [#13](https://github.com/chiay/kobo/pull/13)): Z-ordered Canvas2D stage hit-testing (`StageHitTarget`), live server-attributed `ArtisanStreamDrawer` backed by `/api/artisans/:idOrHandle/activities`, Time-Lapse Replay (`ReplayTransportBar` + `/api/projects/:id/timeline`), and opt-in Web Audio Pixel Soundscape (`SoundscapeControls`).
- **Scoped Artisan RBAC, Playbooks & Task Handoffs** (`ADR 0021`, [#14](https://github.com/chiay/kobo/pull/14)): Fine-grained `ArtisanScope` permissions, `allowedProjectIds` project isolation, read-only `KOBO_VIEWER_TOKEN`, global & Project Playbooks (`PlaybooksManager`), three built-in MCP Prompts (`kobo_execute_task`, `kobo_address_review_feedback`, `kobo_prepare_handoff`) with tiered prompt framing, and structured upstream Task Handoffs (`create_task_handoff`).
- **Visual DAG View, Task Blueprints & Recurring Schedules** (`ADR 0022`, [#16](https://github.com/chiay/kobo/pull/16)): Cycle guards (`CYCLIC_DEPENDENCY`, `CYCLIC_PARENT`), pure-SVG `TaskDagView` with critical-path highlighting on `/tasks`, reusable `TaskBlueprint` templates (`BlueprintsModal`, `instantiate_blueprint`, `kobo://blueprints`), and cron-driven `RecurringTaskSchedule` automation (`SchedulesModal`).
- **Workshop Tour Onboarding** (`SPEC-0004`, `ADR 0024`, [#18](https://github.com/chiay/kobo/pull/18)): Interactive spotlight tour walkthrough (`TourProvider`, `WorkshopTourDialog`, `WorkshopTourOverlay`) introducing the Workshop Stage, stations, and task workflows across all 4 locales (`en`, `ja`, `zh-CN`, `zh-TW`).

### Changed

- **MCP SDK v2 Migration & Expanded MCP Surface** (`ADR 0023`, [#8](https://github.com/chiay/kobo/pull/8), [#17](https://github.com/chiay/kobo/pull/17)): Upgraded `@kobo/mcp` to `@modelcontextprotocol/server` 2.5.0 and `@modelcontextprotocol/node` 2.1.2 with dual-era (`2026-07-28` and `2025`) serving over both `stdio` and Streamable HTTP, expanding the MCP surface to 21 tools, 12 `kobo://` resources, and 3 prompts.
- **Frontend React Performance & Bundle Splitting** ([#20](https://github.com/chiay/kobo/pull/20)): Refactored `apps/web/` against React best practices—concurrent paginated API fetches, stable `WorkshopProvider` action callbacks, throttled replay cursor updates, O(1)-indexed scene projection, O(V + E) blueprint topological sorting, ref-backed Canvas2D and SVG pan/zoom, isolated modal form states, and Vite `manualChunks` vendor bundle splitting.

### Fixed

- **Resilient SSE Reconnect** ([#10](https://github.com/chiay/kobo/pull/10)): Added short-lived single-use SSE tickets, capped exponential backoff with jitter, a 40s `ping` staleness watchdog, `online`/`visibilitychange` recovery, and open-task resync.
- **Living Workshop Follow-Up Fixes** ([#15](https://github.com/chiay/kobo/pull/15)): Hardened replay cursor/timeline projection, Artisan Stream attribution & deduplication, and stage hit-testing accuracy.

### Security

- **CodeQL & Boundary Hardening** ([#7](https://github.com/chiay/kobo/pull/7), [#8](https://github.com/chiay/kobo/pull/8)): Remediated CodeQL alerts #1–#8, escaped regex queries, validated ObjectIds, hardened auth and single-credential resolution, enforced CORS and MCP `Origin` allowlists, and defaulted server bindings to loopback interfaces.
- **Database Driver Upgrade & MCP/API Quality Fixes** ([#19](https://github.com/chiay/kobo/pull/19)): Upgraded `mongoose` to `^9.13.4` (`mongodb@7.9.1`) to clear Dependabot CVEs and resolved MCP transport and API security/quality findings.

## [0.2.0-alpha] - 2026-12-01

### Added

- GitHub Actions CI workflow (quality, MongoDB 7 system seam tests, and Docker Buildx verification) ([#5](https://github.com/chiay/kobo/pull/5)).
- Monorepo version alignment (`v0.2.0-alpha`) across packages, MCP metadata, and README ([#6](https://github.com/chiay/kobo/pull/6)).

### Changed

- Migrated `zod` from v3 to v4 (`GHSA-mrhx-c7xc-m3w5`) ([#3](https://github.com/chiay/kobo/pull/3)).
- Upgraded `tsup` to v9 to resolve `esbuild` vulnerability (`GHSA-g7r4-m6w7-qqqr`) ([#4](https://github.com/chiay/kobo/pull/4)).
- Bumped `cross-spawn` to `7.1.2` ([#2](https://github.com/chiay/kobo/pull/2)) and `vitest` to `4.1.11` ([#1](https://github.com/chiay/kobo/pull/1)).

## [0.1-alpha] - 2026-11-29

### Added

- Initial preview of the Kobo (`工房`) monorepo (`@kobo/shared`, `@kobo/api`, `@kobo/mcp`, `@kobo/web`) with NestJS + Mongoose persistence, MCP stdio/HTTP adapter, and unified 2D pixel-grid Canvas2D Workshop Stage & Atelier.

[0.3.1]: https://github.com/chiay/kobo/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/chiay/kobo/compare/v0.2.0-alpha...v0.3.0
[0.2.0-alpha]: https://github.com/chiay/kobo/compare/v0.1-alpha...v0.2.0-alpha
[0.1-alpha]: https://github.com/chiay/kobo/releases/tag/v0.1-alpha
