import type { SpriteArchetype } from '@kobo/shared';
import type { CraftAlcoveId } from './pixelTileset';
import type { ArtisanZone, GridWaypoint } from './sceneProjection';

export interface GridCoord {
  col: number;
  row: number;
}

export const GRID_COLS = 20;
export const GRID_ROWS = 12;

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

// Blocked furniture tile footprints (back wall rows 0..1 + station bodies)
const BLOCKED_RECTS: Array<{ c0: number; r0: number; c1: number; r1: number }> = [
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

const BLOCKED_SET = new Set<string>();
for (const rect of BLOCKED_RECTS) {
  for (let r = rect.r0; r <= rect.r1; r++) {
    for (let c = rect.c0; c <= rect.c1; c++) {
      BLOCKED_SET.add(`${c},${r}`);
    }
  }
}

export function isObstacleTile(col: number, row: number): boolean {
  if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return true;
  return BLOCKED_SET.has(`${col},${row}`);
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
export function findGridPath(start: GridCoord, goal: GridCoord): GridWaypoint[] {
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
      if (nextKey !== goalKey && isObstacleTile(nc, nr)) continue;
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
): GridWaypoint[] {
  if (zone === 'workbenches' && alcove) {
    // Pluck scroll at Scroll Board -> carry to Craft Alcove
    return findGridPath(ZONE_TILES.scroll_board, ALCOVE_TILES[alcove]);
  }
  if (zone === 'review_counter') {
    const origin = alcove ? ALCOVE_TILES[alcove] : ZONE_TILES.workbenches;
    return findGridPath(origin, ZONE_TILES.review_counter);
  }
  if (zone === 'completed_shelf') {
    const origin = alcove ? ALCOVE_TILES[alcove] : ZONE_TILES.workbenches;
    return findGridPath(origin, ZONE_TILES.completed_shelf);
  }
  if (zone === 'tea_hearth') {
    return findGridPath(ZONE_TILES.scroll_board, ZONE_TILES.tea_hearth);
  }
  return findGridPath(ZONE_TILES.tea_hearth, ZONE_TILES.scroll_board);
}
