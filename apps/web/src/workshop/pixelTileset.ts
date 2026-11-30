import { createSafeCanvas, px } from './pixelPalette';

export const TILE_SIZE = 16;

export type CraftAlcoveId = 'forge' | 'scriptorium' | 'carpentry' | 'alchemy';
export type AtelierAmbiance = 'auto' | 'morning' | 'dusk' | 'night' | 'rain';
export type ResolvedAmbiance = Exclude<AtelierAmbiance, 'auto'>;

const floorCache = new Map<string, HTMLCanvasElement>();

export function compileRoomFloorCanvas(
  cols: number,
  rows: number,
  wallRows: number,
  tatamiRect: { colStart: number; colEnd: number; rowStart: number; rowEnd: number },
): HTMLCanvasElement {
  const key = `${cols}x${rows}:${wallRows}:${tatamiRect.colStart},${tatamiRect.colEnd},${tatamiRect.rowStart},${tatamiRect.rowEnd}`;
  const cached = floorCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createSafeCanvas(cols * TILE_SIZE, rows * TILE_SIZE);
  if (ctx) {
    for (let r = wallRows; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tx = c * TILE_SIZE;
        const ty = r * TILE_SIZE;
        const inTatami =
          c >= tatamiRect.colStart &&
          c <= tatamiRect.colEnd &&
          r >= tatamiRect.rowStart &&
          r <= tatamiRect.rowEnd;
        if (inTatami) {
          drawTatamiTile(
            ctx,
            tx,
            ty,
            r === tatamiRect.rowStart,
            r === tatamiRect.rowEnd,
            c === tatamiRect.colStart,
            c === tatamiRect.colEnd,
          );
        } else {
          drawWoodFloorTile(ctx, tx, ty, c, r);
        }
      }
    }
  }
  floorCache.set(key, canvas);
  return canvas;
}

export function drawWoodFloorTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  col: number,
  row: number,
) {
  // Base warm cedar plank color (Stardew interior palette)
  px(ctx, x, y, 16, 16, '#5c3b24');
  // Upper & lower plank faces
  px(ctx, x, y + 1, 16, 6, (col + row) % 2 === 0 ? '#784e30' : '#71482c');
  px(ctx, x, y + 9, 16, 6, (col + row) % 2 === 0 ? '#6e462a' : '#7a5132');
  // Subtle top bevel highlights
  px(ctx, x, y + 1, 16, 1, '#8c5e3c');
  px(ctx, x, y + 9, 16, 1, '#865938');
  // Staggered vertical plank seams + nail heads
  const seam1 = ((col * 7 + row * 3) % 10) + 3;
  const seam2 = ((col * 5 + row * 9) % 10) + 2;
  px(ctx, x + seam1, y + 1, 1, 6, '#472c1a');
  px(ctx, x + seam2, y + 9, 1, 6, '#472c1a');
  px(ctx, x + Math.max(1, seam1 - 2), y + 3, 1, 1, '#3d2415');
  px(ctx, x + Math.min(14, seam2 + 2), y + 11, 1, 1, '#3d2415');
  // Wood grain flecks
  px(ctx, x + ((col * 3) % 9) + 1, y + 4, 4, 1, '#664026');
  px(ctx, x + ((row * 5) % 8) + 3, y + 12, 5, 1, '#613c23');
}

export function drawTatamiTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  isEdgeTop: boolean,
  isEdgeBottom: boolean,
  isEdgeLeft: boolean,
  isEdgeRight: boolean,
) {
  // Woven green-gold rush mat
  px(ctx, x, y, 16, 16, '#878b4b');
  for (let i = 0; i < 16; i += 2) {
    px(ctx, x, y + i, 16, 1, i % 4 === 0 ? '#979b57' : '#7d8144');
  }
  // Dark indigo-brocade heri borders on outer tatami edges
  if (isEdgeTop) {
    px(ctx, x, y, 16, 2, '#273043');
    px(ctx, x, y + 2, 16, 1, '#c4a459');
  }
  if (isEdgeBottom) {
    px(ctx, x, y + 14, 16, 2, '#273043');
    px(ctx, x, y + 13, 16, 1, '#c4a459');
  }
  if (isEdgeLeft) {
    px(ctx, x, y, 2, 16, '#273043');
  }
  if (isEdgeRight) {
    px(ctx, x + 14, y, 2, 16, '#273043');
  }
}

export function drawBackWallStrip(
  ctx: CanvasRenderingContext2D,
  widthPx: number,
  wallHeightPx: number,
  ambiance: ResolvedAmbiance,
  tick: number,
  windowXs: number[],
) {
  // Upper dark cedar beam
  px(ctx, 0, 0, widthPx, 5, '#2c1a10');
  px(ctx, 0, 5, widthPx, 2, '#472c1a');

  // Warm shikkui plaster wall
  px(ctx, 0, 7, widthPx, wallHeightPx - 19, '#d6c6a8');
  px(ctx, 0, 7, widthPx, 3, '#bfa988');

  // Vertical cedar support posts every 4 tiles
  for (let x = 0; x < widthPx; x += 64) {
    px(ctx, x, 5, 5, wallHeightPx - 5, '#3b2416');
    px(ctx, x + 1, 5, 2, wallHeightPx - 5, '#593722');
  }

  // Wainscoting lower cedar panel + baseboard
  const wainscotY = wallHeightPx - 12;
  px(ctx, 0, wainscotY, widthPx, 12, '#4a2e1b');
  px(ctx, 0, wainscotY, widthPx, 2, '#6c4429');
  for (let x = 0; x < widthPx; x += 8) {
    px(ctx, x, wainscotY + 2, 1, 9, '#382214');
  }
  px(ctx, 0, wallHeightPx - 2, widthPx, 2, '#29180e');

  // Shoji lattice windows
  for (const wx of windowXs) {
    drawShojiWindow(ctx, wx, 8, ambiance, tick);
  }
}

export function drawShojiWindow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ambiance: ResolvedAmbiance,
  tick: number,
) {
  // Outer dark cedar window frame (32x22)
  px(ctx, x, y, 32, 22, '#3b2416');
  const paneBg =
    ambiance === 'morning'
      ? '#fef3c7'
      : ambiance === 'dusk'
        ? '#fdba74'
        : ambiance === 'night'
          ? '#1e293b'
          : '#64748b';
  const paneGlow =
    ambiance === 'morning'
      ? '#fffbeb'
      : ambiance === 'dusk'
        ? '#fb923c'
        : ambiance === 'night'
          ? '#334155'
          : '#94a3b8';

  px(ctx, x + 2, y + 2, 28, 18, paneBg);
  px(ctx, x + 2, y + 2, 28, 6, paneGlow);

  // Night crescent moon or rain streaks through glass
  if (ambiance === 'night') {
    px(ctx, x + 21, y + 4, 4, 4, '#fef08a');
    px(ctx, x + 23, y + 4, 2, 3, paneGlow);
    px(ctx, x + 6, y + 5, 1, 1, '#e2e8f0');
    px(ctx, x + 13, y + 8, 1, 1, '#e2e8f0');
  } else if (ambiance === 'rain') {
    const offset = Math.floor(tick * 12) % 6;
    for (let rx = 4; rx < 28; rx += 5) {
      px(ctx, x + rx, y + 3 + ((rx + offset) % 12), 1, 4, '#cbd5e1');
    }
  }

  // Shoji wooden lattice muntins
  px(ctx, x + 15, y + 2, 2, 18, '#4a2e1b');
  px(ctx, x + 8, y + 2, 1, 18, '#5c3a22');
  px(ctx, x + 23, y + 2, 1, 18, '#5c3a22');
  px(ctx, x + 2, y + 8, 28, 1, '#5c3a22');
  px(ctx, x + 2, y + 14, 28, 1, '#5c3a22');
  // Window sill
  px(ctx, x - 1, y + 21, 34, 2, '#5c3a22');
  px(ctx, x - 1, y + 23, 34, 1, '#2c1a10');
}

export function drawScrollBoard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  pinnedScrollCount: number,
) {
  // Drop shadow
  px(ctx, x + 2, y + 32, 44, 5, 'rgba(15, 10, 8, 0.35)');
  // Wooden support legs
  px(ctx, x + 5, y + 26, 4, 9, '#3b2416');
  px(ctx, x + 39, y + 26, 4, 9, '#3b2416');
  // Cedar eaves roof
  px(ctx, x, y, 48, 4, '#29180e');
  px(ctx, x + 1, y + 1, 46, 3, '#472c1a');
  px(ctx, x + 2, y + 2, 44, 1, '#6c4429');
  // Bulletin frame
  px(ctx, x + 3, y + 4, 42, 24, '#3b2416');
  px(ctx, x + 5, y + 6, 38, 20, '#85583a');
  px(ctx, x + 5, y + 6, 38, 2, '#69442b');
  // Brass corner rivets
  px(ctx, x + 4, y + 5, 2, 2, '#d97706');
  px(ctx, x + 42, y + 5, 2, 2, '#d97706');

  // Reactive pinned washi task scrolls (up to 12)
  const visible = Math.min(12, Math.max(0, pinnedScrollCount));
  for (let i = 0; i < visible; i++) {
    const col = i % 6;
    const row = Math.floor(i / 6);
    const sx = x + 7 + col * 6;
    const sy = y + 8 + row * 9;
    px(ctx, sx, sy, 5, 7, '#f5e6c8');
    px(ctx, sx, sy + 6, 5, 1, '#d6bfa0');
    // Ink lines
    px(ctx, sx + 1, sy + 2, 3, 1, '#44403c');
    px(ctx, sx + 1, sy + 4, 2, 1, '#57534e');
    // Red wax seal pin
    px(ctx, sx + 2, sy, 1, 1, '#dc2626');
  }
}

export function drawCraftAlcove(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  alcove: CraftAlcoveId,
  active: boolean,
  tick: number,
) {
  // Base shadow
  px(ctx, x + 2, y + 26, 36, 6, 'rgba(15, 10, 8, 0.38)');

  if (alcove === 'forge') {
    // Stone forge hearth + iron anvil
    px(ctx, x + 2, y + 4, 22, 22, '#292524');
    px(ctx, x + 3, y + 5, 20, 12, '#57534e');
    px(ctx, x + 4, y + 6, 18, 3, '#78716c');
    px(ctx, x + 3, y + 17, 20, 8, '#44403c');
    // Glowing coal pit
    const pulse = active ? (Math.floor(tick * 6) % 2 === 0 ? '#f97316' : '#fbbf24') : '#7c2d12';
    px(ctx, x + 6, y + 9, 14, 6, '#431407');
    px(ctx, x + 7, y + 10, 12, 4, '#ea580c');
    px(ctx, x + 9, y + 11, 8, 2, pulse);
    // Anvil on oak stump
    px(ctx, x + 26, y + 16, 10, 12, '#5c3b24');
    px(ctx, x + 27, y + 17, 8, 10, '#784e30');
    px(ctx, x + 24, y + 11, 14, 5, '#1c1917');
    px(ctx, x + 25, y + 12, 12, 3, '#57534e');
    px(ctx, x + 26, y + 12, 9, 1, '#a8a29e');
  } else if (alcove === 'scriptorium') {
    // Keyaki calligraphy desk + unrolled washi scroll + inkstone
    px(ctx, x + 2, y + 8, 36, 19, '#3b2416');
    px(ctx, x + 3, y + 9, 34, 11, '#8b5a34');
    px(ctx, x + 3, y + 9, 34, 2, '#a67247');
    px(ctx, x + 3, y + 20, 34, 6, '#5c3a22');
    // Unrolled washi scroll
    px(ctx, x + 7, y + 11, 16, 8, '#f5e6c8');
    px(ctx, x + 6, y + 11, 2, 8, '#b45309');
    px(ctx, x + 22, y + 11, 2, 8, '#b45309');
    px(ctx, x + 9, y + 13, 10, 1, '#292524');
    px(ctx, x + 9, y + 15, 7, 1, '#292524');
    // Inkstone + red seal
    px(ctx, x + 27, y + 12, 6, 5, '#1c1917');
    px(ctx, x + 28, y + 13, 4, 3, '#0c0a09');
    px(ctx, x + 34, y + 14, 2, 2, '#dc2626');
  } else if (alcove === 'carpentry') {
    // Joinery workbench + clamped cedar plank + hand saw
    px(ctx, x + 2, y + 8, 36, 19, '#3b2416');
    px(ctx, x + 3, y + 9, 34, 11, '#9a6b3f');
    px(ctx, x + 3, y + 9, 34, 2, '#b88554');
    px(ctx, x + 3, y + 20, 34, 6, '#634125');
    // Clamped timber plank
    px(ctx, x + 6, y + 12, 22, 4, '#d9a066');
    px(ctx, x + 6, y + 12, 22, 1, '#f0c38e');
    // Metal vise clamp
    px(ctx, x + 10, y + 16, 4, 4, '#64748b');
    px(ctx, x + 28, y + 11, 7, 6, '#94a3b8');
    px(ctx, x + 31, y + 10, 3, 2, '#78350f');
  } else {
    // Alchemist retort table + bubbling cyan/emerald flasks
    px(ctx, x + 2, y + 8, 36, 19, '#2e2238');
    px(ctx, x + 3, y + 9, 34, 11, '#58446b');
    px(ctx, x + 3, y + 9, 34, 2, '#745c8a');
    px(ctx, x + 3, y + 20, 34, 6, '#3d2e4c');
    // Glowing alembic flask
    const liquid = active && Math.floor(tick * 5) % 2 === 0 ? '#22d3ee' : '#10b981';
    px(ctx, x + 8, y + 6, 8, 10, '#1e293b');
    px(ctx, x + 9, y + 9, 6, 6, liquid);
    px(ctx, x + 10, y + 10, 2, 2, '#e0f2fe');
    // Copper coil & purple bottle
    px(ctx, x + 16, y + 7, 5, 2, '#d97706');
    px(ctx, x + 21, y + 9, 6, 8, '#312e81');
    px(ctx, x + 22, y + 11, 4, 5, '#a855f7');
    px(ctx, x + 29, y + 12, 5, 5, '#f59e0b');
  }
}

export function drawReviewCounter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lanternLit: boolean,
  tick: number,
) {
  // Shadow
  px(ctx, x + 2, y + 28, 44, 6, 'rgba(15, 10, 8, 0.38)');
  // Lacquered keyaki inspection counter
  px(ctx, x, y + 10, 48, 20, '#291811');
  px(ctx, x + 1, y + 11, 46, 10, '#6e3422');
  px(ctx, x + 1, y + 11, 46, 2, '#914830');
  px(ctx, x + 1, y + 21, 46, 8, '#4a2217');
  // Ledger scroll & red hanko stamp pad
  px(ctx, x + 6, y + 13, 14, 6, '#f5e6c8');
  px(ctx, x + 8, y + 15, 10, 1, '#44403c');
  px(ctx, x + 8, y + 17, 7, 1, '#44403c');
  px(ctx, x + 23, y + 14, 5, 4, '#991b1b');
  px(ctx, x + 24, y + 15, 3, 2, '#ef4444');

  // Chochin Paper Lantern stand on right end of counter
  px(ctx, x + 36, y, 2, 16, '#29180e');
  px(ctx, x + 33, y, 8, 2, '#3b2416');
  const glow = lanternLit ? (Math.floor(tick * 4) % 2 === 0 ? '#fef08a' : '#fbbf24') : '#78716c';
  const rim = lanternLit ? '#d97706' : '#44403c';
  px(ctx, x + 32, y + 2, 10, 11, '#29180e');
  px(ctx, x + 33, y + 3, 8, 9, glow);
  px(ctx, x + 33, y + 6, 8, 1, rim);
  px(ctx, x + 33, y + 9, 8, 1, rim);
}

export function drawCompletedShelf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  stackedArtifactCount: number,
) {
  // Shadow
  px(ctx, x + 2, y + 36, 44, 5, 'rgba(15, 10, 8, 0.36)');
  // Multi-tier teal-lacquered archive cabinet (茶箪笥)
  px(ctx, x, y, 48, 38, '#0f2e2b');
  px(ctx, x + 1, y + 1, 46, 36, '#134e4a');
  px(ctx, x + 2, y + 2, 44, 2, '#1f6e68');
  // 3 shelf bays
  for (let row = 0; row < 3; row++) {
    px(ctx, x + 3, y + 5 + row * 10, 42, 8, '#0b2220');
    px(ctx, x + 3, y + 13 + row * 10, 42, 2, '#22726b');
  }

  // Stacked crafted artifacts reactive to completed task count (up to 12)
  const visible = Math.min(12, Math.max(0, stackedArtifactCount));
  const itemColors = ['#fbbf24', '#38bdf8', '#f5e6c8', '#4ade80'];
  for (let i = 0; i < visible; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const ix = x + 5 + col * 10;
    const iy = y + 7 + row * 10;
    const color = itemColors[i % itemColors.length];
    px(ctx, ix, iy, 7, 5, '#1c1917');
    px(ctx, ix + 1, iy + 1, 5, 4, color);
    px(ctx, ix + 2, iy + 1, 2, 1, '#ffffff');
  }
}

export function drawTeaHearth(ctx: CanvasRenderingContext2D, x: number, y: number, tick: number) {
  // Sunken stone Irori hearth border (40x28)
  px(ctx, x, y, 40, 28, '#292524');
  px(ctx, x + 2, y + 2, 36, 24, '#57534e');
  px(ctx, x + 4, y + 4, 32, 20, '#3f3b38');
  // Ash bed & glowing charcoal
  px(ctx, x + 7, y + 7, 26, 14, '#78716c');
  const ember = Math.floor(tick * 4) % 2 === 0 ? '#f97316' : '#ef4444';
  px(ctx, x + 13, y + 10, 14, 8, '#431407');
  px(ctx, x + 15, y + 11, 10, 6, ember);
  px(ctx, x + 17, y + 12, 6, 3, '#fde047');
  // Cast-iron tetsubin kettle
  px(ctx, x + 16, y + 6, 8, 7, '#1c1917');
  px(ctx, x + 17, y + 7, 6, 5, '#44403c');
  px(ctx, x + 18, y + 7, 2, 1, '#a8a29e');
  // Zabuton floor cushions beside the hearth
  px(ctx, x - 11, y + 8, 9, 10, '#7f1d1d');
  px(ctx, x - 10, y + 9, 7, 8, '#b91c1c');
  px(ctx, x + 42, y + 8, 9, 10, '#1e3a8a');
  px(ctx, x + 43, y + 9, 7, 8, '#2563eb');
}

export function drawPottedBonsai(ctx: CanvasRenderingContext2D, x: number, y: number) {
  px(ctx, x + 2, y + 18, 12, 3, 'rgba(15, 10, 8, 0.3)');
  px(ctx, x + 3, y + 13, 10, 6, '#7c2d12');
  px(ctx, x + 4, y + 14, 8, 4, '#9a3412');
  px(ctx, x + 7, y + 9, 2, 5, '#451a03');
  px(ctx, x + 2, y + 3, 12, 7, '#14532d');
  px(ctx, x + 3, y + 4, 10, 5, '#15803d');
  px(ctx, x + 4, y + 4, 6, 2, '#4ade80');
}

export function drawWallLantern(ctx: CanvasRenderingContext2D, x: number, y: number, tick: number) {
  px(ctx, x, y, 8, 11, '#29180e');
  const flicker = Math.floor(tick * 5) % 2 === 0 ? '#fde68a' : '#fbbf24';
  px(ctx, x + 1, y + 2, 6, 7, flicker);
  px(ctx, x + 1, y + 5, 6, 1, '#b45309');
}
