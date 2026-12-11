import type { WorkshopStation } from '@kobo/shared';

/**
 * Canvas2D stage hit-testing (Living Workshop, ADR 0020).
 *
 * Targets are populated by the renderer on every frame in render order
 * (background stations first, foreground Artisan sprites last) in logical
 * world coordinates (the pixel-grid room, e.g. 320x192 on the stage).
 * `hitTestStage` walks them in reverse so foreground sprites win over the
 * station furniture behind them.
 *
 * The spec's three target kinds are kept; a fourth `station` kind preserves
 * the pre-existing behaviour of clicking station furniture that is not a
 * task scroll / lantern (Scroll Board frame, alcove body, Completed Shelf)
 * to filter the task list / select the station in the Atelier HUD.
 */
export type StageHitTarget =
  | {
      kind: 'artisan';
      artisanId: string;
      handle: string;
      activeTaskId: string | null;
      x: number;
      y: number;
      w: number;
      h: number;
    }
  | {
      kind: 'task';
      taskId: string;
      station: WorkshopStation;
      x: number;
      y: number;
      w: number;
      h: number;
    }
  | { kind: 'review_counter'; x: number; y: number; w: number; h: number }
  | { kind: 'station'; station: WorkshopStation; x: number; y: number; w: number; h: number };

/**
 * Renderer transform from logical world coordinates to CSS pixels inside the
 * canvas element: `css = world * scale + offset`. The renderer letterboxes
 * the room (integer-snapped scale, centred offsets), applies camera pan /
 * zoom / follow, and scales the backing store by devicePixelRatio with a
 * matching `ctx.scale(dpr, dpr)`. Because pointer events and
 * `getBoundingClientRect()` are both in CSS pixels, DPR cancels out and the
 * transform alone converts client coordinates back to the logical world.
 */
export interface StageTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export function toLogicalPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  transform: StageTransform,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const scale = transform.scale || 1;
  return {
    x: (clientX - rect.left - transform.offsetX) / scale,
    y: (clientY - rect.top - transform.offsetY) / scale,
  };
}

export function hitTestStage(
  targets: readonly StageHitTarget[],
  x: number,
  y: number,
): StageHitTarget | null {
  // Reverse render order: foreground Artisan sprites beat station furniture.
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i];
    if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) {
      return t;
    }
  }
  return null;
}

/** Stable identity for hover comparison across frames. */
export function stageHitTargetKey(target: StageHitTarget | null): string {
  if (!target) return '';
  switch (target.kind) {
    case 'artisan':
      return `artisan:${target.artisanId}`;
    case 'task':
      return `task:${target.taskId}`;
    case 'review_counter':
      return 'review_counter';
    case 'station':
      return `station:${target.station}:${target.x},${target.y}`;
  }
}
