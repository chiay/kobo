import type { WorkshopStation } from '@kobo/shared';

/**
 * Canvas2D stage hit-testing (Living Workshop, ADR 0020).
 *
 * Targets are populated by the renderer on every frame in logical world
 * coordinates (the pixel-grid room, e.g. 320x192 on the stage). Each target
 * carries a `z` equal to the footY its drawable is depth-sorted by (task
 * scrolls / the Review Counter lantern sit slightly above their furniture),
 * and `hitTestStage` picks the highest-z target containing the point, so
 * hit priority matches the visual stacking: an Artisan standing behind the
 * Review Counter loses to the lantern, one in front wins. Targets without
 * `z` (legacy callers/tests) fall back to array order, later entries on top.
 *
 * The spec's three target kinds are kept; a fourth `station` kind preserves
 * the pre-existing behaviour of clicking station furniture that is not a
 * task scroll / lantern (Scroll Board frame, alcove body, Completed Shelf)
 * to filter the task list / select the station in the Atelier HUD.
 */
interface StageHitRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Depth-sort footY of the drawable; higher is drawn later (in front). */
  z?: number;
}

export type StageHitTarget =
  | (StageHitRect & {
      kind: 'artisan';
      artisanId: string;
      handle: string;
      activeTaskId: string | null;
    })
  | (StageHitRect & { kind: 'task'; taskId: string; station: WorkshopStation })
  | (StageHitRect & { kind: 'review_counter' })
  | (StageHitRect & { kind: 'station'; station: WorkshopStation });

/**
 * Renderer transform from logical world coordinates to CSS pixels inside the
 * canvas element: `css = world * scale + offset`. The renderer letterboxes
 * the room (integer-snapped scale, centred offsets), applies camera pan /
 * zoom / follow, and scales the backing store by devicePixelRatio with a
 * matching `ctx.scale(dpr, dpr)`. Because pointer events and
 * `getBoundingClientRect()` are both in CSS pixels, DPR cancels out and the
 * transform alone converts client coordinates back to the logical world.
 *
 * `cssW`/`cssH` are the renderer's CSS-pixel drawing size. The renderer
 * clamps them to a minimum (260x180), so on a narrower viewport the canvas
 * CSS box is smaller than the drawing size and the browser squeezes the
 * image; `toLogicalPoint` scales client coordinates by `cssW/rect.width`
 * (resp. height) so hit-testing tracks the squeezed visual exactly.
 */
export interface StageTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  cssW?: number;
  cssH?: number;
}

export function toLogicalPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  transform: StageTransform,
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const scale = transform.scale || 1;
  const ratioX =
    transform.cssW && transform.cssW > 0 && rect.width > 0 ? transform.cssW / rect.width : 1;
  const ratioY =
    transform.cssH && transform.cssH > 0 && rect.height > 0 ? transform.cssH / rect.height : 1;
  return {
    x: ((clientX - rect.left) * ratioX - transform.offsetX) / scale,
    y: ((clientY - rect.top) * ratioY - transform.offsetY) / scale,
  };
}

export interface HitTestOptions {
  /**
   * Extra reach in logical pixels beyond each target's rect, for coarse
   * (touch) pointers whose fingertip is much larger than e.g. a 5x7 task
   * scroll. Either a fixed radius or a per-target radius (see
   * `touchHitExpansion`). Priority: exact non-station hits first, then the
   * nearest expanded non-station hit, then station furniture — scrolls and
   * the lantern sit inside their station's rect, so an exact station hit
   * must not swallow a near-miss tap meant for them. Expanded hits resolve
   * to the nearest target, then highest z, then latest array entry.
   */
  expansion?: number | ((target: StageHitTarget) => number);
}

/** Minimum comfortable touch target size in CSS pixels. */
export const MIN_TOUCH_TARGET_CSS_PX = 24;

/**
 * Logical-pixel expansion that grows `target`'s smaller dimension to
 * `MIN_TOUCH_TARGET_CSS_PX` CSS pixels at the given effective scale
 * (logical px -> on-screen CSS px). Zero when already large enough.
 */
export function touchHitExpansion(target: StageHitTarget, effectiveScale: number): number {
  const scale = effectiveScale > 0 && Number.isFinite(effectiveScale) ? effectiveScale : 1;
  const minDim = Math.min(target.w, target.h);
  return Math.max(0, (MIN_TOUCH_TARGET_CSS_PX / scale - minDim) / 2);
}

function targetZ(target: StageHitTarget): number {
  return target.z ?? Number.NEGATIVE_INFINITY;
}

/** True when `candidate` (at `candidateIdx`) stacks above `best`. */
function stacksAbove(
  candidate: StageHitTarget,
  candidateIdx: number,
  best: StageHitTarget,
  bestIdx: number,
): boolean {
  const cz = targetZ(candidate);
  const bz = targetZ(best);
  return cz > bz || (cz === bz && candidateIdx > bestIdx);
}

export function hitTestStage(
  targets: readonly StageHitTarget[],
  x: number,
  y: number,
  options?: HitTestOptions,
): StageHitTarget | null {
  let best: StageHitTarget | null = null;
  let bestIdx = -1;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) {
      if (!best || stacksAbove(t, i, best, bestIdx)) {
        best = t;
        bestIdx = i;
      }
    }
  }
  if (best && best.kind !== 'station') return best;

  const expansion = options?.expansion;
  if (expansion === undefined) return best;
  let expanded: StageHitTarget | null = null;
  let expandedIdx = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const reach = typeof expansion === 'function' ? expansion(t) : expansion;
    if (!(reach > 0) || !Number.isFinite(reach)) continue;
    const dx = Math.max(t.x - x, 0, x - (t.x + t.w));
    const dy = Math.max(t.y - y, 0, y - (t.y + t.h));
    const dist = Math.hypot(dx, dy);
    // dist 0 is an exact hit, already resolved above.
    if (dist === 0 || dist > reach) continue;
    if (
      dist < bestDist ||
      (dist === bestDist && expanded !== null && stacksAbove(t, i, expanded, expandedIdx))
    ) {
      expanded = t;
      expandedIdx = i;
      bestDist = dist;
    }
  }
  if (expanded && expanded.kind !== 'station') return expanded;
  return best ?? expanded;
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
