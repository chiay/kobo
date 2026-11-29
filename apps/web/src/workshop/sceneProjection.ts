import type { Artisan, SpriteConfig, Task, WorkshopStation } from '@kobo/shared';

export type ArtisanAnimationState =
  | 'idle'
  | 'walking'
  | 'crafting'
  | 'waiting_review'
  | 'celebrating'
  | 'offline';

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
}

export const STATION_COORDS: Record<WorkshopStation, { x: number; z: number; label: string; jp: string }> = {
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
  nowMs?: number;
}): WorkshopSceneProjection {
  const nowMs = input.nowMs ?? Date.now();
  const bubbles = input.bubbles ?? [];
  const celebrations = input.celebrations ?? [];

  const scrollTasks = input.tasks.filter((t) => t.status === 'pending' || t.status === 'ready');
  const workbenchTasks = input.tasks.filter((t) => t.status === 'in_progress');
  const reviewTasks = input.tasks.filter((t) => t.status === 'awaiting_review');
  const completedTasks = input.tasks.filter((t) => t.status === 'completed');

  const reviewLanternLit = reviewTasks.length > 0;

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

  const projectedArtisans: ProjectedArtisan[] = input.artisans.map((artisan) => {
    const inProgressTask = workbenchTasks.find((t) => t.assigneeId === artisan.handle);
    const reviewTask = reviewTasks.find((t) => t.assigneeId === artisan.handle);
    const activeBubble = bubbles
      .filter((b) => b.artisanHandle === artisan.handle && b.expiresAtMs > nowMs)
      .at(-1);
    const isCelebrating = celebrations.some(
      (c) => c.artisanHandle === artisan.handle && c.expiresAtMs > nowMs,
    );

    let station: WorkshopStation = 'scroll_board';
    let animationState: ArtisanAnimationState = 'idle';
    let targetX = -3.8 + (idleSlot % 3) * 1.1;
    let targetZ = 1.8 + Math.floor(idleSlot / 3) * 1.0;
    let activeTaskId: string | null = null;
    let activeTaskTitle: string | null = null;

    if (inProgressTask) {
      station = 'workbenches';
      animationState = 'crafting';
      targetX = -1.4 + (benchSlot % 3) * 1.4;
      targetZ = 0.6 + Math.floor(benchSlot / 3) * 1.1;
      benchSlot++;
      activeTaskId = inProgressTask.id;
      activeTaskTitle = inProgressTask.title;
    } else if (reviewTask) {
      station = 'review_counter';
      animationState = 'waiting_review';
      targetX = STATION_COORDS.review_counter.x - 0.8 + (reviewSlot % 2) * 1.2;
      targetZ = STATION_COORDS.review_counter.z + 1.1;
      reviewSlot++;
      activeTaskId = reviewTask.id;
      activeTaskTitle = reviewTask.title;
    } else if (isCelebrating) {
      station = 'completed_shelf';
      animationState = 'celebrating';
      targetX = STATION_COORDS.completed_shelf.x - 1.1;
      targetZ = STATION_COORDS.completed_shelf.z + 0.5;
    } else if (artisan.presenceStatus === 'offline') {
      station = 'scroll_board';
      animationState = 'offline';
      idleSlot++;
    } else {
      station = 'scroll_board';
      animationState = 'idle';
      idleSlot++;
    }

    return {
      id: artisan.id,
      handle: artisan.handle,
      name: artisan.name,
      station,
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
  };
}
