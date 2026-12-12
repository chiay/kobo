import { describe, expect, it } from 'vitest';
import {
  CanvasPointerGesture,
  type PointerGestureSample,
} from '../workshop/useCanvasPointerControls';

function sample(overrides: Partial<PointerGestureSample> = {}): PointerGestureSample {
  return {
    pointerId: 1,
    isPrimary: true,
    pointerType: 'mouse',
    button: 0,
    clientX: 100,
    clientY: 100,
    ...overrides,
  };
}

describe('CanvasPointerGesture (M12)', () => {
  it('clean tap selects; small jitter neither pans nor blocks selection', () => {
    const g = new CanvasPointerGesture();
    expect(g.down(sample())).toBe(true);
    expect(g.move(sample({ clientX: 103, clientY: 101 }))).toBeNull();
    expect(g.up(sample({ clientX: 103, clientY: 101 }))).toEqual({ ended: true, select: true });
    expect(g.tracking).toBe(false);
  });

  it('drag out and back to the start does not select', () => {
    const g = new CanvasPointerGesture();
    g.down(sample());
    expect(g.move(sample({ clientX: 130 }))).toEqual({ dx: 30, dy: 0 });
    expect(g.move(sample({ clientX: 100 }))).toEqual({ dx: -30, dy: 0 });
    // Final distance is 0, but maxMovedDist/panned suppress the click.
    expect(g.up(sample())).toEqual({ ended: true, select: false });
  });

  it('pan deltas start only past the threshold', () => {
    const g = new CanvasPointerGesture();
    g.down(sample());
    expect(g.move(sample({ clientX: 104 }))).toBeNull();
    expect(g.move(sample({ clientX: 106 }))).toEqual({ dx: 2, dy: 0 });
    expect(g.up(sample({ clientX: 106 }))).toEqual({ ended: true, select: false });
  });

  it('right/middle mouse buttons neither pan nor select', () => {
    for (const button of [1, 2]) {
      const g = new CanvasPointerGesture();
      expect(g.down(sample({ button }))).toBe(false);
      expect(g.tracking).toBe(false);
      expect(g.move(sample({ button, clientX: 140 }))).toBeNull();
      expect(g.up(sample({ button }))).toEqual({ ended: false, select: false });
    }
  });

  it('non-left mouse release does not end a tracked left-button gesture', () => {
    const g = new CanvasPointerGesture();
    g.down(sample());
    expect(g.up(sample({ button: 2 }))).toEqual({ ended: false, select: false });
    expect(g.tracking).toBe(true);
    expect(g.up(sample())).toEqual({ ended: true, select: true });
  });

  it('second pointer is ignored and cannot jump the pan', () => {
    const g = new CanvasPointerGesture();
    expect(g.down(sample({ pointerId: 1, pointerType: 'touch' }))).toBe(true);
    expect(g.move(sample({ pointerId: 1, pointerType: 'touch', clientX: 110 }))).toEqual({
      dx: 10,
      dy: 0,
    });
    // Second finger lands and moves far away: all ignored.
    expect(
      g.down(sample({ pointerId: 2, isPrimary: false, pointerType: 'touch', clientX: 300 })),
    ).toBe(false);
    expect(
      g.move(sample({ pointerId: 2, isPrimary: false, pointerType: 'touch', clientX: 340 })),
    ).toBeNull();
    expect(g.up(sample({ pointerId: 2, isPrimary: false, pointerType: 'touch' }))).toEqual({
      ended: false,
      select: false,
    });
    // Primary continues from its own last position, no jump.
    expect(g.move(sample({ pointerId: 1, pointerType: 'touch', clientX: 112 }))).toEqual({
      dx: 2,
      dy: 0,
    });
    expect(g.up(sample({ pointerId: 1, pointerType: 'touch', clientX: 112 }))).toEqual({
      ended: true,
      select: false,
    });
  });

  it('non-primary pointer never starts a gesture', () => {
    const g = new CanvasPointerGesture();
    expect(g.down(sample({ pointerId: 7, isPrimary: false, pointerType: 'pen' }))).toBe(false);
    expect(g.tracking).toBe(false);
  });

  it('pointercancel ends the gesture without selecting', () => {
    const g = new CanvasPointerGesture();
    g.down(sample({ pointerType: 'touch' }));
    expect(g.cancel(sample({ pointerType: 'touch' }))).toEqual({ ended: true });
    expect(g.tracking).toBe(false);
    // A late pointerup for the cancelled pointer selects nothing.
    expect(g.up(sample({ pointerType: 'touch' }))).toEqual({ ended: false, select: false });
  });

  it("another pointer's cancel does not end the tracked gesture", () => {
    const g = new CanvasPointerGesture();
    g.down(sample({ pointerId: 1, pointerType: 'touch' }));
    expect(g.cancel(sample({ pointerId: 2, isPrimary: false, pointerType: 'touch' }))).toEqual({
      ended: false,
    });
    expect(g.tracking).toBe(true);
    expect(g.up(sample({ pointerId: 1, pointerType: 'touch' }))).toEqual({
      ended: true,
      select: true,
    });
  });

  it('a new gesture can start after the previous one ends', () => {
    const g = new CanvasPointerGesture();
    g.down(sample());
    g.up(sample());
    expect(g.down(sample({ clientX: 50, clientY: 50 }))).toBe(true);
    expect(g.up(sample({ clientX: 50, clientY: 50 }))).toEqual({ ended: true, select: true });
  });
});
