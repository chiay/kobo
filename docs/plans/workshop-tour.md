# Kobo Feature Extension Plan: Workshop Tour (`SPEC-0004`)

Target repository: `chiay/kobo` (`apps/web`)
Spec: `docs/specs/0004-workshop-tour.md`
ADR: `docs/adr/0024-workshop-tour-onboarding.md`

---

## Antigravity Execution Prompt

Copy this prompt into Antigravity when ready to implement `SPEC-0004`:

```text
Read @docs/specs/0004-workshop-tour.md, @docs/adr/0024-workshop-tour-onboarding.md, and @docs/plans/workshop-tour.md, then implement the Workshop Tour on a new branch `feat/workshop-tour`.

Follow the phases in order, adapting to local React, Tailwind v4, and Vitest conventions:
1. Phase 1 (`apps/web/src/tour/`): Create `tourStorage.ts`, `tourSteps.ts`, and `tourGeometry.ts`.
2. Phase 2 (`WorkshopContext.tsx`, `WorkshopProvider.tsx`, `TourProvider.tsx`): Expose `hasInitialBootSucceeded` and `closeAllOverlays()` from Workspace state, and build `TourProvider` with first-visit auto-prompt gating, cross-route navigation, and starting-route restoration.
3. Phase 3 (`WorkshopTourDialog.tsx`, `WorkshopTourOverlay.tsx`, header & anchor wiring): Build the Launcher Dialog and read-only visual spotlight overlay, add `WorkspaceHeader.TourTrigger` on `/`, `/tasks`, and `/atelier`, and add `data-tour-id` anchors.
4. Phase 4 (`apps/web/src/i18n/locales/`): Add full `header.tour` and `tour.*` translations across `en`, `ja`, `zh-CN`, and `zh-TW`.
5. Phase 5 (`apps/web/src/__tests__/`): Seed `kobo:tour:state` in existing `<App />` seam tests where needed and add `workshop-tour.seam.test.tsx` + `tourGeometry.test.ts`.

Run `pnpm --filter @kobo/web test`, `pnpm typecheck`, `pnpm build`, and `pnpm format:check` after finishing.
```

## Implementation Checklist

- [x] Phase 1: `apps/web/src/tour/tourStorage.ts`, `tourSteps.ts`, and `tourGeometry.ts` created
- [x] Phase 2: `WorkshopContext.tsx` / `WorkshopProvider.tsx` readiness + overlay reset wired, and `TourProvider.tsx` complete
- [x] Phase 3: `WorkshopTourDialog.tsx`, `WorkshopTourOverlay.tsx`, `WorkspaceHeader.TourTrigger`, and `data-tour-id` anchors wired across `/`, `/tasks`, and `/atelier`
- [x] Phase 4: Complete `en`, `ja`, `zh-CN`, and `zh-TW` localization keys added
- [x] Phase 5: Existing `<App />` seam tests updated for auto-prompt default, `workshop-tour.seam.test.tsx` and `tourGeometry.test.ts` passing, and all monorepo quality gates green

---

## Phase 1: Tour Persistence, Step Registry & Geometry (`apps/web/src/tour/`)

### 1.1 `apps/web/src/tour/tourStorage.ts`

```ts
export const TOUR_STORAGE_KEY = 'kobo:tour:state';
export const TOUR_SCHEMA_VERSION = 1;

export type TourTrack = 'quick' | 'full';
export type TourCompletionStatus = 'completed' | 'skipped';

export interface TourPersistedState {
  status: TourCompletionStatus;
  track?: TourTrack;
  version: number;
}
```

- `readTourState(): TourPersistedState | null`: Reads `window.localStorage.getItem(TOUR_STORAGE_KEY)` inside `try/catch`, parses JSON, validates `version === TOUR_SCHEMA_VERSION` and `status === 'completed' | 'skipped'` (plus optional `track === 'quick' | 'full'`). Returns `null` on missing, malformed, older-version, SSR, or storage-error reads.
- `writeTourState(state: Omit<TourPersistedState, 'version'>): void`: Writes `{ ...state, version: TOUR_SCHEMA_VERSION }` inside `try/catch` (silently degrades to in-memory only when storage is unavailable).
- `clearTourState(): void`: Removes `TOUR_STORAGE_KEY` inside `try/catch`.

### 1.2 `apps/web/src/tour/tourSteps.ts`

```ts
import type { KoboRoute } from '../workspace/usePathnameRoute';
import type { TourTrack } from './tourStorage';

export type TourAnchorId =
  | 'workshop-stage'
  | 'review-counter'
  | 'new-task'
  | 'artisans-trigger'
  | 'tasks-toolbar'
  | 'atelier-director'
  | 'tour-trigger';

export type TourPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface TourStepDefinition {
  id: string;
  route: KoboRoute;
  anchorId: TourAnchorId;
  titleKey: string;
  bodyKey: string;
  placement: TourPlacement;
}
```

Define the two tracks sharing canonical route & anchor definitions:

- **`QUICK_TOUR_STEPS` (4 steps):**
  1. `id: 'workshop-stage'`, `route: '/'`, `anchorId: 'workshop-stage'`, `placement: 'bottom'`
  2. `id: 'commission-and-artisans'`, `route: '/'`, `anchorId: 'new-task'`, `placement: 'bottom'`
  3. `id: 'tasks-page'`, `route: '/tasks'`, `anchorId: 'tasks-toolbar'`, `placement: 'bottom'`
  4. `id: 'atelier'`, `route: '/atelier'`, `anchorId: 'atelier-director'`, `placement: 'bottom'`
- **`FULL_TOUR_STEPS` (7 steps):**
  1. `id: 'workshop-stage'`, `route: '/'`, `anchorId: 'workshop-stage'`, `placement: 'bottom'`
  2. `id: 'review-counter'`, `route: '/'`, `anchorId: 'review-counter'`, `placement: 'bottom'`
  3. `id: 'commission-work'`, `route: '/'`, `anchorId: 'new-task'`, `placement: 'bottom'`
  4. `id: 'artisans-and-controls'`, `route: '/'`, `anchorId: 'artisans-trigger'`, `placement: 'bottom'`
  5. `id: 'tasks-page'`, `route: '/tasks'`, `anchorId: 'tasks-toolbar'`, `placement: 'bottom'`
  6. `id: 'atelier'`, `route: '/atelier'`, `anchorId: 'atelier-director'`, `placement: 'bottom'`
  7. `id: 'relaunch-anytime'`, `route: '/atelier'`, `anchorId: 'tour-trigger'`, `placement: 'bottom'`
- Export `getStepsForTrack(track: TourTrack): readonly TourStepDefinition[]`.

### 1.3 `apps/web/src/tour/tourGeometry.ts`

Pure layout helper with no DOM mutations:

- `computeSpotlightRect(targetRect: DOMRect | RectLike, padding = 6)` → clamped `{ top, left, width, height }` if `width > 0 && height > 0`, else `null` (triggers centered-card fallback).
- `computePopoverPosition(params: { targetRect: RectLike | null; popoverSize: { width: number; height: number }; viewport: { width: number; height: number }; preferredPlacement: TourPlacement; margin?: number; gap?: number })` → `{ top: number; left: number; centered: boolean }`:
  - If `targetRect === null` or `preferredPlacement === 'center'`, centers within the viewport clamped by `margin` (default `16px`).
  - Tries `preferredPlacement`, flips to opposite side if insufficient space, then falls back cleanly to whichever side has room or bottom/centered clamping so the popover never overflows the viewport on desktop or narrow mobile screens.

---

## Phase 2: Tour Provider & Workspace Coordination

### 2.1 `apps/web/src/workspace/WorkshopContext.tsx` & `apps/web/src/workspace/WorkshopProvider.tsx`

- Add `hasInitialBootSucceeded: boolean` to `WorkshopState` (initially `false`; becomes `true` once the first `loadWorkspace` succeeds without catching an auth/network error).
- Add `closeAllOverlays: () => void` to `WorkshopActions`:
  - Sets `activeModal` to `null`
  - Sets `selectedTask` to `null`
  - Sets `reviewQueueOpen` to `false`
  - Sets `artisanStreamHandle` to `null`

### 2.2 `apps/web/src/tour/TourProvider.tsx`

```ts
export type TourPhase = 'idle' | 'prompt' | 'active';
export type TourPromptMode = 'first-visit' | 'relaunch';

export interface TourContextValue {
  phase: TourPhase;
  promptMode: TourPromptMode;
  track: TourTrack;
  stepIndex: number;
  steps: readonly TourStepDefinition[];
  currentStep: TourStepDefinition | null;
  openLauncher: () => void;
  closeLauncher: () => void;
  startTour: (track: TourTrack) => void;
  nextStep: () => void;
  prevStep: () => void;
  finishTour: () => void;
  skipTour: () => void;
}
```

Key behaviors:

- Receives `currentRoute: KoboRoute` and `onNavigate: (route: KoboRoute) => void` from `App.tsx` (sourced from `usePathnameRoute`).
- **Auto-prompt effect:**
  - Guarded by a `hasAutoPromptedRef` per mount/session plus `readTourState() === null`.
  - Waits until `state.hasInitialBootSucceeded === true`, `!state.errorMessage`, and no workspace overlay is open (`!state.activeModal && !state.selectedTask && !state.reviewQueueOpen && !state.artisanStreamHandle`).
  - When satisfied, sets `hasAutoPromptedRef.current = true`, `promptMode = 'first-visit'`, `phase = 'prompt'`.
- **`openLauncher()`:** Sets `promptMode = 'relaunch'`, `phase = 'prompt'`.
- **`closeLauncher()`:**
  - If `promptMode === 'first-visit'`, calls `writeTourState({ status: 'skipped' })`.
  - Resets `phase = 'idle'`.
- **`startTour(selectedTrack)`:**
  - Captures `originRouteRef.current = currentRoute`.
  - Calls `actions.closeAllOverlays()`.
  - Sets `track = selectedTrack`, `stepIndex = 0`, `phase = 'active'`.
  - If `steps[0].route !== currentRoute`, calls `onNavigate(steps[0].route)`.
- **`nextStep()` / `prevStep()`:**
  - On `nextStep()` at the last step, invokes `finishTour()`.
  - Otherwise updates `stepIndex` and calls `onNavigate(targetStep.route)` if `targetStep.route !== currentRoute`.
- **`finishTour()`:**
  - Writes `writeTourState({ status: 'completed', track })`.
  - Sets `phase = 'idle'`.
  - If `originRouteRef.current !== currentRoute`, navigates back via `onNavigate(originRouteRef.current)`.
- **`skipTour()`:**
  - Writes `writeTourState({ status: 'skipped', track })`.
  - Sets `phase = 'idle'`.
  - If `originRouteRef.current !== currentRoute`, navigates back via `onNavigate(originRouteRef.current)`.

---

## Phase 3: Launcher Dialog, Read-Only Spotlight Overlay & Anchors

### 3.1 `apps/web/src/tour/WorkshopTourDialog.tsx`

- Renders inside `ModalDialog` (`open={phase === 'prompt'}`).
- `onClose={closeLauncher}` ensures `Escape`, header `X`, and backdrop clicks follow the exact `first-visit` (persists `skipped`) vs. `relaunch` dismissal semantics.
- Displays two selectable track cards/buttons:
  - **Quick Tour** (`4 steps`) — concise summary of the 4 stops
  - **Full Tour** (`7 steps`) — concise summary of the 7 stops
- Footer button: **Skip** (`tour.launcher.skip`) when `promptMode === 'first-visit'`, or **Close** (`tour.launcher.close`) when `promptMode === 'relaunch'`.

### 3.2 `apps/web/src/tour/WorkshopTourOverlay.tsx`

- Active only when `phase === 'active' && currentStep !== null`.
- **Anchor lookup:** Queries `[data-tour-id="${currentStep.anchorId}"]` after `currentRoute === currentStep.route` settles (`requestAnimationFrame` + `ResizeObserver` + `window` resize/scroll listeners).
- **Scroll-into-view:** Calls `el.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion ? 'auto' : 'smooth' })` when step changes and the element is found.
- **Backdrop & Spotlight Cutout:**
  - Fixed full-viewport backdrop (`z-50`) that intercepts clicks on the page behind it (blocking click-through to spotlighted UI controls). Clicking the dimmed backdrop exits via `skipTour()`.
  - When a non-zero target rect exists, renders an amber spotlight cutout frame (`ring-2 ring-amber-400` + outer shadow `0 0 0 9999px rgba(12, 10, 9, 0.72)` or SVG mask) around the padded target rect.
  - When the anchor is missing or zero-rect (e.g., hidden on compact viewport or Viewer mode), omits the cutout and centers the popover card cleanly.
- **Accessible Popover Card:**
  - `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-describedby`.
  - Uses `useFocusTrap(cardRef, true, skipTour)` so `Tab` / `Shift+Tab` stays trapped in the card and `Escape` invokes `skipTour()`.
  - Keyboard listener for `ArrowRight` (`nextStep`) and `ArrowLeft` (`prevStep`, when `stepIndex > 0`).
  - Header shows `Step X of N`, close/skip icon button; body shows `t(currentStep.titleKey)` and `t(currentStep.bodyKey)`; footer shows **Skip**, **Back** (disabled on step 0), and **Next** / **Finish**.

### 3.3 Header Trigger & Anchors

Add `WorkspaceHeader.TourTrigger` in `apps/web/src/workspace/WorkspaceHeader.tsx`:

- Uses `Compass` (or `HelpCircle`) from `lucide-react` + `<span className="hidden sm:inline">{t('header.tour')}</span>`.
- `aria-label={t('header.tourAria')}`, `data-tour-id="tour-trigger"`, calls `useTour().openLauncher()`.
- Rendered inside `WorkspaceHeader.PrimaryActions` (covering `/` and `/tasks`) and inside `AtelierPage`'s header control bar (covering `/atelier`).

Anchor table across routes:

| `data-tour-id`     | Route                       | Component / Element                                                                                 |
| :----------------- | :-------------------------- | :-------------------------------------------------------------------------------------------------- |
| `workshop-stage`   | `/`                         | `WorkshopStage` `<section>` (`apps/web/src/workshop/WorkshopStage.tsx`)                             |
| `review-counter`   | `/`                         | `WorkshopStage` Review Counter station button (`st.id === 'review_counter'`)                        |
| `new-task`         | `/`                         | `WorkspaceHeader.PrimaryActions` `+ New Task` button (`apps/web/src/workspace/WorkspaceHeader.tsx`) |
| `artisans-trigger` | `/`                         | `WorkspaceHeader.ModalTriggers` `Artisans` button (`apps/web/src/workspace/WorkspaceHeader.tsx`)    |
| `tasks-toolbar`    | `/tasks`                    | `TasksPage` top toolbar `<section>` (`apps/web/src/workspace/TasksPage.tsx`)                        |
| `atelier-director` | `/atelier`                  | `AtelierPage` wrapper around `DirectorToolbar` (`apps/web/src/atelier/AtelierPage.tsx`)             |
| `tour-trigger`     | `/atelier` (and all routes) | `WorkspaceHeader.TourTrigger` button                                                                |

Wire `TourProvider`, `WorkshopTourDialog`, and `WorkshopTourOverlay` inside `WorkshopProvider` in `apps/web/src/App.tsx`.

---

## Phase 4: Localization (`apps/web/src/i18n/locales/`)

Add complete translations to `en.ts`, `ja.ts`, `zh-CN.ts`, and `zh-TW.ts`:

- `header.tour`, `header.tourAria`
- `tour.launcher.title`, `tour.launcher.subtitle`, `tour.launcher.quickTitle`, `tour.launcher.quickBadge`, `tour.launcher.quickDescription`, `tour.launcher.fullTitle`, `tour.launcher.fullBadge`, `tour.launcher.fullDescription`, `tour.launcher.skip`, `tour.launcher.close`
- `tour.controls.stepProgress` (`Step {{current}} of {{total}}`), `tour.controls.back`, `tour.controls.next`, `tour.controls.finish`, `tour.controls.skip`, `tour.controls.closeAria`
- `tour.steps.workshopStage.{title,body}`
- `tour.steps.reviewCounter.{title,body}`
- `tour.steps.commissionWork.{title,body}`
- `tour.steps.commissionAndArtisans.{title,body}`
- `tour.steps.artisansAndControls.{title,body}`
- `tour.steps.tasksPage.{title,body}`
- `tour.steps.atelier.{title,body}`
- `tour.steps.relaunchAnytime.{title,body}`

---

## Phase 5: Tests & Verification

### 5.1 Existing Seam Test Compatibility

In `apps/web/src/__tests__/dashboard-stage.seam.test.tsx`, `rbac-compat.test.tsx`, and `dag-blueprints-cron-web.test.tsx`, seed `window.localStorage.setItem('kobo:tour:state', JSON.stringify({ status: 'completed', track: 'quick', version: 1 }))` in `beforeEach` (and clean up in `afterEach`) so production's real auto-prompt default remains active while existing tests exercise their target flows unimpeded.

### 5.2 `apps/web/src/__tests__/workshop-tour.seam.test.tsx`

Mount `<App transport={transport} ... />` against `FakeWorkshopTransport`:

1. **First-visit auto-prompt & boot gating:** Prompts on `/`, `/tasks`, or `/atelier` after boot succeeds; suppressed when initial boot fails with `401` (then prompts once `Access` token succeeds); suppressed if another modal is open.
2. **Launcher choices & dismissal persistence:** Selecting **Skip**, pressing `Escape`, or clicking backdrop/close writes `kobo:tour:state` (`skipped`) and prevents re-prompting on remount.
3. **Quick Tour (4 steps) & Full Tour (7 steps) cross-route journeys:** Step counters (`1 / 4`, `1 / 7`), automatic `/` → `/tasks` → `/atelier` routing, `Back`/`Next` buttons, `ArrowRight`/`ArrowLeft`/`Escape` keyboard navigation, trapped Tab focus, centered-card fallback when anchor is missing (e.g., `+ New Task` hidden or missing in Viewer mode), and zero transport write calls.
4. **Origin-route restoration & overlay cleanup:** Starting from `/tasks` or `/atelier` and either finishing or skipping returns to that exact origin route; starting while `Review Queue` or `Task Inspector` is open closes the overlay first.
5. **Header re-entry & Viewer mode:** Header `Tour` trigger reopens Launcher (`Close` instead of `Skip`) from `/`, `/tasks`, and `/atelier`, including under `KOBO_VIEWER_TOKEN` (`credentialKind === 'viewer'`).
6. **Private-mode storage resilience & 4-locale i18n:** Throws from `localStorage.getItem`/`setItem` degrade cleanly without crashing; switching across `en`, `ja`, `zh-CN`, and `zh-TW` renders translated copy.

### 5.3 `apps/web/src/__tests__/tourGeometry.test.ts`

Unit tests for `computeSpotlightRect`, `computePopoverPosition` (viewport clamping, opposite-side flipping, missing-rect centering), and `readTourState` / `writeTourState` resilience on malformed JSON or wrong schema version.

### 5.4 Verification Commands

```bash
pnpm --filter @kobo/web test
pnpm typecheck
pnpm build
pnpm format:check
```
