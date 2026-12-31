import { resolveSpriteConfig } from '@kobo/shared';
import type { ProjectedArtisan, WorkshopSceneProjection } from './sceneProjection';
import { stageHitTargetKey, type StageHitTarget, type StageTransform } from './hitTest';
import {
  archetypeToAlcove,
  buildLifecycleErrandWaypoints,
  findGridPath,
  type GridCoord,
  type WorkshopRoomMode,
} from './choreography';
import {
  compileArtisanSpriteSheet,
  FRAMES_PER_ROW,
  selectAnimRowForState,
  SPRITE_H,
  SPRITE_W,
} from './pixelSprites';
import {
  compileRoomFloorCanvas,
  drawBackWallStrip,
  drawCompletedShelf,
  drawCraftAlcove,
  drawFloorProps,
  drawPottedBonsai,
  drawReviewCounter,
  drawScrollBoard,
  drawTeaHearth,
  drawWallLantern,
  TILE_SIZE,
  type AtelierAmbiance,
  type CraftAlcoveId,
  type ResolvedAmbiance,
} from './pixelTileset';

export interface RoomLayout {
  cols: number;
  rows: number;
  wallRows: number;
  scrollBoard: { x: number; y: number };
  alcoves: Record<CraftAlcoveId, { x: number; y: number }>;
  reviewCounter: { x: number; y: number };
  completedShelf: { x: number; y: number };
  teaHearth: { x: number; y: number };
  tatamiRect: { colStart: number; colEnd: number; rowStart: number; rowEnd: number };
  windowXs: number[];
}

// Prop masses at 1.5x scale (120x96 alcoves, 144px stations vs 32x64
// artisans) with clear aisles between furniture rows/columns so artisans
// walk around desks and benches. Positions must match the furniture
// footprints in choreography.ts (asserted in tests).
export const STAGE_LAYOUT: RoomLayout = {
  cols: 21,
  rows: 14,
  wallRows: 3,
  scrollBoard: { x: 16, y: 100 },
  alcoves: {
    forge: { x: 192, y: 104 },
    scriptorium: { x: 336, y: 104 },
    carpentry: { x: 192, y: 248 },
    alchemy: { x: 336, y: 248 },
  },
  reviewCounter: { x: 496, y: 100 },
  completedShelf: { x: 496, y: 256 },
  teaHearth: { x: 20, y: 276 },
  tatamiRect: { colStart: 0, colEnd: 5, rowStart: 8, rowEnd: 12 },
  windowXs: [150, 352, 554],
};

export const ATELIER_LAYOUT: RoomLayout = {
  cols: 27,
  rows: 16,
  wallRows: 4,
  scrollBoard: { x: 48, y: 136 },
  alcoves: {
    forge: { x: 240, y: 140 },
    scriptorium: { x: 400, y: 140 },
    carpentry: { x: 240, y: 288 },
    alchemy: { x: 400, y: 288 },
  },
  reviewCounter: { x: 592, y: 136 },
  completedShelf: { x: 592, y: 288 },
  teaHearth: { x: 64, y: 360 },
  tatamiRect: { colStart: 1, colEnd: 6, rowStart: 11, rowEnd: 15 },
  windowXs: [96, 312, 528, 744],
};

export interface ActorRuntime {
  x: number;
  y: number;
  facing: 'down' | 'up' | 'left' | 'right';
  waypointKey: string;
  waypointIdx: number;
  /** Aisle route (adjacent tiles) from the actor's actual position. */
  route: GridCoord[];
}

export interface CanvasHitBoxes {
  /** Populated every frame; each target's `z` is its drawable footY (see hitTest.ts). */
  targets: StageHitTarget[];
  transform: StageTransform;
}

/** Minimal Artisan shape needed to place workbench desk hit targets. */
export interface DeskArtisanLike {
  activeTaskId: string | null;
  station: string;
  alcove: CraftAlcoveId;
}

/**
 * One workbench desk task target per craft alcove (M13): the desk shows a
 * single unrolled scroll, so overlapping per-Artisan targets would make the
 * opened Task depend on array order rather than anything visible. The first
 * busy Artisan in each alcove (projection order) provides the desk Task;
 * other Artisans' Tasks stay reachable via their sprites / the Scroll Board.
 */
export function buildWorkbenchDeskHitTargets(
  artisans: readonly DeskArtisanLike[],
  layout: RoomLayout,
): StageHitTarget[] {
  const seenAlcoves = new Set<CraftAlcoveId>();
  const targets: StageHitTarget[] = [];
  for (const art of artisans) {
    if (!art.activeTaskId || art.station !== 'workbenches') continue;
    if (seenAlcoves.has(art.alcove)) continue;
    seenAlcoves.add(art.alcove);
    const pos = layout.alcoves[art.alcove];
    targets.push({
      kind: 'task',
      taskId: art.activeTaskId,
      station: 'workbenches',
      x: pos.x + 18,
      y: pos.y + 30,
      w: 72,
      h: 30,
      // Slightly above the alcove furniture (footY pos.y + 84).
      z: pos.y + 84.5,
    });
  }
  return targets;
}

export interface FrameRenderParams {
  projection: WorkshopSceneProjection;
  mode: WorkshopRoomMode;
  zoom: number;
  pan: { x: number; y: number };
  ambiance: AtelierAmbiance;
  followArtisanId: string | null;
  selectedArtisanId: string | null;
  playbackSpeed: number;
  paused: boolean;
  manualFrame: number | null;
}

export interface SteppedActorDrawable {
  footY: number;
  art: ProjectedArtisan;
  x: number;
  y: number;
  moving: boolean;
  facing: 'down' | 'up' | 'left' | 'right';
}

function resolveAmbiance(ambiance: AtelierAmbiance): ResolvedAmbiance {
  if (ambiance !== 'auto') return ambiance;
  const hour = new Date().getHours();
  if (hour >= 6 && hour < 15) return 'morning';
  if (hour >= 15 && hour < 19) return 'dusk';
  return 'night';
}

function getTargetPixelPos(
  art: ProjectedArtisan,
  layout: RoomLayout,
  index: number,
): { x: number; y: number } {
  if (art.errandPhase === 'pluck_scroll') {
    return {
      x: layout.scrollBoard.x + 44 + (index % 2) * 28,
      y: layout.scrollBoard.y + 92,
    };
  }
  if (art.station === 'workbenches') {
    const alcoveKey: CraftAlcoveId =
      art.craftAlcove ?? archetypeToAlcove(art.spriteConfig.archetype);
    const a = layout.alcoves[alcoveKey];
    return { x: a.x + 44 + (index % 2) * 24, y: a.y + 72 };
  }
  if (art.station === 'review_counter') {
    return {
      x: layout.reviewCounter.x + 28 + (index % 2) * 48,
      y: layout.reviewCounter.y + 80,
    };
  }
  if (art.station === 'completed_shelf') {
    return {
      x: layout.completedShelf.x - 44,
      y: layout.completedShelf.y + 76,
    };
  }
  // Idle / resting at Tea Hearth (囲炉裏)
  const slot = index % 4;
  // Seated on the zabuton cushions around the irori.
  const offsets = [
    { dx: 6, dy: 2 },
    { dx: 106, dy: 2 },
    { dx: 26, dy: 64 },
    { dx: 70, dy: 64 },
  ];
  return {
    x: layout.teaHearth.x + offsets[slot].dx,
    y: layout.teaHearth.y + offsets[slot].dy,
  };
}

function drawSpeechAndEmoteBubble(
  ctx: CanvasRenderingContext2D,
  cx: number,
  topY: number,
  art: ProjectedArtisan,
) {
  const emote =
    art.emoteIcon ??
    (art.animationState === 'waiting_review'
      ? '?'
      : art.animationState === 'celebrating'
        ? '★'
        : art.animationState === 'failed_flustered'
          ? '!'
          : null);

  if (art.speechBubble) {
    const text =
      art.speechBubble.length > 18 ? `${art.speechBubble.slice(0, 17)}…` : art.speechBubble;
    ctx.font = 'bold 11px monospace';
    const w = Math.min(180, Math.max(48, text.length * 7 + 14));
    const bx = Math.round(cx - w / 2);
    const by = Math.round(topY - 26);
    ctx.fillStyle = '#29180e';
    ctx.fillRect(bx - 2, by - 2, w + 4, 22);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(bx, by, w, 18);
    // Tail
    ctx.fillStyle = '#29180e';
    ctx.fillRect(Math.round(cx) - 2, by + 18, 5, 4);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(Math.round(cx), by + 18, 2, 2);
    ctx.fillStyle = '#1c1917';
    ctx.fillText(text, bx + 7, by + 13);
    return;
  }

  if (emote) {
    const bx = Math.round(cx - 11);
    const by = Math.round(topY - 24);
    ctx.fillStyle = '#29180e';
    ctx.fillRect(bx - 2, by - 2, 26, 22);
    ctx.fillStyle =
      art.animationState === 'failed_flustered'
        ? '#fecaca'
        : art.animationState === 'waiting_review'
          ? '#fde68a'
          : '#fef3c7';
    ctx.fillRect(bx, by, 22, 18);
    ctx.fillStyle = art.animationState === 'failed_flustered' ? '#991b1b' : '#1c1917';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(emote, bx + 6, by + 14);
  }
}

export function stepWorkshopActors(
  artisans: ProjectedArtisan[],
  actors: Map<string, ActorRuntime>,
  layout: RoomLayout,
  mode: WorkshopRoomMode,
  dt: number,
  playbackSpeed: number,
  paused: boolean,
): SteppedActorDrawable[] {
  const activeIds = new Set<string>();
  const artisanDrawables: SteppedActorDrawable[] = [];

  artisans.forEach((art, idx) => {
    activeIds.add(art.id);
    const finalTarget = getTargetPixelPos(art, layout, idx);
    const wpList =
      mode === 'atelier'
        ? buildLifecycleErrandWaypoints(art.zone ?? art.station, art.craftAlcove ?? null, 'atelier')
        : (art.waypoints ?? []);
    // Include the stance target so a slot/index shift (e.g. tea cushion)
    // re-routes through aisles instead of walking straight across furniture.
    const waypointKey = `${mode}:${art.station}:${art.errandPhase ?? ''}:${art.craftAlcove ?? ''}:${finalTarget.x},${finalTarget.y}`;

    let runtime = actors.get(art.id);
    if (!runtime) {
      runtime = {
        x: finalTarget.x,
        y: finalTarget.y,
        facing: 'down',
        waypointKey,
        waypointIdx: 0,
        route: [],
      };
      actors.set(art.id, runtime);
    } else if (runtime.waypointKey !== waypointKey) {
      runtime.waypointKey = waypointKey;
      // Route from the actor's ACTUAL tile through the errand waypoints to
      // the stance tile, BFS over aisle tiles only. Previously the actor
      // walked an L-shaped straight line to the first errand waypoint from
      // wherever it stood, crossing desks and benches.
      const tileOf = (x: number, y: number): GridCoord => ({
        col: Math.max(0, Math.min(layout.cols - 1, Math.floor(x / TILE_SIZE))),
        row: Math.max(0, Math.min(layout.rows - 1, Math.floor(y / TILE_SIZE))),
      });
      const legs: GridCoord[] = [];
      let cursor = tileOf(runtime.x, runtime.y);
      // Errand waypoints only while actually walking an errand; stationary
      // phases (crafting/resting/waiting) route straight to the stance so a
      // phase change does not send the artisan back to the Scroll Board.
      const errandStops = (art.errandPhase ?? '').startsWith('carry_')
        ? wpList.map((wp) => ({ col: wp.col, row: wp.row }))
        : [];
      const stops: GridCoord[] = [...errandStops, tileOf(finalTarget.x, finalTarget.y)];
      for (const stop of stops) {
        const leg = findGridPath(cursor, stop, mode);
        const reached =
          leg.length > 0 &&
          leg[leg.length - 1].col === stop.col &&
          leg[leg.length - 1].row === stop.row;
        if (!reached) break; // no aisle route: stay put, never cross furniture
        // leg[0] is the cursor tile; append the rest (adjacent steps).
        for (const step of leg.slice(1)) legs.push({ col: step.col, row: step.row });
        cursor = stop;
      }
      runtime.route = legs;
      runtime.waypointIdx = 0;
    }

    const activeWp =
      runtime.waypointIdx < runtime.route.length ? runtime.route[runtime.waypointIdx] : null;
    const stepTarget = activeWp
      ? {
          x: activeWp.col * TILE_SIZE,
          y: activeWp.row * TILE_SIZE,
        }
      : finalTarget;

    const stepPx = paused ? 0 : 108 * dt * playbackSpeed;
    const dx = stepTarget.x - runtime.x;
    const dy = stepTarget.y - runtime.y;
    let moving = false;

    if (Math.abs(dx) > 2.4) {
      moving = true;
      runtime.facing = dx > 0 ? 'right' : 'left';
      runtime.x += Math.sign(dx) * Math.min(Math.abs(dx), stepPx);
    } else if (Math.abs(dy) > 2.4) {
      moving = true;
      runtime.facing = dy > 0 ? 'down' : 'up';
      runtime.y += Math.sign(dy) * Math.min(Math.abs(dy), stepPx);
    } else {
      runtime.x = stepTarget.x;
      runtime.y = stepTarget.y;
      if (activeWp) {
        runtime.waypointIdx++;
        moving = true;
      } else if (art.animationState === 'crafting' || art.animationState === 'waiting_review') {
        runtime.facing = 'up';
      }
    }

    artisanDrawables.push({
      footY: runtime.y + SPRITE_H,
      art,
      x: runtime.x,
      y: runtime.y,
      moving,
      facing: runtime.facing,
    });
  });

  for (const id of actors.keys()) {
    if (!activeIds.has(id)) actors.delete(id);
  }

  return artisanDrawables;
}

export function renderWorkshopCanvasFrame(args: {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
  viewport: HTMLDivElement;
  params: FrameRenderParams;
  actors: Map<string, ActorRuntime>;
  hitBoxes: CanvasHitBoxes;
  hoveredTarget?: StageHitTarget | null;
  simTime: number;
  dt: number;
}) {
  const { ctx, canvas, viewport, params: p, actors, hitBoxes, hoveredTarget, simTime, dt } = args;
  const layout = p.mode === 'atelier' ? ATELIER_LAYOUT : STAGE_LAYOUT;
  const worldW = layout.cols * TILE_SIZE;
  const worldH = layout.rows * TILE_SIZE;

  // Minimum drawing size keeps the room legible on narrow viewports; the
  // canvas CSS box may be smaller, squeezing the image. The transform
  // carries cssW/cssH so hit-testing scales by the same squeeze (M14).
  const cssW = Math.max(viewport.clientWidth || 320, 260);
  const cssH = Math.max(viewport.clientHeight || (p.mode === 'atelier' ? 460 : 240), 180);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.imageSmoothingEnabled = false;

  // Dark wood vignette surround
  ctx.fillStyle = '#171310';
  ctx.fillRect(0, 0, cssW, cssH);

  const baseScale = Math.min(cssW / worldW, cssH / worldH);
  // Exact-fit scale: integer snapping shrank the doubled-texel room back to
  // its old display size. Nearest-neighbor sampling keeps texels crisp; on
  // DPR>=2 displays the backing store still lands on whole device pixels at
  // common fit scales.
  const scale = Math.max(0.25, baseScale * p.zoom);

  const artisanDrawables = stepWorkshopActors(
    p.projection.artisans,
    actors,
    layout,
    p.mode,
    dt,
    p.playbackSpeed,
    p.paused,
  );

  // Compute camera pan (with optional Follow Artisan lock)
  let camPanX = p.pan.x;
  let camPanY = p.pan.y;
  if (p.followArtisanId) {
    const followed = actors.get(p.followArtisanId);
    if (followed) {
      camPanX = worldW / 2 - (followed.x + SPRITE_W / 2);
      camPanY = worldH / 2 - (followed.y + SPRITE_H / 2);
    }
  }

  const offsetX = Math.round((cssW - worldW * scale) / 2 + camPanX * scale);
  const offsetY = Math.round((cssH - worldH * scale) / 2 + camPanY * scale);

  hitBoxes.transform = { scale, offsetX, offsetY, cssW, cssH };

  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  const resolvedAmbiance = resolveAmbiance(p.ambiance);
  const wallHeightPx = layout.wallRows * TILE_SIZE;

  // 1. Cached offscreen floor atlas (cedar planks + Tea Hearth tatami mat zone)
  const floorAtlas = compileRoomFloorCanvas(
    layout.cols,
    layout.rows,
    layout.wallRows,
    layout.tatamiRect,
  );
  ctx.drawImage(floorAtlas, 0, 0);

  // 2. Back timber & shikkui plaster wall + shoji windows + wall lanterns
  drawBackWallStrip(ctx, worldW, wallHeightPx, resolvedAmbiance, simTime, layout.windowXs);
  drawWallLantern(ctx, 16, 28, simTime);
  drawWallLantern(ctx, worldW - 40, 28, simTime);

  drawFloorProps(ctx, worldW, worldH);

  // 3. Tea Hearth (sunken in floor, always below walking feet)
  drawTeaHearth(ctx, layout.teaHearth.x, layout.teaHearth.y, simTime);

  // 4. Y-depth-sorted draw list (stations + bonsai decor + 32x64 Artisans)
  type YDrawable = { footY: number; draw: () => void };
  const drawables: YDrawable[] = [];

  const pinnedScrolls = p.projection.pinnedScrollCount ?? p.projection.stations.scroll_board.count;
  const stackedArtifacts =
    p.projection.stackedArtifactCount ?? p.projection.stations.completed_shelf.count;

  drawables.push({
    footY: layout.scrollBoard.y + 100,
    draw: () => drawScrollBoard(ctx, layout.scrollBoard.x, layout.scrollBoard.y, pinnedScrolls),
  });

  const activeAlcoves = new Set<CraftAlcoveId>();
  for (const art of p.projection.artisans) {
    if (art.animationState === 'crafting') {
      activeAlcoves.add(art.craftAlcove ?? archetypeToAlcove(art.spriteConfig.archetype));
    }
  }

  (['forge', 'scriptorium', 'carpentry', 'alchemy'] as const).forEach((alcove) => {
    const pos = layout.alcoves[alcove];
    drawables.push({
      footY: pos.y + 84,
      draw: () => drawCraftAlcove(ctx, pos.x, pos.y, alcove, activeAlcoves.has(alcove), simTime),
    });
  });

  drawables.push({
    footY: layout.reviewCounter.y + 88,
    draw: () =>
      drawReviewCounter(
        ctx,
        layout.reviewCounter.x,
        layout.reviewCounter.y,
        p.projection.reviewLanternLit,
        simTime,
      ),
  });

  drawables.push({
    footY: layout.completedShelf.y + 108,
    draw: () =>
      drawCompletedShelf(ctx, layout.completedShelf.x, layout.completedShelf.y, stackedArtifacts),
  });

  if (p.mode === 'atelier') {
    drawables.push({
      footY: wallHeightPx + 36,
      draw: () => {
        drawPottedBonsai(ctx, 188, wallHeightPx - 12);
        drawPottedBonsai(ctx, worldW - 108, wallHeightPx - 12);
      },
    });
  }

  // Populate hit targets with `z` = the footY each drawable is depth-sorted
  // by above, so hit priority matches visual stacking (M13). Scrolls and the
  // lantern sit slightly above their furniture; Artisan sprites (appended
  // below) carry their own footY, so one behind a station loses to it and
  // one in front wins.
  const hitTargets: StageHitTarget[] = [
    {
      kind: 'station',
      station: 'scroll_board',
      x: layout.scrollBoard.x,
      y: layout.scrollBoard.y,
      w: 144,
      h: 111,
      z: layout.scrollBoard.y + 100,
    },
    ...(['forge', 'scriptorium', 'carpentry', 'alchemy'] as const).map((a): StageHitTarget => ({
      kind: 'station',
      station: 'workbenches',
      x: layout.alcoves[a].x,
      y: layout.alcoves[a].y,
      w: 120,
      h: 96,
      z: layout.alcoves[a].y + 84,
    })),
    {
      kind: 'station',
      station: 'review_counter',
      x: layout.reviewCounter.x,
      y: layout.reviewCounter.y,
      w: 144,
      h: 102,
      z: layout.reviewCounter.y + 88,
    },
    {
      kind: 'station',
      station: 'completed_shelf',
      x: layout.completedShelf.x,
      y: layout.completedShelf.y,
      w: 144,
      h: 123,
      z: layout.completedShelf.y + 108,
    },
  ];

  // Pinned task scrolls on the Scroll Board (positions mirror pixelTileset).
  p.projection.stations.scroll_board.taskIds.slice(0, 12).forEach((taskId, i) => {
    hitTargets.push({
      kind: 'task',
      taskId,
      station: 'scroll_board',
      x: layout.scrollBoard.x + 21 + (i % 6) * 18,
      y: layout.scrollBoard.y + 24 + Math.floor(i / 6) * 27,
      w: 15,
      h: 21,
      z: layout.scrollBoard.y + 100.5,
    });
  });

  // Workbench desk scroll: one target per alcove (see
  // buildWorkbenchDeskHitTargets).
  hitTargets.push(
    ...buildWorkbenchDeskHitTargets(
      p.projection.artisans.map((art) => ({
        activeTaskId: art.activeTaskId,
        station: art.station,
        alcove: art.craftAlcove ?? archetypeToAlcove(art.spriteConfig.archetype),
      })),
      layout,
    ),
  );

  // Review Counter chochin lantern opens the Review Queue.
  hitTargets.push({
    kind: 'review_counter',
    x: layout.reviewCounter.x + 93,
    y: layout.reviewCounter.y + 4,
    w: 36,
    h: 42,
    z: layout.reviewCounter.y + 88.5,
  });

  const frameIndex =
    p.manualFrame !== null
      ? ((p.manualFrame % FRAMES_PER_ROW) + FRAMES_PER_ROW) % FRAMES_PER_ROW
      : Math.floor(simTime * 5) % FRAMES_PER_ROW;

  for (const item of artisanDrawables) {
    const resolved = resolveSpriteConfig(item.art.spriteConfig, item.art.handle);
    const sheet = compileArtisanSpriteSheet(resolved);
    const rowName = selectAnimRowForState(
      item.art.spriteConfig.archetype,
      item.art.animationState,
      item.art.errandPhase,
      item.moving,
      item.facing,
    );
    const rowIdx = sheet.rowIndex[rowName];

    hitTargets.push({
      kind: 'artisan',
      artisanId: item.art.id,
      handle: item.art.handle,
      activeTaskId: item.art.activeTaskId,
      x: item.x,
      y: item.y,
      w: SPRITE_W,
      h: SPRITE_H,
      z: item.footY,
    });

    drawables.push({
      footY: item.footY,
      draw: () => {
        ctx.save();
        if (item.art.animationState === 'offline') {
          ctx.globalAlpha = 0.4;
        }
        if (p.selectedArtisanId === item.art.id) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 1;
          ctx.strokeRect(Math.round(item.x) + 2, Math.round(item.y) + 54, 28, 9);
        }
        ctx.drawImage(
          sheet.canvas,
          frameIndex * SPRITE_W,
          rowIdx * SPRITE_H,
          SPRITE_W,
          SPRITE_H,
          Math.round(item.x),
          Math.round(item.y),
          SPRITE_W,
          SPRITE_H,
        );
        if ((item.art.maxConcurrentTasks ?? 1) > 1 && (item.art.activeTaskCount ?? 0) > 0) {
          const label = `${item.art.activeTaskCount}/${item.art.maxConcurrentTasks}`;
          ctx.font = 'bold 12px monospace';
          const w = ctx.measureText(label).width + 8;
          const bx = Math.round(item.x + SPRITE_W / 2 - w / 2);
          const by = Math.round(item.y) - 17;
          ctx.fillStyle = 'rgba(12,10,9,0.85)';
          ctx.fillRect(bx, by, w, 15);
          ctx.fillStyle =
            (item.art.activeTaskCount ?? 0) >= (item.art.maxConcurrentTasks ?? 1)
              ? '#fbbf24'
              : '#6ee7b7';
          ctx.textAlign = 'center';
          ctx.fillText(label, Math.round(item.x + SPRITE_W / 2), by + 12);
        }
        ctx.restore();
      },
    });
  }

  hitBoxes.targets = hitTargets;

  drawables.sort((a, b) => a.footY - b.footY);
  for (const d of drawables) d.draw();

  // 5. Craft & Hearth particles (embers, sparks, wood shavings, alchemy vapor, tea steam)
  for (const alcove of activeAlcoves) {
    const pos = layout.alcoves[alcove];
    for (let i = 0; i < 4; i++) {
      const phase = (simTime * 2.2 + i * 0.25) % 1;
      const pxX = pos.x + 30 + ((i * 17 + Math.floor(simTime * 4)) % 54);
      const pxY = pos.y + 36 - phase * 33;
      ctx.fillStyle =
        alcove === 'forge'
          ? '#fbbf24'
          : alcove === 'alchemy'
            ? '#38bdf8'
            : alcove === 'carpentry'
              ? '#fde68a'
              : '#e7e5e4';
      ctx.fillRect(Math.round(pxX), Math.round(pxY), 4, 4);
    }
  }

  for (let i = 0; i < 3; i++) {
    const phase = (simTime * 0.9 + i * 0.33) % 1;
    ctx.fillStyle = `rgba(245, 245, 244, ${(1 - phase) * 0.45})`;
    ctx.fillRect(
      Math.round(layout.teaHearth.x + 72 + Math.sin(simTime * 3 + i) * 5),
      Math.round(layout.teaHearth.y + 4 - phase * 26),
      3,
      3,
    );
  }

  // 6. Warm 2D lantern glow & shoji window ambiance light shafts
  if (p.projection.reviewLanternLit) {
    const pulseR = 76 + Math.sin(simTime * 5) * 10;
    const grad = ctx.createRadialGradient(
      layout.reviewCounter.x + 111,
      layout.reviewCounter.y + 24,
      6,
      layout.reviewCounter.x + 111,
      layout.reviewCounter.y + 24,
      pulseR,
    );
    grad.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
    grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(layout.reviewCounter.x + 30, layout.reviewCounter.y - 56, 164, 164);
  }

  if (resolvedAmbiance === 'night') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.28)';
    ctx.fillRect(0, 0, worldW, worldH);
  } else if (resolvedAmbiance === 'dusk') {
    ctx.fillStyle = 'rgba(194, 65, 12, 0.14)';
    ctx.fillRect(0, 0, worldW, worldH);
  } else if (resolvedAmbiance === 'rain') {
    ctx.fillStyle = 'rgba(30, 58, 138, 0.18)';
    ctx.fillRect(0, 0, worldW, worldH);
  }

  if (resolvedAmbiance === 'morning' || resolvedAmbiance === 'dusk') {
    ctx.fillStyle =
      resolvedAmbiance === 'morning' ? 'rgba(254, 243, 199, 0.12)' : 'rgba(251, 146, 60, 0.14)';
    for (const wx of layout.windowXs) {
      ctx.beginPath();
      ctx.moveTo(wx + 4, 60);
      ctx.lineTo(wx + 60, 60);
      ctx.lineTo(wx + 92, wallHeightPx + 84);
      ctx.lineTo(wx + 24, wallHeightPx + 84);
      ctx.closePath();
      ctx.fill();
    }
  }

  // 7. Overhead pixel speech & emote bubbles (always crisp above lighting)
  for (const item of artisanDrawables) {
    drawSpeechAndEmoteBubble(ctx, item.x + SPRITE_W / 2, item.y, item.art);
  }

  // 8. Hover affordance: 1px warm amber border around the hit target under
  // the pointer (re-resolved against this frame's targets so it tracks
  // moving sprites).
  if (hoveredTarget) {
    const key = stageHitTargetKey(hoveredTarget);
    const current = hitTargets.find((t) => stageHitTargetKey(t) === key) ?? hoveredTarget;
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.round(current.x) + 0.5,
      Math.round(current.y) + 0.5,
      Math.max(1, Math.round(current.w) - 1),
      Math.max(1, Math.round(current.h) - 1),
    );
  }

  ctx.restore();
}
