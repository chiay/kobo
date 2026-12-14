import { useEffect, useRef } from 'react';
import type { WorkshopStation } from '@kobo/shared';
import type { WorkshopSceneProjection } from './sceneProjection';
import type { WorkshopRoomMode } from './choreography';
import type { AtelierAmbiance } from './pixelTileset';
import {
  renderWorkshopCanvasFrame,
  type ActorRuntime,
  type CanvasHitBoxes,
  type FrameRenderParams,
} from './workshopCanvasRenderer';
import { useCanvasPointerControls } from './useCanvasPointerControls';
import type { StageHitTarget } from './hitTest';

export interface WorkshopCanvas2DProps {
  projection: WorkshopSceneProjection;
  mode?: WorkshopRoomMode;
  zoom: number;
  pan?: { x: number; y: number };
  onPanChange?: (next: { x: number; y: number }) => void;
  /** Increment to reset uncontrolled internal camera pan to {0, 0}. */
  resetCameraToken?: number;
  /** Fired once when a pointer drag pans the camera. */
  onUserPanStart?: () => void;
  ambiance?: AtelierAmbiance;
  followArtisanId?: string | null;
  selectedArtisanId?: string | null;
  playbackSpeed?: number;
  paused?: boolean;
  manualFrame?: number | null;
  onSelectStation: (station: WorkshopStation) => void;
  onSelectArtisan: (artisanId: string, activeTaskId: string | null) => void;
  /** Full hit-target dispatch (artisan/task/review_counter/station). */
  onHitTarget?: (target: StageHitTarget) => void;
  className?: string;
}

export function WorkshopCanvas2D({
  projection,
  mode = 'stage',
  zoom,
  pan,
  onPanChange,
  resetCameraToken,
  onUserPanStart,
  ambiance = 'auto',
  followArtisanId = null,
  selectedArtisanId = null,
  playbackSpeed = 1,
  paused = false,
  manualFrame = null,
  onSelectStation,
  onSelectArtisan,
  onHitTarget,
  className = '',
}: WorkshopCanvas2DProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const internalPanRef = useRef({ x: 0, y: 0 });
  const lastResetTokenRef = useRef(resetCameraToken);
  if (resetCameraToken !== lastResetTokenRef.current) {
    lastResetTokenRef.current = resetCameraToken;
    internalPanRef.current = { x: 0, y: 0 };
  }
  const activePan = pan ?? internalPanRef.current;

  const renderParamsRef = useRef<FrameRenderParams>({
    projection,
    mode,
    zoom,
    pan: activePan,
    ambiance,
    followArtisanId,
    selectedArtisanId,
    playbackSpeed,
    paused,
    manualFrame,
  });
  renderParamsRef.current = {
    projection,
    mode,
    zoom,
    pan: activePan,
    ambiance,
    followArtisanId,
    selectedArtisanId,
    playbackSpeed,
    paused,
    manualFrame,
  };

  const panRef = useRef(activePan);
  panRef.current = activePan;
  const onPanChangePropRef = useRef(onPanChange);
  onPanChangePropRef.current = onPanChange;
  const onUserPanStartRef = useRef(onUserPanStart);
  onUserPanStartRef.current = onUserPanStart;
  const onPanChangeRef = useRef((next: { x: number; y: number }) => {
    internalPanRef.current = next;
    panRef.current = next;
    renderParamsRef.current.pan = next;
    onUserPanStartRef.current?.();
    onPanChangePropRef.current?.(next);
  });
  const onSelectStationRef = useRef(onSelectStation);
  onSelectStationRef.current = onSelectStation;
  const onSelectArtisanRef = useRef(onSelectArtisan);
  onSelectArtisanRef.current = onSelectArtisan;
  const onHitTargetRef = useRef(onHitTarget);
  onHitTargetRef.current = onHitTarget;
  const hoveredTargetRef = useRef<StageHitTarget | null>(null);

  const actorsRef = useRef(new Map<string, ActorRuntime>());
  const hitBoxesRef = useRef<CanvasHitBoxes>({
    targets: [],
    transform: { scale: 1, offsetX: 0, offsetY: 0 },
  });

  const {
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handlePointerLeave,
  } = useCanvasPointerControls({
    canvasRef,
    hitBoxesRef,
    hoveredTargetRef,
    panRef,
    onPanChangeRef,
    onSelectStationRef,
    onSelectArtisanRef,
    onHitTargetRef,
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
    let isDocHidden = typeof document !== 'undefined' && document.hidden;
    let simTime = 0;
    let lastTs = performance.now();

    const tick = (nowTs: number) => {
      if (isOffscreen || isDocHidden) return;
      const params = renderParamsRef.current;
      const dt = Math.min(0.1, Math.max(0, (nowTs - lastTs) / 1000));
      lastTs = nowTs;
      if (!params.paused) {
        simTime += dt * params.playbackSpeed;
      }

      renderWorkshopCanvasFrame({
        ctx: ctx!,
        canvas,
        viewport,
        params,
        actors: actorsRef.current,
        hitBoxes: hitBoxesRef.current,
        hoveredTarget: hoveredTargetRef.current,
        simTime,
        dt,
      });
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId || isOffscreen || isDocHidden) return;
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

    const handleDocumentVisibility = () => {
      isDocHidden = document.hidden;
      if (isDocHidden) stopLoop();
      else startLoop();
    };
    document.addEventListener('visibilitychange', handleDocumentVisibility);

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

    return () => {
      stopLoop();
      viewport.removeEventListener('contentvisibilityautostatechange', handleVisibilityState);
      document.removeEventListener('visibilitychange', handleDocumentVisibility);
      io?.disconnect();
    };
  }, []);

  return (
    <div
      ref={viewportRef}
      className={`workshop-canvas-viewport relative w-full bg-stone-950 ${className}`}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        className="block h-full w-full touch-none [image-rendering:pixelated]"
      />
    </div>
  );
}
