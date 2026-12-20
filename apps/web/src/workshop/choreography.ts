import type { SpriteArchetype } from '@kobo/shared';
import type { CraftAlcoveId } from './pixelTileset';
import type { ArtisanZone, GridWaypoint } from './sceneProjection';

export type WorkshopRoomMode = 'stage' | 'atelier';

export interface GridCoord {
  col: number;
  row: number;
}

export const GRID_COLS = 21;
export const GRID_ROWS = 14;

export const ATELIER_GRID_COLS = 27;
export const ATELIER_GRID_ROWS = 16;

/** Aisle stance tiles (sprite top-left) in front of each station. */
export const ZONE_TILES: Record<ArtisanZone, GridCoord> = {
  scroll_board: { col: 2, row: 5 },
  workbenches: { col: 9, row: 5 },
  review_counter: { col: 17, row: 5 },
  completed_shelf: { col: 14, row: 9 },
  tea_hearth: { col: 3, row: 10 },
};

export const ALCOVE_TILES: Record<CraftAlcoveId, GridCoord> = {
  forge: { col: 7, row: 5 },
  scriptorium: { col: 11, row: 5 },
  carpentry: { col: 7, row: 9 },
  alchemy: { col: 11, row: 9 },
};

export const ATELIER_ZONE_TILES: Record<ArtisanZone, GridCoord> = {
  scroll_board: { col: 3, row: 6 },
  workbenches: { col: 11, row: 6 },
  review_counter: { col: 20, row: 6 },
  completed_shelf: { col: 16, row: 11 },
  tea_hearth: { col: 4, row: 12 },
};

export const ATELIER_ALCOVE_TILES: Record<CraftAlcoveId, GridCoord> = {
  forge: { col: 8, row: 6 },
  scriptorium: { col: 13, row: 6 },
  carpentry: { col: 8, row: 11 },
  alchemy: { col: 13, row: 11 },
};

export interface FurnitureRect {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Furniture footprints in world px; must match STAGE_LAYOUT / ATELIER_LAYOUT
 * in workshopCanvasRenderer.ts (asserted in tests). A tile is blocked when
 * the artisan's feet (sprite center x, top + 60) would land inside one, so
 * artisans walk the aisles in front of / between desks and benches instead
 * of running over them. Stance tiles sit in the aisle rows (stage row 5
 * between alcove rows, row 9 below them).
 */
export const STAGE_FURNITURE_RECTS: FurnitureRect[] = [
  { label: 'scroll_board', x: 16, y: 100, w: 144, h: 111 },
  { label: 'forge', x: 192, y: 104, w: 120, h: 96 },
  { label: 'scriptorium', x: 336, y: 104, w: 120, h: 96 },
  { label: 'review_counter', x: 496, y: 100, w: 144, h: 102 },
  { label: 'carpentry', x: 192, y: 248, w: 120, h: 96 },
  { label: 'alchemy', x: 336, y: 248, w: 120, h: 96 },
  { label: 'completed_shelf', x: 496, y: 256, w: 144, h: 123 },
  // Irori frame/pit only: zabuton cushions around it are sittable/walkable.
  { label: 'tea_hearth', x: 58, y: 290, w: 68, h: 50 },
];

export const ATELIER_FURNITURE_RECTS: FurnitureRect[] = [
  { label: 'scroll_board', x: 48, y: 136, w: 144, h: 111 },
  { label: 'forge', x: 240, y: 140, w: 120, h: 96 },
  { label: 'scriptorium', x: 400, y: 140, w: 120, h: 96 },
  { label: 'review_counter', x: 592, y: 136, w: 144, h: 102 },
  { label: 'carpentry', x: 240, y: 288, w: 120, h: 96 },
  { label: 'alchemy', x: 400, y: 288, w: 120, h: 96 },
  { label: 'completed_shelf', x: 592, y: 288, w: 144, h: 123 },
  { label: 'tea_hearth', x: 102, y: 374, w: 68, h: 50 },
];

const TILE_PX = 32;
const WALL_HEIGHT_PX: Record<WorkshopRoomMode, number> = { stage: 96, atelier: 128 };

function rectsToBlockedTiles(
  rects: FurnitureRect[],
  cols: number,
  rows: number,
  wallHeightPx: number,
): Set<string> {
  const set = new Set<string>();
  for (let row = 0; row < rows; row++) {
    const footY = row * TILE_PX + 60;
    for (let col = 0; col < cols; col++) {
      const centerX = col * TILE_PX + 16;
      const inWall = footY < wallHeightPx;
      const inFurniture = rects.some(
        (r) => centerX >= r.x && centerX < r.x + r.w && footY >= r.y && footY < r.y + r.h,
      );
      if (inWall || inFurniture) set.add(`${col},${row}`);
    }
  }
  return set;
}

const STAGE_BLOCKED_SET = rectsToBlockedTiles(
  STAGE_FURNITURE_RECTS,
  GRID_COLS,
  GRID_ROWS,
  WALL_HEIGHT_PX.stage,
);
const ATELIER_BLOCKED_SET = rectsToBlockedTiles(
  ATELIER_FURNITURE_RECTS,
  ATELIER_GRID_COLS,
  ATELIER_GRID_ROWS,
  WALL_HEIGHT_PX.atelier,
);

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
    // No aisle route: stay put rather than walking straight over furniture.
    return [{ col: start.col, row: start.row, facing: 'down' }];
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
