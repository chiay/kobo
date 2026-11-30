import type { Artisan, SpriteConfig, Task, WorkshopStation } from '@kobo/shared';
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
  x: number;
  z: number;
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
  targetX: number;
  targetZ: number;
  animationState: ArtisanAnimationState;
  spriteConfig: SpriteConfig;
  activeTaskId: string | null;
  activeTaskTitle: string | null;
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

export const STATION_COORDS: Record<
  WorkshopStation,
  { x: number; z: number; label: string; jp: string }
> = {
  scroll_board: { x: -4.2, z: -1.8, label: 'Scroll Board', jp: '依頼板' },
  workbenches: { x: 0, z: -0.4, label: 'Workbenches', jp: '作業台' },
  review_counter: { x: 4.2, z: -1.6, label: 'Review Counter', jp: '検品台' },
  completed_shelf: { x: 4.2, z: 2.0, label: 'Completed Shelf', jp: '完成棚' },
};

export function projectWorkshopScene(input: {
  tasks: Task[];
  artisans: Artisan[];
  bubbles?: StatusBubbleRecord[];
  celebrations?: CelebrationRecord[];
  failures?: FailureRecord[];
  nowMs?: number;
}): WorkshopSceneProjection {
  const nowMs = input.nowMs ?? Date.now();
  const bubbles = input.bubbles ?? [];
  const celebrations = input.celebrations ?? [];
  const failures = input.failures ?? [];

  const scrollTasks = input.tasks.filter((t) => t.status === 'pending' || t.status === 'ready');
  const workbenchTasks = input.tasks.filter((t) => t.status === 'in_progress');
  const reviewTasks = input.tasks.filter((t) => t.status === 'awaiting_review');
  const completedTasks = input.tasks.filter((t) => t.status === 'completed');

  const reviewLanternLit = reviewTasks.length > 0;
  const pinnedScrollCount = Math.min(12, scrollTasks.length);
  const stackedArtifactCount = Math.min(12, completedTasks.length);

  const stations: Record<WorkshopStation, ProjectedStation> = {
    scroll_board: {
      id: 'scroll_board',
      label: STATION_COORDS.scroll_board.label,
      japaneseLabel: STATION_COORDS.scroll_board.jp,
      x: STATION_COORDS.scroll_board.x,
      z: STATION_COORDS.scroll_board.z,
      taskIds: scrollTasks.map((t) => t.id),
      count: scrollTasks.length,
      lanternLit: false,
    },
    workbenches: {
      id: 'workbenches',
      label: STATION_COORDS.workbenches.label,
      japaneseLabel: STATION_COORDS.workbenches.jp,
      x: STATION_COORDS.workbenches.x,
      z: STATION_COORDS.workbenches.z,
      taskIds: workbenchTasks.map((t) => t.id),
      count: workbenchTasks.length,
      lanternLit: workbenchTasks.length > 0,
    },
    review_counter: {
      id: 'review_counter',
      label: STATION_COORDS.review_counter.label,
      japaneseLabel: STATION_COORDS.review_counter.jp,
      x: STATION_COORDS.review_counter.x,
      z: STATION_COORDS.review_counter.z,
      taskIds: reviewTasks.map((t) => t.id),
      count: reviewTasks.length,
      lanternLit: reviewLanternLit,
    },
    completed_shelf: {
      id: 'completed_shelf',
      label: STATION_COORDS.completed_shelf.label,
      japaneseLabel: STATION_COORDS.completed_shelf.jp,
      x: STATION_COORDS.completed_shelf.x,
      z: STATION_COORDS.completed_shelf.z,
      taskIds: completedTasks.map((t) => t.id),
      count: completedTasks.length,
      lanternLit: false,
    },
  };

  let benchSlot = 0;
  let reviewSlot = 0;
  let idleSlot = 0;
  let teaHearthCount = 0;

  const projectedArtisans: ProjectedArtisan[] = input.artisans.map((artisan) => {
    const inProgressTask = workbenchTasks.find((t) => t.assigneeId === artisan.handle);
    const reviewTask = reviewTasks.find((t) => t.assigneeId === artisan.handle);
    const activeBubble = bubbles
      .filter((b) => b.artisanHandle === artisan.handle && b.expiresAtMs > nowMs)
      .at(-1);
    const isCelebrating = celebrations.some(
      (c) => c.artisanHandle === artisan.handle && c.expiresAtMs > nowMs,
    );
    const activeFailure = failures
      .filter((f) => f.artisanHandle === artisan.handle && f.expiresAtMs > nowMs)
      .at(-1);

    const alcove = archetypeToAlcove(artisan.spriteConfig.archetype);
    let station: WorkshopStation = 'scroll_board';
    let zone: ArtisanZone = 'tea_hearth';
    let craftAlcove: CraftAlcoveId | null = null;
    let animationState: ArtisanAnimationState = 'idle';
    let errandPhase: ArtisanErrandPhase = 'resting';
    let emoteIcon: string | null = null;
    let targetX = -3.8 + (idleSlot % 3) * 1.1;
    let targetZ = 1.8 + Math.floor(idleSlot / 3) * 1.0;
    let activeTaskId: string | null = null;
    let activeTaskTitle: string | null = null;

    if (inProgressTask) {
      station = 'workbenches';
      zone = 'workbenches';
      craftAlcove = alcove;
      animationState = 'crafting';
      errandPhase = 'crafting';
      targetX = -1.4 + (benchSlot % 3) * 1.4;
      targetZ = 0.6 + Math.floor(benchSlot / 3) * 1.1;
      benchSlot++;
      activeTaskId = inProgressTask.id;
      activeTaskTitle = inProgressTask.title;
    } else if (reviewTask) {
      station = 'review_counter';
      zone = 'review_counter';
      craftAlcove = alcove;
      animationState = 'waiting_review';
      errandPhase = 'waiting_review';
      emoteIcon = '?';
      targetX = STATION_COORDS.review_counter.x - 0.8 + (reviewSlot % 2) * 1.2;
      targetZ = STATION_COORDS.review_counter.z + 1.1;
      reviewSlot++;
      activeTaskId = reviewTask.id;
      activeTaskTitle = reviewTask.title;
    } else if (isCelebrating) {
      station = 'completed_shelf';
      zone = 'completed_shelf';
      craftAlcove = alcove;
      animationState = 'celebrating';
      errandPhase = 'celebrating';
      emoteIcon = '★';
      targetX = STATION_COORDS.completed_shelf.x - 1.1;
      targetZ = STATION_COORDS.completed_shelf.z + 0.5;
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
      idleSlot++;
    } else {
      station = 'scroll_board';
      zone = 'tea_hearth';
      animationState = 'idle';
      errandPhase = 'resting';
      teaHearthCount++;
      idleSlot++;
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
      targetX,
      targetZ,
      animationState,
      spriteConfig: artisan.spriteConfig,
      activeTaskId,
      activeTaskTitle,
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
