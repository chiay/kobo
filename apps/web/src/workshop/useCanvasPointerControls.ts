import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { WorkshopStation } from '@kobo/shared';
import {
  hitTestStage,
  stageHitTargetKey,
  toLogicalPoint,
  touchHitExpansion,
  type StageHitTarget,
} from './hitTest';
import type { CanvasHitBoxes } from './workshopCanvasRenderer';

/** Movement (CSS px) beyond which a press becomes a camera pan. */
export const PAN_THRESHOLD_PX = 4;
/** A release only selects when the press never strayed this far (CSS px). */
export const TAP_THRESHOLD_PX = 8;

/** The pointer-event fields the gesture tracker reasons about. */
export interface PointerGestureSample {
  pointerId: number;
  isPrimary: boolean;
  pointerType: string;
  button: number;
  clientX: number;
  clientY: number;
}

/**
 * Pure pan/tap gesture tracker for the stage canvas (M12).
 *
 * Only one pointer is tracked at a time: non-primary pointers, a second
 * pointer while one is already down, and non-left mouse buttons are ignored
 * entirely, so a second touch cannot jump the pan and a right-click can
 * neither pan nor select. Selection is suppressed by the *maximum* distance
 * strayed from the press point (and by having panned at all), so dragging
 * out and back to the start does not end in a click. `cancel` ends the
 * gesture without ever selecting.
 */
export class CanvasPointerGesture {
  private pointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private maxMovedDist = 0;
  private panned = false;

  get tracking(): boolean {
    return this.pointerId !== null;
  }

  private accepts(sample: PointerGestureSample): boolean {
    if (!sample.isPrimary) return false;
    // Left button only for mouse; touch/pen contact reports button 0.
    if (sample.pointerType === 'mouse' && sample.button !== 0) return false;
    return true;
  }

  /** Begin tracking. Returns false when the press is ignored. */
  down(sample: PointerGestureSample): boolean {
    if (this.tracking || !this.accepts(sample)) return false;
    this.pointerId = sample.pointerId;
    this.startX = sample.clientX;
    this.startY = sample.clientY;
    this.lastX = sample.clientX;
    this.lastY = sample.clientY;
    this.maxMovedDist = 0;
    this.panned = false;
    return true;
  }

  /**
   * Pan delta for this move, or null when the move is not the tracked
   * pointer's or the press has not strayed past the pan threshold yet.
   * Ignored moves never update the last position, so they cannot jump the
   * camera when the tracked pointer next moves.
   */
  move(sample: PointerGestureSample): { dx: number; dy: number } | null {
    if (!this.tracking || sample.pointerId !== this.pointerId || !sample.isPrimary) return null;
    const dx = sample.clientX - this.lastX;
    const dy = sample.clientY - this.lastY;
    this.lastX = sample.clientX;
    this.lastY = sample.clientY;
    this.maxMovedDist = Math.max(
      this.maxMovedDist,
      Math.hypot(sample.clientX - this.startX, sample.clientY - this.startY),
    );
    if (this.maxMovedDist <= PAN_THRESHOLD_PX) return null;
    this.panned = true;
    return { dx, dy };
  }

  /**
   * End the gesture on release. `ended` is false for releases that are not
   * the tracked pointer's (or a non-left mouse button), which leave the
   * tracked gesture untouched; `select` is true only for a clean tap.
   */
  up(sample: PointerGestureSample): { ended: boolean; select: boolean } {
    if (!this.tracking || sample.pointerId !== this.pointerId || !this.accepts(sample)) {
      return { ended: false, select: false };
    }
    const select = !this.panned && this.maxMovedDist < TAP_THRESHOLD_PX;
    this.pointerId = null;
    return { ended: true, select };
  }

  /** End the gesture on pointercancel. Never selects. */
  cancel(sample: PointerGestureSample): { ended: boolean } {
    if (!this.tracking || sample.pointerId !== this.pointerId) return { ended: false };
    this.pointerId = null;
    return { ended: true };
  }
}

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
 * click hit-tests StageHitTargets, and hover (mouse/pen only) tracks the
 * target under the pointer for the amber border + pointer cursor. Touch
 * taps work through the same pointer events with an expanded hit radius
 * (small scrolls/lantern stay tappable); hover is skipped for touch so a
 * tap never leaves a stuck highlight.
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
  const gestureRef = useRef(new CanvasPointerGesture());

  const updateHover = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas || !e.isPrimary) return;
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
    if (!gestureRef.current.down(e)) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events in headless test environments
    }
  }, []);

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const gesture = gestureRef.current;
      if (!gesture.tracking) {
        updateHover(e);
        return;
      }
      const delta = gesture.move(e);
      if (!delta) return;
      const transform = hitBoxesRef.current.transform;
      const s = transform.scale || 1;
      // Client deltas are in the (possibly squeezed, <260px) CSS box;
      // convert to renderer CSS pixels so the scene tracks the pointer.
      const canvas = canvasRef.current;
      const rect = canvas?.getBoundingClientRect();
      const ratioX = transform.cssW && rect && rect.width > 0 ? transform.cssW / rect.width : 1;
      const ratioY = transform.cssH && rect && rect.height > 0 ? transform.cssH / rect.height : 1;
      const cur = panRef.current;
      onPanChangeRef.current({
        x: Math.max(-140, Math.min(140, cur.x + (delta.dx * ratioX) / s)),
        y: Math.max(-90, Math.min(90, cur.y + (delta.dy * ratioY) / s)),
      });
    },
    [canvasRef, hitBoxesRef, panRef, onPanChangeRef, updateHover],
  );

  const releaseCapture = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic events in headless test environments
    }
  }, []);

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const { ended, select } = gestureRef.current.up(e);
      if (!ended) return;
      releaseCapture(e);
      if (!select) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const transform = hitBoxesRef.current.transform;
      const point = toLogicalPoint(canvas, e.clientX, e.clientY, transform);
      // Touch fingertips dwarf the smallest targets (10x14 scrolls): expand
      // each target toward a 24 CSS px minimum. The effective scale folds
      // in the <260px squeeze (cssW wider than the canvas CSS box).
      const rect = canvas.getBoundingClientRect();
      const squeeze = transform.cssW && rect.width > 0 ? rect.width / transform.cssW : 1;
      const effectiveScale = (transform.scale || 1) * squeeze;
      const target = hitTestStage(hitBoxesRef.current.targets, point.x, point.y, {
        expansion:
          e.pointerType === 'touch'
            ? (t: StageHitTarget) => touchHitExpansion(t, effectiveScale)
            : undefined,
      });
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
    [
      canvasRef,
      hitBoxesRef,
      onHitTargetRef,
      onSelectArtisanRef,
      onSelectStationRef,
      releaseCapture,
    ],
  );

  const handlePointerCancel = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const { ended } = gestureRef.current.cancel(e);
      if (ended) releaseCapture(e);
    },
    [releaseCapture],
  );

  const handlePointerLeave = useCallback(() => {
    hoveredTargetRef.current = null;
    const canvas = canvasRef.current;
    if (canvas) canvas.style.cursor = '';
  }, [canvasRef, hoveredTargetRef]);

  return {
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handlePointerLeave,
  };
}
