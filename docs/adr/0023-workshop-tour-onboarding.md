# ADR 0023: Workshop Tour Interactive Onboarding

## Status

Accepted — implemented on `feat/workshop-tour` ([SPEC-0004](../specs/0004-workshop-tour.md), [docs/plans/workshop-tour.md](../plans/workshop-tour.md)).

## Context

Kobo (`工房`) has grown into a three-space workshop spanning the **Workshop Stage** (`/`), **Tasks Page** (`/tasks` with `Tree`, `Kanban`, `Table`, and `DAG` views plus `Task Archive` and `Task Blueprints`), and **Atelier** (`/atelier` with `Director Mode` and `Sprite Loupe`), alongside spatial stations (`Scroll Board`, `Workbenches`, `Review Counter`, `Completed Shelf`, `Tea Hearth`) and Foreman header controls (`Artisans`, `Project Settings`, `Schedules`, `Telemetry`, `Webhooks`, `Access`). First-time Foremen and Viewers arriving at the dashboard currently have no guided orientation to learn how these spaces, stations, and controls work together.

## Decision

- **Canonical term:** **Workshop Tour** (`CONTEXT.md` and `docs/glossary.md`; avoid `Tutorial`, `Onboarding`, `Walkthrough`, `FTUE`).
- **Welcome/Launcher Dialog → Read-Only Visual Spotlight Tour:** Built directly as a zero-dependency React + Tailwind overlay rather than adopting a third-party tour library. The first visit opens a native modal Launcher Dialog offering **Quick Tour (4 steps)**, **Full Tour (7 steps)**, and **Skip**; starting a track switches to a dimmed viewport backdrop with an amber (`#f59e0b`) spotlight cutout around the target anchor, focus trapped inside the popover card (`useFocusTrap`), `ArrowLeft` / `ArrowRight` / `Escape` keyboard navigation, `prefers-reduced-motion`-aware scroll-into-view, and a centered-card fallback whenever an anchor is missing or hidden (such as in `Viewer` mode or compact mobile viewports). Clicks on the spotlighted page element are intentionally blocked so underlying native `<dialog>` modals cannot collide with the tour's focus trap and live MongoDB data is never mutated.
- **Two Tracks Sharing One Step Registry (`/` → `/tasks` → `/atelier`):** **Quick Tour (4 steps)** and **Full Tour (7 steps)** share a single canonical step registry and automatically navigate across routes while preserving the active `Project` and live `Workshop Event Stream`. A compact header button (`WorkspaceHeader.TourTrigger`) on all three routes (`/`, `/tasks`, `/atelier`) reopens the same Launcher Dialog (`Close` instead of `Skip`) at any time.
- **Client-Only `localStorage` Persistence (`kobo:tour:state`):** Stores `{ status: 'completed' | 'skipped', track?: 'quick' | 'full', version: 1 }` behind `try/catch` (degrading cleanly to in-memory state in private mode, SSR, or test environments), matching Kobo's existing `kobo:sfx:*` convention. Because Kobo intentionally has no per-human server accounts (only open local mode or shared `KOBO_ADMIN_TOKEN` / `KOBO_VIEWER_TOKEN` credentials), persisting onboarding dismissal in MongoDB would let one Foreman silence the prompt for every other newcomer on the team. Skipping, closing via `Escape`/X/backdrop, exiting mid-tour, or completing either track silences future auto-prompts for that browser.
- **Auto-Prompt Gating & Starting-Route Restoration:** The first-visit Welcome Prompt triggers on any route once initial workspace boot succeeds (suppressed while auth-blocked with `401`, during boot errors, or while another modal/drawer is open) for both Foremen and Viewers. Starting a tour closes any open modal/drawer first, and both **Finish** and **Skip** always return the operator to the exact route where the tour began.

## Considered Options

- **Server/MongoDB-persisted onboarding flag:** Rejected because Kobo has no per-human accounts; a workshop-wide flag would suppress onboarding for subsequent newcomers.
- **Pass-through clickable spotlight or interactive hands-on checklist:** Rejected because opening live modals during a spotlight tour causes nested `<dialog>` focus-trap collisions and mutating real `Tasks` / `Artisans` risks polluting production workshops.
- **Third-party tour library (e.g., Driver.js / Shepherd.js):** Rejected to avoid extra runtime dependencies, external CSS overrides against Tailwind v4, and fragile DOM hacks around Kobo's pathname router and `<dialog>` modals.
- **Home-only or per-route auto-prompting mini-tours:** Rejected because a home-only tour hides `/tasks` (`Tree` / `DAG` / `Task Blueprints`) and `/atelier` (`Director Mode`), while three separate auto-prompts would nag returning newcomers on each route.

## Consequences

- Zero changes are required in `@kobo/shared`, `apps/api`, MongoDB, or `apps/mcp`.
- Clearing browser storage or opening Kobo in a fresh browser profile re-offers the Welcome Prompt.
- Existing top-level React `<App />` seam tests must seed `kobo:tour:state` in test setup so production's real first-visit auto-prompt default remains intact without blocking unrelated UI tests.
