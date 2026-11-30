import { useEffect, useRef, useState } from 'react';
import { resolveSpriteConfig, type SpriteConfig } from '@kobo/shared';
import { compileArtisanPortrait, type PortraitExpression } from '../workshop/pixelPortraits';

interface ArtisanPortraitProps {
  config: SpriteConfig;
  handle: string;
  size?: number;
  expression?: PortraitExpression;
  frame?: 0 | 1;
  animated?: boolean;
  label?: string;
  className?: string;
}

export function ArtisanPortrait({
  config,
  handle,
  size = 48,
  expression = 'neutral',
  frame,
  animated = false,
  label,
  className = '',
}: ArtisanPortraitProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [autoFrame, setAutoFrame] = useState<0 | 1>(0);
  const resolved = resolveSpriteConfig(config, handle);

  useEffect(() => {
    if (!animated || frame !== undefined) return;
    const id = window.setInterval(() => {
      setAutoFrame((prev) => (prev === 0 ? 1 : 0));
    }, 1600);
    return () => window.clearInterval(id);
  }, [animated, frame]);

  const activeFrame: 0 | 1 = frame ?? autoFrame;

  useEffect(() => {
    const target = canvasRef.current;
    if (!target) return;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = target.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    const source = compileArtisanPortrait(resolved, expression, activeFrame);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 48, 48);
    ctx.drawImage(source, 0, 0);
  }, [
    resolved.archetype,
    resolved.primaryColor,
    resolved.accentColor,
    resolved.skinTone,
    resolved.hairStyle,
    resolved.hairColor,
    resolved.accessory,
    expression,
    activeFrame,
  ]);

  return (
    <canvas
      ref={canvasRef}
      width={48}
      height={48}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }}
      className={`shrink-0 rounded border border-amber-700/60 bg-stone-950 [image-rendering:pixelated] ${className}`}
    />
  );
}
