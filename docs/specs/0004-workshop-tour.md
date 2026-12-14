---
id: SPEC-0004
title: 'Workshop Tour — First-Time & Relaunchable Interactive Onboarding'
status: implemented
labels:
  - implemented
created: 2026-12-13
updated: 2026-12-13
---

# Workshop Tour — First-Time & Relaunchable Interactive Onboarding

## Problem Statement

Newcomer `Foremen` and `Viewers` opening Kobo (`工房`) encounter a multi-space interface spanning the **Workshop Stage** (`/`), the **Tasks Page** (`/tasks` with `Tree`, `Kanban`, `Table`, and `DAG View`, plus `Task Archive` and `Task Blueprints`), and the **Atelier** (`/atelier` with `Director Mode` and `Sprite Loupe`), along with five workshop stations and numerous header controls (`Artisans`, `Project Settings`, `Schedules`, `Telemetry`, `Webhooks`, `Access`). Without a guided orientation, newcomers struggle to understand how Kobo's spatial stations, MCP `Artisan` workflow, and navigation routes connect, while experienced operators still need a quick way to revisit an overview whenever needed.

## Solution

Introduce the **Workshop Tour**, a client-side, non-mutating Welcome/Launcher Dialog and read-only interactive spotlight tour across all three workshop routes:

1. **First-Visit Welcome Prompt & Track Choice:** Once initial workspace loading succeeds on any route (for both `Foremen` and `Viewers`), first-time browsers automatically see a Welcome Prompt offering a **Quick Tour (4 steps)**, a **Full Tour (7 steps)**, or **Skip**.
2. **Read-Only Cross-Route Spotlight Tour (`/` → `/tasks` → `/atelier`):** Choosing either track closes any open modal or drawer, dims the viewport with a focused amber cutout around each target control or station, navigates smoothly across `/`, `/tasks`, and `/atelier` while preserving the active `Project` and `Workshop Event Stream`, and returns the operator to the exact route where they started upon finishing or skipping.
3. **Browser Persistence & Always-Available Relaunch:** Completing, skipping, or dismissing the prompt or tour persists state in browser `localStorage` so it never re-prompts automatically on reload, while a compact header **Workshop Tour** trigger on `/`, `/tasks`, and `/atelier` reopens the same Launcher Dialog (`Quick Tour` / `Full Tour` / `Close`) at any time.
4. **Full Accessibility, Graceful Fallbacks & 4-Locale Localization:** Supports full keyboard navigation, trapped popover focus, `prefers-reduced-motion` scrolling, centered-card fallback if an anchor is absent or hidden, private-mode `localStorage` resilience, and complete translations across `en`, `ja`, `zh-CN`, and `zh-TW`.

## User Stories

1. As a first-time Foreman arriving at Kobo on `/`, I want to see a Welcome Prompt after the workshop finishes loading, so that I can immediately choose a guided orientation or skip straight to work.
2. As a first-time Foreman opening a shared deep link to `/tasks` or `/atelier`, I want the Welcome Prompt to appear there after initial boot succeeds, so that I receive onboarding regardless of which route I entered on.
3. As a Foreman connecting to an auth-protected Kobo instance (`KOBO_REQUIRE_AUTH=true`) that initially returns `401`, I want the Welcome Prompt to wait until I sign in via **Access** and the workspace loads, so that the tour prompt does not collide with authentication setup.
4. As a Foreman who immediately opens another modal or drawer (such as `Access` or `Create Task`) before the auto-prompt triggers, I want the Welcome Prompt to hold off while another overlay is open, so that two dialogs never fight over focus.
5. As a newcomer choosing how much time to spend onboarding, I want the Welcome Prompt to let me pick between a **Quick Tour (4 steps)** and a **Full Tour (7 steps)**, so that I can take either a fast overview or a thorough walkthrough.
6. As a newcomer who wants to explore on my own right away, I want clicking **Skip**, pressing `Escape`, clicking the close button, or clicking the backdrop of the Welcome Prompt to dismiss it and suppress future auto-prompts, so that I am never nagged on subsequent page reloads.
7. As a returning Foreman who completed or skipped the tour earlier, I want Kobo to remember my decision in this browser, so that the Welcome Prompt does not appear automatically on future visits.
8. As any Foreman or Viewer wanting a refresher (or trying the other track later), I want a compact **Tour** button in the header on `/`, `/tasks`, and `/atelier` that reopens the Launcher Dialog with **Quick Tour**, **Full Tour**, and **Close**, so that I can replay either tour from anywhere.
9. As a Foreman viewing Kobo on a narrow mobile screen, I want the header **Tour** trigger to collapse cleanly to an icon button with an accessible label, so that the top bar stays uncluttered without losing re-entry access.
10. As a Foreman taking the **Quick Tour (4 steps)**, I want step-by-step highlights covering (1) the `Workshop Stage` stations, Replay, and `Pixel Soundscape` on `/`, (2) commissioning work (`+ New Task`) and connecting MCP `Artisans` on `/`, (3) `/tasks` views (`Tree`, `Kanban`, `Table`, `DAG`), `Task Archive`, and `Task Blueprints`, and (4) the `Atelier` and `Director Mode` on `/atelier`, so that I grasp the core loop in under a minute.
11. As a Foreman taking the **Full Tour (7 steps)**, I want all core stops plus dedicated spotlights for (2) the `Review Counter` (`Review Queue`, `Deliverables`, and Approve / Request Changes), (4) `Artisans` & Foreman Controls (`Project Settings`, `Schedules`, `Telemetry`, `Access`), and (7) the header **Tour** trigger on `/atelier`, so that I learn every major workshop capability.
12. As a Foreman stepping through an active tour, I want a visible step counter (`Step X of N`) along with `Back`, `Next` (or `Finish` on the final step), and `Skip` controls, so that I always know where I am in the tour and can move backward, forward, or exit at will.
13. As a Foreman advancing from a `/` step into a `/tasks` or `/atelier` step, I want the tour to navigate routes automatically while keeping my active `Project` and live `Workshop Event Stream` intact, so that I never have to click navigation links manually mid-tour.
14. As a Foreman who launched or deep-linked into `/tasks` (or `/atelier`) and then ran the tour, I want clicking either **Finish** or **Skip** to return me to the exact route where the tour began, so that the tour never strands me away from my starting context.
15. As a Foreman who clicks the header **Tour** button while a drawer or modal (such as `Review Queue`, `Artisan Stream`, or `Task Inspector`) is open, I want starting a track to close any open overlay cleanly, so that the spotlight never sits behind or collides with another dialog.
16. As a Foreman observing a spotlighted control (such as `+ New Task` or `Artisans`) during the tour, I want the spotlight to be read-only (blocking accidental clicks through to underlying buttons and making zero API writes), so that touring never triggers unintended mutations or modal focus-trap conflicts.
17. As a keyboard-only Foreman, I want `Tab` / `Shift+Tab` to cycle within the tour popover, `ArrowRight` and `ArrowLeft` to step forward and backward, and `Escape` to exit the tour cleanly, so that the entire experience is keyboard-accessible.
18. As a Foreman running the tour on a long or resized page, I want the spotlight target to scroll into view (respecting `prefers-reduced-motion`) and the spotlight cutout and popover to reposition automatically on scroll or window resize, so that the callout never drifts off-target or clips outside the viewport.
19. As a `Viewer` (signed in with `KOBO_VIEWER_TOKEN`) or mobile operator whose viewport hides or omits an optional control, I want any step whose anchor element is unavailable to render cleanly as a centered explanation card rather than breaking, so that the tour remains usable in every permission mode and viewport size.
20. As a `Viewer`, I want the first-time Welcome Prompt and header **Tour** relaunch to work seamlessly in read-only mode without making unauthorized write requests, so that read-only observers can learn the dashboard too.
21. As a Foreman browsing in private mode or with `localStorage` disabled, I want the tour to fall back cleanly to in-memory state without throwing exceptions, so that the dashboard never crashes due to storage restrictions.
22. As a Foreman exiting an active tour mid-way (via `Skip`, close button, `Escape`, or backdrop click), I want my dismissal persisted so I am not auto-prompted again, and to be returned to my starting route.
23. As a Foreman using Kobo in English, Japanese, Simplified Chinese, or Traditional Chinese (`en`, `ja`, `zh-CN`, `zh-TW`), I want every Welcome Prompt button, tour title, step body, counter, and header trigger translated cleanly — including live updates if language is switched while the launcher is open.

## Implementation Decisions

### 1. Client-Only Persistence & Tour State Machine

- **Browser Storage Contract:** Persist tour completion/dismissal exclusively in browser `localStorage` under a versioned key (`kobo:tour:state`) storing a JSON payload (`{ status: 'completed' | 'skipped', track?: 'quick' | 'full', version: 1 }`). Wrap all storage reads and writes in `try/catch` with strict shape validation so disabled storage, private browsing, quota errors, or corrupted JSON degrade gracefully to in-memory behavior.
- **Dismissal Equivalence:** Selecting **Skip** on the Welcome Prompt, closing the Welcome Prompt via `Escape` / close button / backdrop, or exiting an active tour mid-way all record `skipped`; completing the final step records `completed` alongside the chosen track. In all of these cases, automatic prompting is silenced on subsequent reloads.
- **State Machine:** Model the tour UI as a three-phase controller (`idle`, `prompt`, `active`) tracking `promptMode` (`first-visit` vs. `relaunch`), selected `track` (`quick` vs. `full`), zero-based `stepIndex`, and the captured `originRoute` (`'/' | '/tasks' | '/atelier'`) where the tour began.

### 2. Shared Step Registry & Track Composition

- **Unified Step Definitions:** Maintain a single step registry where each step defines a canonical step ID, target route (`/` | `/tasks` | `/atelier`), logical anchor identifier, localized title and description keys, and preferred popover placement (`top` | `bottom` | `left` | `right` | `center`).
- **Two Curated Tracks:**
  - **Quick Tour (4 steps):**
    1. **Workshop Stage** (`/`) — Five stations (`Scroll Board`, `Workbenches`, `Review Counter`, `Completed Shelf`, `Tea Hearth`), clickable sprites/scrolls, `Time-Lapse Replay`, and `Pixel Soundscape`.
    2. **Commission Work & Artisans** (`/`) — Creating `Tasks` (`+ New Task`), `Project` switching, and registering/connecting AI `Artisans` via MCP.
    3. **Tasks Page & Views** (`/tasks`) — `Tree | Kanban | Table | DAG` view modes, `Task Archive` scopes (`Active | Archived | All`), and `New from Blueprint`.
    4. **Atelier & Director Mode** (`/atelier`) — Full-room workshop diorama, non-mutating `Director Mode` rehearsal, and `Sprite Loupe`.
  - **Full Tour (7 steps):**
    1. **Workshop Stage** (`/`)
    2. **Review Counter** (`/`) — Amber lantern alert, `Review Queue`, typed `Deliverables`, checklists, and Approve / Request Changes.
    3. **Commission Work** (`/`) — `+ New Task` and `Project` switcher.
    4. **Artisans & Foreman Controls** (`/`) — `Artisans` (MCP keys, scopes, capabilities) alongside `Project Settings` (Review Policy & Playbooks), `Schedules`, `Telemetry`, and `Access`.
    5. **Tasks Page & Views** (`/tasks`)
    6. **Atelier & Director Mode** (`/atelier`)
    7. **Relaunch Anytime** (`/atelier`) — Highlights the header **Tour** trigger so operators know how to reopen the tour anytime.

### 3. Welcome/Launcher Dialog & Read-Only Spotlight Overlay

- **Welcome / Launcher Dialog:** Built on Kobo's shared modal dialog shell so it shares viewport containment, native `<dialog>` focus management, and backdrop/Escape dismissal. Presents **Quick Tour (4 steps)** and **Full Tour (7 steps)** choice cards plus **Skip** (when `first-visit`) or **Close** (when `relaunch`).
- **Read-Only Visual Spotlight Overlay:** Renders as a viewport-fixed portal/overlay above the workspace (with no third-party dependencies). Computes the target anchor's bounding rectangle, renders a dimmed backdrop with an amber spotlight cutout ring around the target, and places an accessible dialog/popover card (`role="dialog"`, `aria-modal="true"`) clamped inside viewport bounds.
- **Click Blocking & Focus Safety:** The backdrop intercepts pointer events outside the tour card so spotlighted controls cannot be triggered mid-tour, avoiding native `<dialog>` focus-trap collisions and ensuring zero accidental data mutations. Focus moves into the popover card and traps `Tab` / `Shift+Tab`, while `ArrowRight` advances, `ArrowLeft` goes back, and `Escape` exits the tour cleanly.
- **Scrolling, Dynamic Geometry & Fallback:** When a step activates on its target route, scroll the anchor element into view (`behavior: 'auto'` when `prefers-reduced-motion: reduce` is active, otherwise `'smooth'`) and track layout shifts via `ResizeObserver`, `resize`, and scroll listeners. If an anchor is missing or hidden (zero-sized rect), center the popover card cleanly with no cutout.

### 4. Header Re-Entry Trigger & Cross-Route Coordination

- **Persistent Header Trigger:** Add a compact `TourTrigger` control to the shared workspace header rendered across `/`, `/tasks`, and `/atelier` (icon + concise text label on `sm+` viewports, icon-only with full `aria-label` on narrow mobile screens). Clicking it opens the Launcher Dialog in `relaunch` mode.
- **Boot Readiness & Overlay Gating:** Expose an initial boot-success readiness signal and a unified `closeAllOverlays` action from the workspace provider. Auto-prompting waits until initial workspace load succeeds without auth (`401`) or network error and no other modal/drawer is open; starting a tour invokes `closeAllOverlays` before entering `active` phase.
- **Cross-Route Navigation & Restoration:** Advancing or stepping backward across steps on different routes invokes the router's client-side navigation automatically (keeping active `Project` and `Workshop Event Stream` intact) and resolves the new route's anchor after render. Ending the tour (`Finish` or `Skip`) always restores `originRoute`.

### 5. Localization & Architectural Boundaries

- **4-Locale Coverage:** Provide complete translations for the header trigger, Launcher Dialog, controls (`Back`, `Next`, `Finish`, `Skip`, `Close`, `Step X of N`), and every Quick and Full step across `en`, `ja`, `zh-CN`, and `zh-TW`.
- **Frontend-Only Boundary:** All tour state, persistence, and UI components reside strictly inside the web dashboard package, with zero modifications to shared contracts, REST APIs, MongoDB schemas, or the MCP server.

## Testing Decisions

### What Makes a Good Test

- **Test External Behavior Only:** Assert observable DOM output, accessible roles/labels, dialog open/close behavior, route transitions (`/`, `/tasks`, `/atelier`), `localStorage` persistence outcomes, keyboard navigation (`ArrowRight`, `ArrowLeft`, `Escape`, `Tab`), and zero mutating transport calls — never internal React state hooks, CSS class names, or internal helper call counts.
- **Minimal Boundary Substitution:** Mount the full top-level `<App />` with real routing, real workspace context/boot gating, real `localStorage`, and real 4-locale `i18next`, substituting only the `WorkshopTransport` boundary (`FakeWorkshopTransport`).

### Agreed Testing Seam & Modules Under Test

1. **Dashboard, Workshop Stage, Tasks Page & Atelier Seam** _(Top-level React `<App />` against `FakeWorkshopTransport`)_:
   - Covers:
     - First-time Welcome Prompt auto-opening after initial boot succeeds (on `/`, `/tasks`, or `/atelier`), suppression during `401`/boot failure or while another modal is open, and appearing once auth succeeds.
     - Selecting **Quick Tour (4 steps)** or **Full Tour (7 steps)** vs. **Skip** / `Escape` / backdrop dismissal, verifying `kobo:tour:state` persistence and no re-prompt on remount.
     - Full step-by-step traversal across `/` → `/tasks` → `/atelier` for both tracks, step counters, `Back` / `Next` / `ArrowLeft` / `ArrowRight` / `Escape`, trapped focus inside the tour card, and centered-card fallback when a step anchor is missing.
     - Starting-route restoration on both **Finish** and **Skip** (including launching from `/tasks` or `/atelier`), closing pre-existing open overlays before starting, and zero transport write calls throughout.
     - Manual relaunch via the header **Tour** trigger on `/`, `/tasks`, and `/atelier` in both `Foreman` and `Viewer` modes.
     - Resilient degradation when `localStorage` throws (private-mode simulation) and localized rendering across `en`, `ja`, `zh-CN`, and `zh-TW`.
   - Existing `<App />` seam test suites seed `kobo:tour:state` in their test setup so production's default auto-prompt behavior stays uncompromised without interfering with unrelated UI tests.
2. **Optional Pure Geometry/Storage Unit Coverage:** Small pure unit checks for viewport popover clamping, preferred-side flipping, and corrupted `localStorage` payload parsing.

### Prior Art

- Extends Kobo's established top-level `<App />` frontend seam without introducing any new test seams or mock layers.

## Out of Scope

- Persisting tour progress or completion in MongoDB or adding user-account / per-operator identity APIs.
- Interactive "hands-on task completion" checklists or automatically seeding fake demo `Tasks` / `Artisans` into the database during onboarding.
- Pass-through click interactions on spotlighted controls during an active tour.
- Separate independent per-route auto-prompts on `/`, `/tasks`, and `/atelier`.
- Automatic re-prompting of existing users on minor copy updates (only a deliberate future schema version bump would re-offer).
- External tour library dependencies.

## Further Notes

- **Canonical Glossary & ADR:** Adds **Workshop Tour** to [CONTEXT.md](../../CONTEXT.md) and [docs/glossary.md](../glossary.md), backed by [ADR 0024](../adr/0024-workshop-tour-onboarding.md) and the phased execution plan in [docs/plans/workshop-tour.md](../plans/workshop-tour.md).
