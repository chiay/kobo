import type { Artisan, SpriteConfig, Task, TaskSummary, WorkshopStation } from '@kobo/shared';
import type { CraftAlcoveId } from './pixelTileset';
import { archetypeToAlcove, buildLifecycleErrandWaypoints } from './choreography';

export type ArtisanAnimationState =
  | 'idle'
  | 'walking'
  | 'crafting'
  | 'waiting_review'
  | 'celebrating'
  | 'failed_flustered'
  | 'offline';

export type ArtisanZone = WorkshopStation | 'tea_hearth';

export type ArtisanErrandPhase =
  | 'resting'
  | 'pluck_scroll'
  | 'carry_to_alcove'
  | 'crafting'
  | 'carry_to_review'
  | 'waiting_review'
  | 'carry_to_shelf'
  | 'celebrating'
  | 'failed_flustered'
  | 'offline';

export interface GridWaypoint {
  col: number;
  row: number;
  facing: 'up' | 'down' | 'left' | 'right';
}

export interface ErrandTransitionRecord {
  artisanHandle: string;
  taskId: string;
  phase: 'pluck_scroll' | 'carry_to_alcove' | 'carry_to_review' | 'carry_to_shelf';
  expiresAtMs: number;
}

export interface FailureRecord {
  artisanHandle: string;
  taskId: string;
  expiresAtMs: number;
}

export interface StatusBubbleRecord {
  artisanHandle: string;
  taskId: string;
  message: string;
  expiresAtMs: number;
}

export interface CelebrationRecord {
  artisanHandle: string;
  expiresAtMs: number;
}

export interface ProjectedStation {
  id: WorkshopStation;
  label: string;
  japaneseLabel: string;
  taskIds: string[];
  count: number;
  lanternLit: boolean;
}

export interface ProjectedArtisan {
  id: string;
  handle: string;
  name: string;
  station: WorkshopStation;
  zone?: ArtisanZone;
  craftAlcove?: CraftAlcoveId | null;
  errandPhase?: ArtisanErrandPhase;
  emoteIcon?: string | null;
  waypoints?: GridWaypoint[];
  animationState: ArtisanAnimationState;
  spriteConfig: SpriteConfig;
  activeTaskId: string | null;
  activeTaskTitle: string | null;
  activeTaskCount?: number;
  maxConcurrentTasks?: number;
  speechBubble: string | null;
}

export interface WorkshopSceneProjection {
  stations: Record<WorkshopStation, ProjectedStation>;
  artisans: ProjectedArtisan[];
  reviewLanternLit: boolean;
  pinnedScrollCount?: number;
  stackedArtifactCount?: number;
  teaHearthCount?: number;
}

export const STATION_META: Record<WorkshopStation, { label: string; jp: string }> = {
  scroll_board: { label: 'Scroll Board', jp: '依頼板' },
  workbenches: { label: 'Workbenches', jp: '作業台' },
  review_counter: { label: 'Review Counter', jp: '検品台' },
  completed_shelf: { label: 'Completed Shelf', jp: '完成棚' },
};

export function projectWorkshopScene(input: {
  // Live Tasks or Replay-reconstructed TaskSummary snapshots (ADR 0020);
  // the projection only reads id/title/status/assigneeId/archivedAt.
  tasks: Array<Task | TaskSummary>;
  artisans: Artisan[];
  bubbles?: StatusBubbleRecord[];
  celebrations?: CelebrationRecord[];
  failures?: FailureRecord[];
  errands?: ErrandTransitionRecord[];
  nowMs?: number;
}): WorkshopSceneProjection {
  const nowMs = input.nowMs ?? Date.now();
  const bubbles = input.bubbles ?? [];
  const celebrations = input.celebrations ?? [];
  const failures = input.failures ?? [];
  const errands = input.errands ?? [];

  const scrollTaskIds: string[] = [];
  const workbenchTaskIds: string[] = [];
  const reviewTaskIds: string[] = [];
  const completedTaskIds: string[] = [];
  const inProgressByAssignee = new Map<string, Task | TaskSummary>();
  const reviewByAssignee = new Map<string, Task | TaskSummary>();

  for (const t of input.tasks) {
    if (t.archivedAt) continue;
    switch (t.status) {
      case 'pending':
      case 'ready':
        scrollTaskIds.push(t.id);
        break;
      case 'in_progress':
        workbenchTaskIds.push(t.id);
        if (t.assigneeId && !inProgressByAssignee.has(t.assigneeId)) {
          inProgressByAssignee.set(t.assigneeId, t);
        }
        break;
      case 'awaiting_review':
        reviewTaskIds.push(t.id);
        if (t.assigneeId && !reviewByAssignee.has(t.assigneeId)) {
          reviewByAssignee.set(t.assigneeId, t);
        }
        break;
      case 'completed':
        completedTaskIds.push(t.id);
        break;
    }
  }

  const activeBubbleByHandle = new Map<string, StatusBubbleRecord>();
  for (const b of bubbles) {
    if (b.expiresAtMs > nowMs) activeBubbleByHandle.set(b.artisanHandle, b);
  }
  const celebratingHandles = new Set<string>();
  for (const c of celebrations) {
    if (c.expiresAtMs > nowMs) celebratingHandles.add(c.artisanHandle);
  }
  const activeFailureByHandle = new Map<string, FailureRecord>();
  for (const f of failures) {
    if (f.expiresAtMs > nowMs) activeFailureByHandle.set(f.artisanHandle, f);
  }
  const activeErrandByHandle = new Map<string, ErrandTransitionRecord>();
  for (const e of errands) {
    if (e.expiresAtMs > nowMs) activeErrandByHandle.set(e.artisanHandle, e);
  }

  const reviewLanternLit = reviewTaskIds.length > 0;
  const pinnedScrollCount = Math.min(12, scrollTaskIds.length);
  const stackedArtifactCount = Math.min(12, completedTaskIds.length);

  const stations: Record<WorkshopStation, ProjectedStation> = {
    scroll_board: {
      id: 'scroll_board',
      label: STATION_META.scroll_board.label,
      japaneseLabel: STATION_META.scroll_board.jp,
      taskIds: scrollTaskIds,
      count: scrollTaskIds.length,
      lanternLit: false,
    },
    workbenches: {
      id: 'workbenches',
      label: STATION_META.workbenches.label,
      japaneseLabel: STATION_META.workbenches.jp,
      taskIds: workbenchTaskIds,
      count: workbenchTaskIds.length,
      lanternLit: workbenchTaskIds.length > 0,
    },
    review_counter: {
      id: 'review_counter',
      label: STATION_META.review_counter.label,
      japaneseLabel: STATION_META.review_counter.jp,
      taskIds: reviewTaskIds,
      count: reviewTaskIds.length,
      lanternLit: reviewLanternLit,
    },
    completed_shelf: {
      id: 'completed_shelf',
      label: STATION_META.completed_shelf.label,
      japaneseLabel: STATION_META.completed_shelf.jp,
      taskIds: completedTaskIds,
      count: completedTaskIds.length,
      lanternLit: false,
    },
  };

  let teaHearthCount = 0;

  const projectedArtisans: ProjectedArtisan[] = input.artisans.map((artisan) => {
    const inProgressTask = inProgressByAssignee.get(artisan.handle);
    const reviewTask = reviewByAssignee.get(artisan.handle);
    const activeBubble = activeBubbleByHandle.get(artisan.handle);
    const isCelebrating = celebratingHandles.has(artisan.handle);
    const activeFailure = activeFailureByHandle.get(artisan.handle);
    const activeErrand = activeErrandByHandle.get(artisan.handle);

    const alcove = archetypeToAlcove(artisan.spriteConfig.archetype);
    let station: WorkshopStation = 'scroll_board';
    let zone: ArtisanZone = 'tea_hearth';
    let craftAlcove: CraftAlcoveId | null = null;
    let animationState: ArtisanAnimationState = 'idle';
    let errandPhase: ArtisanErrandPhase = 'resting';
    let emoteIcon: string | null = null;
    let activeTaskId: string | null = null;
    let activeTaskTitle: string | null = null;

    if (inProgressTask) {
      craftAlcove = alcove;
      activeTaskId = inProgressTask.id;
      activeTaskTitle = inProgressTask.title;
      if (activeErrand?.phase === 'pluck_scroll') {
        station = 'scroll_board';
        zone = 'scroll_board';
        animationState = 'walking';
        errandPhase = 'pluck_scroll';
      } else if (activeErrand?.phase === 'carry_to_alcove') {
        station = 'workbenches';
        zone = 'workbenches';
        animationState = 'walking';
        errandPhase = 'carry_to_alcove';
      } else {
        station = 'workbenches';
        zone = 'workbenches';
        animationState = 'crafting';
        errandPhase = 'crafting';
      }
    } else if (reviewTask) {
      station = 'review_counter';
      zone = 'review_counter';
      craftAlcove = alcove;
      emoteIcon = '?';
      activeTaskId = reviewTask.id;
      activeTaskTitle = reviewTask.title;
      if (activeErrand?.phase === 'carry_to_review') {
        animationState = 'walking';
        errandPhase = 'carry_to_review';
      } else {
        animationState = 'waiting_review';
        errandPhase = 'waiting_review';
      }
    } else if (isCelebrating || activeErrand?.phase === 'carry_to_shelf') {
      station = 'completed_shelf';
      zone = 'completed_shelf';
      craftAlcove = alcove;
      emoteIcon = '★';
      if (activeErrand?.phase === 'carry_to_shelf') {
        animationState = 'walking';
        errandPhase = 'carry_to_shelf';
        activeTaskId = activeErrand.taskId;
      } else {
        animationState = 'celebrating';
        errandPhase = 'celebrating';
      }
    } else if (activeFailure) {
      station = 'workbenches';
      zone = 'workbenches';
      craftAlcove = alcove;
      animationState = 'failed_flustered';
      errandPhase = 'failed_flustered';
      emoteIcon = '!';
      activeTaskId = activeFailure.taskId;
    } else if (artisan.presenceStatus === 'offline') {
      station = 'scroll_board';
      zone = 'tea_hearth';
      animationState = 'offline';
      errandPhase = 'offline';
    } else {
      station = 'scroll_board';
      zone = 'tea_hearth';
      animationState = 'idle';
      errandPhase = 'resting';
      teaHearthCount++;
    }

    const waypoints = buildLifecycleErrandWaypoints(zone, craftAlcove);

    return {
      id: artisan.id,
      handle: artisan.handle,
      name: artisan.name,
      station,
      zone,
      craftAlcove,
      errandPhase,
      emoteIcon,
      waypoints,
      animationState,
      spriteConfig: artisan.spriteConfig,
      activeTaskId,
      activeTaskTitle,
      activeTaskCount: artisan.activeTaskIds?.length ?? (artisan.currentTaskId ? 1 : 0),
      maxConcurrentTasks: artisan.maxConcurrentTasks ?? 1,
      speechBubble: activeBubble ? activeBubble.message : null,
    };
  });

  return {
    stations,
    artisans: projectedArtisans,
    reviewLanternLit,
    pinnedScrollCount,
    stackedArtifactCount,
    teaHearthCount,
  };
}
