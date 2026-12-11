# AGENTS.md — Kobo (`工房`) Coding Agent Guide

> Concise operational reference for AI coding agents working in the **Kobo (`工房`)** repository.
> All domain terminology follows [`CONTEXT.md`](./CONTEXT.md) and [`docs/glossary.md`](./docs/glossary.md).

---

## 1. Project Identity & Ubiquitous Language

Kobo is a self-hosted human + AI agent task workshop combining pull-based task coordination with a living _Stardew Valley_-inspired 2D pixel-art workshop.

Use canonical domain terms consistently in code, UI copy, tests, and documentation:

- **Core:** `Kobo`, `Foreman`, `Artisan`, `Craft Archetype` (`blacksmith`, `scribe`, `carpenter`, `alchemist`), `Project`, `Task`, `Subtask`, `Claim`, `Claim Lease`, `Task Archive`, `Readiness Scheduling`, `Workshop Event Stream`, `Lifecycle Webhook`, `Review Round`, `Deliverable`, `Review Queue`, `Review Policy`, `Project Timeline`, `Artisan Stream`, `Time-Lapse Replay`, `Pixel Soundscape`.
- **Spaces & Stations:** `Workshop Stage` (`/`), `Tasks Page` (`/tasks`), `Atelier` (`/atelier`), `Director Mode`, `Sprite Loupe`, `Scroll Board`, `Workbenches`, `Craft Alcove`, `Review Counter`, `Completed Shelf`, `Tea Hearth`.

---

## 2. Monorepo Layout (`pnpm` Workspaces)

```text
kobo/
├── .github/workflows/ # GitHub Actions CI (ci.yml — quality, MongoDB 7 system tests, Docker build)
├── packages/shared/   # @kobo/shared — domain types, 7-state lifecycle, Zod schemas, KOBO_SCHEMA_VERSION
├── apps/api/          # @kobo/api — NestJS 11 + Express 5 + Mongoose 8 + SSE + HMAC webhooks + unified hosting
├── apps/mcp/          # @kobo/mcp — @modelcontextprotocol/sdk + axios (stdio & Streamable HTTP)
├── apps/web/          # @kobo/web — Vite 6 + React 19 + Tailwind CSS v4 + Canvas2D pixel-grid engine + i18next
├── tests/system/      # Live MongoDB + Express + MCP system seam suite (vitest.system.config.ts)
└── docs/              # Living specs (SPEC-0001–SPEC-0003), plans, ADRs (0001–0020), glossary, MCP DX analysis
```

### Module Notes

- **`packages/shared` (`@kobo/shared`):**
  - `src/domain.ts`: canonical types (including orthogonal `archivedAt: string | null` on `Task`, `TaskSummary`, `SubtaskSummary`, `TaskDetail`), enums (`TASK_STATUSES`, `ARCHIVABLE_TASK_STATUSES`, `TASK_ARCHIVE_FILTERS`, `ARTISAN_PRESENCES`, `SPRITE_ARCHETYPES`, `SKIN_TONES`, `HAIR_STYLES`, `ARTISAN_ACCESSORIES`, `WORKSHOP_EVENT_TYPES` including `task.archived`, `task.unarchived`, `task.changes_requested`, and `task.auto_approved`; Living Workshop types `TimelineEvent`/`ProjectTimelineResponse`/`ArtisanActivityFeedResponse` + `ListProjectTimelineQuerySchema`/`ListArtisanActivitiesQuerySchema` (ADR 0020), structured-review types `DeliverableArtifact`/`DELIVERABLE_KINDS`, `ReviewChecklistItem`, `ReviewComment`, `ReviewRound`, `ProjectReviewPolicy` + `createDefaultReviewPolicy`, `PendingReviewItem`, `ReviewFeedbackSummary`; `Project.reviewPolicy`, `Task.reviewChecklist`/`reviewRounds`/`revisionCount`/`preferredAssigneeId`, `TaskSummary.revisionCount`, `ACTIVITY_KINDS` including `archived` and `unarchived`), `UnblockedTaskSummary`, `TaskCompletionResult`, and deterministic `@handle`-seeded `resolveSpriteConfig`.
  - `src/lifecycle.ts`: 7-state Task transition validators (`isTerminalTaskStatus`, `isArchivableTaskStatus`, `canTransitionTask`), `computeSubtaskRollup`, and `evaluateClearShelf`.
  - `src/schemas.ts`: Zod request/query schemas (including `archived` filter on `ListTasksQuerySchema` and `ArchiveCompletedTasksSchema`) and full JSON-Schema `KOBO_SCHEMA_VERSION` fingerprinting (`z.toJSONSchema(..., { unrepresentable: 'any' })` across all exported schemas and canonical enum arrays).
  - **Build order:** Always run `pnpm --filter @kobo/shared build` after modifying `packages/shared` before building or typechecking downstream packages.
- **`apps/api` (`@kobo/api`):**
  - NestJS 11 + Express 5 + Mongoose 8 + `@nestjs/axios` + `@nestjs/event-emitter`.
  - Owns all MongoDB persistence, readiness scheduling (including `unblockedTasks` returned on `completeTask` and `resolveReview` approval), atomic `findOneAndUpdate` claims, rolling claim leases, default-active `GET /api/tasks` filtering (`archived='active' | 'archived' | 'all'`), Foreman-only (`@ForemanOnly()`) archive endpoints (`POST /api/tasks/:id/archive`, `POST /api/tasks/:id/unarchive`, `POST /api/tasks/archive-completed`) with subtree/read-only `409 Conflict` guards, structured review loop (per-Project `reviewPolicy` evaluation on `completeTask`, versioned `reviewRounds` with typed deliverables capped at 20/round and `http(s)`-only `uri`, checklist gating `400 CHECKLIST_INCOMPLETE` + `missingItemIds`, atomic resolve, `request_changes` slot re-reservation or `ready` + scoring-only `preferredAssigneeId` affinity, `GET /api/projects/:id/reviews/pending` (paginated `limit`/`offset`), `GET /api/tasks/:id/review-feedback`, Living Workshop read projections `GET /api/projects/:id/timeline` (chronological, project-isolated, `from`/`to`/`limit` 1..2000 default 500, Task set capped at 2000 most recently updated, `from > to` → 400) and `GET /api/artisans/:idOrHandle/activities` (newest-first, `limit` 1..100 default 50, handle+id `actorId` matching with handle-collision guard, 404 unknown; `task_activities` indexes `{taskId:1,createdAt:1}` + `{actorId:1,createdAt:-1}`; `docs/plans/living-workshop-upgrades.md`, ADR 0020), `PATCH /api/projects/:id` reviewPolicy (partial-merge); Artisan task edits cannot loosen review/routing/budget controls, checklist frozen in_progress/awaiting_review, submitter must be assignee or Foreman override, internal `stateVersion` optimistic concurrency on transitions; `docs/plans/structured-review-loop.md`, ADR 0019 + hardening addendum), `/api/events` SSE stream (`task.*` including `task.archived`, `task.unarchived`, `task.changes_requested` `{task, round}`, and `task.auto_approved`, `artisan.presence`, plus 15s named `event: ping` keep-alives), HMAC-SHA256 outbound webhooks, CORS allowlisting (`KOBO_CORS_ORIGINS`, defaulting to loopback origins), optional auth (`KOBO_REQUIRE_AUTH`, `KOBO_ADMIN_TOKEN`), and unified static SPA + `/mcp` hosting (`SERVE_STATIC_DIR`, `ENABLE_UNIFIED_MCP`, 4 MB JSON body limit on `/mcp`).
- **`apps/mcp` (`@kobo/mcp`):**
  - Thin protocol adapter using `@modelcontextprotocol/sdk` (`registerTool` + `ToolAnnotations`, `registerResource`) and `axios` (`KoboApiClient`); **never accesses MongoDB directly**.
  - Dual transports: `stdio` (default, 25s presence heartbeat with automatic startup registration recovery, session handle & heartbeat rebinding on `upsert_artisan_profile`, `X-Kobo-Admin-Token` forwarding via `KOBO_ADMIN_TOKEN`, bounded retries on transient `GET` and heartbeat `POST` network errors) and `Streamable HTTP` (`--http` or `MCP_TRANSPORT=http` on `MCP_HTTP_PORT`, default `3001`, or mounted on `/mcp` in unified hosting; enforces `/mcp` `Origin` validation via `KOBO_CORS_ORIGINS` / default loopback allowlist, 4 MB JSON body limit, and `X-Kobo-Admin-Token` header forwarding).
  - Exposes **19 tools** (with `ToolAnnotations`): `create_project`, `create_task`, `get_task`, `list_tasks` (defaults to `archived='active'` via API; accepts `archived='archived' | 'all'`), `update_task`, `claim_next_task`, `claim_task`, `assign_task`, `post_task_status`, `request_review` (typed `deliverables` + `checkedChecklistIds`), `resolve_review` (`comments`/`checklistUpdates`/`reassignToSameArtisan`), `complete_task` (typed `deliverables` + `checkedChecklistIds`), `get_review_feedback`, `fail_task`, `release_task`, `cancel_task`, `requeue_task`, `upsert_artisan_profile`, `heartbeat_artisan`. Archive, unarchive, and `Clear Shelf` remain strictly `@ForemanOnly()` REST operations and are not exposed as MCP tools.
  - Exposes **9 `kobo://` resources** (including project-slug `list` callbacks on project templates): `kobo://projects`, `kobo://tasks/ready`, `kobo://projects/{projectId}/tasks/ready`, `kobo://projects/{projectId}/tasks` (active unarchived summary list), `kobo://projects/{projectId}/telemetry`, `kobo://projects/{projectId}/reviews/pending` (Review Queue), `kobo://tasks/{taskId}` (includes checklist/rounds), `kobo://artisans`, `kobo://meta`. Capability routing (`routingMode`, wildcards, `preferredCapabilities` scoring), Artisan concurrency caps (`maxConcurrentTasks`/`activeTaskIds`, atomic slot reservation), and token/cost telemetry (`usage` on status/review/complete/fail, `budgetUsd`, `task.unroutable`/`task.budget_exceeded` events, `KOBO_MODEL_PRICING_JSON`) are specified in `docs/plans/routing-concurrency-telemetry.md` and ADR 0018 (including its 2026-12-11 review-fix addendum: registered-only claimants, atomic lifecycle transitions, usage idempotency keys, prompt over-budget failure).
- **`apps/web` (`@kobo/web`):**
  - Vite 6 + React 19 + TypeScript + Tailwind CSS v4 + HTML5 Canvas2D unified pixel-grid engine (`src/workshop/`, with unarchived `Scene Projection` and reactive `Completed Shelf` + one-click `Clear Shelf`), resilient SSE client (`src/api/transport.ts` — `AxiosSseWorkshopTransport` with capped exponential backoff `1s`–`30s` + jitter, `EventSource.CLOSED` recovery, 40s `ping` staleness watchdog, `online`/`visibilitychange` fast-retry; `WorkshopProvider.tsx` / `useWorkshopStream.ts` initial boot retry + open-task resync; clickable `Reconnecting` status button in `WorkspaceHeader.tsx`), Workshop-first Home (`/` with `Split | Stage`), dedicated `/tasks` route (`src/workspace/TasksPage.tsx` + `src/components/TaskTree.tsx` with `Tree` default / `Kanban` / `Table`, `Active | Archived | All` tabs, recursive descendant rollups, muted-ancestor filtering, inline `+ Subtask`, and row-level Archive/Unarchive), `Atelier` (`/atelier`) + Director Mode + Sprite Loupe (`src/atelier/`), Workspace & Modals (`src/workspace/` including pathname routing via `usePathnameRoute.ts`, archived banner/read-only enforcement and Review & Deliverables tab in `TaskInspectorModal.tsx`/`ReviewDeliverablesTab.tsx`, Project Settings + Review Policy in `ProjectSettingsModal.tsx`, `src/components/` including `MarkdownDescription.tsx`, `ReviewQueueDrawer.tsx` opened from the Review Counter lantern/header pill, and typed `DeliverableCard.tsx` with `http(s)`-only links/images), Living Workshop dashboard (ADR 0020: `src/workshop/hitTest.ts` `StageHitTarget` hit-testing populated per frame by the renderer — Artisan sprite → `ArtisanStreamDrawer.tsx` (feed load + deduped live SSE appends, pinned auto-scroll), task scroll → Task Inspector, Review Counter lantern → Review Queue, hover `#fbbf24` border; `src/workshop/replay.ts` `reconstructStageAt` + `useWorkshopReplay.ts` + `ReplayTransportBar.tsx` Time-Lapse Replay switching only the stage projection while live SSE keeps applying to the hidden live store, exit restores live; `src/workshop/soundscape.ts` muted-by-default Web Audio Pixel Soundscape with HUD toggle/slider; `workshop.{stream,replay,audio}` i18n; unit tests `src/__tests__/{replay,hitTest}.test.ts` plus seam coverage), and 4-locale `i18next` (`src/i18n/locales/{en,ja,zh-CN,zh-TW}.ts`).
  - **No Three.js:** Three.js 3D mesh rendering was removed and superseded by the unified 2D pixel-grid Canvas2D engine (`ADR 0015` and `ADR 0016`).

---

## 3. Commands & Quality Gates

| Command                        | Purpose                                                                                   |
| :----------------------------- | :---------------------------------------------------------------------------------------- |
| `pnpm install`                 | Install workspace dependencies                                                            |
| `pnpm dev`                     | Build `@kobo/shared` & `@kobo/mcp`, then run `api`, `mcp` (`--http`), and `web`           |
| `pnpm build`                   | Build `shared`, `mcp`, `api`, and `web` in dependency order                               |
| `pnpm typecheck`               | Build `@kobo/shared` & `@kobo/mcp`, then run `tsc --noEmit` across all workspaces         |
| `pnpm test`                    | Build `shared`, `mcp`, and `web`, then run live system seam (`test:system`) & `web` tests |
| `pnpm test:system`             | Run `vitest.system.config.ts` against live MongoDB + Express + MCP                        |
| `pnpm --filter @kobo/web test` | Run `@kobo/web` Vitest + Testing Library seam suite                                       |
| `pnpm format`                  | Format repository files with Prettier (`.prettierrc.json`)                                |
| `pnpm format:check`            | Check Prettier formatting (also enforced by `.husky/pre-commit` via `lint-staged`)        |

**CI (`.github/workflows/ci.yml`):** Runs on all `pull_request` events and `push` to `main` (Node 24, pnpm 10, `HUSKY=0`) across three parallel jobs: `quality` (format, typecheck, build, web tests), `system-tests` (`pnpm build` + `pnpm test:system` against a `mongo:7` service container), and `docker-build` (Buildx verification of `Dockerfile` target `unified` with `push: false` and `main`-only GHA cache writes).

---

## 4. Architectural & Engineering Invariants

1. **Single API Boundary:** All state mutations, readiness evaluations, atomic claims, SSE emissions, and webhook dispatches live inside `apps/api`. Neither `apps/mcp` nor `apps/web` may bypass the REST API or touch MongoDB directly.
2. **Shared Contract Versioning:** Changes to `packages/shared/src/schemas.ts` or canonical enums update `KOBO_SCHEMA_VERSION`. Rebuild `@kobo/shared` and `@kobo/mcp` (and restart long-lived `stdio` MCP processes) so Zod schemas stay in sync.
3. **Unified 2D Pixel-Grid Rendering:** Both `WorkshopStage` (`/`) and `AtelierPage` (`/atelier`) share the Canvas2D palette-indexed atlas compiler (`imageSmoothingEnabled = false`), 4-tone hue-shifted shading ramps, obstacle-aware 4-direction pathfinding, and `@handle`-seeded optional `SpriteConfig` traits. Do not reintroduce Three.js, external binary `.png` sprite packs, or mixed texel scales.
4. **Internationalization (`i18n`):** Every user-facing string in `apps/web` must be added across all four locales (`en`, `ja`, `zh-CN`, `zh-TW`) in `apps/web/src/i18n/locales/`. The UI always initializes in `'en'` without browser or `localStorage` auto-detection.
5. **Markdown Task Descriptions (`SPEC-0002`):** Task description Markdown rendering is strictly Dashboard UI-only (`react-markdown` + `remark-gfm` in `apps/web/src/components/MarkdownDescription.tsx`). Keep `Task.description` as a plain string in `@kobo/shared`, MongoDB, REST, and MCP; never enable `rehype-raw`, never mount `<img>` tags for Markdown images, and keep URL schemes restricted to `http:`, `https:`, and `mailto:`.
6. **High-Level Seam Testing:** Assert observable external behavior at the two existing seams—`tests/system/workshop-system.seam.test.ts` (live MongoDB + Express + MCP) and `apps/web/src/__tests__/dashboard-stage.seam.test.tsx` (`<App />` + deterministic choreography/trait projection across `/`, `/tasks`, and `/atelier`, plus the frontend SSE reconnect & boot recovery seam using `AxiosSseWorkshopTransport` against a controllable `EventSource` mock)—rather than adding unit tests on internal classes or brittle Canvas pixel-buffer snapshots.
7. **Prettier & Pre-Commit Hooks:** `.husky/pre-commit` runs `lint-staged` (`prettier --check`). Run `pnpm format:check` before finishing any change.
8. **Credential Hygiene:** Never commit `.env` or hardcode MongoDB credentials in source files, Dockerfiles, tests, or documentation.

---

## 5. Documentation Sync Rule

Whenever features, MCP tools/resources, API routes, environment variables, or architecture change:

- Update [`README.md`](./README.md) and this `AGENTS.md`.
- Update [`CONTEXT.md`](./CONTEXT.md) and [`docs/glossary.md`](./docs/glossary.md) only when introducing or revising canonical domain terms.
- Update [`docs/README.md`](./docs/README.md), relevant specifications in `docs/specs/`, and add new ADRs (or dated addendum sections for minor expansions) in `docs/adr/`.
