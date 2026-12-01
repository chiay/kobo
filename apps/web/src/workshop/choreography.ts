import type { SpriteArchetype } from '@kobo/shared';
import type { CraftAlcoveId } from './pixelTileset';
import type { ArtisanZone, GridWaypoint } from './sceneProjection';

export type WorkshopRoomMode = 'stage' | 'atelier';

export interface GridCoord {
  col: number;
  row: number;
}

export const GRID_COLS = 20;
export const GRID_ROWS = 12;

export const ATELIER_GRID_COLS = 28;
export const ATELIER_GRID_ROWS = 16;

export const ZONE_TILES: Record<ArtisanZone, GridCoord> = {
  scroll_board: { col: 2, row: 5 },
  workbenches: { col: 8, row: 6 },
  review_counter: { col: 16, row: 5 },
  completed_shelf: { col: 15, row: 9 },
  tea_hearth: { col: 3, row: 10 },
};

export const ALCOVE_TILES: Record<CraftAlcoveId, GridCoord> = {
  forge: { col: 6, row: 5 },
  scriptorium: { col: 9, row: 5 },
  carpentry: { col: 6, row: 8 },
  alchemy: { col: 9, row: 8 },
};

export const ATELIER_ZONE_TILES: Record<ArtisanZone, GridCoord> = {
  scroll_board: { col: 2, row: 6 },
  workbenches: { col: 11, row: 7 },
  review_counter: { col: 24, row: 6 },
  completed_shelf: { col: 22, row: 12 },
  tea_hearth: { col: 4, row: 13 },
};

export const ATELIER_ALCOVE_TILES: Record<CraftAlcoveId, GridCoord> = {
  forge: { col: 8, row: 6 },
  scriptorium: { col: 12, row: 6 },
  carpentry: { col: 8, row: 11 },
  alchemy: { col: 12, row: 11 },
};

// Blocked furniture tile footprints (back wall + station bodies)
const STAGE_BLOCKED_RECTS: Array<{ c0: number; r0: number; c1: number; r1: number }> = [
  { c0: 0, r0: 0, c1: 19, r1: 1 }, // back wall
  { c0: 1, r0: 2, c1: 3, r1: 3 }, // scroll board body
  { c0: 5, r0: 3, c1: 7, r1: 4 }, // forge alcove
  { c0: 8, r0: 3, c1: 10, r1: 4 }, // scriptorium alcove
  { c0: 5, r0: 6, c1: 7, r1: 7 }, // carpentry alcove
  { c0: 8, r0: 6, c1: 10, r1: 7 }, // alchemy alcove
  { c0: 16, r0: 2, c1: 18, r1: 4 }, // review counter body
  { c0: 16, r0: 8, c1: 18, r1: 10 }, // completed shelf body
  { c0: 1, r0: 8, c1: 3, r1: 9 }, // tea hearth firepit
];

const ATELIER_BLOCKED_RECTS: Array<{ c0: number; r0: number; c1: number; r1: number }> = [
  { c0: 0, r0: 0, c1: 27, r1: 2 }, // back wall (3 rows)
  { c0: 1, r0: 3, c1: 4, r1: 5 }, // scroll board body
  { c0: 7, r0: 4, c1: 9, r1: 5 }, // forge alcove
  { c0: 11, r0: 4, c1: 14, r1: 5 }, // scriptorium alcove
  { c0: 7, r0: 8, c1: 9, r1: 10 }, // carpentry alcove
  { c0: 11, r0: 8, c1: 14, r1: 10 }, // alchemy alcove
  { c0: 23, r0: 3, c1: 26, r1: 5 }, // review counter body
  { c0: 23, r0: 11, c1: 26, r1: 13 }, // completed shelf body
  { c0: 1, r0: 11, c1: 4, r1: 12 }, // tea hearth firepit
];

function buildBlockedSet(
  rects: Array<{ c0: number; r0: number; c1: number; r1: number }>,
): Set<string> {
  const set = new Set<string>();
  for (const rect of rects) {
    for (let r = rect.r0; r <= rect.r1; r++) {
      for (let c = rect.c0; c <= rect.c1; c++) {
        set.add(`${c},${r}`);
      }
    }
  }
  return set;
}

const STAGE_BLOCKED_SET = buildBlockedSet(STAGE_BLOCKED_RECTS);
const ATELIER_BLOCKED_SET = buildBlockedSet(ATELIER_BLOCKED_RECTS);

export function isObstacleTile(
  col: number,
  row: number,
  mode: WorkshopRoomMode = 'stage',
): boolean {
  const cols = mode === 'atelier' ? ATELIER_GRID_COLS : GRID_COLS;
  const rows = mode === 'atelier' ? ATELIER_GRID_ROWS : GRID_ROWS;
  if (col < 0 || col >= cols || row < 0 || row >= rows) return true;
  const blocked = mode === 'atelier' ? ATELIER_BLOCKED_SET : STAGE_BLOCKED_SET;
  return blocked.has(`${col},${row}`);
}

export function archetypeToAlcove(archetype: SpriteArchetype): CraftAlcoveId {
  switch (archetype) {
    case 'blacksmith':
      return 'forge';
    case 'scribe':
      return 'scriptorium';
    case 'carpenter':
      return 'carpentry';
    case 'alchemist':
      return 'alchemy';
  }
}

const CARDINAL_DIRS: Array<{ dc: number; dr: number; facing: GridWaypoint['facing'] }> = [
  { dc: 1, dr: 0, facing: 'right' },
  { dc: -1, dr: 0, facing: 'left' },
  { dc: 0, dr: 1, facing: 'down' },
  { dc: 0, dr: -1, facing: 'up' },
];

/**
 * Deterministic 4-direction BFS grid pathfinder avoiding station furniture footprints.
 */
export function findGridPath(
  start: GridCoord,
  goal: GridCoord,
  mode: WorkshopRoomMode = 'stage',
): GridWaypoint[] {
  if (start.col === goal.col && start.row === goal.row) {
    return [{ col: start.col, row: start.row, facing: 'down' }];
  }

  const startKey = `${start.col},${start.row}`;
  const goalKey = `${goal.col},${goal.row}`;
  const queue: GridCoord[] = [start];
  const visited = new Set<string>([startKey]);
  const parent = new Map<
    string,
    { prevKey: string; facing: GridWaypoint['facing']; coord: GridCoord }
  >();

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currKey = `${curr.col},${curr.row}`;
    if (currKey === goalKey) break;

    for (const dir of CARDINAL_DIRS) {
      const nc = curr.col + dir.dc;
      const nr = curr.row + dir.dr;
      const nextKey = `${nc},${nr}`;
      if (visited.has(nextKey)) continue;
      if (nextKey !== goalKey && isObstacleTile(nc, nr, mode)) continue;
      visited.add(nextKey);
      parent.set(nextKey, { prevKey: currKey, facing: dir.facing, coord: { col: nc, row: nr } });
      queue.push({ col: nc, row: nr });
    }
  }

  if (!parent.has(goalKey)) {
    return [{ col: goal.col, row: goal.row, facing: 'down' }];
  }

  const reversed: GridWaypoint[] = [];
  let cursor = goalKey;
  while (cursor !== startKey) {
    const step = parent.get(cursor)!;
    reversed.push({ col: step.coord.col, row: step.coord.row, facing: step.facing });
    cursor = step.prevKey;
  }
  reversed.reverse();
  const initialFacing = reversed[0]?.facing ?? 'down';
  return [{ col: start.col, row: start.row, facing: initialFacing }, ...reversed];
}

export function buildLifecycleErrandWaypoints(
  zone: ArtisanZone,
  alcove: CraftAlcoveId | null,
  mode: WorkshopRoomMode = 'stage',
): GridWaypoint[] {
  const zones = mode === 'atelier' ? ATELIER_ZONE_TILES : ZONE_TILES;
  const alcoves = mode === 'atelier' ? ATELIER_ALCOVE_TILES : ALCOVE_TILES;

  if (zone === 'workbenches' && alcove) {
    // Pluck scroll at Scroll Board -> carry to Craft Alcove
    return findGridPath(zones.scroll_board, alcoves[alcove], mode);
  }
  if (zone === 'review_counter') {
    const origin = alcove ? alcoves[alcove] : zones.workbenches;
    return findGridPath(origin, zones.review_counter, mode);
  }
  if (zone === 'completed_shelf') {
    const origin = alcove ? alcoves[alcove] : zones.workbenches;
    return findGridPath(origin, zones.completed_shelf, mode);
  }
  if (zone === 'tea_hearth') {
    return findGridPath(zones.scroll_board, zones.tea_hearth, mode);
  }
  return findGridPath(zones.tea_hearth, zones.scroll_board, mode);
}
