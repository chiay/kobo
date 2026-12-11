import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { WorkshopStation } from '@kobo/shared';
import { hitTestStage, stageHitTargetKey, toLogicalPoint, type StageHitTarget } from './hitTest';
import type { CanvasHitBoxes } from './workshopCanvasRenderer';

interface UseCanvasPointerControlsOptions {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  hitBoxesRef: RefObject<CanvasHitBoxes>;
  /** Hovered target, read by the renderer each frame for the amber border. */
  hoveredTargetRef: RefObject<StageHitTarget | null>;
  panRef: RefObject<{ x: number; y: number }>;
  onPanChangeRef: RefObject<(next: { x: number; y: number }) => void>;
  onSelectStationRef: RefObject<(station: WorkshopStation) => void>;
  onSelectArtisanRef: RefObject<(artisanId: string, activeTaskId: string | null) => void>;
  onHitTargetRef: RefObject<((target: StageHitTarget) => void) | undefined>;
}

/**
 * Pointer controls for the Canvas2D stage: drag pans the camera, a tap /
 * click (pointerup within 8px) hit-tests StageHitTargets, and hover
 * (mouse/pen only) tracks the target under the pointer for the amber border
 * + pointer cursor. Touch taps work through the same pointer events; hover
 * is skipped for touch so a tap never leaves a stuck highlight.
 */
export function useCanvasPointerControls({
  canvasRef,
  hitBoxesRef,
  hoveredTargetRef,
  panRef,
  onPanChangeRef,
  onSelectStationRef,
  onSelectArtisanRef,
  onHitTargetRef,
}: UseCanvasPointerControlsOptions) {
  const dragRef = useRef({
    dragging: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
  });

  const updateHover = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (e.pointerType === 'touch') {
        hoveredTargetRef.current = null;
        canvas.style.cursor = '';
        return;
      }
      const point = toLogicalPoint(canvas, e.clientX, e.clientY, hitBoxesRef.current.transform);
      const target = hitTestStage(hitBoxesRef.current.targets, point.x, point.y);
      if (stageHitTargetKey(target) !== stageHitTargetKey(hoveredTargetRef.current) || target) {
        hoveredTargetRef.current = target;
      }
      canvas.style.cursor = target ? 'pointer' : '';
    },
    [canvasRef, hitBoxesRef, hoveredTargetRef],
  );

  const handlePointerDown = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      movedDist: 0,
    };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events in headless test environments
    }
  }, []);

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (!drag.dragging) {
        updateHover(e);
        return;
      }
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      drag.movedDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (drag.movedDist > 4) {
        const s = hitBoxesRef.current.transform.scale || 1;
        const cur = panRef.current;
        onPanChangeRef.current({
          x: Math.max(-140, Math.min(140, cur.x + dx / s)),
          y: Math.max(-90, Math.min(90, cur.y + dy / s)),
        });
      }
    },
    [hitBoxesRef, panRef, onPanChangeRef, updateHover],
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (!drag.dragging) return;
      drag.dragging = false;
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore synthetic events in headless test environments
      }
      if (drag.movedDist >= 8) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const point = toLogicalPoint(canvas, e.clientX, e.clientY, hitBoxesRef.current.transform);
      const target = hitTestStage(hitBoxesRef.current.targets, point.x, point.y);
      if (!target) return;
      if (onHitTargetRef.current) {
        onHitTargetRef.current(target);
        return;
      }
      // Legacy mapping for callers that only handle station/artisan picks.
      switch (target.kind) {
        case 'artisan':
          onSelectArtisanRef.current(target.artisanId, target.activeTaskId);
          break;
        case 'task':
          onSelectStationRef.current(target.station);
          break;
        case 'review_counter':
          onSelectStationRef.current('review_counter');
          break;
        case 'station':
          onSelectStationRef.current(target.station);
          break;
      }
    },
    [canvasRef, hitBoxesRef, onHitTargetRef, onSelectArtisanRef, onSelectStationRef],
  );

  const handlePointerLeave = useCallback(() => {
    hoveredTargetRef.current = null;
    const canvas = canvasRef.current;
    if (canvas) canvas.style.cursor = '';
  }, [canvasRef, hoveredTargetRef]);

  return { handlePointerDown, handlePointerMove, handlePointerUp, handlePointerLeave };
}
