import { describe, expect, it } from 'vitest';
import {
  hitTestStage,
  toLogicalPoint,
  touchHitExpansion,
  type StageHitTarget,
} from '../workshop/hitTest';
import { buildWorkbenchDeskHitTargets, STAGE_LAYOUT } from '../workshop/workshopCanvasRenderer';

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

  it('scales by cssW/rect.width when the canvas box is squeezed below 260px (M14)', () => {
    // Viewport 200x140: renderer clamps its drawing size to 260x180, world
    // 320x192 at scale 1 centred => offsets (-30, -6). The browser squeezes
    // the 260x180 image into the 200x140 CSS box.
    const canvas = fakeCanvas({ left: 10, top: 20, width: 200, height: 140 });
    const transform = { scale: 1, offsetX: -30, offsetY: -6, cssW: 260, cssH: 180 };
    // World centre (160,96) -> renderer CSS (130,90) -> client
    // (10 + 130*200/260, 20 + 90*140/180) = (110, 90).
    expect(toLogicalPoint(canvas, 110, 90, transform)).toEqual({ x: 160, y: 96 });
    // World origin (0,0) -> renderer CSS (-30,-6) -> client off-box left/top.
    const origin = toLogicalPoint(canvas, 10 - 30 * (200 / 260), 20 - 6 * (140 / 180), transform);
    expect(origin.x).toBeCloseTo(0);
    expect(origin.y).toBeCloseTo(0);
  });

  it('is unchanged when cssW/cssH match the canvas box', () => {
    const canvas = fakeCanvas({ left: 0, top: 0, width: 640, height: 384 });
    const transform = { scale: 2, offsetX: 0, offsetY: 0, cssW: 640, cssH: 384 };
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

describe('hitTestStage z-order (M13)', () => {
  // Review Counter furniture footY 70, lantern slightly above it, mirroring
  // the renderer's z assignment.
  const counter: StageHitTarget = {
    kind: 'station',
    station: 'review_counter',
    x: 256,
    y: 40,
    w: 48,
    h: 32,
    z: 70,
  };
  const lantern: StageHitTarget = { kind: 'review_counter', x: 287, y: 41, w: 12, h: 14, z: 70.5 };

  it('Artisan behind the counter (smaller footY) loses to the lantern', () => {
    const behind: StageHitTarget = {
      kind: 'artisan',
      artisanId: 'art-behind',
      handle: 'behind',
      activeTaskId: null,
      x: 284,
      y: 14,
      w: 16,
      h: 32,
      z: 46,
    };
    // (293, 45) is inside counter, lantern, and the sprite, but the sprite
    // is drawn before (behind) both.
    expect(hitTestStage([counter, lantern, behind], 293, 45)).toMatchObject({
      kind: 'review_counter',
    });
    // Array order does not matter when z is present.
    expect(hitTestStage([behind, lantern, counter], 293, 45)).toMatchObject({
      kind: 'review_counter',
    });
  });

  it('Artisan in front of the counter (larger footY) wins over the lantern', () => {
    const front: StageHitTarget = {
      kind: 'artisan',
      artisanId: 'art-front',
      handle: 'front',
      activeTaskId: null,
      x: 284,
      y: 44,
      w: 16,
      h: 32,
      z: 76,
    };
    expect(hitTestStage([counter, lantern, front], 293, 48)).toMatchObject({
      kind: 'artisan',
      handle: 'front',
    });
  });

  it('task scroll sits above its furniture but below a foreground Artisan', () => {
    const board: StageHitTarget = {
      kind: 'station',
      station: 'scroll_board',
      x: 16,
      y: 36,
      w: 48,
      h: 36,
      z: 70,
    };
    const scroll: StageHitTarget = {
      kind: 'task',
      taskId: 'task-1',
      station: 'scroll_board',
      x: 23,
      y: 44,
      w: 5,
      h: 7,
      z: 70.5,
    };
    const front: StageHitTarget = {
      kind: 'artisan',
      artisanId: 'art-1',
      handle: 'scribe',
      activeTaskId: null,
      x: 18,
      y: 40,
      w: 16,
      h: 32,
      z: 72,
    };
    expect(hitTestStage([board, scroll], 25, 47)).toMatchObject({ kind: 'task' });
    expect(hitTestStage([board, scroll, front], 25, 47)).toMatchObject({ kind: 'artisan' });
  });

  it('overlapping scrolls at equal z resolve deterministically to the later entry', () => {
    const first: StageHitTarget = {
      kind: 'task',
      taskId: 'task-a',
      station: 'scroll_board',
      x: 23,
      y: 44,
      w: 5,
      h: 7,
      z: 70.5,
    };
    const second: StageHitTarget = { ...first, taskId: 'task-b' };
    expect(hitTestStage([first, second], 25, 47)).toMatchObject({ taskId: 'task-b' });
    expect(hitTestStage([second, first], 25, 47)).toMatchObject({ taskId: 'task-a' });
  });
});

describe('buildWorkbenchDeskHitTargets (M13)', () => {
  it('emits one desk target per alcove, from the first busy Artisan', () => {
    const targets = buildWorkbenchDeskHitTargets(
      [
        { activeTaskId: 'task-1', station: 'workbenches', alcove: 'forge' },
        { activeTaskId: 'task-2', station: 'workbenches', alcove: 'forge' },
        { activeTaskId: 'task-3', station: 'workbenches', alcove: 'alchemy' },
        { activeTaskId: null, station: 'workbenches', alcove: 'carpentry' },
        { activeTaskId: 'task-4', station: 'review_counter', alcove: 'scriptorium' },
      ],
      STAGE_LAYOUT,
    );
    expect(targets).toHaveLength(2);
    expect(targets[0]).toMatchObject({
      kind: 'task',
      taskId: 'task-1',
      station: 'workbenches',
      x: STAGE_LAYOUT.alcoves.forge.x + 18,
      y: STAGE_LAYOUT.alcoves.forge.y + 30,
      w: 72,
      h: 30,
      z: STAGE_LAYOUT.alcoves.forge.y + 84.5,
    });
    expect(targets[1]).toMatchObject({ kind: 'task', taskId: 'task-3' });
  });
});

describe('hitTestStage touch expansion (M16)', () => {
  const scroll: StageHitTarget = {
    kind: 'task',
    taskId: 'task-1',
    station: 'scroll_board',
    x: 90,
    y: 52,
    w: 5,
    h: 7,
    z: 70.5,
  };

  it('tap 3px outside a 5x7 scroll hits with touch expansion, misses without', () => {
    // (98, 55) is 3 logical px right of the scroll's right edge (95).
    expect(hitTestStage([scroll], 98, 55)).toBeNull();
    const expansion = (t: StageHitTarget) => touchHitExpansion(t, 2);
    expect(expansion(scroll)).toBe(3.5);
    expect(hitTestStage([scroll], 98, 55, { expansion })).toMatchObject({
      kind: 'task',
      taskId: 'task-1',
    });
    // Beyond the expanded reach still misses.
    expect(hitTestStage([scroll], 99, 55, { expansion })).toBeNull();
  });

  it('expanded scroll beats the exact station furniture it sits on', () => {
    const board: StageHitTarget = {
      kind: 'station',
      station: 'scroll_board',
      x: 84,
      y: 42,
      w: 48,
      h: 36,
      z: 76,
    };
    // (98, 55) is inside the board and 3px outside the scroll: a touch
    // near-miss for the scroll, not a board tap.
    expect(hitTestStage([board, scroll], 98, 55)).toMatchObject({ kind: 'station' });
    expect(
      hitTestStage([board, scroll], 98, 55, {
        expansion: (t) => touchHitExpansion(t, 2),
      }),
    ).toMatchObject({ kind: 'task', taskId: 'task-1' });
    // Far from the scroll, the board still wins with expansion on.
    expect(
      hitTestStage([board, scroll], 120, 70, {
        expansion: (t) => touchHitExpansion(t, 2),
      }),
    ).toMatchObject({ kind: 'station' });
  });

  it('exact Artisan hit beats an expanded scroll, even at higher z', () => {
    const artisan: StageHitTarget = {
      kind: 'artisan',
      artisanId: 'art-1',
      handle: 'smith',
      activeTaskId: null,
      x: 96,
      y: 40,
      w: 16,
      h: 32,
      z: 72,
    };
    // (98, 55) is inside the sprite and 3px outside the higher-z scroll.
    const highScroll: StageHitTarget = { ...scroll, z: 99 };
    expect(hitTestStage([highScroll, artisan], 98, 55, { expansion: 6 })).toMatchObject({
      kind: 'artisan',
      handle: 'smith',
    });
  });

  it('expanded hits resolve to the nearest target', () => {
    const near: StageHitTarget = { ...scroll, taskId: 'near', x: 90, z: 10 };
    const far: StageHitTarget = { ...scroll, taskId: 'far', x: 102, z: 99 };
    // (97, 55): 2px from `near` (edge 95), 5px from `far` (edge 102).
    expect(hitTestStage([far, near], 97, 55, { expansion: 6 })).toMatchObject({
      taskId: 'near',
    });
  });

  it('touchHitExpansion grows small targets to 24 CSS px and leaves large ones', () => {
    expect(touchHitExpansion(scroll, 1)).toBe(9.5);
    expect(touchHitExpansion({ kind: 'review_counter', x: 0, y: 0, w: 12, h: 14 }, 1)).toBe(6);
    expect(
      touchHitExpansion({ kind: 'station', station: 'workbenches', x: 0, y: 0, w: 40, h: 32 }, 1),
    ).toBe(0);
    expect(touchHitExpansion(scroll, 4)).toBe(0.5);
  });
});
