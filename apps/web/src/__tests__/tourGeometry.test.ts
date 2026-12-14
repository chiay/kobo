import { afterEach, describe, expect, it, vi } from 'vitest';
import { computePopoverPosition, computeSpotlightRect } from '../tour/tourGeometry';
import {
  clearTourState,
  readTourState,
  TOUR_SCHEMA_VERSION,
  TOUR_STORAGE_KEY,
  writeTourState,
} from '../tour/tourStorage';

describe('computeSpotlightRect', () => {
  it('pads a positive bounding rect using default and custom padding', () => {
    expect(computeSpotlightRect({ top: 100, left: 200, width: 120, height: 40 })).toEqual({
      top: 94,
      left: 194,
      width: 132,
      height: 52,
    });

    expect(computeSpotlightRect({ top: 50, left: 60, width: 80, height: 30 }, 10)).toEqual({
      top: 40,
      left: 50,
      width: 100,
      height: 50,
    });
  });

  it('clamps padded bounds to the viewport when provided', () => {
    expect(
      computeSpotlightRect({ top: 2, left: 3, width: 100, height: 40 }, 8, {
        width: 105,
        height: 45,
      }),
    ).toEqual({
      top: 0,
      left: 0,
      width: 105,
      height: 45,
    });
  });

  it('returns null for missing, zero-sized, non-finite, or completely offscreen rects', () => {
    expect(computeSpotlightRect(null)).toBeNull();
    expect(computeSpotlightRect({ top: 20, left: 20, width: 0, height: 40 })).toBeNull();
    expect(computeSpotlightRect({ top: 20, left: 20, width: 40, height: 0 })).toBeNull();
    expect(computeSpotlightRect({ top: 20, left: 20, width: -10, height: 20 })).toBeNull();
    expect(computeSpotlightRect({ top: Number.NaN, left: 0, width: 50, height: 50 })).toBeNull();
    expect(
      computeSpotlightRect({ top: 900, left: 20, width: 100, height: 40 }, 6, {
        width: 800,
        height: 600,
      }),
    ).toBeNull();
  });
});

describe('computePopoverPosition', () => {
  const viewport = { width: 1280, height: 720 };
  const popoverSize = { width: 320, height: 180 };

  it('places the popover on the preferred side when space is available', () => {
    const pos = computePopoverPosition({
      targetRect: { top: 80, left: 500, width: 120, height: 40 },
      popoverSize,
      viewport,
      preferredPlacement: 'bottom',
    });

    expect(pos.centered).toBe(false);
    expect(pos.placement).toBe('bottom');
    expect(pos.top).toBe(132); // 80 + 40 + default gap 12
    expect(pos.left).toBe(400); // centered horizontally on target (560 - 160)
  });

  it('flips to the opposite side when the preferred side lacks room', () => {
    const nearBottom = computePopoverPosition({
      targetRect: { top: 640, left: 480, width: 140, height: 44 },
      popoverSize,
      viewport,
      preferredPlacement: 'bottom',
    });
    expect(nearBottom.centered).toBe(false);
    expect(nearBottom.placement).toBe('top');
    expect(nearBottom.top).toBe(448); // 640 - 12 - 180

    const nearTop = computePopoverPosition({
      targetRect: { top: 20, left: 480, width: 140, height: 40 },
      popoverSize,
      viewport,
      preferredPlacement: 'top',
    });
    expect(nearTop.centered).toBe(false);
    expect(nearTop.placement).toBe('bottom');
    expect(nearTop.top).toBe(72);

    const nearRight = computePopoverPosition({
      targetRect: { top: 300, left: 1120, width: 120, height: 40 },
      popoverSize,
      viewport,
      preferredPlacement: 'right',
    });
    expect(nearRight.centered).toBe(false);
    expect(nearRight.placement).toBe('left');
    expect(nearRight.left).toBe(788); // 1120 - 12 - 320

    const nearLeft = computePopoverPosition({
      targetRect: { top: 300, left: 20, width: 100, height: 40 },
      popoverSize,
      viewport,
      preferredPlacement: 'left',
    });
    expect(nearLeft.centered).toBe(false);
    expect(nearLeft.placement).toBe('right');
    expect(nearLeft.left).toBe(132);
  });

  it('clamps popover coordinates inside viewport margins on desktop and mobile', () => {
    const nearEdge = computePopoverPosition({
      targetRect: { top: 60, left: 1210, width: 50, height: 32 },
      popoverSize,
      viewport,
      preferredPlacement: 'bottom',
      margin: 16,
    });
    expect(nearEdge.left).toBe(1280 - 320 - 16);
    expect(nearEdge.left + popoverSize.width).toBeLessThanOrEqual(viewport.width - 16);
    expect(nearEdge.top).toBeGreaterThanOrEqual(16);

    const narrowMobile = computePopoverPosition({
      targetRect: { top: 40, left: 10, width: 340, height: 400 },
      popoverSize: { width: 340, height: 220 },
      viewport: { width: 360, height: 640 },
      preferredPlacement: 'bottom',
      margin: 16,
    });
    expect(narrowMobile.left).toBeGreaterThanOrEqual(0);
    expect(narrowMobile.left + 340).toBeLessThanOrEqual(360);
    expect(narrowMobile.top).toBeGreaterThanOrEqual(16);
    expect(narrowMobile.top + 220).toBeLessThanOrEqual(640 - 16);
  });

  it('centers the popover cleanly when targetRect is missing, zero-sized, or center-preferred', () => {
    const missing = computePopoverPosition({
      targetRect: null,
      popoverSize,
      viewport,
      preferredPlacement: 'bottom',
    });
    expect(missing).toEqual({
      top: 270,
      left: 480,
      centered: true,
      placement: 'center',
    });

    const zeroRect = computePopoverPosition({
      targetRect: { top: 0, left: 0, width: 0, height: 0 },
      popoverSize,
      viewport,
      preferredPlacement: 'bottom',
    });
    expect(zeroRect.centered).toBe(true);
    expect(zeroRect.placement).toBe('center');

    const explicitCenter = computePopoverPosition({
      targetRect: { top: 80, left: 100, width: 120, height: 40 },
      popoverSize,
      viewport,
      preferredPlacement: 'center',
    });
    expect(explicitCenter.centered).toBe(true);
    expect(explicitCenter.placement).toBe('center');
  });
});

describe('tourStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem(TOUR_STORAGE_KEY);
  });

  it('returns null when no tour state is stored and round-trips valid state', () => {
    expect(readTourState()).toBeNull();

    writeTourState({ status: 'completed', track: 'full' });
    expect(readTourState()).toEqual({
      status: 'completed',
      track: 'full',
      version: TOUR_SCHEMA_VERSION,
    });

    writeTourState({ status: 'skipped' });
    expect(readTourState()).toEqual({
      status: 'skipped',
      version: TOUR_SCHEMA_VERSION,
    });

    clearTourState();
    expect(readTourState()).toBeNull();
  });

  it('ignores corrupted JSON, wrong schema versions, and invalid shapes', () => {
    window.localStorage.setItem(TOUR_STORAGE_KEY, '{not-valid-json');
    expect(readTourState()).toBeNull();

    window.localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(['completed']));
    expect(readTourState()).toBeNull();

    window.localStorage.setItem(
      TOUR_STORAGE_KEY,
      JSON.stringify({ status: 'completed', track: 'quick', version: TOUR_SCHEMA_VERSION + 1 }),
    );
    expect(readTourState()).toBeNull();

    window.localStorage.setItem(
      TOUR_STORAGE_KEY,
      JSON.stringify({ status: 'completed', track: 'quick', version: 0 }),
    );
    expect(readTourState()).toBeNull();

    window.localStorage.setItem(
      TOUR_STORAGE_KEY,
      JSON.stringify({ status: 'unknown', version: TOUR_SCHEMA_VERSION }),
    );
    expect(readTourState()).toBeNull();

    window.localStorage.setItem(
      TOUR_STORAGE_KEY,
      JSON.stringify({ status: 'completed', track: 'mega', version: TOUR_SCHEMA_VERSION }),
    );
    expect(readTourState()).toBeNull();
  });

  it('degrades cleanly without throwing when localStorage throws', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });

    expect(() => readTourState()).not.toThrow();
    expect(readTourState()).toBeNull();
    expect(() => writeTourState({ status: 'skipped', track: 'quick' })).not.toThrow();
    expect(() => clearTourState()).not.toThrow();

    expect(getSpy).toHaveBeenCalled();
    expect(setSpy).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalled();
  });
});
