import { describe, expect, it } from 'vitest';
import { hitTestStage, toLogicalPoint, type StageHitTarget } from '../workshop/hitTest';

function fakeCanvas(rect: { left: number; top: number; width: number; height: number }) {
  return {
    getBoundingClientRect: () => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }),
  } as unknown as HTMLCanvasElement;
}

describe('toLogicalPoint', () => {
  it('inverts letterboxing, integer scale, and camera pan offsets', () => {
    // Stage world 320x192 at scale 2 = 640x384 inside an 800x440 canvas,
    // centred with pan: offsets (80, 28) in CSS pixels.
    const canvas = fakeCanvas({ left: 100, top: 50, width: 800, height: 440 });
    const transform = { scale: 2, offsetX: 80, offsetY: 28 };
    // World (0,0) -> client (100+80, 50+28)
    expect(toLogicalPoint(canvas, 180, 78, transform)).toEqual({ x: 0, y: 0 });
    // World (160,96) centre -> client (100+80+320, 50+28+192)
    expect(toLogicalPoint(canvas, 500, 270, transform)).toEqual({ x: 160, y: 96 });
    // Letterbox margin maps outside the world.
    expect(toLogicalPoint(canvas, 100, 50, transform).x).toBeLessThan(0);
  });

  it('is DPR-independent (CSS-pixel transform)', () => {
    const canvas = fakeCanvas({ left: 0, top: 0, width: 640, height: 384 });
    const transform = { scale: 2, offsetX: 0, offsetY: 0 };
    expect(toLogicalPoint(canvas, 64, 32, transform)).toEqual({ x: 32, y: 16 });
  });
});

describe('hitTestStage', () => {
  const targets: StageHitTarget[] = [
    { kind: 'station', station: 'workbenches', x: 84, y: 42, w: 40, h: 32 },
    { kind: 'task', taskId: 'task-1', station: 'workbenches', x: 90, y: 52, w: 24, h: 10 },
    { kind: 'review_counter', x: 287, y: 41, w: 12, h: 14 },
    {
      kind: 'artisan',
      artisanId: 'art-1',
      handle: 'smith',
      activeTaskId: 'task-1',
      x: 96,
      y: 56,
      w: 16,
      h: 32,
    },
  ];

  it('foreground Artisan sprite beats overlapping workbench task scroll', () => {
    // (100, 60) is inside station, task scroll, and artisan sprite.
    expect(hitTestStage(targets, 100, 60)).toMatchObject({ kind: 'artisan', handle: 'smith' });
  });

  it('task scroll beats station furniture where the sprite is not', () => {
    expect(hitTestStage(targets, 92, 54)).toMatchObject({ kind: 'task', taskId: 'task-1' });
  });

  it('hits the review counter lantern and falls back to station', () => {
    expect(hitTestStage(targets, 293, 48)).toMatchObject({ kind: 'review_counter' });
    expect(hitTestStage(targets, 86, 44)).toMatchObject({
      kind: 'station',
      station: 'workbenches',
    });
  });

  it('returns null outside every target', () => {
    expect(hitTestStage(targets, 10, 10)).toBeNull();
    expect(hitTestStage([], 100, 60)).toBeNull();
  });
});
