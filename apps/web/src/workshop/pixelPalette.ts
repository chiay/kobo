import type { SkinTone } from '@kobo/shared';

export interface PixelShadingRamp {
  highlight: string;
  midtone: string;
  shadow: string;
  outline: string;
}

export const SKIN_TONE_HEX: Record<SkinTone, string> = {
  porcelain: '#f9dcc4',
  warm_ivory: '#f0c39e',
  amber_tan: '#d6986a',
  chestnut: '#9c623e',
  deep_umbral: '#613924',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (Number.isNaN(num)) return [194, 65, 12];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

function shiftHueToward(h: number, target: number, amount: number): number {
  const diff = ((target - h + 540) % 360) - 180;
  return (h + clamp(diff, -amount, amount) + 360) % 360;
}

const rampCache = new Map<string, PixelShadingRamp>();

/**
 * Generates a 4-tone hue-shifted pixel-art shading ramp (Stardew-style):
 * highlights shift slightly warmer toward golden sun, shadows shift slightly cooler
 * toward deep indigo/plum, and outline produces a rich selective dark border.
 */
export function createShadingRamp(hex: string): PixelShadingRamp {
  const key = hex.toLowerCase();
  const cached = rampCache.get(key);
  if (cached) return cached;

  const [r, g, b] = hexToRgb(key);
  const [h, s, l] = rgbToHsl(r, g, b);

  const hiH = shiftHueToward(h, 48, 14);
  const hiS = clamp(s * 0.92, 0.08, 0.96);
  const hiL = clamp(l + (1 - l) * 0.34, 0.18, 0.94);

  const shH = shiftHueToward(h, 245, 18);
  const shS = clamp(s * 1.12 + 0.04, 0.12, 0.98);
  const shL = clamp(l * 0.64, 0.08, 0.72);

  const outH = shiftHueToward(h, 255, 22);
  const outS = clamp(s * 1.05 + 0.05, 0.14, 0.85);
  const outL = clamp(l * 0.26, 0.05, 0.22);

  const ramp: PixelShadingRamp = {
    highlight: rgbToHex(...hslToRgb(hiH, hiS, hiL)),
    midtone: rgbToHex(r, g, b),
    shadow: rgbToHex(...hslToRgb(shH, shS, shL)),
    outline: rgbToHex(...hslToRgb(outH, outS, outL)),
  };

  rampCache.set(key, ramp);
  return ramp;
}

export function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.floor(x), Math.floor(y), Math.floor(w), Math.floor(h));
}

export function createSafeCanvas(
  width: number,
  height: number,
): [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = false;
    }
  } catch {
    ctx = null;
  }
  return [canvas, ctx];
}
