import { createSafeCanvas, px } from './pixelPalette';

export const TILE_SIZE = 16;

export type CraftAlcoveId = 'forge' | 'scriptorium' | 'carpentry' | 'alchemy';
export type AtelierAmbiance = 'auto' | 'morning' | 'dusk' | 'night' | 'rain';
export type ResolvedAmbiance = Exclude<AtelierAmbiance, 'auto'>;

const floorCache = new Map<string, HTMLCanvasElement>();
const atlasCache = new Map<string, HTMLCanvasElement>();

function getCachedAtlas(
  key: string,
  width: number,
  height: number,
  render: (ctx: CanvasRenderingContext2D) => void,
): HTMLCanvasElement {
  const cached = atlasCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createSafeCanvas(width, height);
  if (ctx) {
    render(ctx);
  }
  atlasCache.set(key, canvas);
  return canvas;
}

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
  const wallBase = getCachedAtlas(`wall:${widthPx}x${wallHeightPx}`, widthPx, wallHeightPx, (c) => {
    // Upper dark cedar beam
    px(c, 0, 0, widthPx, 5, '#2c1a10');
    px(c, 0, 5, widthPx, 2, '#472c1a');

    // Warm shikkui plaster wall
    px(c, 0, 7, widthPx, wallHeightPx - 19, '#d6c6a8');
    px(c, 0, 7, widthPx, 3, '#bfa988');

    // Vertical cedar support posts every 4 tiles
    for (let x = 0; x < widthPx; x += 64) {
      px(c, x, 5, 5, wallHeightPx - 5, '#3b2416');
      px(c, x + 1, 5, 2, wallHeightPx - 5, '#593722');
    }

    // Wainscoting lower cedar panel + baseboard
    const wainscotY = wallHeightPx - 12;
    px(c, 0, wainscotY, widthPx, 12, '#4a2e1b');
    px(c, 0, wainscotY, widthPx, 2, '#6c4429');
    for (let x = 0; x < widthPx; x += 8) {
      px(c, x, wainscotY + 2, 1, 9, '#382214');
    }
    px(c, 0, wallHeightPx - 2, widthPx, 2, '#29180e');
  });

  ctx.drawImage(wallBase, 0, 0);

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
  const base = getCachedAtlas(`shoji:${ambiance}`, 34, 24, (c) => {
    // Shift +1px in atlas so 34px sill fits cleanly at x=0
    px(c, 1, 0, 32, 22, '#3b2416');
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

    px(c, 3, 2, 28, 18, paneBg);
    px(c, 3, 2, 28, 6, paneGlow);

    // Night crescent moon & stars
    if (ambiance === 'night') {
      px(c, 22, 4, 4, 4, '#fef08a');
      px(c, 24, 4, 2, 3, paneGlow);
      px(c, 7, 5, 1, 1, '#e2e8f0');
      px(c, 14, 8, 1, 1, '#e2e8f0');
    }

    // Shoji wooden lattice muntins
    px(c, 16, 2, 2, 18, '#4a2e1b');
    px(c, 9, 2, 1, 18, '#5c3a22');
    px(c, 24, 2, 1, 18, '#5c3a22');
    px(c, 3, 8, 28, 1, '#5c3a22');
    px(c, 3, 14, 28, 1, '#5c3a22');
    // Window sill
    px(c, 0, 21, 34, 2, '#5c3a22');
    px(c, 0, 23, 34, 1, '#2c1a10');
  });

  ctx.drawImage(base, Math.floor(x) - 1, Math.floor(y));

  // Animated rain streaks drawn on top inside window glass columns (avoiding muntin seams)
  if (ambiance === 'rain') {
    const offset = Math.floor(tick * 12) % 6;
    for (let rx = 4; rx < 28; rx += 5) {
      px(ctx, x + rx, y + 3 + ((rx + offset) % 12), 1, 4, '#cbd5e1');
    }
  }
}

export function drawScrollBoard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  pinnedScrollCount: number,
) {
  const visible = Math.min(12, Math.max(0, pinnedScrollCount));
  const atlas = getCachedAtlas(`scrollBoard:${visible}`, 48, 37, (c) => {
    // Drop shadow
    px(c, 2, 32, 44, 5, 'rgba(15, 10, 8, 0.35)');
    // Wooden support legs
    px(c, 5, 26, 4, 9, '#3b2416');
    px(c, 39, 26, 4, 9, '#3b2416');
    // Cedar eaves roof
    px(c, 0, 0, 48, 4, '#29180e');
    px(c, 1, 1, 46, 3, '#472c1a');
    px(c, 2, 2, 44, 1, '#6c4429');
    // Bulletin frame
    px(c, 3, 4, 42, 24, '#3b2416');
    px(c, 5, 6, 38, 20, '#85583a');
    px(c, 5, 6, 38, 2, '#69442b');
    // Brass corner rivets
    px(c, 4, 5, 2, 2, '#d97706');
    px(c, 42, 5, 2, 2, '#d97706');

    // Reactive pinned washi task scrolls (up to 12)
    for (let i = 0; i < visible; i++) {
      const col = i % 6;
      const row = Math.floor(i / 6);
      const sx = 7 + col * 6;
      const sy = 8 + row * 9;
      px(c, sx, sy, 5, 7, '#f5e6c8');
      px(c, sx, sy + 6, 5, 1, '#d6bfa0');
      // Ink lines
      px(c, sx + 1, sy + 2, 3, 1, '#44403c');
      px(c, sx + 1, sy + 4, 2, 1, '#57534e');
      // Red wax seal pin
      px(c, sx + 2, sy, 1, 1, '#dc2626');
    }
  });

  ctx.drawImage(atlas, Math.floor(x), Math.floor(y));
}

export function drawCraftAlcove(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  alcove: CraftAlcoveId,
  active: boolean,
  tick: number,
) {
  const base = getCachedAtlas(`alcove:${alcove}`, 40, 32, (c) => {
    // Base shadow
    px(c, 2, 26, 36, 6, 'rgba(15, 10, 8, 0.38)');

    if (alcove === 'forge') {
      // Stone forge hearth + iron anvil
      px(c, 2, 4, 22, 22, '#292524');
      px(c, 3, 5, 20, 12, '#57534e');
      px(c, 4, 6, 18, 3, '#78716c');
      px(c, 3, 17, 20, 8, '#44403c');
      // Dormant coal bed
      px(c, 6, 9, 14, 6, '#431407');
      px(c, 7, 10, 12, 4, '#ea580c');
      px(c, 9, 11, 8, 2, '#7c2d12');
      // Anvil on oak stump
      px(c, 26, 16, 10, 12, '#5c3b24');
      px(c, 27, 17, 8, 10, '#784e30');
      px(c, 24, 11, 14, 5, '#1c1917');
      px(c, 25, 12, 12, 3, '#57534e');
      px(c, 26, 12, 9, 1, '#a8a29e');
    } else if (alcove === 'scriptorium') {
      // Keyaki calligraphy desk + unrolled washi scroll + inkstone
      px(c, 2, 8, 36, 19, '#3b2416');
      px(c, 3, 9, 34, 11, '#8b5a34');
      px(c, 3, 9, 34, 2, '#a67247');
      px(c, 3, 20, 34, 6, '#5c3a22');
      // Unrolled washi scroll
      px(c, 7, 11, 16, 8, '#f5e6c8');
      px(c, 6, 11, 2, 8, '#b45309');
      px(c, 22, 11, 2, 8, '#b45309');
      px(c, 9, 13, 10, 1, '#292524');
      px(c, 9, 15, 7, 1, '#292524');
      // Inkstone + red seal
      px(c, 27, 12, 6, 5, '#1c1917');
      px(c, 28, 13, 4, 3, '#0c0a09');
      px(c, 34, 14, 2, 2, '#dc2626');
    } else if (alcove === 'carpentry') {
      // Joinery workbench + clamped cedar plank + hand saw
      px(c, 2, 8, 36, 19, '#3b2416');
      px(c, 3, 9, 34, 11, '#9a6b3f');
      px(c, 3, 9, 34, 2, '#b88554');
      px(c, 3, 20, 34, 6, '#634125');
      // Clamped timber plank
      px(c, 6, 12, 22, 4, '#d9a066');
      px(c, 6, 12, 22, 1, '#f0c38e');
      // Metal vise clamp
      px(c, 10, 16, 4, 4, '#64748b');
      px(c, 28, 11, 7, 6, '#94a3b8');
      px(c, 31, 10, 3, 2, '#78350f');
    } else {
      // Alchemist retort table + flasks
      px(c, 2, 8, 36, 19, '#2e2238');
      px(c, 3, 9, 34, 11, '#58446b');
      px(c, 3, 9, 34, 2, '#745c8a');
      px(c, 3, 20, 34, 6, '#3d2e4c');
      // Base alembic flask
      px(c, 8, 6, 8, 10, '#1e293b');
      px(c, 9, 9, 6, 6, '#10b981');
      px(c, 10, 10, 2, 2, '#e0f2fe');
      // Copper coil & purple bottle
      px(c, 16, 7, 5, 2, '#d97706');
      px(c, 21, 9, 6, 8, '#312e81');
      px(c, 22, 11, 4, 5, '#a855f7');
      px(c, 29, 12, 5, 5, '#f59e0b');
    }
  });

  ctx.drawImage(base, Math.floor(x), Math.floor(y));

  // Lightweight animated craft overlays when an Artisan is actively working here
  if (!active) return;
  if (alcove === 'forge') {
    const pulse = Math.floor(tick * 6) % 2 === 0 ? '#f97316' : '#fbbf24';
    px(ctx, x + 9, y + 11, 8, 2, pulse);
  } else if (alcove === 'alchemy' && Math.floor(tick * 5) % 2 === 0) {
    px(ctx, x + 9, y + 9, 6, 6, '#22d3ee');
    px(ctx, x + 10, y + 10, 2, 2, '#e0f2fe');
  }
}

export function drawReviewCounter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lanternLit: boolean,
  tick: number,
) {
  const base = getCachedAtlas('reviewCounter:base', 48, 34, (c) => {
    // Shadow
    px(c, 2, 28, 44, 6, 'rgba(15, 10, 8, 0.38)');
    // Lacquered keyaki inspection counter
    px(c, 0, 10, 48, 20, '#291811');
    px(c, 1, 11, 46, 10, '#6e3422');
    px(c, 1, 11, 46, 2, '#914830');
    px(c, 1, 21, 46, 8, '#4a2217');
    // Ledger scroll & red hanko stamp pad
    px(c, 6, 13, 14, 6, '#f5e6c8');
    px(c, 8, 15, 10, 1, '#44403c');
    px(c, 8, 17, 7, 1, '#44403c');
    px(c, 23, 14, 5, 4, '#991b1b');
    px(c, 24, 15, 3, 2, '#ef4444');
    // Chochin Paper Lantern stand post & frame
    px(c, 36, 0, 2, 16, '#29180e');
    px(c, 33, 0, 8, 2, '#3b2416');
    px(c, 32, 2, 10, 11, '#29180e');
  });

  ctx.drawImage(base, Math.floor(x), Math.floor(y));

  // Lightweight animated chochin paper lantern overlay
  const glow = lanternLit ? (Math.floor(tick * 4) % 2 === 0 ? '#fef08a' : '#fbbf24') : '#78716c';
  const rim = lanternLit ? '#d97706' : '#44403c';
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
  const visible = Math.min(12, Math.max(0, stackedArtifactCount));
  const atlas = getCachedAtlas(`completedShelf:${visible}`, 48, 41, (c) => {
    // Shadow
    px(c, 2, 36, 44, 5, 'rgba(15, 10, 8, 0.36)');
    // Multi-tier teal-lacquered archive cabinet (茶箪笥)
    px(c, 0, 0, 48, 38, '#0f2e2b');
    px(c, 1, 1, 46, 36, '#134e4a');
    px(c, 2, 2, 44, 2, '#1f6e68');
    // 3 shelf bays
    for (let row = 0; row < 3; row++) {
      px(c, 3, 5 + row * 10, 42, 8, '#0b2220');
      px(c, 3, 13 + row * 10, 42, 2, '#22726b');
    }

    // Stacked crafted artifacts reactive to completed task count (up to 12)
    const itemColors = ['#fbbf24', '#38bdf8', '#f5e6c8', '#4ade80'];
    for (let i = 0; i < visible; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const ix = 5 + col * 10;
      const iy = 7 + row * 10;
      const color = itemColors[i % itemColors.length];
      px(c, ix, iy, 7, 5, '#1c1917');
      px(c, ix + 1, iy + 1, 5, 4, color);
      px(c, ix + 2, iy + 1, 2, 1, '#ffffff');
    }
  });

  ctx.drawImage(atlas, Math.floor(x), Math.floor(y));
}

export function drawTeaHearth(ctx: CanvasRenderingContext2D, x: number, y: number, tick: number) {
  const base = getCachedAtlas('teaHearth:base', 62, 28, (c) => {
    // Shift +11px in atlas so left cushion at x - 11 aligns to 0
    px(c, 11, 0, 40, 28, '#292524');
    px(c, 13, 2, 36, 24, '#57534e');
    px(c, 15, 4, 32, 20, '#3f3b38');
    // Ash bed & hearth rim
    px(c, 18, 7, 26, 14, '#78716c');
    px(c, 24, 10, 14, 8, '#431407');
    // Zabuton floor cushions beside the hearth
    px(c, 0, 8, 9, 10, '#7f1d1d');
    px(c, 1, 9, 7, 8, '#b91c1c');
    px(c, 53, 8, 9, 10, '#1e3a8a');
    px(c, 54, 9, 7, 8, '#2563eb');
  });

  ctx.drawImage(base, Math.floor(x) - 11, Math.floor(y));

  // Lightweight animated glowing charcoal & kettle sitting in front of top embers
  const ember = Math.floor(tick * 4) % 2 === 0 ? '#f97316' : '#ef4444';
  px(ctx, x + 15, y + 11, 10, 6, ember);
  px(ctx, x + 17, y + 12, 6, 3, '#fde047');
  // Cast-iron tetsubin kettle overlay
  px(ctx, x + 16, y + 6, 8, 7, '#1c1917');
  px(ctx, x + 17, y + 7, 6, 5, '#44403c');
  px(ctx, x + 18, y + 7, 2, 1, '#a8a29e');
}

export function drawPottedBonsai(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const base = getCachedAtlas('bonsai:base', 16, 22, (c) => {
    px(c, 2, 18, 12, 3, 'rgba(15, 10, 8, 0.3)');
    px(c, 3, 13, 10, 6, '#7c2d12');
    px(c, 4, 14, 8, 4, '#9a3412');
    px(c, 7, 9, 2, 5, '#451a03');
    px(c, 2, 3, 12, 7, '#14532d');
    px(c, 3, 4, 10, 5, '#15803d');
    px(c, 4, 4, 6, 2, '#4ade80');
  });

  ctx.drawImage(base, Math.floor(x), Math.floor(y));
}

export function drawWallLantern(ctx: CanvasRenderingContext2D, x: number, y: number, tick: number) {
  const flickerFrame = Math.floor(tick * 5) % 2;
  const atlas = getCachedAtlas(`wallLantern:${flickerFrame}`, 8, 11, (c) => {
    px(c, 0, 0, 8, 11, '#29180e');
    const flicker = flickerFrame === 0 ? '#fde68a' : '#fbbf24';
    px(c, 1, 2, 6, 7, flicker);
    px(c, 1, 5, 6, 1, '#b45309');
  });

  ctx.drawImage(atlas, Math.floor(x), Math.floor(y));
}
