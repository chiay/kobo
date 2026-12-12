import { resolveSpriteConfig } from '@kobo/shared';
import type { ProjectedArtisan, WorkshopSceneProjection } from './sceneProjection';
import { stageHitTargetKey, type StageHitTarget, type StageTransform } from './hitTest';
import {
  archetypeToAlcove,
  buildLifecycleErrandWaypoints,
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

export const STAGE_LAYOUT: RoomLayout = {
  cols: 20,
  rows: 12,
  wallRows: 2,
  scrollBoard: { x: 16, y: 36 },
  alcoves: {
    forge: { x: 84, y: 42 },
    scriptorium: { x: 132, y: 42 },
    carpentry: { x: 84, y: 92 },
    alchemy: { x: 132, y: 92 },
  },
  reviewCounter: { x: 256, y: 40 },
  completedShelf: { x: 256, y: 128 },
  teaHearth: { x: 24, y: 128 },
  tatamiRect: { colStart: 1, colEnd: 4, rowStart: 7, rowEnd: 10 },
  windowXs: [76, 168, 252],
};

export const ATELIER_LAYOUT: RoomLayout = {
  cols: 28,
  rows: 16,
  wallRows: 3,
  scrollBoard: { x: 20, y: 54 },
  alcoves: {
    forge: { x: 112, y: 62 },
    scriptorium: { x: 186, y: 62 },
    carpentry: { x: 112, y: 136 },
    alchemy: { x: 186, y: 136 },
  },
  reviewCounter: { x: 374, y: 60 },
  completedShelf: { x: 374, y: 176 },
  teaHearth: { x: 30, y: 176 },
  tatamiRect: { colStart: 1, colEnd: 5, rowStart: 10, rowEnd: 14 },
  windowXs: [52, 148, 244, 340],
};

export interface ActorRuntime {
  x: number;
  y: number;
  facing: 'down' | 'up' | 'left' | 'right';
  waypointKey: string;
  waypointIdx: number;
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
      x: pos.x + 6,
      y: pos.y + 10,
      w: 24,
      h: 10,
      // Slightly above the alcove furniture (footY pos.y + 28).
      z: pos.y + 28.5,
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
      x: layout.scrollBoard.x + 14 + (index % 2) * 10,
      y: layout.scrollBoard.y + 34,
    };
  }
  if (art.station === 'workbenches') {
    const alcoveKey: CraftAlcoveId =
      art.craftAlcove ?? archetypeToAlcove(art.spriteConfig.archetype);
    const a = layout.alcoves[alcoveKey];
    return { x: a.x + 12 + (index % 2) * 8, y: a.y + 34 };
  }
  if (art.station === 'review_counter') {
    return {
      x: layout.reviewCounter.x + 10 + (index % 2) * 18,
      y: layout.reviewCounter.y + 36,
    };
  }
  if (art.station === 'completed_shelf') {
    return {
      x: layout.completedShelf.x - 14,
      y: layout.completedShelf.y + 28,
    };
  }
  // Idle / resting at Tea Hearth (囲炉裏)
  const slot = index % 4;
  const offsets = [
    { dx: -12, dy: 12 },
    { dx: 38, dy: 12 },
    { dx: 4, dy: 32 },
    { dx: 24, dy: 32 },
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
    ctx.font = 'bold 6px monospace';
    const w = Math.min(96, Math.max(26, text.length * 4 + 8));
    const bx = Math.round(cx - w / 2);
    const by = Math.round(topY - 14);
    ctx.fillStyle = '#29180e';
    ctx.fillRect(bx - 1, by - 1, w + 2, 12);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(bx, by, w, 10);
    // Tail
    ctx.fillStyle = '#29180e';
    ctx.fillRect(Math.round(cx) - 1, by + 10, 3, 2);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(Math.round(cx), by + 10, 1, 1);
    ctx.fillStyle = '#1c1917';
    ctx.fillText(text, bx + 4, by + 7);
    return;
  }

  if (emote) {
    const bx = Math.round(cx - 6);
    const by = Math.round(topY - 13);
    ctx.fillStyle = '#29180e';
    ctx.fillRect(bx - 1, by - 1, 14, 12);
    ctx.fillStyle =
      art.animationState === 'failed_flustered'
        ? '#fecaca'
        : art.animationState === 'waiting_review'
          ? '#fde68a'
          : '#fef3c7';
    ctx.fillRect(bx, by, 12, 10);
    ctx.fillStyle = art.animationState === 'failed_flustered' ? '#991b1b' : '#1c1917';
    ctx.font = 'bold 7px monospace';
    ctx.fillText(emote, bx + 3, by + 8);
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
    const waypointKey = `${mode}:${art.station}:${art.errandPhase ?? ''}:${art.craftAlcove ?? ''}`;

    let runtime = actors.get(art.id);
    if (!runtime) {
      runtime = {
        x: finalTarget.x,
        y: finalTarget.y,
        facing: 'down',
        waypointKey,
        waypointIdx: wpList.length,
      };
      actors.set(art.id, runtime);
    } else if (runtime.waypointKey !== waypointKey) {
      runtime.waypointKey = waypointKey;
      runtime.waypointIdx = 0;
    }

    const activeWp = runtime.waypointIdx < wpList.length ? wpList[runtime.waypointIdx] : null;
    const stepTarget = activeWp
      ? {
          x: activeWp.col * TILE_SIZE,
          y: activeWp.row * TILE_SIZE,
        }
      : finalTarget;

    const stepPx = paused ? 0 : 54 * dt * playbackSpeed;
    const dx = stepTarget.x - runtime.x;
    const dy = stepTarget.y - runtime.y;
    let moving = false;

    if (Math.abs(dx) > 1.2) {
      moving = true;
      runtime.facing = dx > 0 ? 'right' : 'left';
      runtime.x += Math.sign(dx) * Math.min(Math.abs(dx), stepPx);
    } else if (Math.abs(dy) > 1.2) {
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
  // Snap to integer pixel scale for crisp Stardew-style texels without uneven pixel widths
  const scale = Math.max(1, Math.round(baseScale * p.zoom));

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
  drawWallLantern(ctx, 10, 12, simTime);
  drawWallLantern(ctx, worldW - 18, 12, simTime);

  // 3. Tea Hearth (sunken in floor, always below walking feet)
  drawTeaHearth(ctx, layout.teaHearth.x, layout.teaHearth.y, simTime);

  // 4. Y-depth-sorted draw list (stations + bonsai decor + 16×32 Artisans)
  type YDrawable = { footY: number; draw: () => void };
  const drawables: YDrawable[] = [];

  const pinnedScrolls = p.projection.pinnedScrollCount ?? p.projection.stations.scroll_board.count;
  const stackedArtifacts =
    p.projection.stackedArtifactCount ?? p.projection.stations.completed_shelf.count;

  drawables.push({
    footY: layout.scrollBoard.y + 34,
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
      footY: pos.y + 28,
      draw: () => drawCraftAlcove(ctx, pos.x, pos.y, alcove, activeAlcoves.has(alcove), simTime),
    });
  });

  drawables.push({
    footY: layout.reviewCounter.y + 30,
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
    footY: layout.completedShelf.y + 38,
    draw: () =>
      drawCompletedShelf(ctx, layout.completedShelf.x, layout.completedShelf.y, stackedArtifacts),
  });

  if (p.mode === 'atelier') {
    drawables.push({
      footY: wallHeightPx + 18,
      draw: () => {
        drawPottedBonsai(ctx, 80, wallHeightPx - 2);
        drawPottedBonsai(ctx, worldW - 96, wallHeightPx - 2);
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
      w: 48,
      h: 36,
      z: layout.scrollBoard.y + 34,
    },
    ...(['forge', 'scriptorium', 'carpentry', 'alchemy'] as const).map((a): StageHitTarget => ({
      kind: 'station',
      station: 'workbenches',
      x: layout.alcoves[a].x,
      y: layout.alcoves[a].y,
      w: 40,
      h: 32,
      z: layout.alcoves[a].y + 28,
    })),
    {
      kind: 'station',
      station: 'review_counter',
      x: layout.reviewCounter.x,
      y: layout.reviewCounter.y,
      w: 48,
      h: 32,
      z: layout.reviewCounter.y + 30,
    },
    {
      kind: 'station',
      station: 'completed_shelf',
      x: layout.completedShelf.x,
      y: layout.completedShelf.y,
      w: 48,
      h: 40,
      z: layout.completedShelf.y + 38,
    },
  ];

  // Pinned task scrolls on the Scroll Board (positions mirror pixelTileset).
  p.projection.stations.scroll_board.taskIds.slice(0, 12).forEach((taskId, i) => {
    hitTargets.push({
      kind: 'task',
      taskId,
      station: 'scroll_board',
      x: layout.scrollBoard.x + 7 + (i % 6) * 6,
      y: layout.scrollBoard.y + 8 + Math.floor(i / 6) * 9,
      w: 5,
      h: 7,
      z: layout.scrollBoard.y + 34.5,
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
    x: layout.reviewCounter.x + 31,
    y: layout.reviewCounter.y + 1,
    w: 12,
    h: 14,
    z: layout.reviewCounter.y + 30.5,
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
          ctx.strokeRect(Math.round(item.x) + 1, Math.round(item.y) + 27, 14, 5);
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
          ctx.font = 'bold 7px monospace';
          const w = ctx.measureText(label).width + 4;
          const bx = Math.round(item.x + SPRITE_W / 2 - w / 2);
          const by = Math.round(item.y) - 9;
          ctx.fillStyle = 'rgba(12,10,9,0.85)';
          ctx.fillRect(bx, by, w, 8);
          ctx.fillStyle =
            (item.art.activeTaskCount ?? 0) >= (item.art.maxConcurrentTasks ?? 1)
              ? '#fbbf24'
              : '#6ee7b7';
          ctx.textAlign = 'center';
          ctx.fillText(label, Math.round(item.x + SPRITE_W / 2), by + 7);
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
      const pxX = pos.x + 10 + ((i * 7 + Math.floor(simTime * 4)) % 18);
      const pxY = pos.y + 12 - phase * 14;
      ctx.fillStyle =
        alcove === 'forge'
          ? '#fbbf24'
          : alcove === 'alchemy'
            ? '#38bdf8'
            : alcove === 'carpentry'
              ? '#fde68a'
              : '#e7e5e4';
      ctx.fillRect(Math.round(pxX), Math.round(pxY), 2, 2);
    }
  }

  for (let i = 0; i < 3; i++) {
    const phase = (simTime * 0.9 + i * 0.33) % 1;
    ctx.fillStyle = `rgba(245, 245, 244, ${(1 - phase) * 0.45})`;
    ctx.fillRect(
      Math.round(layout.teaHearth.x + 17 + Math.sin(simTime * 3 + i) * 2),
      Math.round(layout.teaHearth.y + 5 - phase * 10),
      2,
      2,
    );
  }

  // 6. Warm 2D lantern glow & shoji window ambiance light shafts
  if (p.projection.reviewLanternLit) {
    const pulseR = 26 + Math.sin(simTime * 5) * 4;
    const grad = ctx.createRadialGradient(
      layout.reviewCounter.x + 37,
      layout.reviewCounter.y + 8,
      2,
      layout.reviewCounter.x + 37,
      layout.reviewCounter.y + 8,
      pulseR,
    );
    grad.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
    grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(layout.reviewCounter.x + 10, layout.reviewCounter.y - 20, 56, 56);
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
      ctx.moveTo(wx + 2, 30);
      ctx.lineTo(wx + 30, 30);
      ctx.lineTo(wx + 46, wallHeightPx + 42);
      ctx.lineTo(wx + 12, wallHeightPx + 42);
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
