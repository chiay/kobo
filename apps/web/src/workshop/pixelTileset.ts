import { createSafeCanvas, px } from './pixelPalette';

export const TILE_SIZE = 32;

/** Craft alcove footprint in world px: 1.5x the original 80x64 alcoves
 * (3.75x an Artisan wide, 1.5x tall) so the hodo/fuigo/anvil/desk masses
 * read larger than the humans without dwarfing them. */
export const ALCOVE_W = 120;
export const ALCOVE_H = 96;
/** Station footprints (scroll board / review counter / completed shelf):
 * 144px wide = 1.5x their original 96px. */
export const STATION_W = 144;
/** Tea hearth (irori + zabuton) footprint in world px. */
export const TEA_HEARTH_W = 144;
export const TEA_HEARTH_H = 80;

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

/**
 * Atlas authored on the legacy 16px sub-grid, compiled at double texel
 * resolution (32px tiles / 120x96 alcoves at 1.5x prop scale) so stations
 * read larger than the 32x64 artisans. Detail overlays afterwards.
 */
function getScaledAtlas(
  key: string,
  width: number,
  height: number,
  render: (ctx: CanvasRenderingContext2D) => void,
  factor = 2,
): HTMLCanvasElement {
  // Stations (scroll board, counter, shelf, bonsai, lantern, shoji) compile
  // at 3x their authored grid (= 1.5x the original 2x geometry); wall 2x.
  const f = /^(scrollBoard|reviewCounter|completedShelf|bonsai|wallLantern|shoji)/.test(key)
    ? 3
    : factor;
  return getCachedAtlas(key, width * f, height * f, (c) => {
    c.scale(f, f);
    render(c);
  });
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
    ctx.scale(2, 2); // floor tiles authored on the 16px sub-grid, texels doubled
    for (let r = wallRows; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tx = c * 16;
        const ty = r * 16;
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
  const wallBase = getScaledAtlas(
    `wall:${widthPx}x${wallHeightPx}`,
    widthPx / 2,
    wallHeightPx / 2,
    (c) => {
      const w = widthPx / 2;
      const h = wallHeightPx / 2;
      // Upper dark cedar beam
      px(c, 0, 0, w, 5, '#2c1a10');
      px(c, 0, 5, w, 2, '#472c1a');

      // Warm shikkui plaster wall
      px(c, 0, 7, w, h - 19, '#d6c6a8');
      px(c, 0, 7, w, 3, '#bfa988');

      // Vertical cedar support posts every 4 tiles
      for (let x = 0; x < w; x += 64) {
        px(c, x, 5, 5, h - 5, '#3b2416');
        px(c, x + 1, 5, 2, h - 5, '#593722');
      }

      // Wainscoting lower cedar panel + baseboard
      const wainscotY = h - 12;
      px(c, 0, wainscotY, w, 12, '#4a2e1b');
      px(c, 0, wainscotY, w, 2, '#6c4429');
      for (let x = 0; x < w; x += 8) {
        px(c, x, wainscotY + 2, 1, 9, '#382214');
      }
      px(c, 0, h - 2, w, 2, '#29180e');
    },
  );

  ctx.drawImage(wallBase, 0, 0);

  // Shoji lattice windows
  for (const wx of windowXs) {
    drawShojiWindow(ctx, wx, 18, ambiance, tick);
  }

  // Wall decor placed in the gaps between windows (never behind shoji):
  // kamidana shrine in the widest gap, tool rack in the next, noren in the
  // left bay when it fits.
  const gaps: Array<{ x0: number; x1: number }> = [];
  let cursor = 0;
  for (const wx of [...windowXs].sort((a, b) => a - b)) {
    gaps.push({ x0: cursor, x1: wx });
    cursor = wx + 102;
  }
  gaps.push({ x0: cursor, x1: widthPx });
  const usable = gaps
    .slice(1)
    .filter((g) => g.x1 - g.x0 >= 84)
    .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0)); // left bay holds the noren
  if (usable[0]) {
    const kx = Math.floor((usable[0].x0 + usable[0].x1) / 2) - 33;
    px(ctx, kx - 6, 62, 78, 6, '#5c3a22'); // shelf
    px(ctx, kx, 22, 66, 6, '#3b2416'); // gabled roof
    px(ctx, kx + 6, 18, 54, 4, '#54381f');
    px(ctx, kx + 6, 28, 9, 34, '#6e4526');
    px(ctx, kx + 51, 28, 9, 34, '#6e4526');
    px(ctx, kx + 15, 28, 36, 34, '#241a15');
    px(ctx, kx + 27, 34, 12, 22, '#8a6535'); // miniature doors
    px(ctx, kx + 30, 40, 6, 10, '#c73e2e');
    px(ctx, kx + 8, 54, 6, 6, '#f5e6c8'); // offering cups
    px(ctx, kx + 52, 54, 6, 6, '#f5e6c8');
    px(ctx, kx + 17, 38, 3, 12, '#fafaf9'); // shide streamers
    px(ctx, kx + 46, 38, 3, 12, '#fafaf9');
  }
  if (usable[1]) {
    const rx = Math.floor((usable[1].x0 + usable[1].x1) / 2) - 45;
    px(ctx, rx, 26, 90, 6, '#3b2416'); // tool rack rail
    for (let i = 0; i < 3; i++) {
      px(ctx, rx + 8 + i * 21, 32, 3, 30, '#44403c'); // tongs
      px(ctx, rx + 15 + i * 21, 32, 3, 30, '#44403c');
      px(ctx, rx + 8 + i * 21, 32, 10, 6, '#232327');
    }
    px(ctx, rx + 72, 34, 6, 28, '#8a6535'); // hammer
    px(ctx, rx + 66, 30, 18, 9, '#232327');
  }
  const leftBay = gaps[0];
  if (leftBay && leftBay.x1 - leftBay.x0 >= 96) {
    const nx = leftBay.x0 + 30;
    px(ctx, nx, 20, 84, 6, '#3b2416'); // noren rod
    for (let i = 0; i < 3; i++) {
      px(ctx, nx + 3 + i * 28, 26, 25, 44, '#273043');
      px(ctx, nx + 3 + i * 28, 26, 25, 7, '#35466b');
    }
    px(ctx, nx + 36, 40, 12, 12, '#e8e0cc'); // crest
    px(ctx, nx + 39, 43, 6, 6, '#273043');
  }
}

/** Floor props that densify the room: charcoal baskets, crates, blade rack, runner. */
export function drawFloorProps(ctx: CanvasRenderingContext2D, worldW: number, worldH: number) {
  const base = getCachedAtlas(`floorProps:${worldW}x${worldH}`, worldW, worldH, (c) => {
    const basket = (x: number, y: number) => {
      px(c, x, y + 12, 44, 28, '#8a6535');
      px(c, x + 3, y + 18, 38, 4, '#6b4423');
      px(c, x + 3, y + 30, 38, 4, '#6b4423');
      for (let i = 0; i < 6; i++) px(c, x + 5 + i * 7, y + 14, 2, 24, '#6b4423');
      px(c, x + 4, y + 3, 36, 12, '#1c1410'); // charcoal
      px(c, x + 10, y, 9, 7, '#292524');
      px(c, x + 23, y + 1, 8, 6, '#44403c');
    };
    const crate = (x: number, y: number) => {
      px(c, x, y, 46, 36, '#6b4423');
      px(c, x + 3, y + 3, 40, 30, '#9a6b3f');
      px(c, x + 3, y + 15, 40, 4, '#6b4423');
      px(c, x + 20, y + 3, 4, 30, '#6b4423');
    };
    basket(worldW >= 800 ? worldW - 164 : worldW - 152, worldH - 48);
    basket(196, worldH - 48);
    if (worldW >= 800) {
      // Crates only where the room is wide enough to keep them out of aisles.
      crate(worldW - 62, 150);
      crate(worldW - 112, 162);
    }
    // Blade rack against the right wall, below the completed shelf.
    const bx = worldW - 76;
    const by = worldH - 64;
    px(c, bx, by + 52, 68, 8, '#3b2416');
    px(c, bx + 6, by, 6, 54, '#5c3a22');
    px(c, bx + 56, by, 6, 54, '#5c3a22');
    for (let i = 0; i < 3; i++) {
      px(c, bx + 18 + i * 15, by + 8, 4, 40, '#9ca3af'); // blades
      px(c, bx + 16 + i * 15, by + 46, 8, 6, '#232327'); // handles
    }
    // Indigo runner rug down the central aisle
    const rx = Math.floor(worldW / 2) - 90;
    px(c, rx, worldH - 44, 180, 30, '#273043');
    px(c, rx + 5, worldH - 39, 170, 20, '#35466b');
    px(c, rx + 14, worldH - 32, 152, 3, '#c73e2e');
    px(c, rx + 14, worldH - 22, 152, 3, '#c73e2e');
  });
  ctx.drawImage(base, 0, 0);
}

export function drawShojiWindow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ambiance: ResolvedAmbiance,
  tick: number,
) {
  const base = getScaledAtlas(`shoji:${ambiance}`, 34, 24, (c) => {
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

  ctx.drawImage(base, Math.floor(x) - 2, Math.floor(y));

  // Animated rain streaks drawn on top inside window glass columns (avoiding muntin seams)
  if (ambiance === 'rain') {
    const offset = Math.floor(tick * 12) % 6;
    for (let rx = 4; rx < 28; rx += 5) {
      px(ctx, x + rx * 3, y + 9 + ((rx + offset) % 12) * 3, 3, 12, '#cbd5e1');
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
  const atlas = getScaledAtlas(`scrollBoard:${visible}`, 48, 37, (c) => {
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
  // Alcoves compile at 160x128 (authored shapes at 2x + full-resolution
  // detail), then draw at the 1.5x prop footprint (120x96) with
  // nearest-neighbor sampling so edges stay crisp.
  const base = getCachedAtlas(`alcove:${alcove}`, 160, 128, (c) => {
    c.scale(2, 2);
    px(c, 4, 54, 72, 8, 'rgba(15, 10, 8, 0.38)'); // ground shadow

    if (alcove === 'forge') {
      // Fuigo box bellows behind the earthen spark wall, tuyere pipe low.
      px(c, 0, 22, 20, 30, '#6b4423');
      px(c, 2, 24, 16, 26, '#b98d4f');
      px(c, 2, 24, 16, 4, '#d9a066');
      px(c, 0, 36, 20, 2, '#6b4423'); // box seam
      for (let i = 0; i < 4; i++) px(c, 4 + i * 4, 28, 1, 20, '#8a6535'); // cedar grain
      px(c, 2, 20, 16, 3, '#8a6535'); // lid
      px(c, 18, 40, 8, 4, '#44403c'); // tuyere pipe
      px(c, 22, 14, 6, 38, '#a98a68'); // earthen spark wall
      px(c, 22, 14, 6, 4, '#c4a97e');
      px(c, 24, 22, 2, 24, '#8a6f4d');
      // Hodo: low clay trench, two earthen walls, pine-charcoal bed
      px(c, 28, 26, 34, 26, '#8a6f4d');
      px(c, 30, 28, 30, 6, '#b09468');
      px(c, 31, 34, 28, 12, '#1c1410'); // charcoal bed
      for (let i = 0; i < 7; i++) {
        px(c, 32 + i * 4, 35 + (i % 2) * 4, 3, 3, '#292524'); // charcoal chunks
      }
      px(c, 34, 39, 22, 5, '#7c2d12'); // dormant embers
      px(c, 38, 41, 14, 2, '#ea580c');
      px(c, 28, 50, 34, 3, '#6e5638');
      // Glowing billet resting in the trench
      px(c, 36, 37, 18, 2, '#f97316');
      px(c, 40, 37, 10, 1, '#fde047');
      // Rectangular anvil block on a stump (no horn), water sheen
      px(c, 63, 40, 15, 14, '#5c3b24');
      px(c, 65, 42, 11, 12, '#784e30');
      px(c, 67, 44, 2, 8, '#5c3b24'); // stump grain
      px(c, 62, 30, 18, 10, '#232327');
      px(c, 63, 30, 16, 4, '#4b5563');
      px(c, 65, 30, 10, 2, '#9ca3af'); // water sheen
      px(c, 62, 38, 18, 2, '#17171a');
      // Quench trough in front + bamboo scoop
      px(c, 30, 54, 26, 8, '#4a2e1b');
      px(c, 32, 54, 22, 4, '#2f4f6f');
      px(c, 34, 54, 10, 2, '#7fb3d5');
      px(c, 52, 50, 2, 8, '#b98d4f');
      px(c, 50, 48, 6, 4, '#d9a066');
      // Tongs leaning on the trench wall
      px(c, 57, 34, 2, 16, '#44403c');
      px(c, 60, 34, 2, 16, '#44403c');
      px(c, 57, 32, 5, 3, '#232327');
    } else if (alcove === 'scriptorium') {
      // Ledger desk: keyaki top, drawers, account book, soroban, inkstone
      px(c, 4, 24, 72, 30, '#3b2416');
      px(c, 6, 26, 68, 16, '#8b5a34');
      px(c, 6, 26, 68, 4, '#a67247');
      for (let i = 0; i < 6; i++) px(c, 10 + i * 11, 32, 7, 1, '#6e4526'); // grain
      px(c, 6, 42, 68, 9, '#5c3a22');
      px(c, 10, 44, 18, 5, '#4a2e1b'); // drawers
      px(c, 34, 44, 18, 5, '#4a2e1b');
      px(c, 58, 44, 12, 5, '#4a2e1b');
      px(c, 17, 46, 4, 2, '#d97706'); // brass pulls
      px(c, 41, 46, 4, 2, '#d97706');
      px(c, 62, 46, 4, 2, '#d97706');
      px(c, 8, 52, 6, 6, '#3b2416');
      px(c, 66, 52, 6, 6, '#3b2416');
      // Open ledger with ruled columns + brush rest
      px(c, 10, 27, 32, 14, '#f5e6c8');
      px(c, 25, 27, 2, 14, '#d6bfa0');
      for (let i = 0; i < 4; i++) {
        px(c, 13, 30 + i * 3, 10, 1, '#44403c');
        px(c, 29, 30 + i * 3, 10, 1, '#78716c');
      }
      px(c, 38, 38, 3, 3, '#c73e2e'); // hanko seal on page
      // Soroban abacus with beads
      px(c, 46, 27, 20, 13, '#451a03');
      px(c, 48, 29, 16, 9, '#d9a066');
      px(c, 48, 32, 16, 2, '#451a03');
      for (let i = 0; i < 5; i++) {
        px(c, 49 + i * 3, 29 + (i % 2), 2, 2, '#292524');
        px(c, 49 + i * 3, 35 - (i % 2), 2, 2, '#292524');
      }
      // Inkstone, water dropper, vermillion hanko pad, stacked ledgers
      px(c, 68, 28, 8, 6, '#1c1917');
      px(c, 70, 29, 4, 2, '#44403c');
      px(c, 68, 36, 6, 4, '#c73e2e');
      px(c, 8, 14, 18, 5, '#273043'); // bound ledger stack
      px(c, 9, 15, 16, 1, '#e8e0cc');
      px(c, 10, 9, 16, 5, '#6e3422');
      px(c, 11, 10, 14, 1, '#e8e0cc');
    } else if (alcove === 'carpentry') {
      // Fuigo/tool maintenance bench
      px(c, 4, 28, 72, 26, '#3b2416');
      px(c, 6, 30, 68, 14, '#9a6b3f');
      px(c, 6, 30, 68, 4, '#b88554');
      for (let i = 0; i < 6; i++) px(c, 10 + i * 11, 36, 7, 1, '#7a5228');
      px(c, 6, 44, 68, 8, '#634125');
      px(c, 8, 52, 6, 6, '#3b2416');
      px(c, 66, 52, 6, 6, '#3b2416');
      // Fuigo box under repair on the bench, handle toward artisan
      px(c, 8, 10, 34, 19, '#8a6535');
      px(c, 10, 12, 30, 15, '#c49a5e');
      px(c, 10, 12, 30, 4, '#e0b878');
      px(c, 8, 19, 34, 2, '#6b4423');
      for (let i = 0; i < 5; i++) px(c, 13 + i * 6, 13, 1, 13, '#a87f45');
      px(c, 42, 17, 10, 4, '#8a6535'); // push-pull handle
      px(c, 51, 15, 3, 8, '#6b4423');
      px(c, 14, 7, 22, 3, '#6b4423'); // removed lid leaning
      // Cedar planks, hand plane, chisels, shavings
      px(c, 54, 23, 22, 6, '#d9a066');
      px(c, 54, 23, 22, 2, '#f0c38e');
      px(c, 56, 33, 11, 6, '#6b4423'); // plane
      px(c, 58, 31, 7, 2, '#3b2416');
      px(c, 60, 35, 3, 3, '#9ca3af'); // blade
      for (let i = 0; i < 3; i++) {
        px(c, 12 + i * 6, 34, 2, 8, '#8a6535'); // chisel handles
        px(c, 12 + i * 6, 32, 2, 2, '#9ca3af');
      }
      px(c, 34, 38, 6, 3, '#f5e6c8'); // shaving curls
      px(c, 44, 40, 5, 2, '#efe0c0');
      px(c, 68, 40, 6, 3, '#f5e6c8');
    } else {
      // Clay & ash station: slurry pots, aku tray, charcoal basket, sieve
      px(c, 4, 32, 72, 22, '#3b2416');
      px(c, 6, 34, 68, 10, '#7a5a3a');
      px(c, 6, 34, 68, 2, '#9a744a');
      px(c, 6, 44, 68, 8, '#54381f');
      px(c, 8, 52, 6, 6, '#3b2416');
      px(c, 66, 52, 6, 6, '#3b2416');
      // Large slurry pot with paddle
      px(c, 8, 14, 24, 21, '#7c4a2d');
      px(c, 10, 16, 20, 4, '#a8a29e'); // slurry surface
      px(c, 12, 17, 8, 2, '#c9c2b4');
      px(c, 10, 22, 20, 10, '#96603c');
      px(c, 8, 33, 24, 2, '#5c3520');
      px(c, 24, 6, 4, 14, '#8a6535'); // paddle
      px(c, 23, 18, 6, 4, '#6b4423');
      // Smaller clay pots with lids
      px(c, 36, 22, 15, 13, '#8a5a36');
      px(c, 38, 22, 11, 3, '#d6c6a8');
      px(c, 40, 27, 7, 5, '#a67247');
      px(c, 53, 25, 13, 10, '#6e4526');
      px(c, 55, 25, 9, 3, '#b09468');
      // Aku straw-ash tray + bamboo sieve
      px(c, 34, 40, 26, 6, '#b98d4f');
      px(c, 37, 40, 20, 2, '#d6d3d1');
      px(c, 62, 38, 14, 3, '#d9a066');
      for (let i = 0; i < 4; i++) px(c, 64 + i * 3, 38, 1, 3, '#8a6535');
      // Charcoal basket on the floor
      px(c, 64, 46, 14, 10, '#8a6535');
      px(c, 65, 48, 12, 2, '#6b4423');
      px(c, 66, 43, 10, 4, '#1c1410');
      px(c, 68, 41, 4, 3, '#292524');
      px(c, 73, 42, 3, 2, '#44403c');
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    drawAlcoveDetail(c, alcove);
  });

  ctx.drawImage(base, Math.floor(x), Math.floor(y), ALCOVE_W, ALCOVE_H);

  if (!active) return;
  if (alcove === 'forge') {
    const pulse = Math.floor(tick * 6) % 2 === 0 ? '#f97316' : '#fbbf24';
    px(ctx, x + 51, y + 57, 33, 8, pulse); // charcoal bed flares
    px(ctx, x + 57, y + 60, 21, 3, '#fde047');
    const pump = Math.floor(tick * 3) % 2 === 0 ? 0 : -6;
    px(ctx, x + 5 + pump, y + 27, 9, 6, '#6b4423'); // fuigo handle pumps
    if (Math.floor(tick * 6) % 2 === 1) {
      px(ctx, x + 99, y + 36, 3, 3, '#fde047'); // sparks off anvil
      px(ctx, x + 108, y + 41, 3, 3, '#fb923c');
      px(ctx, x + 93, y + 30, 3, 3, '#fde047');
    }
  } else if (alcove === 'alchemy') {
    const ripple = Math.floor(tick * 4) % 2 === 0 ? '#c9c2b4' : '#a8a29e';
    px(ctx, x + 18, y + 26, 24, 3, ripple);
  } else if (alcove === 'carpentry') {
    if (Math.floor(tick * 4) % 2 === 0) px(ctx, x + 60, y + 54, 8, 3, '#f5e6c8');
  } else if (alcove === 'scriptorium') {
    if (Math.floor(tick * 4) % 2 === 0) px(ctx, x + 45, y + 50, 9, 2, '#1c1917');
  }
}

/** Full-resolution detail over the 2x alcove masses (160x128 atlas space). */
function drawAlcoveDetail(c: CanvasRenderingContext2D, alcove: CraftAlcoveId) {
  if (alcove === 'forge') {
    for (let i = 0; i < 26; i++) {
      px(c, 64 + ((i * 13) % 52), 70 + ((i * 7) % 22), 3, 3, i % 3 ? '#3a2c20' : '#57534e');
    }
    for (let i = 0; i < 6; i++) px(c, 8 + i * 6, 56, 2, 40, '#8a6535'); // fuigo grain
    px(c, 126, 62, 30, 3, '#6b7280'); // anvil face edge
    px(c, 64, 110, 40, 3, '#a8c8e0'); // quench water glint
    for (let i = 0; i < 5; i++) px(c, 58 + i * 3, 34 + i * 10, 2, 6, '#c4a97e'); // wall cracks
  } else if (alcove === 'scriptorium') {
    for (let i = 0; i < 8; i++) px(c, 16 + i * 17, 66, 10, 2, '#6e4526');
    for (let i = 0; i < 5; i++) px(c, 26 + i * 4, 58 + i * 5, 18, 2, '#78716c'); // ledger rules
    for (let i = 0; i < 6; i++) px(c, 96 + i * 6, 58, 3, 3, '#292524'); // soroban beads
  } else if (alcove === 'carpentry') {
    for (let i = 0; i < 8; i++) px(c, 16 + i * 17, 74, 10, 2, '#7a5228');
    for (let i = 0; i < 6; i++) px(c, 24 + i * 12, 28, 2, 26, '#a87f45'); // fuigo planks
    for (let i = 0; i < 7; i++) px(c, 60 + i * 13, 84 + (i % 2) * 6, 7, 3, '#f5e6c8');
  } else {
    for (let i = 0; i < 8; i++) px(c, 16 + i * 17, 82, 10, 2, '#54381f');
    for (let i = 0; i < 10; i++) px(c, 22 + ((i * 11) % 36), 44 + ((i * 5) % 30), 3, 3, '#5c3520');
    for (let i = 0; i < 6; i++) px(c, 74 + i * 8, 82, 4, 2, '#e7e5e4'); // aku ash flecks
  }
}

export function drawReviewCounter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  lanternLit: boolean,
  tick: number,
) {
  const base = getScaledAtlas('reviewCounter:base', 48, 34, (c) => {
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
  px(ctx, x + 99, y + 9, 24, 27, glow);
  px(ctx, x + 99, y + 18, 24, 3, rim);
  px(ctx, x + 99, y + 27, 24, 3, rim);
  px(ctx, x + 108, y + 21, 6, 6, '#c73e2e'); // chochin crest
}

export function drawCompletedShelf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  stackedArtifactCount: number,
) {
  const visible = Math.min(12, Math.max(0, stackedArtifactCount));
  const atlas = getScaledAtlas(`completedShelf:${visible}`, 48, 41, (c) => {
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
  // Irori sunken hearth in the tatami: wooden frame, pale ash bed, charcoal
  // embers, jizaikagi hanging hook with a tetsubin kettle, zabuton cushions
  // on three sides sized for seated artisans. 144x80 footprint.
  const base = getCachedAtlas('teaHearth:irori', TEA_HEARTH_W, TEA_HEARTH_H, (c) => {
    const cushion = (cx: number, cy: number, w: number, h: number, main: string, dark: string) => {
      px(c, cx, cy, w, h, dark);
      px(c, cx + 2, cy + 2, w - 4, h - 4, main);
      px(c, cx + 2, cy + 2, w - 4, 3, 'rgba(255,255,255,0.18)'); // fabric sheen
      // Stitched border + center tuft
      for (let i = 4; i < w - 4; i += 5) {
        px(c, cx + i, cy + 4, 2, 1, dark);
        px(c, cx + i, cy + h - 5, 2, 1, dark);
      }
      px(c, cx + Math.floor(w / 2) - 2, cy + Math.floor(h / 2) - 2, 4, 4, dark);
      px(c, cx + Math.floor(w / 2) - 1, cy + Math.floor(h / 2) - 1, 2, 2, '#e8e0cc');
    };
    // Zabuton: indigo (left/front-left) and muted plum (right/front-right)
    cushion(2, 20, 32, 40, '#35466b', '#273043');
    cushion(110, 20, 32, 40, '#6e3a4d', '#4d2736');
    cushion(28, 60, 34, 18, '#35466b', '#273043');
    cushion(82, 60, 34, 18, '#6e3a4d', '#4d2736');

    // Irori wooden frame (keyaki) set into the tatami
    px(c, 38, 14, 68, 50, '#3b2416');
    px(c, 40, 16, 64, 46, '#6b4423');
    px(c, 40, 16, 64, 4, '#8a6535');
    for (let i = 0; i < 5; i++) px(c, 46 + i * 13, 17, 7, 1, '#54381f'); // frame grain
    // Pale ash bed with speckle
    px(c, 45, 21, 54, 36, '#b8ab94');
    px(c, 45, 21, 54, 4, '#cbbfa6');
    for (let i = 0; i < 22; i++) {
      px(c, 48 + ((i * 17) % 48), 24 + ((i * 11) % 30), 2, 2, i % 3 ? '#9a8c74' : '#d6cbb4');
    }
    // Charcoal pit: dark bed, chunks, crossed logs
    px(c, 56, 29, 32, 20, '#241a15');
    for (let i = 0; i < 8; i++) {
      px(c, 58 + ((i * 9) % 26), 31 + ((i * 7) % 14), 5, 4, i % 2 ? '#292524' : '#44403c');
    }
    px(c, 58, 42, 28, 4, '#54381f'); // log
    px(c, 62, 31, 4, 16, '#6b4423'); // crossed log
    px(c, 62, 31, 4, 3, '#d9a066'); // cut end
    // Tea tray with yunomi cups on the tatami corner
    px(c, 112, 64, 26, 12, '#4a2e1b');
    px(c, 114, 66, 22, 8, '#6e4526');
    px(c, 117, 67, 6, 5, '#e8e0cc');
    px(c, 127, 67, 6, 5, '#a8c8e0');
    px(c, 119, 68, 2, 2, '#7a8b4f'); // tea surface
    px(c, 129, 68, 2, 2, '#7a8b4f');
  });

  ctx.drawImage(base, Math.floor(x), Math.floor(y));

  // Animated embers under the kettle
  const ember = Math.floor(tick * 4) % 2 === 0 ? '#f97316' : '#ef4444';
  px(ctx, x + 62, y + 40, 20, 7, ember);
  px(ctx, x + 67, y + 42, 10, 3, '#fde047');

  // Jizaikagi: bamboo pole + hook chain suspending the tetsubin kettle.
  // The pole rises above the hearth footprint toward the ceiling.
  px(ctx, x + 70, y - 34, 4, 52, '#8a6535');
  px(ctx, x + 70, y - 34, 4, 6, '#6b4423');
  px(ctx, x + 68, y - 16, 8, 3, '#6b4423'); // bamboo node
  px(ctx, x + 71, y + 2, 2, 10, '#44403c'); // hook chain
  px(ctx, x + 67, y + 10, 10, 3, '#292524'); // kettle bail handle
  // Cast-iron tetsubin body, spout, lid knob, hobnail texture
  px(ctx, x + 58, y + 14, 28, 20, '#1c1917');
  px(ctx, x + 60, y + 16, 24, 16, '#33302c');
  px(ctx, x + 62, y + 17, 8, 3, '#57534e'); // iron sheen
  px(ctx, x + 84, y + 20, 7, 4, '#1c1917'); // spout
  px(ctx, x + 88, y + 18, 4, 3, '#33302c');
  px(ctx, x + 69, y + 11, 6, 4, '#292524'); // lid
  px(ctx, x + 71, y + 9, 2, 3, '#d97706'); // knob
  for (let i = 0; i < 6; i++) px(ctx, x + 63 + i * 4, y + 26, 2, 2, '#17171a'); // arare bumps
}

export function drawPottedBonsai(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const base = getScaledAtlas('bonsai:base', 16, 22, (c) => {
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
  const atlas = getScaledAtlas(`wallLantern:${flickerFrame}`, 8, 11, (c) => {
    const flicker = flickerFrame === 0 ? '#fde68a' : '#fbbf24';
    px(c, 3, 0, 2, 1, '#29180e'); // hanging cord
    px(c, 2, 1, 4, 1, '#c73e2e'); // vermillion cap
    px(c, 1, 2, 6, 7, flicker); // chochin paper body
    px(c, 1, 4, 6, 1, '#d97706'); // bamboo ribs
    px(c, 1, 6, 6, 1, '#d97706');
    px(c, 3, 5, 2, 1, '#c73e2e'); // crest mark
    px(c, 2, 9, 4, 1, '#c73e2e');
    px(c, 3, 10, 2, 1, '#29180e');
  });

  ctx.drawImage(atlas, Math.floor(x), Math.floor(y));
}
