import type { ResolvedSpriteConfig, SpriteArchetype } from '@kobo/shared';
import { createSafeCanvas, createShadingRamp, px, SKIN_TONE_HEX } from './pixelPalette';

export const SPRITE_W = 16;
export const SPRITE_H = 32;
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

  const isWalking = row.startsWith('walk_') || row === 'carry';
  const isUp = row === 'walk_up';
  const isLeft = row === 'walk_left';
  const isRight = row === 'walk_right';
  const isCelebrate = row === 'celebrate';
  const isFlustered = row === 'flustered';
  const isRest = row === 'idle_rest';

  const walkStep = isWalking ? (frame === 1 ? -1 : frame === 3 ? 1 : 0) : 0;
  const bob =
    isCelebrate && frame % 2 === 1
      ? -3
      : isWalking && frame % 2 === 1
        ? -1
        : row.startsWith('craft_') && frame % 2 === 1
          ? -1
          : 0;

  // Ground oval shadow
  px(ctx, ox + 3, oy + 29, 10, 2, 'rgba(15, 10, 8, 0.42)');

  // Boots & Legs
  const leftLegY = oy + 25 + (walkStep < 0 ? -1 : 0);
  const rightLegY = oy + 25 + (walkStep > 0 ? -1 : 0);
  px(ctx, ox + 4, leftLegY, 3, 5, '#1c1917');
  px(ctx, ox + 5, leftLegY + 1, 2, 3, '#44403c');
  px(ctx, ox + 9, rightLegY, 3, 5, '#1c1917');
  px(ctx, ox + 9, rightLegY + 1, 2, 3, '#44403c');

  // Torso / Happi Coat (16x32 Stardew proportions: tall readable body)
  const bodyY = oy + 14 + bob;
  px(ctx, ox + 3, bodyY, 10, 12, coat.outline);
  px(ctx, ox + 4, bodyY + 1, 8, 10, coat.midtone);
  px(ctx, ox + 4, bodyY + 1, 4, 4, coat.highlight);
  px(ctx, ox + 9, bodyY + 3, 3, 8, coat.shadow);
  // Obi / Belt sash
  px(ctx, ox + 3, bodyY + 7, 10, 3, accent.outline);
  px(ctx, ox + 4, bodyY + 8, 8, 2, accent.midtone);
  px(ctx, ox + 5, bodyY + 8, 3, 1, accent.highlight);

  // Arms
  const armSwing = isWalking ? walkStep : 0;
  if (isCelebrate) {
    // Arms raised in celebration
    px(ctx, ox + 1, bodyY - 3, 2, 6, coat.midtone);
    px(ctx, ox + 1, bodyY - 4, 2, 2, skin.midtone);
    px(ctx, ox + 13, bodyY - 3, 2, 6, coat.shadow);
    px(ctx, ox + 13, bodyY - 4, 2, 2, skin.midtone);
  } else if (row === 'carry') {
    // Arms raised holding scroll/artifact overhead
    px(ctx, ox + 2, bodyY - 1, 2, 5, coat.midtone);
    px(ctx, ox + 12, bodyY - 1, 2, 5, coat.shadow);
    px(ctx, ox + 4, oy + 1 + bob, 8, 5, '#78350f');
    px(ctx, ox + 5, oy + 2 + bob, 6, 3, '#f5e6c8');
    px(ctx, ox + 7, oy + 3 + bob, 2, 1, '#dc2626');
  } else {
    px(ctx, ox + 2, bodyY + 2 + armSwing, 2, 6, coat.midtone);
    px(ctx, ox + 2, bodyY + 7 + armSwing, 2, 2, skin.midtone);
    px(ctx, ox + 12, bodyY + 2 - armSwing, 2, 6, coat.shadow);
    px(ctx, ox + 12, bodyY + 7 - armSwing, 2, 2, skin.midtone);
  }

  // Head
  const headY = oy + 5 + bob;
  px(ctx, ox + 4, headY, 8, 9, skin.outline);
  px(ctx, ox + 5, headY + 1, 6, 7, skin.midtone);
  px(ctx, ox + 5, headY + 1, 4, 3, skin.highlight);
  px(ctx, ox + 9, headY + 3, 2, 5, skin.shadow);

  // Face (hidden when facing walk_up)
  if (!isUp) {
    const eyeShift = isLeft ? -1 : isRight ? 1 : 0;
    const blinking = isRest && frame === 3;
    if (blinking) {
      px(ctx, ox + 6 + eyeShift, headY + 5, 1, 1, '#1c1917');
      px(ctx, ox + 9 + eyeShift, headY + 5, 1, 1, '#1c1917');
    } else {
      px(ctx, ox + 6 + eyeShift, headY + 4, 1, 2, '#1c1917');
      px(ctx, ox + 9 + eyeShift, headY + 4, 1, 2, '#1c1917');
    }
    if (isFlustered) {
      // Sweat drop + open surprised mouth
      px(ctx, ox + 12, headY + 1, 2, 2, '#38bdf8');
      px(ctx, ox + 7, headY + 7, 2, 1, '#991b1b');
    }
  }

  // Hair (distinct silhouette for all 6 hair styles)
  px(ctx, ox + 3, headY - 1, 10, 4, hair.outline);
  px(ctx, ox + 4, headY, 8, 3, hair.midtone);
  px(ctx, ox + 5, headY, 4, 1, hair.highlight);
  if (isUp) {
    px(ctx, ox + 4, headY + 2, 8, 6, hair.shadow);
  }
  if (resolved.hairStyle === 'topknot') {
    px(ctx, ox + 6, headY - 3, 4, 3, hair.outline);
    px(ctx, ox + 7, headY - 2, 2, 2, hair.highlight);
  } else if (resolved.hairStyle === 'wild_spikes') {
    px(ctx, ox + 4, headY - 2, 2, 2, hair.midtone);
    px(ctx, ox + 7, headY - 3, 2, 3, hair.highlight);
    px(ctx, ox + 10, headY - 2, 2, 2, hair.midtone);
  } else if (resolved.hairStyle === 'twin_buns') {
    px(ctx, ox + 2, headY - 2, 3, 3, hair.midtone);
    px(ctx, ox + 11, headY - 2, 3, 3, hair.shadow);
  } else if (resolved.hairStyle === 'braided') {
    px(ctx, ox + 3, headY + 3, 2, 7, hair.shadow);
    px(ctx, ox + 11, headY + 3, 2, 7, hair.shadow);
  } else if (resolved.hairStyle === 'bob_cut') {
    px(ctx, ox + 3, headY + 3, 2, 5, hair.midtone);
    px(ctx, ox + 11, headY + 3, 2, 5, hair.shadow);
  }

  // Accessories
  if (resolved.accessory === 'hachimaki') {
    px(ctx, ox + 4, headY + 2, 8, 1, accent.highlight);
  } else if (resolved.accessory === 'smith_goggles') {
    px(ctx, ox + 4, headY + 1, 8, 2, '#d97706');
    px(ctx, ox + 5, headY + 1, 2, 1, '#38bdf8');
    px(ctx, ox + 9, headY + 1, 2, 1, '#38bdf8');
  } else if (resolved.accessory === 'round_spectacles' && !isUp) {
    px(ctx, ox + 5, headY + 4, 6, 2, 'rgba(186, 230, 253, 0.45)');
  } else if (resolved.accessory === 'kitsune_mask') {
    px(ctx, ox + 9, headY - 2, 4, 4, '#fafaf9');
    px(ctx, ox + 10, headY - 1, 2, 1, '#dc2626');
  } else if (resolved.accessory === 'leaf_hairpin') {
    px(ctx, ox + 10, headY, 3, 2, '#4ade80');
  }

  // Trade-specific animated tools on Craft / Rest rows
  if (row === 'craft_blacksmith') {
    const swingY = frame % 2 === 0 ? bodyY - 2 : bodyY + 4;
    px(ctx, ox + 12, swingY, 2, 6, '#78350f');
    px(ctx, ox + 11, swingY - 2, 4, 3, '#a8a29e');
    if (frame % 2 === 1) {
      px(ctx, ox + 13, swingY + 5, 2, 2, '#fde047');
    }
  } else if (row === 'craft_scribe') {
    const brushX = frame % 2 === 0 ? ox + 12 : ox + 13;
    px(ctx, brushX, bodyY + 3, 2, 5, '#451a03');
    px(ctx, brushX, bodyY + 8, 2, 2, '#1c1917');
  } else if (row === 'craft_carpenter') {
    const sawShift = frame % 2 === 0 ? 0 : 2;
    px(ctx, ox + 11 + sawShift, bodyY + 5, 4, 2, '#cbd5e1');
    px(ctx, ox + 10 + sawShift, bodyY + 4, 2, 3, '#92400e');
  } else if (row === 'craft_alchemist') {
    const glow = frame % 2 === 0 ? '#22d3ee' : '#34d399';
    px(ctx, ox + 12, bodyY + 3, 3, 4, '#1e293b');
    px(ctx, ox + 13, bodyY + 4, 2, 2, glow);
  } else if (row === 'idle_rest' && frame >= 2) {
    // Holding a warm ceramic teacup
    px(ctx, ox + 12, bodyY + 5, 3, 3, '#f5e6c8');
    px(ctx, ox + 13, bodyY + 5, 1, 1, '#4ade80');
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
