import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { WorkshopStation } from '@kobo/shared';
import type { CanvasHitBoxes } from './workshopCanvasRenderer';

interface UseCanvasPointerControlsOptions {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  hitBoxesRef: RefObject<CanvasHitBoxes>;
  panRef: RefObject<{ x: number; y: number }>;
  onPanChangeRef: RefObject<(next: { x: number; y: number }) => void>;
  onSelectStationRef: RefObject<(station: WorkshopStation) => void>;
  onSelectArtisanRef: RefObject<(artisanId: string, activeTaskId: string | null) => void>;
}

export function useCanvasPointerControls({
  canvasRef,
  hitBoxesRef,
  panRef,
  onPanChangeRef,
  onSelectStationRef,
  onSelectArtisanRef,
}: UseCanvasPointerControlsOptions) {
  const dragRef = useRef({
    dragging: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    movedDist: 0,
  });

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
      if (!drag.dragging) return;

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
    [hitBoxesRef, panRef, onPanChangeRef],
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
      const rect = canvas.getBoundingClientRect();
      const { scale, offsetX, offsetY } = hitBoxesRef.current.transform;
      const wx = (e.clientX - rect.left - offsetX) / scale;
      const wy = (e.clientY - rect.top - offsetY) / scale;

      for (const box of hitBoxesRef.current.artisans) {
        if (wx >= box.x && wx <= box.x + box.w && wy >= box.y && wy <= box.y + box.h) {
          onSelectArtisanRef.current(box.id, box.activeTaskId);
          return;
        }
      }
      for (const box of hitBoxesRef.current.stations) {
        if (wx >= box.x && wx <= box.x + box.w && wy >= box.y && wy <= box.y + box.h) {
          onSelectStationRef.current(box.station);
          return;
        }
      }
    },
    [canvasRef, hitBoxesRef, onSelectArtisanRef, onSelectStationRef],
  );

  return { handlePointerDown, handlePointerMove, handlePointerUp };
}
