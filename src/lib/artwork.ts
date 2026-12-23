/**
 * Artwork utilities: downscale embedded covers (keeps IndexedDB small) and
 * sample dominant colours for the ambient UI gradients.
 * All functions degrade gracefully when canvas/image decoding is unavailable.
 */

import type { CSSProperties } from 'react';

const MAX_ARTWORK_EDGE = 640;
const PALETTE_SIZE = 36;

export interface ArtworkPalette {
  accent: string;
  accentAlt: string;
}

const DECODE_TIMEOUT_MS = 4000;

/** Decodes cover art, but never blocks an import indefinitely. */
async function decodeWithTimeout(blob: Blob): Promise<ImageBitmap | HTMLImageElement | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DECODE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([decode(blob), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      /* fall through to <img> decoding */
    }
  }
  if (typeof document === 'undefined') return null;
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

function drawToCanvas(source: ImageBitmap | HTMLImageElement, width: number, height: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
    return ctx;
  } catch {
    return null;
  }
}

/** Re-encodes cover art to a small JPEG so the library stays lightweight. */
export async function compressArtwork(blob: Blob, maxEdge = MAX_ARTWORK_EDGE): Promise<Blob> {
  if (blob.size <= 90_000 && blob.type === 'image/jpeg') return blob;
  const source = await decodeWithTimeout(blob);
  if (!source) return blob;

  const sourceWidth = 'width' in source ? source.width : 0;
  const sourceHeight = 'height' in source ? source.height : 0;
  if (!sourceWidth || !sourceHeight) return blob;

  const scale = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const ctx = drawToCanvas(source, width, height);
  if (!ctx) return blob;
  if ('close' in source && typeof source.close === 'function') source.close();

  const canvas = ctx.canvas;
  const output = await new Promise<Blob | null>((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.84);
  });
  if (!output) return blob;
  return output.size < blob.size ? output : blob;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
    }
    h /= 6;
  }
  return [h * 360, s * 100, l * 100];
}

/** Samples artwork and returns two harmonious accent colours. */
export async function extractPalette(blob: Blob): Promise<ArtworkPalette | null> {
  const source = await decodeWithTimeout(blob);
  if (!source) return null;
  const ctx = drawToCanvas(source, PALETTE_SIZE, PALETTE_SIZE);
  if ('close' in source && typeof source.close === 'function') source.close();
  if (!ctx) return null;

  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, PALETTE_SIZE, PALETTE_SIZE).data;
  } catch {
    return null;
  }

  const buckets = new Map<string, { weight: number; r: number; g: number; b: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const a = pixels[i + 3];
    if (a < 200) continue;
    const [, s, l] = rgbToHsl(r, g, b);
    if (s < 12 || l < 8 || l > 94) continue; // skip greys / near-black / near-white
    const key = `${Math.round(r / 24)}-${Math.round(g / 24)}-${Math.round(b / 24)}`;
    const entry = buckets.get(key) ?? { weight: 0, r: 0, g: 0, b: 0 };
    const weight = 0.35 + (s / 100) * 0.9;
    entry.weight += weight;
    entry.r += r * weight;
    entry.g += g * weight;
    entry.b += b * weight;
    buckets.set(key, entry);
  }

  if (buckets.size === 0) return null;
  const ranked = [...buckets.values()].sort((a, b) => b.weight - a.weight);
  const primary = ranked[0];
  const pr = Math.round(primary.r / primary.weight);
  const pg = Math.round(primary.g / primary.weight);
  const pb = Math.round(primary.b / primary.weight);
  const [ph, ps, pl] = rgbToHsl(pr, pg, pb);

  // Secondary colour comes from the next bucket with a meaningfully different hue.
  let secondary = ranked[1] ?? primary;
  for (const candidate of ranked.slice(1)) {
    const cr = Math.round(candidate.r / candidate.weight);
    const cg = Math.round(candidate.g / candidate.weight);
    const cb = Math.round(candidate.b / candidate.weight);
    const [ch] = rgbToHsl(cr, cg, cb);
    const hueDelta = Math.min(Math.abs(ch - ph), 360 - Math.abs(ch - ph));
    if (hueDelta > 18) {
      secondary = candidate;
      break;
    }
  }
  const sr = Math.round(secondary.r / secondary.weight);
  const sg = Math.round(secondary.g / secondary.weight);
  const sb = Math.round(secondary.b / secondary.weight);

  const accent = `hsl(${Math.round(ph)} ${Math.round(Math.max(58, Math.min(94, ps)))}% ${Math.round(Math.max(48, Math.min(66, pl)))}%)`;
  const secondaryHsl = rgbToHsl(sr, sg, sb);
  const accentAlt = `hsl(${Math.round((secondaryHsl[0] + 30) % 360)} ${Math.round(Math.max(55, Math.min(92, secondaryHsl[1])))}% ${Math.round(Math.max(50, Math.min(68, secondaryHsl[2])))}%)`;
  return { accent, accentAlt };
}

/** Renders a deterministic gradient placeholder (used when no cover exists). */
export function placeholderStyle(seed: string): CSSProperties {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  const hue = Math.abs(hash) % 360;
  return {
    backgroundImage: `linear-gradient(140deg, hsl(${hue} 68% 40%), hsl(${(hue + 52) % 360} 72% 26%) 55%, hsl(${(hue + 96) % 360} 60% 18%))`,
  };
}
