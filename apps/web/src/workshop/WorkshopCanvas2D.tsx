import { useEffect, useRef } from 'react';
import { resolveSpriteConfig, type WorkshopStation } from '@kobo/shared';
import type { ProjectedArtisan, WorkshopSceneProjection } from './sceneProjection';
import {
  compileArtisanSpriteSheet,
  FRAMES_PER_ROW,
  SPRITE_H,
  SPRITE_W,
  type SpriteAnimRow,
} from './pixelSprites';
import {
  drawBackWallStrip,
  drawCompletedShelf,
  drawCraftAlcove,
  drawPottedBonsai,
  drawReviewCounter,
  drawScrollBoard,
  drawTatamiTile,
  drawTeaHearth,
  drawWallLantern,
  drawWoodFloorTile,
  TILE_SIZE,
  type AtelierAmbiance,
  type CraftAlcoveId,
  type ResolvedAmbiance,
} from './pixelTileset';

export interface WorkshopCanvas2DProps {
  projection: WorkshopSceneProjection;
  mode?: 'stage' | 'atelier';
  zoom: number;
  pan: { x: number; y: number };
  onPanChange: (next: { x: number; y: number }) => void;
  ambiance?: AtelierAmbiance;
  followArtisanId?: string | null;
  selectedArtisanId?: string | null;
  playbackSpeed?: number;
  paused?: boolean;
  manualFrame?: number | null;
  onSelectStation: (station: WorkshopStation) => void;
  onSelectArtisan: (artisanId: string, activeTaskId: string | null) => void;
  className?: string;
}

interface RoomLayout {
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

const STAGE_LAYOUT: RoomLayout = {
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

const ATELIER_LAYOUT: RoomLayout = {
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

interface ActorRuntime {
  x: number;
  y: number;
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
  if (art.station === 'workbenches') {
    const alcoveKey: CraftAlcoveId =
      art.craftAlcove ??
      (art.spriteConfig.archetype === 'blacksmith'
        ? 'forge'
        : art.spriteConfig.archetype === 'scribe'
          ? 'scriptorium'
          : art.spriteConfig.archetype === 'carpenter'
            ? 'carpentry'
            : 'alchemy');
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

function selectAnimRow(
  art: ProjectedArtisan,
  moving: boolean,
  facing: 'down' | 'up' | 'left' | 'right',
): SpriteAnimRow {
  if (moving) {
    if (
      art.errandPhase === 'carry_to_alcove' ||
      art.errandPhase === 'carry_to_review' ||
      art.errandPhase === 'carry_to_shelf'
    ) {
      return 'carry';
    }
    return `walk_${facing}`;
  }
  if (art.animationState === 'crafting') {
    return `craft_${art.spriteConfig.archetype}`;
  }
  if (art.animationState === 'celebrating') return 'celebrate';
  if (art.animationState === 'failed_flustered') return 'flustered';
  return 'idle_rest';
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

export function WorkshopCanvas2D({
  projection,
  mode = 'stage',
  zoom,
  pan,
  onPanChange,
  ambiance = 'auto',
  followArtisanId = null,
  selectedArtisanId = null,
  playbackSpeed = 1,
  paused = false,
  manualFrame = null,
  onSelectStation,
  onSelectArtisan,
  className = '',
}: WorkshopCanvas2DProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const propsRef = useRef({
    projection,
    mode,
    zoom,
    pan,
    onPanChange,
    ambiance,
    followArtisanId,
    selectedArtisanId,
    playbackSpeed,
    paused,
    manualFrame,
    onSelectStation,
    onSelectArtisan,
  });
  propsRef.current = {
    projection,
    mode,
    zoom,
    pan,
    onPanChange,
    ambiance,
    followArtisanId,
    selectedArtisanId,
    playbackSpeed,
    paused,
    manualFrame,
    onSelectStation,
    onSelectArtisan,
  };

  const actorsRef = useRef(new Map<string, ActorRuntime>());
  const hitBoxesRef = useRef<{
    artisans: Array<{
      id: string;
      activeTaskId: string | null;
      x: number;
      y: number;
      w: number;
      h: number;
    }>;
    stations: Array<{ station: WorkshopStation; x: number; y: number; w: number; h: number }>;
    transform: { scale: number; offsetX: number; offsetY: number };
  }>({
    artisans: [],
    stations: [],
    transform: { scale: 1, offsetX: 0, offsetY: 0 },
  });

  useEffect(() => {
    const viewport = viewportRef.current;
    const canvas = canvasRef.current;
    if (!viewport || !canvas) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    let rafId = 0;
    let isOffscreen = false;
    let simTime = 0;
    let lastTs = performance.now();

    const drawFrame = (nowTs: number) => {
      const p = propsRef.current;
      const dt = Math.min(0.1, Math.max(0, (nowTs - lastTs) / 1000));
      lastTs = nowTs;
      if (!p.paused) {
        simTime += dt * p.playbackSpeed;
      }

      const layout = p.mode === 'atelier' ? ATELIER_LAYOUT : STAGE_LAYOUT;
      const worldW = layout.cols * TILE_SIZE;
      const worldH = layout.rows * TILE_SIZE;

      const cssW = Math.max(viewport.clientWidth || 320, 260);
      const cssH = Math.max(viewport.clientHeight || (p.mode === 'atelier' ? 460 : 240), 180);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx!.save();
      ctx!.scale(dpr, dpr);
      ctx!.imageSmoothingEnabled = false;

      // Dark wood vignette surround
      ctx!.fillStyle = '#171310';
      ctx!.fillRect(0, 0, cssW, cssH);

      const baseScale = Math.min(cssW / worldW, cssH / worldH);
      const scale = Math.max(1, baseScale * p.zoom);

      // Update actor positions along 4-direction cardinal steps
      const activeIds = new Set<string>();
      const artisanDrawables: Array<{
        footY: number;
        art: ProjectedArtisan;
        x: number;
        y: number;
        moving: boolean;
        facing: 'down' | 'up' | 'left' | 'right';
      }> = [];

      p.projection.artisans.forEach((art, idx) => {
        activeIds.add(art.id);
        const target = getTargetPixelPos(art, layout, idx);
        let runtime = actorsRef.current.get(art.id);
        if (!runtime) {
          runtime = { x: target.x, y: target.y, facing: 'down' };
          actorsRef.current.set(art.id, runtime);
        }

        const stepPx = p.paused ? 0 : 48 * dt * p.playbackSpeed;
        const dx = target.x - runtime.x;
        const dy = target.y - runtime.y;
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
          runtime.x = target.x;
          runtime.y = target.y;
          if (art.animationState === 'crafting' || art.animationState === 'waiting_review') {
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

      for (const id of actorsRef.current.keys()) {
        if (!activeIds.has(id)) actorsRef.current.delete(id);
      }

      // Compute camera pan (with optional Follow Artisan lock)
      let camPanX = p.pan.x;
      let camPanY = p.pan.y;
      if (p.followArtisanId) {
        const followed = actorsRef.current.get(p.followArtisanId);
        if (followed) {
          camPanX = worldW / 2 - (followed.x + SPRITE_W / 2);
          camPanY = worldH / 2 - (followed.y + SPRITE_H / 2);
        }
      }

      const offsetX = Math.round((cssW - worldW * scale) / 2 + camPanX * scale);
      const offsetY = Math.round((cssH - worldH * scale) / 2 + camPanY * scale);

      hitBoxesRef.current.transform = { scale, offsetX, offsetY };

      ctx!.translate(offsetX, offsetY);
      ctx!.scale(scale, scale);

      const resolvedAmbiance = resolveAmbiance(p.ambiance);
      const wallHeightPx = layout.wallRows * TILE_SIZE;

      // 1. Floor tiles (cedar planks + Tea Hearth tatami mat zone)
      for (let r = layout.wallRows; r < layout.rows; r++) {
        for (let c = 0; c < layout.cols; c++) {
          const tx = c * TILE_SIZE;
          const ty = r * TILE_SIZE;
          const inTatami =
            c >= layout.tatamiRect.colStart &&
            c <= layout.tatamiRect.colEnd &&
            r >= layout.tatamiRect.rowStart &&
            r <= layout.tatamiRect.rowEnd;
          if (inTatami) {
            drawTatamiTile(
              ctx!,
              tx,
              ty,
              r === layout.tatamiRect.rowStart,
              r === layout.tatamiRect.rowEnd,
              c === layout.tatamiRect.colStart,
              c === layout.tatamiRect.colEnd,
            );
          } else {
            drawWoodFloorTile(ctx!, tx, ty, c, r);
          }
        }
      }

      // 2. Back timber & shikkui plaster wall + shoji windows + wall lanterns
      drawBackWallStrip(ctx!, worldW, wallHeightPx, resolvedAmbiance, simTime, layout.windowXs);
      drawWallLantern(ctx!, 10, 12, simTime);
      drawWallLantern(ctx!, worldW - 18, 12, simTime);

      // 3. Tea Hearth (sunken in floor, always below walking feet)
      drawTeaHearth(ctx!, layout.teaHearth.x, layout.teaHearth.y, simTime);

      // 4. Y-depth-sorted draw list (stations + bonsai decor + 16×32 Artisans)
      type YDrawable = { footY: number; draw: () => void };
      const drawables: YDrawable[] = [];

      const pinnedScrolls =
        p.projection.pinnedScrollCount ?? p.projection.stations.scroll_board.count;
      const stackedArtifacts =
        p.projection.stackedArtifactCount ?? p.projection.stations.completed_shelf.count;

      drawables.push({
        footY: layout.scrollBoard.y + 34,
        draw: () =>
          drawScrollBoard(ctx!, layout.scrollBoard.x, layout.scrollBoard.y, pinnedScrolls),
      });

      const activeAlcoves = new Set<CraftAlcoveId>();
      for (const art of p.projection.artisans) {
        if (art.animationState === 'crafting') {
          activeAlcoves.add(
            art.craftAlcove ??
              (art.spriteConfig.archetype === 'blacksmith'
                ? 'forge'
                : art.spriteConfig.archetype === 'scribe'
                  ? 'scriptorium'
                  : art.spriteConfig.archetype === 'carpenter'
                    ? 'carpentry'
                    : 'alchemy'),
          );
        }
      }

      (['forge', 'scriptorium', 'carpentry', 'alchemy'] as const).forEach((alcove) => {
        const pos = layout.alcoves[alcove];
        drawables.push({
          footY: pos.y + 28,
          draw: () =>
            drawCraftAlcove(ctx!, pos.x, pos.y, alcove, activeAlcoves.has(alcove), simTime),
        });
      });

      drawables.push({
        footY: layout.reviewCounter.y + 30,
        draw: () =>
          drawReviewCounter(
            ctx!,
            layout.reviewCounter.x,
            layout.reviewCounter.y,
            p.projection.reviewLanternLit,
            simTime,
          ),
      });

      drawables.push({
        footY: layout.completedShelf.y + 38,
        draw: () =>
          drawCompletedShelf(
            ctx!,
            layout.completedShelf.x,
            layout.completedShelf.y,
            stackedArtifacts,
          ),
      });

      if (p.mode === 'atelier') {
        drawables.push({
          footY: wallHeightPx + 18,
          draw: () => {
            drawPottedBonsai(ctx!, 80, wallHeightPx - 2);
            drawPottedBonsai(ctx!, worldW - 96, wallHeightPx - 2);
          },
        });
      }

      // Record hit boxes for stations
      hitBoxesRef.current.stations = [
        { station: 'scroll_board', x: layout.scrollBoard.x, y: layout.scrollBoard.y, w: 48, h: 36 },
        ...(['forge', 'scriptorium', 'carpentry', 'alchemy'] as const).map((a) => ({
          station: 'workbenches' as WorkshopStation,
          x: layout.alcoves[a].x,
          y: layout.alcoves[a].y,
          w: 40,
          h: 32,
        })),
        {
          station: 'review_counter',
          x: layout.reviewCounter.x,
          y: layout.reviewCounter.y,
          w: 48,
          h: 32,
        },
        {
          station: 'completed_shelf',
          x: layout.completedShelf.x,
          y: layout.completedShelf.y,
          w: 48,
          h: 40,
        },
      ];

      hitBoxesRef.current.artisans = [];
      const frameIndex =
        p.manualFrame !== null && p.manualFrame !== undefined
          ? ((p.manualFrame % FRAMES_PER_ROW) + FRAMES_PER_ROW) % FRAMES_PER_ROW
          : Math.floor(simTime * 5) % FRAMES_PER_ROW;

      for (const item of artisanDrawables) {
        const resolved = resolveSpriteConfig(item.art.spriteConfig, item.art.handle);
        const sheet = compileArtisanSpriteSheet(resolved);
        const rowName = selectAnimRow(item.art, item.moving, item.facing);
        const rowIdx = sheet.rowIndex[rowName];

        hitBoxesRef.current.artisans.push({
          id: item.art.id,
          activeTaskId: item.art.activeTaskId,
          x: item.x,
          y: item.y,
          w: SPRITE_W,
          h: SPRITE_H,
        });

        drawables.push({
          footY: item.footY,
          draw: () => {
            ctx!.save();
            if (item.art.animationState === 'offline') {
              ctx!.globalAlpha = 0.4;
            }
            // Selection ring under selected Artisan
            if (p.selectedArtisanId === item.art.id) {
              ctx!.strokeStyle = '#fbbf24';
              ctx!.lineWidth = 1;
              ctx!.strokeRect(Math.round(item.x) + 1, Math.round(item.y) + 27, 14, 5);
            }
            ctx!.drawImage(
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
            ctx!.restore();
          },
        });
      }

      drawables.sort((a, b) => a.footY - b.footY);
      for (const d of drawables) d.draw();

      // 5. Craft & Hearth particles (embers, sparks, wood shavings, alchemy vapor, tea steam)
      for (const alcove of activeAlcoves) {
        const pos = layout.alcoves[alcove];
        for (let i = 0; i < 4; i++) {
          const phase = (simTime * 2.2 + i * 0.25) % 1;
          const pxX = pos.x + 10 + ((i * 7 + Math.floor(simTime * 4)) % 18);
          const pxY = pos.y + 12 - phase * 14;
          ctx!.fillStyle =
            alcove === 'forge'
              ? '#fbbf24'
              : alcove === 'alchemy'
                ? '#38bdf8'
                : alcove === 'carpentry'
                  ? '#fde68a'
                  : '#e7e5e4';
          ctx!.fillRect(Math.round(pxX), Math.round(pxY), 2, 2);
        }
      }

      // Tea hearth gentle rising steam
      for (let i = 0; i < 3; i++) {
        const phase = (simTime * 0.9 + i * 0.33) % 1;
        ctx!.fillStyle = `rgba(245, 245, 244, ${(1 - phase) * 0.45})`;
        ctx!.fillRect(
          Math.round(layout.teaHearth.x + 17 + Math.sin(simTime * 3 + i) * 2),
          Math.round(layout.teaHearth.y + 5 - phase * 10),
          2,
          2,
        );
      }

      // 6. Warm 2D lantern glow & shoji window ambiance light shafts
      if (p.projection.reviewLanternLit) {
        const pulseR = 26 + Math.sin(simTime * 5) * 4;
        const grad = ctx!.createRadialGradient(
          layout.reviewCounter.x + 37,
          layout.reviewCounter.y + 8,
          2,
          layout.reviewCounter.x + 37,
          layout.reviewCounter.y + 8,
          pulseR,
        );
        grad.addColorStop(0, 'rgba(251, 191, 36, 0.45)');
        grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx!.fillStyle = grad;
        ctx!.fillRect(layout.reviewCounter.x + 10, layout.reviewCounter.y - 20, 56, 56);
      }

      if (resolvedAmbiance === 'night') {
        ctx!.fillStyle = 'rgba(15, 23, 42, 0.28)';
        ctx!.fillRect(0, 0, worldW, worldH);
      } else if (resolvedAmbiance === 'dusk') {
        ctx!.fillStyle = 'rgba(194, 65, 12, 0.14)';
        ctx!.fillRect(0, 0, worldW, worldH);
      } else if (resolvedAmbiance === 'rain') {
        ctx!.fillStyle = 'rgba(30, 58, 138, 0.18)';
        ctx!.fillRect(0, 0, worldW, worldH);
      }

      if (resolvedAmbiance === 'morning' || resolvedAmbiance === 'dusk') {
        ctx!.fillStyle =
          resolvedAmbiance === 'morning' ? 'rgba(254, 243, 199, 0.12)' : 'rgba(251, 146, 60, 0.14)';
        for (const wx of layout.windowXs) {
          ctx!.beginPath();
          ctx!.moveTo(wx + 2, 30);
          ctx!.lineTo(wx + 30, 30);
          ctx!.lineTo(wx + 46, wallHeightPx + 42);
          ctx!.lineTo(wx + 12, wallHeightPx + 42);
          ctx!.closePath();
          ctx!.fill();
        }
      }

      // 7. Overhead pixel speech & emote bubbles (always crisp above lighting)
      for (const item of artisanDrawables) {
        drawSpeechAndEmoteBubble(ctx!, item.x + SPRITE_W / 2, item.y, item.art);
      }

      ctx!.restore();
    };

    const tick = (nowTs: number) => {
      if (isOffscreen) return;
      drawFrame(nowTs);
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId || isOffscreen) return;
      lastTs = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    // Modern Web Guidance (efficient-background-processing):
    // Direct contentvisibilityautostatechange listener on the content-visibility: auto element
    const handleVisibilityState = (event: Event) => {
      const skipped = Boolean((event as Event & { skipped?: boolean }).skipped);
      isOffscreen = skipped;
      if (skipped) stopLoop();
      else startLoop();
    };
    viewport.addEventListener('contentvisibilityautostatechange', handleVisibilityState);

    // Progressive-enhancement fallback for browsers without content-visibility
    let io: IntersectionObserver | null = null;
    if (
      typeof document !== 'undefined' &&
      !('contentVisibility' in document.documentElement.style) &&
      typeof IntersectionObserver !== 'undefined'
    ) {
      io = new IntersectionObserver(
        (entries) => {
          const visible = entries.some((e) => e.isIntersecting);
          isOffscreen = !visible;
          if (visible) startLoop();
          else stopLoop();
        },
        { rootMargin: '200px' },
      );
      io.observe(viewport);
    }

    startLoop();

    // Pointer drag-to-pan & tap-to-inspect hit-testing
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let movedDist = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      movedDist = 0;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      movedDist = Math.hypot(e.clientX - startX, e.clientY - startY);
      if (movedDist > 4) {
        const s = hitBoxesRef.current.transform.scale || 1;
        const cur = propsRef.current.pan;
        propsRef.current.onPanChange({
          x: Math.max(-140, Math.min(140, cur.x + dx / s)),
          y: Math.max(-90, Math.min(90, cur.y + dy / s)),
        });
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (movedDist >= 8) return;

      const rect = canvas.getBoundingClientRect();
      const { scale, offsetX, offsetY } = hitBoxesRef.current.transform;
      const wx = (e.clientX - rect.left - offsetX) / scale;
      const wy = (e.clientY - rect.top - offsetY) / scale;

      for (const box of hitBoxesRef.current.artisans) {
        if (wx >= box.x && wx <= box.x + box.w && wy >= box.y && wy <= box.y + box.h) {
          propsRef.current.onSelectArtisan(box.id, box.activeTaskId);
          return;
        }
      }
      for (const box of hitBoxesRef.current.stations) {
        if (wx >= box.x && wx <= box.x + box.w && wy >= box.y && wy <= box.y + box.h) {
          propsRef.current.onSelectStation(box.station);
          return;
        }
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    return () => {
      stopLoop();
      viewport.removeEventListener('contentvisibilityautostatechange', handleVisibilityState);
      io?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  return (
    <div
      ref={viewportRef}
      className={`workshop-canvas-viewport relative w-full bg-stone-950 ${className}`}
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full touch-none [image-rendering:pixelated]"
      />
    </div>
  );
}
