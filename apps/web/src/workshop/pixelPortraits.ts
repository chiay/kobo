import type { ResolvedSpriteConfig } from '@kobo/shared';
import { createSafeCanvas, createShadingRamp, px, SKIN_TONE_HEX } from './pixelPalette';

export type PortraitExpression = 'neutral' | 'focused' | 'happy' | 'flustered';

const portraitCache = new Map<string, HTMLCanvasElement>();

export function compileArtisanPortrait(
  resolved: ResolvedSpriteConfig,
  expression: PortraitExpression = 'neutral',
  frame: 0 | 1 = 0,
): HTMLCanvasElement {
  const key = [
    resolved.archetype,
    resolved.primaryColor,
    resolved.accentColor,
    resolved.skinTone,
    resolved.hairStyle,
    resolved.hairColor,
    resolved.accessory,
    expression,
    frame,
  ].join('|');

  const cached = portraitCache.get(key);
  if (cached) return cached;

  const [canvas, ctx] = createSafeCanvas(96, 96);
  if (!ctx) {
    portraitCache.set(key, canvas);
    return canvas;
  }

  ctx.scale(2, 2); // authored on the 48px sub-grid, compiled at 96x96
  const coat = createShadingRamp(resolved.primaryColor);
  const accent = createShadingRamp(resolved.accentColor);
  const skin = createShadingRamp(SKIN_TONE_HEX[resolved.skinTone]);
  const hair = createShadingRamp(resolved.hairColor);
  const bob = frame === 1 ? 1 : 0;

  // Cedar-framed portrait backdrop with shoji lattice
  px(ctx, 0, 0, 48, 48, '#2b1b12');
  px(ctx, 1, 1, 46, 46, '#5c3923');
  px(ctx, 2, 2, 44, 44, '#3d2518');
  px(ctx, 3, 3, 42, 42, '#241a15');

  // Subtle warm backdrop lighting per archetype
  const bgGlow =
    resolved.archetype === 'blacksmith'
      ? '#432014' // forge glow
      : resolved.archetype === 'scribe'
        ? '#232c42' // indigo ledger-room dusk
        : resolved.archetype === 'carpenter'
          ? '#2e2a1c' // cedar shavings
          : '#33302a'; // clay and ash
  px(ctx, 4, 4, 40, 40, bgGlow);
  px(ctx, 4, 4, 40, 12, 'rgba(255, 232, 188, 0.08)');
  // Shoji lattice behind the sitter
  for (let gx = 12; gx < 44; gx += 8) px(ctx, gx, 4, 1, 40, 'rgba(20, 12, 8, 0.35)');
  for (let gy = 12; gy < 44; gy += 8) px(ctx, 4, gy, 40, 1, 'rgba(20, 12, 8, 0.35)');

  // Back hair layer for long styles
  if (resolved.hairStyle === 'braided') {
    px(ctx, 11, 18 + bob, 5, 19, hair.outline);
    px(ctx, 12, 19 + bob, 3, 17, hair.shadow);
    px(ctx, 13, 21 + bob, 2, 12, hair.midtone);
    px(ctx, 32, 18 + bob, 5, 19, hair.outline);
    px(ctx, 33, 19 + bob, 3, 17, hair.shadow);
    px(ctx, 33, 21 + bob, 2, 12, hair.midtone);
  } else if (resolved.hairStyle === 'bob_cut') {
    px(ctx, 11, 15 + bob, 26, 17, hair.outline);
    px(ctx, 12, 16 + bob, 24, 15, hair.shadow);
  }

  // Shoulders & Happi coat / apron
  px(ctx, 8, 34 + bob, 32, 12, coat.outline);
  px(ctx, 9, 35 + bob, 30, 11, coat.midtone);
  px(ctx, 10, 35 + bob, 11, 4, coat.highlight);
  px(ctx, 29, 36 + bob, 10, 10, coat.shadow);
  // Cloth folds
  px(ctx, 14, 39 + bob, 2, 6, coat.shadow);
  px(ctx, 32, 39 + bob, 2, 6, coat.outline);

  // Work-kimono V-collar over undyed under-layer
  px(ctx, 18, 34 + bob, 12, 12, coat.shadow);
  px(ctx, 20, 34 + bob, 8, 8, '#e8e0cc');
  px(ctx, 22, 34 + bob, 4, 5, skin.shadow);
  px(ctx, 17, 34 + bob, 3, 10, coat.outline);
  px(ctx, 28, 34 + bob, 3, 10, coat.outline);
  // Tasuki cords crossing the chest (sleeves tied back)
  for (let i = 0; i < 5; i++) {
    px(ctx, 13 + i * 2, 36 + i + bob, 2, 1, accent.midtone);
    px(ctx, 33 - i * 2, 36 + i + bob, 2, 1, accent.shadow);
  }
  px(ctx, 22, 40 + bob, 4, 3, accent.highlight); // tasuki knot
  // Maekake apron bib with stitched pocket
  px(ctx, 15, 42 + bob, 18, 6, '#232833');
  px(ctx, 16, 42 + bob, 16, 4, '#2e3440');
  px(ctx, 20, 44 + bob, 8, 1, accent.shadow);

  // Station emblem on the apron bib
  if (resolved.archetype === 'blacksmith') {
    px(ctx, 21, 43 + bob, 6, 2, '#4b5563'); // anvil block
    px(ctx, 22, 43 + bob, 4, 1, '#9ca3af');
  } else if (resolved.archetype === 'alchemist') {
    px(ctx, 22, 42 + bob, 4, 3, '#96603c'); // clay pot
    px(ctx, 22, 42 + bob, 4, 1, '#d6c6a8');
  } else if (resolved.archetype === 'scribe') {
    px(ctx, 21, 42 + bob, 6, 3, '#f5e6c8'); // ledger
    px(ctx, 22, 43 + bob, 4, 1, '#292524');
  } else {
    px(ctx, 20, 43 + bob, 8, 2, '#6b4423'); // hand plane
    px(ctx, 22, 42 + bob, 4, 1, '#3b2416');
  }

  // Neck + chin shadow
  px(ctx, 20, 30 + bob, 8, 6, skin.outline);
  px(ctx, 21, 30 + bob, 6, 5, skin.shadow);
  px(ctx, 22, 32 + bob, 4, 3, skin.midtone);

  // Head silhouette (warm Stardew proportions)
  px(ctx, 14, 13 + bob, 20, 19, skin.outline);
  px(ctx, 15, 14 + bob, 18, 17, skin.midtone);
  // Cheek & forehead highlights / jaw shadow
  px(ctx, 16, 15 + bob, 11, 5, skin.highlight);
  px(ctx, 15, 30 + bob, 18, 1, skin.shadow);
  px(ctx, 31, 16 + bob, 2, 14, skin.shadow);
  // Ears
  px(ctx, 13, 21 + bob, 2, 4, skin.midtone);
  px(ctx, 33, 21 + bob, 2, 4, skin.shadow);

  // Subtle cheek blush
  px(ctx, 16, 24 + bob, 3, 2, 'rgba(239, 108, 108, 0.28)');
  px(ctx, 29, 24 + bob, 3, 2, 'rgba(239, 108, 108, 0.28)');

  // Eyes & Expression
  const blinking = frame === 1 && expression === 'neutral';
  if (expression === 'happy') {
    // Curved joyful eyes
    px(ctx, 18, 21 + bob, 4, 1, '#1c1917');
    px(ctx, 17, 22 + bob, 1, 1, '#1c1917');
    px(ctx, 22, 22 + bob, 1, 1, '#1c1917');
    px(ctx, 26, 21 + bob, 4, 1, '#1c1917');
    px(ctx, 25, 22 + bob, 1, 1, '#1c1917');
    px(ctx, 30, 22 + bob, 1, 1, '#1c1917');
    // Broad smile
    px(ctx, 21, 26 + bob, 6, 2, '#991b1b');
    px(ctx, 22, 26 + bob, 4, 1, '#fef2f2');
  } else if (blinking) {
    px(ctx, 18, 22 + bob, 4, 1, '#1c1917');
    px(ctx, 26, 22 + bob, 4, 1, '#1c1917');
    px(ctx, 22, 27 + bob, 4, 1, skin.outline);
  } else {
    // Sclera + iris + glint
    px(ctx, 18, 20 + bob, 4, 4, '#fafaf9');
    px(ctx, 19, 21 + bob, 3, 3, '#1c1917');
    px(ctx, 19, 21 + bob, 1, 1, '#ffffff');
    px(ctx, 26, 20 + bob, 4, 4, '#fafaf9');
    px(ctx, 26, 21 + bob, 3, 3, '#1c1917');
    px(ctx, 27, 21 + bob, 1, 1, '#ffffff');

    if (expression === 'focused') {
      // Determined angled brows
      px(ctx, 17, 18 + bob, 4, 1, hair.outline);
      px(ctx, 20, 19 + bob, 2, 1, hair.outline);
      px(ctx, 27, 18 + bob, 4, 1, hair.outline);
      px(ctx, 26, 19 + bob, 2, 1, hair.outline);
      px(ctx, 21, 27 + bob, 6, 1, skin.outline);
    } else if (expression === 'flustered') {
      // Raised worried brows + open 'o' mouth + sweat drop
      px(ctx, 18, 18 + bob, 3, 1, hair.outline);
      px(ctx, 27, 18 + bob, 3, 1, hair.outline);
      px(ctx, 22, 26 + bob, 4, 3, '#7f1d1d');
      px(ctx, 23, 27 + bob, 2, 1, '#fca5a5');
      // Blue pixel sweat drop
      px(ctx, 33, 15 + bob, 3, 4, '#0284c7');
      px(ctx, 34, 16 + bob, 1, 2, '#bae6fd');
    } else {
      // Neutral relaxed brows + gentle smile
      px(ctx, 18, 19 + bob, 4, 1, hair.outline);
      px(ctx, 26, 19 + bob, 4, 1, hair.outline);
      px(ctx, 22, 27 + bob, 4, 1, skin.outline);
      px(ctx, 21, 26 + bob, 1, 1, skin.shadow);
      px(ctx, 26, 26 + bob, 1, 1, skin.shadow);
    }
  }

  // Front Hair Layer (6 distinct styles)
  px(ctx, 13, 10 + bob, 22, 7, hair.outline);
  px(ctx, 14, 11 + bob, 20, 6, hair.midtone);
  px(ctx, 16, 12 + bob, 12, 2, hair.highlight);
  // Sidebangs
  px(ctx, 13, 15 + bob, 3, 6, hair.shadow);
  px(ctx, 32, 15 + bob, 3, 6, hair.shadow);

  if (resolved.hairStyle === 'topknot') {
    px(ctx, 20, 5 + bob, 8, 6, hair.outline);
    px(ctx, 21, 6 + bob, 6, 4, hair.midtone);
    px(ctx, 22, 6 + bob, 3, 2, hair.highlight);
    px(ctx, 20, 10 + bob, 8, 1, accent.midtone);
  } else if (resolved.hairStyle === 'wild_spikes') {
    px(ctx, 14, 7 + bob, 4, 4, hair.midtone);
    px(ctx, 21, 6 + bob, 5, 5, hair.highlight);
    px(ctx, 29, 7 + bob, 4, 4, hair.midtone);
    px(ctx, 11, 12 + bob, 3, 4, hair.shadow);
    px(ctx, 34, 12 + bob, 3, 4, hair.shadow);
  } else if (resolved.hairStyle === 'twin_buns') {
    px(ctx, 10, 8 + bob, 6, 6, hair.outline);
    px(ctx, 11, 9 + bob, 4, 4, hair.midtone);
    px(ctx, 12, 9 + bob, 2, 2, hair.highlight);
    px(ctx, 32, 8 + bob, 6, 6, hair.outline);
    px(ctx, 33, 9 + bob, 4, 4, hair.midtone);
    px(ctx, 34, 9 + bob, 2, 2, hair.highlight);
  } else if (resolved.hairStyle === 'bob_cut') {
    px(ctx, 12, 16 + bob, 4, 11, hair.midtone);
    px(ctx, 32, 16 + bob, 4, 11, hair.shadow);
  } else if (resolved.hairStyle === 'braided') {
    px(ctx, 12, 29 + bob, 4, 2, accent.midtone);
    px(ctx, 32, 29 + bob, 4, 2, accent.midtone);
  }

  // Accessories (6 distinct options)
  if (resolved.accessory === 'hachimaki') {
    px(ctx, 13, 13 + bob, 22, 3, accent.outline);
    px(ctx, 14, 14 + bob, 20, 2, accent.midtone);
    px(ctx, 16, 14 + bob, 8, 1, accent.highlight);
    px(ctx, 34, 14 + bob, 4, 5, accent.shadow);
    px(ctx, 35, 19 + bob, 2, 4, accent.midtone); // knot tails
    px(ctx, 22, 14 + bob, 4, 2, '#c73e2e'); // vermillion mark
  } else if (resolved.accessory === 'smith_goggles') {
    px(ctx, 14, 12 + bob, 20, 5, '#44403c');
    px(ctx, 16, 13 + bob, 6, 4, '#d97706');
    px(ctx, 17, 14 + bob, 4, 2, '#38bdf8');
    px(ctx, 18, 14 + bob, 1, 1, '#e0f2fe');
    px(ctx, 26, 13 + bob, 6, 4, '#d97706');
    px(ctx, 27, 14 + bob, 4, 2, '#38bdf8');
    px(ctx, 28, 14 + bob, 1, 1, '#e0f2fe');
  } else if (resolved.accessory === 'round_spectacles') {
    px(ctx, 16, 19 + bob, 7, 6, '#a8a29e');
    px(ctx, 17, 20 + bob, 5, 4, 'rgba(186, 230, 253, 0.25)');
    px(ctx, 23, 21 + bob, 2, 1, '#a8a29e');
    px(ctx, 25, 19 + bob, 7, 6, '#a8a29e');
    px(ctx, 26, 20 + bob, 5, 4, 'rgba(186, 230, 253, 0.25)');
  } else if (resolved.accessory === 'kitsune_mask') {
    // Painted white & crimson fox mask tilted on right temple
    px(ctx, 27, 7 + bob, 11, 9, '#292524');
    px(ctx, 28, 8 + bob, 9, 7, '#fafaf9');
    px(ctx, 28, 6 + bob, 3, 3, '#fafaf9');
    px(ctx, 34, 6 + bob, 3, 3, '#fafaf9');
    px(ctx, 29, 7 + bob, 1, 1, '#dc2626');
    px(ctx, 35, 7 + bob, 1, 1, '#dc2626');
    px(ctx, 30, 11 + bob, 2, 1, '#dc2626');
    px(ctx, 34, 11 + bob, 2, 1, '#dc2626');
    px(ctx, 32, 13 + bob, 2, 1, '#dc2626');
  } else if (resolved.accessory === 'leaf_hairpin') {
    px(ctx, 29, 11 + bob, 6, 4, '#14532d');
    px(ctx, 30, 12 + bob, 4, 2, '#4ade80');
    px(ctx, 31, 12 + bob, 2, 1, '#bbf7d0');
  }

  // Crisp inner corner rivets on wooden portrait frame
  px(ctx, 2, 2, 2, 2, '#b45309');
  px(ctx, 44, 2, 2, 2, '#b45309');
  px(ctx, 2, 44, 2, 2, '#b45309');
  px(ctx, 44, 44, 2, 2, '#b45309');

  portraitCache.set(key, canvas);
  return canvas;
}
