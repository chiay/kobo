# Kobo Feature Extension Spec: Living Pixel-Art Workshop Upgrades

Target repository: `chiay/kobo` (v0.2.0-alpha pnpm monorepo)
Recommended file path in repo: `docs/plans/living-workshop-upgrades.md`

---

## Antigravity Execution Prompt

Copy this prompt into Antigravity after placing this file in your repo:

```text
Read @docs/plans/living-workshop-upgrades.md and implement it in this repository on a new branch `feat/living-workshop-upgrades`.

Follow the phases in strict order, adapting to local Canvas2D renderer and store conventions where needed:
1. packages/shared: add TimelineEvent, ProjectTimelineResponse, ArtisanActivityFeedResponse, and query schemas in domain.ts and schemas.ts, then rebuild @kobo/shared.
2. apps/api: add TaskActivityModel indexes and implement GET /api/projects/:projectId/timeline and GET /api/artisans/:idOrHandle/activities.
3. apps/web (Hit-testing & Stream Drawer): add StageHitTarget hit-testing to the Canvas2D workshop/atelier stage and build ArtisanStreamDrawer with live SSE updates.
4. apps/web (Time-Lapse Replay): implement replay.ts, useWorkshopReplay, and ReplayTransportBar with live-state buffering and event scrubbing.
5. apps/web (Pixel Soundscape): implement Web Audio API soundscape.ts (muted by default) and wire it to SSE events and the HUD volume toggle.
6. apps/web (i18n) & tests: add en/ja/zh-CN/zh-TW keys and add unit/system tests covering timeline reconstruction, hit-testing, and API endpoints.

Run typecheck and tests after each package and fix any mismatches with current HEAD.
```

## Implementation Checklist

- [ ] Phase 1: `packages/shared/src/domain.ts` and `packages/shared/src/schemas.ts` updated and `@kobo/shared` builds cleanly
- [ ] Phase 2: `apps/api` indexes and `GET /api/projects/:projectId/timeline` + `GET /api/artisans/:idOrHandle/activities` endpoints complete
- [ ] Phase 3: `apps/web` Canvas2D hit-testing (`hitTest.ts`) and `ArtisanStreamDrawer.tsx` wired on `/` and `/atelier`
- [ ] Phase 4: `apps/web` `replay.ts`, `useWorkshopReplay.ts`, and `ReplayTransportBar.tsx` complete with live-state pause/restore
- [ ] Phase 5: `apps/web` Web Audio `soundscape.ts` and HUD toggle complete
- [ ] Phase 6: i18n keys (`en`, `ja`, `zh-CN`, `zh-TW`) and Vitest tests pass

---

## Phase 1: Shared Domain & Query Schemas (`packages/shared`)

### 1.1 `packages/shared/src/domain.ts`

```ts
export interface TimelineEvent {
  id: string;
  taskId: string;
  taskTitle: string;
  actorType: ActorType;
  actorId: string;
  kind: ActivityKind;
  message: string;
  fromStatus: TaskStatus | null;
  toStatus: TaskStatus | null;
  timestamp: string;
}

export interface ProjectTimelineResponse {
  projectId: string;
  rangeStart: string | null;
  rangeEnd: string | null;
  events: TimelineEvent[];
  tasks: TaskSummary[];
  artisans: Artisan[];
}

export interface ArtisanActivityFeedResponse {
  artisan: Artisan;
  activeTasks: TaskSummary[];
  activities: TaskActivity[];
}
```

### 1.2 `packages/shared/src/schemas.ts`

```ts
export const ListProjectTimelineQuerySchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(500),
});

export const ListArtisanActivitiesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type ListProjectTimelineQuery = z.input<typeof ListProjectTimelineQuerySchema>;
export type ListArtisanActivitiesQuery = z.input<typeof ListArtisanActivitiesQuerySchema>;
```

Register `listProjectTimelineQuery` and `listArtisanActivitiesQuery` in `computeSchemaFingerprint()`.

---

## Phase 2: NestJS API (`apps/api`)

### 2.1 Indexes (`apps/api/src/tasks/task-activity.schema.ts`)

```ts
TaskActivitySchema.index({ actorId: 1, createdAt: -1 });
TaskActivitySchema.index({ taskId: 1, createdAt: 1 });
```

### 2.2 `GET /api/projects/:projectId/timeline` (`TasksService`)

```ts
async getProjectTimeline(
  projectId: string,
  rawQuery: unknown,
): Promise<ProjectTimelineResponse> {
  const parsed = ListProjectTimelineQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) {
    throw new BadRequestException(z.flattenError(parsed.error));
  }
  const resolvedProjectId = await this.projectsService.resolveProjectId(projectId);
  const taskDocs = await this.taskModel
    .find({ projectId: { $eq: String(resolvedProjectId) } })
    .exec();

  const titleById = new Map(taskDocs.map((t) => [t._id.toString(), t.title]));
  const taskIds = Array.from(titleById.keys());

  const activityFilter: Record<string, unknown> = { taskId: { $in: taskIds } };
  if (parsed.data.from || parsed.data.to) {
    const createdAt: Record<string, Date> = {};
    if (parsed.data.from) createdAt.$gte = new Date(parsed.data.from);
    if (parsed.data.to) createdAt.$lte = new Date(parsed.data.to);
    activityFilter.createdAt = createdAt;
  }

  const activityDocs =
    taskIds.length === 0
      ? []
      : await this.activityModel
          .find(activityFilter)
          .sort({ createdAt: 1 })
          .limit(parsed.data.limit)
          .exec();

  const events: TimelineEvent[] = activityDocs.map((a) => ({
    id: a._id.toString(),
    taskId: a.taskId,
    taskTitle: titleById.get(a.taskId) ?? 'Untitled task',
    actorType: a.actorType,
    actorId: a.actorId,
    kind: a.kind,
    message: a.message,
    fromStatus: a.fromStatus ?? null,
    toStatus: a.toStatus ?? null,
    timestamp: a.createdAt.toISOString(),
  }));

  const artisans = await this.artisansService.listArtisans();

  return {
    projectId: String(resolvedProjectId),
    rangeStart: events[0]?.timestamp ?? null,
    rangeEnd: events[events.length - 1]?.timestamp ?? null,
    events,
    tasks: taskDocs.map(toTaskSummaryDto),
    artisans,
  };
}
```

### 2.3 `GET /api/artisans/:idOrHandle/activities` (`ArtisansController` / `TasksService`)

```ts
async getArtisanActivities(
  idOrHandle: string,
  rawQuery: unknown,
): Promise<ArtisanActivityFeedResponse> {
  const parsed = ListArtisanActivitiesQuerySchema.safeParse(rawQuery ?? {});
  if (!parsed.success) {
    throw new BadRequestException(z.flattenError(parsed.error));
  }
  const artisanDoc = await this.artisansService.findByIdOrHandle(idOrHandle);
  if (!artisanDoc) {
    throw new NotFoundException(`Artisan "${idOrHandle}" not found`);
  }
  const artisan = toArtisanDto(artisanDoc, this.clock.now());
  const activeIds = artisan.activeTaskIds?.length
    ? artisan.activeTaskIds
    : artisan.currentTaskId
      ? [artisan.currentTaskId]
      : [];

  const [activeTaskDocs, activityDocs] = await Promise.all([
    activeIds.length > 0
      ? this.taskModel.find({ _id: { $in: activeIds } }).exec()
      : Promise.resolve([]),
    this.activityModel
      .find({ actorId: { $eq: artisan.handle } })
      .sort({ createdAt: -1 })
      .limit(parsed.data.limit)
      .exec(),
  ]);

  return {
    artisan,
    activeTasks: activeTaskDocs.map(toTaskSummaryDto),
    activities: activityDocs.map(toActivityDto),
  };
}
```

---

## Phase 3: Canvas2D Hit-Testing & Artisan Stream Drawer (`apps/web`)

### 3.1 `apps/web/src/workshop/hitTest.ts`

```ts
import type { WorkshopStation } from '@kobo/shared';

export type StageHitTarget =
  | {
      kind: 'artisan';
      artisanId: string;
      handle: string;
      x: number;
      y: number;
      w: number;
      h: number;
    }
  | {
      kind: 'task';
      taskId: string;
      station: WorkshopStation;
      x: number;
      y: number;
      w: number;
      h: number;
    }
  | { kind: 'review_counter'; x: number; y: number; w: number; h: number };

export function toLogicalPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  logicalWidth: number,
  logicalHeight: number,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((clientX - rect.left) / Math.max(rect.width, 1)) * logicalWidth,
    y: ((clientY - rect.top) / Math.max(rect.height, 1)) * logicalHeight,
  };
}

export function hitTestStage(
  targets: StageHitTarget[],
  x: number,
  y: number,
): StageHitTarget | null {
  // Iterate in reverse render order so foreground sprites win over background stations
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) {
      return t;
    }
  }
  return null;
}
```

**Integration in Canvas2D renderer (`/` & `/atelier`):**

- Clear and populate `hitTargetsRef.current` on each frame when drawing Artisans, workbench task scrolls, and the Review Counter lantern.
- On `pointermove`: store hovered target in ref, draw a 1px warm amber pixel border (`#fbbf24`) around it on the next frame, and toggle `cursor: pointer`.
- On `click`:
  - `artisan` -> open `ArtisanStreamDrawer` for `target.handle`
  - `task` -> open `TaskInspectorModal` for `target.taskId`
  - `review_counter` -> open Review Queue / filter `/tasks?status=awaiting_review`

### 3.2 `apps/web/src/components/ArtisanStreamDrawer.tsx`

Slide-over drawer (`w-full max-w-md`) showing:

- Artisan header: paper-doll sprite preview, `@handle`, presence pill, capability tags, and clickable active task pills.
- Live activity stream: loads initial items from `GET /api/artisans/:handle/activities` and appends incoming SSE `task.status_posted`, `task.claimed`, `task.completed`, and `task.failed` events matching `actorId === handle`.
- Auto-scrolls on new entries when pinned to bottom; displays a `"Jump to latest"` button if the user scrolled up.

---

## Phase 4: Sprint Time-Lapse Replay Engine (`apps/web`)

### 4.1 Pure Reconstruction (`apps/web/src/workshop/replay.ts`)

```ts
import type { ProjectTimelineResponse, TaskStatus, TaskSummary } from '@kobo/shared';

export interface ReplayStageSnapshot {
  tasks: TaskSummary[];
  activeBubbles: Record<string, { text: string; atMs: number }>;
  activeEventIndex: number;
}

const BUBBLE_TTL_MS = 4000;

export function reconstructStageAt(
  timeline: ProjectTimelineResponse,
  cursorMs: number,
): ReplayStageSnapshot {
  const taskMap = new Map<string, TaskSummary>(
    timeline.tasks.map((t) => [t.id, { ...t, status: 'pending' as TaskStatus, assigneeId: null }]),
  );
  const activeBubbles: Record<string, { text: string; atMs: number }> = {};
  let activeEventIndex = -1;

  for (let i = 0; i < timeline.events.length; i++) {
    const ev = timeline.events[i];
    const evMs = Date.parse(ev.timestamp);
    if (evMs > cursorMs) break;
    activeEventIndex = i;

    const task = taskMap.get(ev.taskId);
    if (task) {
      if (ev.toStatus) {
        task.status = ev.toStatus;
      } else if (ev.kind === 'created') {
        task.status = 'ready';
      }

      if (ev.toStatus === 'in_progress' && ev.actorType === 'artisan') {
        task.assigneeId = ev.actorId;
      } else if (
        ev.toStatus === 'ready' ||
        ev.toStatus === 'completed' ||
        ev.toStatus === 'failed' ||
        ev.toStatus === 'awaiting_review'
      ) {
        task.assigneeId = null;
      }
    }

    if (ev.actorType === 'artisan' && cursorMs - evMs <= BUBBLE_TTL_MS) {
      activeBubbles[ev.actorId] = { text: ev.message, atMs: evMs };
    }
  }

  return {
    tasks: Array.from(taskMap.values()),
    activeBubbles,
    activeEventIndex,
  };
}
```

### 4.2 `useWorkshopReplay` Hook & `ReplayTransportBar.tsx`

- Entering Replay Mode fetches `GET /api/projects/:projectId/timeline`, switches the Canvas2D stage's data source to `reconstructStageAt(timeline, cursorMs)`, and keeps live SSE updates buffered in the background without unmounting the SSE connection.
- `ReplayTransportBar` docks at the bottom of the stage with:
  - Play / Pause (`requestAnimationFrame` advancing `cursorMs` at `speed` = `1x`, `2x`, `5x`, or `10x`, compressing idle gaps > 30s so dead air doesn't stall playback).
  - Prev / Next event step buttons (`events[activeEventIndex +/- 1]`).
  - Range scrubber with colored tick marks (`emerald` = `completed`, `amber` = `awaiting_review`, `rose` = `failed` / `lease_expired`).
  - **Exit Replay** button restoring live state immediately.

---

## Phase 5: Zero-Asset Web Audio Pixel Soundscape (`apps/web/src/workshop/soundscape.ts`)

```ts
import type { WorkshopEventType } from '@kobo/shared';

const STORAGE_ENABLED_KEY = 'kobo:sfx:enabled';
const STORAGE_VOLUME_KEY = 'kobo:sfx:volume';

export class WorkshopSoundscape {
  private ctx: AudioContext | null = null;
  private enabled: boolean;
  private volume: number;
  private lastTickAt = 0;

  constructor() {
    this.enabled =
      typeof window !== 'undefined' && localStorage.getItem(STORAGE_ENABLED_KEY) === 'true';
    const savedVol =
      typeof window !== 'undefined' ? Number(localStorage.getItem(STORAGE_VOLUME_KEY)) : NaN;
    this.volume = Number.isFinite(savedVol) ? Math.min(1, Math.max(0, savedVol)) : 0.35;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getVolume(): number {
    return this.volume;
  }

  setEnabled(next: boolean): void {
    this.enabled = next;
    localStorage.setItem(STORAGE_ENABLED_KEY, String(next));
    if (next) this.ensureContext();
  }

  setVolume(next: number): void {
    this.volume = Math.min(1, Math.max(0, next));
    localStorage.setItem(STORAGE_VOLUME_KEY, String(this.volume));
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    delaySec = 0,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(this.volume * 0.25, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  playForEvent(type: WorkshopEventType, opts?: { replaySpeed?: number }): void {
    if (!this.enabled) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (opts?.replaySpeed && opts.replaySpeed > 2) return;

    switch (type) {
      case 'task.claimed':
        this.playTone(180, 90, 0.06, 'triangle');
        break;
      case 'task.status_posted': {
        const now = Date.now();
        if (now - this.lastTickAt < 2000) return;
        this.lastTickAt = now;
        this.playTone(660, 520, 0.03, 'square');
        break;
      }
      case 'task.awaiting_review':
        this.playTone(523.25, 523.25, 0.14, 'sine', 0);
        this.playTone(783.99, 783.99, 0.22, 'triangle', 0.12);
        break;
      case 'task.completed':
        this.playTone(523.25, 523.25, 0.1, 'triangle', 0);
        this.playTone(659.25, 659.25, 0.1, 'triangle', 0.09);
        this.playTone(783.99, 783.99, 0.2, 'triangle', 0.18);
        break;
      case 'task.failed':
        this.playTone(329.63, 261.63, 0.22, 'triangle', 0);
        break;
      default:
        break;
    }
  }
}

export const workshopSoundscape = new WorkshopSoundscape();
```

Wire a `Volume2` / `VolumeX` toggle button + compact volume slider in the Workshop HUD, and invoke `workshopSoundscape.playForEvent(event.type)` in the SSE listener.

---

## Phase 6: i18n Keys & Verification Plan

### 6.1 i18n Keys (`apps/web/src/i18n/`)

Add matching entries across `en`, `ja`, `zh-CN`, and `zh-TW`:

- `workshop.stream.{title,liveBadge,empty,jumpToLatest,activeTasks}`
- `workshop.replay.{enter,exit,play,pause,speed,eventCounter,emptyTimeline}`
- `workshop.audio.{mute,unmute,volume}`

### 6.2 Tests (`apps/web/src/__tests__/` & `tests/system/`)

1. **Unit (`replay.test.ts`):** Verify `reconstructStageAt` transitions tasks accurately across `created` -> `claimed` -> `status_post` (bubble TTL expiration) -> `awaiting_review` -> `completed`.
2. **Unit (`hitTest.test.ts`):** Verify `toLogicalPoint` scaling and z-order precedence (foreground Artisan sprite beats overlapping workbench station).
3. **API (`tests/system/`):** Verify `GET /api/projects/:projectId/timeline` returns chronologically ordered events with `rangeStart`/`rangeEnd`, and `GET /api/artisans/:handle/activities` returns only that Artisan's activities newest-first.

### Verification Commands

```bash
pnpm --filter @kobo/shared build
pnpm typecheck
pnpm test
```
