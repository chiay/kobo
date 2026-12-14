import type { TourPlacement } from './tourSteps';

export interface RectLike {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PopoverPositionParams {
  targetRect: RectLike | null;
  popoverSize: { width: number; height: number };
  viewport: { width: number; height: number };
  preferredPlacement: TourPlacement;
  margin?: number;
  gap?: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
  centered: boolean;
  placement: TourPlacement;
}

type SidePlacement = Exclude<TourPlacement, 'center'>;

const PLACEMENT_FALLBACK_ORDER: Record<SidePlacement, readonly SidePlacement[]> = {
  bottom: ['bottom', 'top', 'right', 'left'],
  top: ['top', 'bottom', 'right', 'left'],
  right: ['right', 'left', 'bottom', 'top'],
  left: ['left', 'right', 'bottom', 'top'],
};

function hasPositiveSize(rect: RectLike | null | undefined): rect is RectLike {
  return (
    rect != null &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function clampAxis(value: number, size: number, viewportSize: number, margin: number): number {
  const min = margin;
  const max = viewportSize - size - margin;
  if (max < min) {
    return Math.max(0, Math.round((viewportSize - size) / 2));
  }
  return Math.round(Math.min(Math.max(value, min), max));
}

export function computeSpotlightRect(
  targetRect: RectLike | null,
  padding = 6,
  viewport?: { width: number; height: number },
): SpotlightRect | null {
  if (!hasPositiveSize(targetRect)) return null;
  const pad = Math.max(0, padding);
  const rawTop = targetRect.top - pad;
  const rawLeft = targetRect.left - pad;
  const rawBottom = targetRect.top + targetRect.height + pad;
  const rawRight = targetRect.left + targetRect.width + pad;

  const top = Math.max(0, rawTop);
  const left = Math.max(0, rawLeft);
  const bottom = viewport ? Math.min(viewport.height, rawBottom) : rawBottom;
  const right = viewport ? Math.min(viewport.width, rawRight) : rawRight;

  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  if (width <= 0 || height <= 0) return null;

  return { top, left, width, height };
}

function fitsOnSide(
  side: SidePlacement,
  target: RectLike,
  popoverSize: { width: number; height: number },
  viewport: { width: number; height: number },
  margin: number,
  gap: number,
): boolean {
  switch (side) {
    case 'bottom':
      return viewport.height - (target.top + target.height) - gap - margin >= popoverSize.height;
    case 'top':
      return target.top - gap - margin >= popoverSize.height;
    case 'right':
      return viewport.width - (target.left + target.width) - gap - margin >= popoverSize.width;
    case 'left':
      return target.left - gap - margin >= popoverSize.width;
  }
}

function positionForSide(
  side: SidePlacement,
  target: RectLike,
  popoverSize: { width: number; height: number },
  viewport: { width: number; height: number },
  margin: number,
  gap: number,
): { top: number; left: number } {
  const targetCenterX = target.left + target.width / 2;
  const targetCenterY = target.top + target.height / 2;

  switch (side) {
    case 'bottom':
      return {
        top: clampAxis(
          target.top + target.height + gap,
          popoverSize.height,
          viewport.height,
          margin,
        ),
        left: clampAxis(
          targetCenterX - popoverSize.width / 2,
          popoverSize.width,
          viewport.width,
          margin,
        ),
      };
    case 'top':
      return {
        top: clampAxis(
          target.top - gap - popoverSize.height,
          popoverSize.height,
          viewport.height,
          margin,
        ),
        left: clampAxis(
          targetCenterX - popoverSize.width / 2,
          popoverSize.width,
          viewport.width,
          margin,
        ),
      };
    case 'right':
      return {
        top: clampAxis(
          targetCenterY - popoverSize.height / 2,
          popoverSize.height,
          viewport.height,
          margin,
        ),
        left: clampAxis(
          target.left + target.width + gap,
          popoverSize.width,
          viewport.width,
          margin,
        ),
      };
    case 'left':
      return {
        top: clampAxis(
          targetCenterY - popoverSize.height / 2,
          popoverSize.height,
          viewport.height,
          margin,
        ),
        left: clampAxis(
          target.left - gap - popoverSize.width,
          popoverSize.width,
          viewport.width,
          margin,
        ),
      };
  }
}

export function computePopoverPosition(params: PopoverPositionParams): PopoverPosition {
  const { targetRect, popoverSize, viewport, preferredPlacement, margin = 16, gap = 12 } = params;

  if (!hasPositiveSize(targetRect) || preferredPlacement === 'center') {
    return {
      top: clampAxis(
        (viewport.height - popoverSize.height) / 2,
        popoverSize.height,
        viewport.height,
        margin,
      ),
      left: clampAxis(
        (viewport.width - popoverSize.width) / 2,
        popoverSize.width,
        viewport.width,
        margin,
      ),
      centered: true,
      placement: 'center',
    };
  }

  const candidates = PLACEMENT_FALLBACK_ORDER[preferredPlacement];
  for (const side of candidates) {
    if (fitsOnSide(side, targetRect, popoverSize, viewport, margin, gap)) {
      const coords = positionForSide(side, targetRect, popoverSize, viewport, margin, gap);
      return { ...coords, centered: false, placement: side };
    }
  }

  const fallbackCoords = positionForSide(
    preferredPlacement,
    targetRect,
    popoverSize,
    viewport,
    margin,
    gap,
  );
  return { ...fallbackCoords, centered: false, placement: preferredPlacement };
}
