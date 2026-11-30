import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { resolveSpriteConfig } from '@kobo/shared';
import { ArtisanPortrait } from '../components/ArtisanPortrait';
import { createShadingRamp, SKIN_TONE_HEX } from '../workshop/pixelPalette';
import type { PortraitExpression } from '../workshop/pixelPortraits';
import {
  compileArtisanSpriteSheet,
  FRAMES_PER_ROW,
  SPRITE_H,
  SPRITE_W,
  type SpriteAnimRow,
} from '../workshop/pixelSprites';
import type { ProjectedArtisan } from '../workshop/sceneProjection';

interface SpriteLoupePanelProps {
  artisan: ProjectedArtisan | null;
  activeFrame: number;
}

const EXPRESSIONS: PortraitExpression[] = ['neutral', 'focused', 'happy', 'flustered'];

function activeRowForArtisan(artisan: ProjectedArtisan): SpriteAnimRow {
  if (artisan.animationState === 'crafting') return `craft_${artisan.spriteConfig.archetype}`;
  if (artisan.animationState === 'celebrating') return 'celebrate';
  if (artisan.animationState === 'failed_flustered') return 'flustered';
  if (artisan.animationState === 'walking') return 'walk_down';
  return 'idle_rest';
}

export function SpriteLoupePanel({ artisan, activeFrame }: SpriteLoupePanelProps) {
  const { t } = useTranslation();
  const stripCanvasRef = useRef<HTMLCanvasElement>(null);

  const normalizedFrame = ((activeFrame % FRAMES_PER_ROW) + FRAMES_PER_ROW) % FRAMES_PER_ROW;
  const resolved = artisan ? resolveSpriteConfig(artisan.spriteConfig, artisan.handle) : null;
  const rowName = artisan ? activeRowForArtisan(artisan) : 'idle_rest';

  useEffect(() => {
    const target = stripCanvasRef.current;
    if (!target || !resolved) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = target.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    const sheet = compileArtisanSpriteSheet(resolved);
    const rowIdx = sheet.rowIndex[rowName];
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, target.width, target.height);

    for (let f = 0; f < FRAMES_PER_ROW; f++) {
      const dx = f * (SPRITE_W * 3 + 8) + 4;
      ctx.fillStyle = f === normalizedFrame ? '#451a03' : '#1c1917';
      ctx.fillRect(dx - 2, 2, SPRITE_W * 3 + 4, SPRITE_H * 3 + 4);
      ctx.strokeStyle = f === normalizedFrame ? '#fbbf24' : '#44403c';
      ctx.lineWidth = 2;
      ctx.strokeRect(dx - 2, 2, SPRITE_W * 3 + 4, SPRITE_H * 3 + 4);
      ctx.drawImage(
        sheet.canvas,
        f * SPRITE_W,
        rowIdx * SPRITE_H,
        SPRITE_W,
        SPRITE_H,
        dx,
        4,
        SPRITE_W * 3,
        SPRITE_H * 3,
      );
    }
  }, [resolved, rowName, normalizedFrame]);

  return (
    <section
      aria-label={t('atelier.loupe.ariaLabel')}
      className="rounded-xl border border-amber-700/60 bg-stone-900/90 p-4 shadow-xl"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-200">
          {t('atelier.loupe.heading')}
        </h2>
        <span className="rounded bg-stone-950 px-2 py-0.5 font-mono text-xs text-amber-300">
          {t('atelier.loupe.frameCounter', {
            current: normalizedFrame + 1,
            total: FRAMES_PER_ROW,
          })}
        </span>
      </div>

      {!artisan || !resolved ? (
        <p className="text-xs text-stone-400">{t('atelier.selectPrompt')}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Magnified 16x32 Sprite Frame Strip */}
          <div className="space-y-2">
            <p className="text-xs text-stone-300">
              {t('atelier.loupe.stripLabel', { row: rowName })}
            </p>
            <canvas
              ref={stripCanvasRef}
              width={(SPRITE_W * 3 + 8) * FRAMES_PER_ROW + 4}
              height={SPRITE_H * 3 + 8}
              className="max-w-full rounded-lg border border-stone-800 bg-stone-950 [image-rendering:pixelated]"
            />
            {/* 4-Tone Hue-Shifted Shading Ramp Swatches */}
            <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-stone-400">
              {(
                [
                  ['Primary', resolved.primaryColor],
                  ['Accent', resolved.accentColor],
                  ['Hair', resolved.hairColor],
                  ['Skin', SKIN_TONE_HEX[resolved.skinTone]],
                ] as const
              ).map(([label, hex]) => {
                const ramp = createShadingRamp(hex);
                return (
                  <div key={label} className="flex items-center gap-1">
                    <span>{label}:</span>
                    {[ramp.highlight, ramp.midtone, ramp.shadow, ramp.outline].map((c, idx) => (
                      <span
                        key={idx}
                        aria-hidden="true"
                        className="inline-block h-3.5 w-3.5 rounded-xs border border-stone-700"
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 48x48 Portrait Expressions */}
          <div className="space-y-2">
            <p className="text-xs text-stone-300">{t('atelier.loupe.expressionsHeading')}</p>
            <div className="flex flex-wrap gap-3">
              {EXPRESSIONS.map((expr) => (
                <div key={expr} className="flex flex-col items-center gap-1">
                  <ArtisanPortrait
                    config={artisan.spriteConfig}
                    handle={artisan.handle}
                    size={56}
                    expression={expr}
                    frame={normalizedFrame % 2 === 0 ? 0 : 1}
                    label={`${artisan.name} ${expr}`}
                  />
                  <span className="font-mono text-[11px] text-stone-400">
                    {t(`atelier.loupe.expressions.${expr}`)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
