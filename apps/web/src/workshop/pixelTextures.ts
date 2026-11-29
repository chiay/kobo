import * as THREE from 'three';
import type { SpriteConfig } from '@kobo/shared';

function createPixelCanvas(
  width: number,
  height: number,
): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable');
  }
  ctx.imageSmoothingEnabled = false;
  return [canvas, ctx];
}

function toCrispTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeatX > 1 || repeatY > 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.needsUpdate = true;
  return tex;
}

export function createTatamiFloorTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createPixelCanvas(32, 32);
  ctx.fillStyle = '#29221c';
  ctx.fillRect(0, 0, 32, 32);

  // Subtle wood plank seams
  ctx.fillStyle = '#362c24';
  ctx.fillRect(1, 1, 30, 14);
  ctx.fillRect(1, 17, 30, 14);

  // Grain flecks
  ctx.fillStyle = '#44372c';
  ctx.fillRect(4, 4, 8, 1);
  ctx.fillRect(18, 9, 9, 1);
  ctx.fillRect(6, 22, 11, 1);
  ctx.fillRect(21, 26, 7, 1);

  return toCrispTexture(canvas, 7, 4);
}

export function createScrollBoardTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = createPixelCanvas(24, 16);
  // Dark cedar frame
  ctx.fillStyle = '#452719';
  ctx.fillRect(0, 0, 24, 16);
  ctx.fillStyle = '#6c3e26';
  ctx.fillRect(1, 1, 22, 14);
  // Washi task scrolls pinned to board
  ctx.fillStyle = '#f5e6c8';
  ctx.fillRect(3, 3, 5, 6);
  ctx.fillRect(10, 3, 5, 7);
  ctx.fillRect(17, 4, 4, 6);
  // Ink lines on scrolls
  ctx.fillStyle = '#292524';
  ctx.fillRect(4, 5, 3, 1);
  ctx.fillRect(4, 7, 2, 1);
  ctx.fillRect(11, 5, 3, 1);
  ctx.fillRect(11, 7, 3, 1);
  ctx.fillRect(18, 6, 2, 1);
  return toCrispTexture(canvas);
}

export function createArtisanSpriteTexture(
  config: SpriteConfig,
  frame: 0 | 1,
): THREE.CanvasTexture {
  const [canvas, ctx] = createPixelCanvas(16, 16);
  ctx.clearRect(0, 0, 16, 16);

  const bob = frame === 1 ? -1 : 0;

  // Shadow
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(4, 14, 8, 2);

  // Robe / happi coat
  ctx.fillStyle = config.primaryColor;
  ctx.fillRect(4, 7 + bob, 8, 6);

  // Obi / belt accent
  ctx.fillStyle = config.accentColor;
  ctx.fillRect(4, 10 + bob, 8, 2);

  // Head
  ctx.fillStyle = '#f3d2b3';
  ctx.fillRect(5, 3 + bob, 6, 4);

  // Eyes
  ctx.fillStyle = '#1c1917';
  ctx.fillRect(6, 5 + bob, 1, 1);
  ctx.fillRect(9, 5 + bob, 1, 1);

  // Archetype headband / hat
  ctx.fillStyle = config.accentColor;
  if (config.archetype === 'blacksmith') {
    ctx.fillRect(5, 2 + bob, 6, 2);
  } else if (config.archetype === 'scribe') {
    ctx.fillRect(4, 2 + bob, 8, 1);
    ctx.fillRect(6, 1 + bob, 4, 1);
  } else if (config.archetype === 'alchemist') {
    ctx.fillRect(4, 2 + bob, 8, 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(12, 8 + bob, 2, 3);
  } else {
    ctx.fillRect(5, 2 + bob, 6, 1);
  }

  // Tool in right hand on frame 1 (crafting motion)
  ctx.fillStyle = '#d6d3d1';
  if (frame === 1) {
    ctx.fillRect(12, 5 + bob, 2, 4);
  } else {
    ctx.fillRect(12, 8 + bob, 2, 3);
  }

  return toCrispTexture(canvas);
}
