export interface CoverPalette {
  coverA: string; // Deep/mood foundation tone
  coverB: string; // Vibrant atmospheric aura tone
  coverC: string; // Luminous accent highlight tone
  glowColor: string; // Diffuse radiant glow for vinyl/cover halo
}

export const DEFAULT_COVER_PALETTE: CoverPalette = {
  coverA: '#151d2f',
  coverB: '#634493',
  coverC: '#e09887',
  glowColor: 'rgba(150, 110, 220, 0.55)',
};

interface ColorSample {
  r: number;
  g: number;
  b: number;
  h: number;
  s: number;
  l: number;
}

const MAX_PALETTE_CACHE = 80;
const paletteCache = new Map<string, CoverPalette>();

function rememberPalette(url: string, palette: CoverPalette): void {
  if (paletteCache.has(url)) {
    paletteCache.delete(url);
  }
  paletteCache.set(url, palette);
  if (paletteCache.size > MAX_PALETTE_CACHE) {
    const firstKey = paletteCache.keys().next().value;
    if (firstKey !== undefined) {
      paletteCache.delete(firstKey);
    }
  }
}

export function getCachedCoverPalette(imageUrl?: string): CoverPalette | null {
  if (!imageUrl) return null;
  return paletteCache.get(imageUrl) ?? null;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rN = r / 255;
  const gN = g / 255;
  const bN = b / 255;
  const max = Math.max(rN, gN, bN);
  const min = Math.min(rN, gN, bN);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rN:
        h = (gN - bN) / d + (gN < bN ? 6 : 0);
        break;
      case gN:
        h = (bN - rN) / d + 2;
        break;
      case bN:
        h = (rN - gN) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  let r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number) => {
      let tN = t;
      if (tN < 0) tN += 1;
      if (tN > 1) tN -= 1;
      if (tN < 1 / 6) return p + (q - p) * 6 * tN;
      if (tN < 1 / 2) return q;
      if (tN < 2 / 3) return p + (q - p) * (2 / 3 - tN) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function toHex(r: number, g: number, b: number): string {
  return `#${Math.max(0, Math.min(255, Math.round(r))).toString(16).padStart(2, '0')}${Math.max(0, Math.min(255, Math.round(g))).toString(16).padStart(2, '0')}${Math.max(0, Math.min(255, Math.round(b))).toString(16).padStart(2, '0')}`;
}

/**
 * Extracts an atmospheric palette directly from an already-loaded HTMLImageElement
 * so artwork is never downloaded or decoded twice.
 */
export function extractPaletteFromImage(img: HTMLImageElement, cacheKey?: string): CoverPalette {
  if (cacheKey) {
    const cached = paletteCache.get(cacheKey);
    if (cached) return cached;
  }

  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return DEFAULT_COVER_PALETTE;

    const size = 64;
    canvas.width = size;
    canvas.height = size;
    ctx.drawImage(img, 0, 0, size, size);

    const imgData = ctx.getImageData(0, 0, size, size).data;
    const samples: ColorSample[] = [];
    let totalSat = 0;

    for (let i = 0; i < imgData.length; i += 16) {
      const r = imgData[i];
      const g = imgData[i + 1];
      const b = imgData[i + 2];
      const [h, s, l] = rgbToHsl(r, g, b);

      totalSat += s;

      if (l > 0.08 && l < 0.92) {
        samples.push({ r, g, b, h, s, l });
      }
    }

    const avgSat = samples.length > 0 ? totalSat / samples.length : 0;

    if (avgSat < 0.12 || samples.length < 5) {
      const monoPalette: CoverPalette = {
        coverA: '#101524',
        coverB: '#354366',
        coverC: '#8fa8d6',
        glowColor: 'rgba(120, 155, 215, 0.45)',
      };
      if (cacheKey) rememberPalette(cacheKey, monoPalette);
      return monoPalette;
    }

    let coverB_sample = samples[0];
    let bestVibrantScore = -Infinity;
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const score = s.s * 2.2 - Math.abs(s.l - 0.5) * 1.5;
      if (score > bestVibrantScore) {
        bestVibrantScore = score;
        coverB_sample = s;
      }
    }

    let coverA_sample: ColorSample | null = null;
    let bestDeepDiff = -1;
    let coverC_sample: ColorSample | null = null;
    let bestLightDiff = -1;

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      const hueDiff = Math.abs(s.h - coverB_sample.h);
      if (s.l < 0.45 && hueDiff > bestDeepDiff) {
        bestDeepDiff = hueDiff;
        coverA_sample = s;
      }
      if (s.l > 0.45 && s.s > 0.2 && hueDiff > bestLightDiff) {
        bestLightDiff = hueDiff;
        coverC_sample = s;
      }
    }

    const deepSample = coverA_sample || {
      r: Math.max(15, Math.round(coverB_sample.r * 0.4)),
      g: Math.max(18, Math.round(coverB_sample.g * 0.4)),
      b: Math.max(30, Math.round(coverB_sample.b * 0.55)),
      h: coverB_sample.h,
      s: coverB_sample.s,
      l: 0.22,
    };

    const lightSample = coverC_sample || {
      r: Math.min(255, Math.round(coverB_sample.r * 1.35 + 25)),
      g: Math.min(255, Math.round(coverB_sample.g * 1.35 + 25)),
      b: Math.min(255, Math.round(coverB_sample.b * 1.35 + 25)),
      h: coverB_sample.h,
      s: coverB_sample.s,
      l: 0.70,
    };

    const [boostedB_R, boostedB_G, boostedB_B] = hslToRgb(
      coverB_sample.h,
      Math.min(1, Math.max(0.65, coverB_sample.s * 1.3)),
      Math.max(0.42, Math.min(0.60, coverB_sample.l))
    );

    const [boostedA_R, boostedA_G, boostedA_B] = hslToRgb(
      deepSample.h,
      Math.min(1, Math.max(0.45, deepSample.s * 1.2)),
      Math.max(0.12, Math.min(0.22, deepSample.l))
    );

    const [boostedC_R, boostedC_G, boostedC_B] = hslToRgb(
      lightSample.h,
      Math.min(1, Math.max(0.55, lightSample.s * 1.25)),
      Math.max(0.65, Math.min(0.78, lightSample.l))
    );

    const palette: CoverPalette = {
      coverA: toHex(boostedA_R, boostedA_G, boostedA_B),
      coverB: toHex(boostedB_R, boostedB_G, boostedB_B),
      coverC: toHex(boostedC_R, boostedC_G, boostedC_B),
      glowColor: `rgba(${boostedB_R}, ${boostedB_G}, ${boostedB_B}, 0.55)`,
    };

    if (cacheKey) rememberPalette(cacheKey, palette);
    return palette;
  } catch (err) {
    console.warn('Cover palette extraction fallback:', err);
    return DEFAULT_COVER_PALETTE;
  }
}

/**
 * Atmospheric color extractor from album cover URL with caching and vibrancy boosting.
 */
export async function extractCoverPalette(imageUrl?: string): Promise<CoverPalette> {
  if (!imageUrl) return DEFAULT_COVER_PALETTE;
  const cached = paletteCache.get(imageUrl);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(extractPaletteFromImage(img, imageUrl));
    img.onerror = () => resolve(DEFAULT_COVER_PALETTE);
    img.src = imageUrl;
  });
}
