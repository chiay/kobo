import type { ResolvedSpriteConfig, SpriteArchetype } from '@kobo/shared';
import { createSafeCanvas, createShadingRamp, px, SKIN_TONE_HEX } from './pixelPalette';

export const SPRITE_W = 32;
export const SPRITE_H = 64;
export const FRAMES_PER_ROW = 4;

export const SPRITE_ANIM_ROWS = [
  'walk_down',
  'walk_up',
  'walk_left',
  'walk_right',
  'craft_blacksmith',
  'craft_scribe',
  'craft_carpenter',
  'craft_alchemist',
  'carry',
  'idle_rest',
  'celebrate',
  'flustered',
] as const;

export type SpriteAnimRow = (typeof SPRITE_ANIM_ROWS)[number];

export interface CompiledArtisanSheet {
  canvas: HTMLCanvasElement;
  rowIndex: Record<SpriteAnimRow, number>;
}

const sheetCache = new Map<string, CompiledArtisanSheet>();

const ROW_INDEX = Object.fromEntries(SPRITE_ANIM_ROWS.map((name, idx) => [name, idx])) as Record<
  SpriteAnimRow,
  number
>;

export function selectAnimRowForState(
  archetype: SpriteArchetype,
  animationState: string,
  errandPhase: string | undefined,
  moving: boolean,
  facing: 'down' | 'up' | 'left' | 'right' = 'down',
): SpriteAnimRow {
  if (moving) {
    if (
      errandPhase === 'carry_to_alcove' ||
      errandPhase === 'carry_to_review' ||
      errandPhase === 'carry_to_shelf'
    ) {
      return 'carry';
    }
    return `walk_${facing}`;
  }
  if (animationState === 'crafting') return `craft_${archetype}`;
  if (animationState === 'celebrating') return 'celebrate';
  if (animationState === 'failed_flustered') return 'flustered';
  if (animationState === 'walking') return `walk_${facing}`;
  return 'idle_rest';
}

/**
 * 32x64 kajiya artisan, authored at twice the previous texel resolution so
 * hachimaki, tasuki cords, maekake apron, face and trade tool read at the
 * default stage scale (concept sheets 01/04). Identity stays in coat
 * (primary) + tasuki/hachimaki/obi (accent); apron, momohiki, tabi and
 * waraji are shared workshop kit.
 */
function drawCharacterFrame(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  resolved: ResolvedSpriteConfig,
  row: SpriteAnimRow,
  frame: number,
) {
  const coat = createShadingRamp(resolved.primaryColor);
  const accent = createShadingRamp(resolved.accentColor);
  const skin = createShadingRamp(SKIN_TONE_HEX[resolved.skinTone]);
  const hair = createShadingRamp(resolved.hairColor);
  const apron = createShadingRamp('#2e3440');
  const momohiki = createShadingRamp('#3a4152');
  const r = (x: number, y: number, w: number, h: number, c: string) =>
    px(ctx, ox + x, oy + y, w, h, c);

  const isWalking = row.startsWith('walk_') || row === 'carry';
  const isCraft = row.startsWith('craft_');
  const isUp = row === 'walk_up';
  const isLeft = row === 'walk_left';
  const isRight = row === 'walk_right';
  const isCelebrate = row === 'celebrate';
  const isFlustered = row === 'flustered';
  const isRest = row === 'idle_rest';
  const walkStep = isWalking ? (frame === 1 ? -1 : frame === 3 ? 1 : 0) : 0;
  const bob =
    isCelebrate && frame % 2 === 1 ? -4 : (isWalking || isCraft) && frame % 2 === 1 ? -2 : 0;

  // Ground shadow
  r(5, 59, 22, 4, 'rgba(15, 10, 8, 0.42)');
  r(8, 58, 16, 2, 'rgba(15, 10, 8, 0.30)');

  // Momohiki (baggy, tied at ankle) + tabi + waraji
  const legY = 48;
  for (const [lx, step] of [
    [7, walkStep < 0 ? -2 : 0],
    [18, walkStep > 0 ? -2 : 0],
  ] as const) {
    const ly = legY + step;
    r(lx, ly, 8, 9, momohiki.outline);
    r(lx + 1, ly, 6, 8, momohiki.midtone);
    r(lx + 1, ly + 1, 3, 6, momohiki.highlight);
    r(lx + 5, ly + 2, 2, 6, momohiki.shadow);
    r(lx + 1, ly + 8, 6, 1, momohiki.outline); // ankle tie
    r(lx + 2, ly + 9, 4, 2, '#e8e0cc'); // tabi
    r(lx, ly + 11, 8, 2, '#b98d4f'); // waraji sole
    r(lx, ly + 12, 8, 1, '#8a6535');
    r(lx + 3, ly + 10, 2, 2, '#6b4423'); // thong
  }

  // Work kimono torso
  const by = 28 + bob;
  r(6, by, 20, 22, coat.outline);
  r(7, by + 1, 18, 20, coat.midtone);
  r(7, by + 1, 8, 9, coat.highlight);
  r(19, by + 4, 6, 17, coat.shadow);
  r(7, by + 18, 18, 3, coat.shadow); // hem shade
  if (!isUp) {
    // V-collar over undyed under-kimono + skin
    r(12, by + 1, 8, 7, '#e8e0cc');
    r(14, by + 1, 4, 5, skin.shadow);
    r(15, by + 1, 2, 3, skin.midtone);
    r(10, by + 1, 2, 9, coat.outline);
    r(20, by + 1, 2, 9, coat.outline);
    r(11, by + 3, 2, 6, coat.shadow);
    r(19, by + 3, 2, 6, coat.highlight);
    // Tasuki X cords with knot
    for (let i = 0; i < 5; i++) {
      r(8 + i * 2, by + 4 + i, 3, 2, accent.midtone);
      r(21 - i * 2, by + 4 + i, 3, 2, accent.shadow);
    }
    r(14, by + 7, 4, 4, accent.highlight);
    r(15, by + 8, 2, 2, accent.outline);
  } else {
    // Happi crest on the back
    r(11, by + 5, 10, 10, accent.midtone);
    r(13, by + 7, 6, 6, coat.midtone);
    r(15, by + 8, 2, 4, accent.highlight);
    r(14, by + 9, 4, 2, accent.highlight);
  }
  // Obi sash + maekake apron with stitched pocket and crest stitch
  r(6, by + 12, 20, 4, accent.outline);
  r(7, by + 13, 18, 2, accent.midtone);
  r(7, by + 13, 8, 1, accent.highlight);
  if (!isUp) {
    r(8, by + 16, 16, 9, apron.outline);
    r(9, by + 16, 14, 8, apron.midtone);
    r(9, by + 16, 14, 2, apron.highlight);
    r(20, by + 18, 3, 6, apron.shadow);
    r(11, by + 20, 10, 1, accent.shadow); // pocket stitch
    r(11, by + 23, 10, 1, accent.shadow);
    r(14, by + 18, 4, 2, '#c73e2e'); // vermillion workshop mark
  }

  // Arms: tied-back sleeves, bare forearms, hands
  const swing = isWalking ? walkStep * 2 : 0;
  const arm = (x: number, y: number, ramp: typeof coat, skinTone: string) => {
    r(x, y, 4, 7, ramp.outline);
    r(x + 1, y + 1, 3, 5, ramp.midtone);
    r(x, y + 7, 4, 6, skinTone);
    r(x, y + 12, 4, 3, skinTone); // hand
    r(x + 3, y + 8, 1, 6, skin.shadow);
  };
  if (isCelebrate) {
    arm(2, by - 8, coat, skin.midtone);
    arm(26, by - 8, coat, skin.shadow);
    r(2, by - 11, 4, 3, skin.midtone);
    r(26, by - 11, 4, 3, skin.shadow);
  } else if (row === 'carry') {
    arm(3, by - 4, coat, skin.midtone);
    arm(25, by - 4, coat, skin.shadow);
    // Washi-wrapped bundle overhead with vermillion cord
    r(7, 2 + bob, 18, 10, '#78350f');
    r(8, 3 + bob, 16, 8, '#f5e6c8');
    r(8, 3 + bob, 16, 3, '#fff7e0');
    r(14, 3 + bob, 4, 8, '#c73e2e');
    r(8, 6 + bob, 16, 2, '#d6bfa0');
  } else if (row === 'craft_blacksmith') {
    const raised = frame === 0 || frame === 2;
    arm(3, by + 3, coat, skin.midtone);
    if (raised) {
      r(22, by - 8, 4, 10, skin.midtone);
      r(26, by - 12, 4, 10, skin.shadow);
    } else {
      r(22, by + 5, 4, 10, skin.midtone);
      r(26, by + 8, 4, 9, skin.shadow);
    }
  } else if (isCraft) {
    const reach = frame % 2 === 0 ? 0 : 2;
    arm(3, by + 3, coat, skin.midtone);
    arm(25, by + 3 + reach, coat, skin.shadow);
  } else {
    arm(3, by + 3 + swing, coat, skin.midtone);
    arm(25, by + 3 - swing, coat, skin.shadow);
  }

  // Head: face with eyes, brows, nose, mouth, blush
  const hy = 9 + bob;
  r(8, hy, 16, 18, skin.outline);
  r(9, hy + 1, 14, 16, skin.midtone);
  r(9, hy + 1, 9, 7, skin.highlight);
  r(21, hy + 5, 2, 12, skin.shadow);
  r(7, hy + 8, 2, 5, skin.midtone); // ears
  r(23, hy + 8, 2, 5, skin.shadow);
  if (!isUp) {
    const shift = isLeft ? -2 : isRight ? 2 : 0;
    const blinking = isRest && frame === 3;
    r(11 + shift, hy + 7, 4, 1, hair.outline); // brows
    r(18 + shift, hy + 7, 4, 1, hair.outline);
    if (blinking) {
      r(11 + shift, hy + 10, 4, 1, '#1c1917');
      r(18 + shift, hy + 10, 4, 1, '#1c1917');
    } else {
      r(11 + shift, hy + 9, 3, 4, '#1c1917');
      r(18 + shift, hy + 9, 3, 4, '#1c1917');
      r(11 + shift, hy + 9, 1, 1, '#ffffff');
      r(18 + shift, hy + 9, 1, 1, '#ffffff');
    }
    r(15 + shift, hy + 12, 2, 2, skin.shadow); // nose
    r(10, hy + 13, 3, 2, 'rgba(239,108,108,0.30)');
    r(20, hy + 13, 3, 2, 'rgba(239,108,108,0.30)');
    if (isFlustered) {
      r(14, hy + 15, 4, 2, '#991b1b');
      r(24, hy + 2, 3, 4, '#38bdf8'); // sweat
      r(25, hy + 3, 1, 2, '#e0f2fe');
    } else if (isCelebrate) {
      r(13, hy + 14, 6, 3, '#991b1b');
      r(14, hy + 14, 4, 1, '#fef2f2');
    } else {
      r(14, hy + 15, 4, 1, skin.outline);
    }
  }

  // Hair: fringe + style silhouettes
  r(7, hy - 3, 18, 7, hair.outline);
  r(8, hy - 2, 16, 5, hair.midtone);
  r(9, hy - 2, 9, 2, hair.highlight);
  r(20, hy - 1, 4, 4, hair.shadow);
  if (isUp) r(8, hy + 3, 16, 13, hair.shadow);
  if (resolved.hairStyle === 'topknot') {
    r(13, hy - 8, 7, 6, hair.outline);
    r(14, hy - 7, 5, 4, hair.midtone);
    r(15, hy - 7, 2, 2, hair.highlight);
    r(13, hy - 3, 7, 1, accent.midtone);
  } else if (resolved.hairStyle === 'wild_spikes') {
    r(8, hy - 6, 4, 4, hair.midtone);
    r(14, hy - 8, 5, 6, hair.highlight);
    r(21, hy - 6, 4, 4, hair.midtone);
  } else if (resolved.hairStyle === 'twin_buns') {
    r(4, hy - 6, 7, 7, hair.outline);
    r(5, hy - 5, 5, 5, hair.midtone);
    r(21, hy - 6, 7, 7, hair.outline);
    r(22, hy - 5, 5, 5, hair.shadow);
    r(6, hy - 5, 2, 2, '#c73e2e');
    r(23, hy - 5, 2, 2, '#c73e2e');
  } else if (resolved.hairStyle === 'braided') {
    r(6, hy + 4, 4, 15, hair.shadow);
    r(22, hy + 4, 4, 15, hair.shadow);
    r(6, hy + 17, 4, 2, accent.midtone);
    r(22, hy + 17, 4, 2, accent.midtone);
  } else if (resolved.hairStyle === 'bob_cut') {
    r(6, hy + 4, 4, 11, hair.midtone);
    r(22, hy + 4, 4, 11, hair.shadow);
  }

  // Hachimaki while crafting (or as accessory): band, vermillion mark, tails
  if (isCraft || resolved.accessory === 'hachimaki') {
    r(7, hy + 3, 18, 3, accent.outline);
    r(8, hy + 4, 16, 2, accent.midtone);
    r(9, hy + 4, 7, 1, accent.highlight);
    r(14, hy + 4, 4, 2, '#c73e2e');
    r(24, hy + 5, 3, 7, accent.shadow); // knot tails
    r(25, hy + 11, 2, 4, accent.midtone);
  }

  // Accessories
  if (resolved.accessory === 'smith_goggles') {
    r(8, hy + 1, 16, 4, '#8a6535');
    r(10, hy + 2, 5, 3, '#38bdf8');
    r(18, hy + 2, 5, 3, '#38bdf8');
    r(11, hy + 2, 2, 1, '#e0f2fe');
    r(19, hy + 2, 2, 1, '#e0f2fe');
  } else if (resolved.accessory === 'round_spectacles' && !isUp) {
    r(10, hy + 8, 6, 6, 'rgba(186,230,253,0.40)');
    r(17, hy + 8, 6, 6, 'rgba(186,230,253,0.40)');
    r(10, hy + 8, 6, 1, '#a8a29e');
    r(17, hy + 8, 6, 1, '#a8a29e');
  } else if (resolved.accessory === 'kitsune_mask') {
    r(19, hy - 6, 9, 9, '#fafaf9');
    r(19, hy - 8, 3, 3, '#fafaf9');
    r(25, hy - 8, 3, 3, '#fafaf9');
    r(21, hy - 3, 2, 1, '#c73e2e');
    r(25, hy - 3, 2, 1, '#c73e2e');
  } else if (resolved.accessory === 'leaf_hairpin') {
    r(21, hy - 2, 6, 4, '#4ade80');
    r(22, hy - 1, 3, 2, '#bbf7d0');
  }

  // Trade tools
  if (row === 'craft_blacksmith') {
    if (frame === 0 || frame === 2) {
      r(26, by - 20, 3, 12, '#8a6535'); // mukozuchi handle
      r(21, by - 26, 11, 7, '#232327'); // head
      r(21, by - 26, 11, 2, '#9ca3af');
      r(21, by - 20, 11, 1, '#4b5563');
    } else {
      r(25, by + 8, 3, 10, '#8a6535');
      r(20, by + 16, 11, 6, '#232327');
      r(20, by + 16, 11, 2, '#9ca3af');
      r(28, by + 12, 2, 2, '#fde047'); // sparks
      r(30, by + 16, 2, 2, '#fb923c');
      r(26, by + 23, 4, 2, '#f97316'); // glowing billet
    }
  } else if (row === 'craft_scribe') {
    const bx = frame % 2 === 0 ? 25 : 27;
    r(18, by + 16, 13, 8, '#e8e0cc'); // ledger
    r(24, by + 16, 1, 8, '#d6bfa0');
    r(20, by + 18, 8, 1, '#44403c');
    r(20, by + 21, 6, 1, '#78716c');
    r(bx, by + 6, 2, 10, '#451a03'); // brush
    r(bx, by + 15, 2, 3, '#1c1917');
  } else if (row === 'craft_carpenter') {
    const push = frame % 2 === 0 ? 0 : 3;
    r(16, by + 20, 16, 4, '#d9a066'); // cedar plank
    r(16, by + 20, 16, 2, '#f0c38e');
    r(19 + push, by + 14, 8, 6, '#6b4423'); // plane
    r(21 + push, by + 12, 4, 2, '#3b2416');
    if (frame % 2 === 1) r(29, by + 15, 3, 3, '#f5e6c8'); // shaving curl
  } else if (row === 'craft_alchemist') {
    const stir = frame % 2 === 0 ? 0 : 2;
    r(19, by + 15, 12, 10, '#7c4a2d'); // slurry pot
    r(20, by + 15, 10, 3, '#a8a29e');
    r(20, by + 19, 10, 4, '#96603c');
    r(19, by + 24, 12, 1, '#5c3520');
    r(23 + stir, by + 5, 2, 11, '#8a6535'); // paddle
    if (frame % 2 === 1) r(30, by + 13, 2, 2, '#d6c6a8');
  } else if (row === 'idle_rest' && frame >= 2) {
    r(24, by + 10, 6, 6, '#e8e0cc'); // yunomi
    r(24, by + 12, 6, 2, '#2f4f6f');
    r(25, by + 10, 4, 1, '#7d9b57');
    if (frame === 3) r(26, by + 6, 2, 3, 'rgba(245,245,244,0.6)'); // steam
  }
}

export function compileArtisanSpriteSheet(resolved: ResolvedSpriteConfig): CompiledArtisanSheet {
  const key = [
    resolved.archetype,
    resolved.primaryColor,
    resolved.accentColor,
    resolved.skinTone,
    resolved.hairStyle,
    resolved.hairColor,
    resolved.accessory,
  ].join('|');

  const cached = sheetCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createSafeCanvas(
    SPRITE_W * FRAMES_PER_ROW,
    SPRITE_H * SPRITE_ANIM_ROWS.length,
  );

  if (ctx) {
    for (let r = 0; r < SPRITE_ANIM_ROWS.length; r++) {
      const rowName = SPRITE_ANIM_ROWS[r];
      for (let f = 0; f < FRAMES_PER_ROW; f++) {
        drawCharacterFrame(ctx, f * SPRITE_W, r * SPRITE_H, resolved, rowName, f);
      }
    }
  }

  const compiled: CompiledArtisanSheet = { canvas, rowIndex: ROW_INDEX };
  sheetCache.set(key, compiled);
  return compiled;
}
