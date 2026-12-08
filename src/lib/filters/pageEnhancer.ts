import type { ColorAdjustments } from '../../types/filters';
import { buildAdaptiveBackgroundMap } from './documentScanner';

export interface EnhanceProfileDefinition {
  id: 'enhanceAuto' | 'enhanceText' | 'enhanceDeShadow' | 'enhanceVivid' | 'enhanceHD';
  name: string;
  badge?: string;
  description: string;
  accentGradient: [string, string];
  adjustments: Partial<ColorAdjustments>;
}

export const ENHANCE_PROFILES: EnhanceProfileDefinition[] = [
  {
    id: 'enhanceAuto',
    name: 'Smart Auto Enhance',
    badge: 'Recommended',
    description: 'Removes shadows, balances contrast, deepens text & sharpens edges',
    accentGradient: ['#6366f1', '#2563eb'],
    adjustments: {
      brightness: 100,
      contrast: 105,
      saturation: 108,
      exposure: 0,
      temperature: 0,
      hue: 0,
      shadowLift: 75,
      autoLevels: 65,
      inkDarkness: 45,
      clarity: 60,
      sharpness: 12,
    },
  },
  {
    id: 'enhanceText',
    name: 'Crisp Text & Faint Ink',
    badge: 'Xerox Fix',
    description: 'Makes light handwriting, faded printouts & small fonts bold and clear',
    accentGradient: ['#0f172a', '#334155'],
    adjustments: {
      brightness: 100,
      contrast: 112,
      saturation: 100,
      exposure: 0,
      temperature: 0,
      hue: 0,
      shadowLift: 85,
      autoLevels: 80,
      inkDarkness: 82,
      clarity: 75,
      sharpness: 18,
    },
  },
  {
    id: 'enhanceDeShadow',
    name: 'Shadow & Paper Clean',
    description: 'Evens dark corners, fold shadows & warm tint while keeping photos soft',
    accentGradient: ['#0ea5e9', '#14b8a6'],
    adjustments: {
      brightness: 100,
      contrast: 102,
      saturation: 105,
      exposure: 0,
      temperature: 0,
      hue: 0,
      shadowLift: 95,
      autoLevels: 45,
      inkDarkness: 25,
      clarity: 40,
      sharpness: 8,
    },
  },
  {
    id: 'enhanceVivid',
    name: 'Vivid Color & Charts',
    description: 'Brightens paper while boosting diagrams, highlights & color graphics',
    accentGradient: ['#f59e0b', '#ec4899'],
    adjustments: {
      brightness: 100,
      contrast: 110,
      saturation: 128,
      exposure: 0,
      temperature: 0,
      hue: 0,
      shadowLift: 60,
      autoLevels: 55,
      inkDarkness: 30,
      clarity: 55,
      sharpness: 12,
    },
  },
  {
    id: 'enhanceHD',
    name: 'HD Print Crispness',
    badge: 'Print Ready',
    description: 'Maximum edge-preserving text sharpness & rich ink for clean printing',
    accentGradient: ['#059669', '#0284c7'],
    adjustments: {
      brightness: 100,
      contrast: 110,
      saturation: 106,
      exposure: 0,
      temperature: 0,
      hue: 0,
      shadowLift: 70,
      autoLevels: 75,
      inkDarkness: 60,
      clarity: 90,
      sharpness: 24,
    },
  },
];

export function hasActiveEnhancements(adjustments: ColorAdjustments): boolean {
  return (
    (adjustments.shadowLift ?? 0) > 0 ||
    (adjustments.autoLevels ?? 0) > 0 ||
    (adjustments.inkDarkness ?? 0) > 0 ||
    (adjustments.clarity ?? 0) > 0
  );
}

/**
 * Builds a fast 256-entry LUT for adaptive percentile histogram contrast stretch.
 */
function buildAutoLevelsLUT(
  data: Uint8ClampedArray,
  totalPixels: number,
  strength: number
): Uint8Array | null {
  if (strength <= 0 || totalPixels <= 0) return null;

  const hist = new Uint32Array(256);
  const stride = Math.max(1, Math.floor(totalPixels / 80000));
  let sampledCount = 0;

  for (let p = 0; p < totalPixels; p += stride) {
    const idx = p * 4;
    if (data[idx + 3] === 0) continue;
    const lum = (0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]) | 0;
    hist[lum < 0 ? 0 : lum > 255 ? 255 : lum]++;
    sampledCount++;
  }

  if (sampledCount < 64) return null;

  const lowTarget = Math.floor(sampledCount * 0.012);
  const highTarget = Math.floor(sampledCount * 0.965);

  let cumulative = 0;
  let pLow = 0;
  let pHigh = 255;
  let foundLow = false;

  for (let b = 0; b < 256; b++) {
    cumulative += hist[b];
    if (!foundLow && cumulative >= lowTarget) {
      pLow = b;
      foundLow = true;
    }
    if (cumulative >= highTarget) {
      pHigh = b;
      break;
    }
  }

  // Guard against solid/blank pages
  if (pHigh - pLow < 30) return null;

  const blackPoint = Math.min(pLow, 95);
  const whitePoint = Math.max(pHigh, 175);
  const range = whitePoint - blackPoint;
  if (range <= 10) return null;

  const alpha = strength / 100;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const stretched = ((v - blackPoint) * 255) / range;
    const clampedStretched = stretched < 0 ? 0 : stretched > 255 ? 255 : stretched;
    const blended = v + (clampedStretched - v) * alpha;
    lut[v] = blended < 0 ? 0 : blended > 255 ? 255 : Math.round(blended);
  }

  return lut;
}

/**
 * Runs adaptive shadow cleanup, histogram auto-levels, and faint-ink darkening
 * before preset / color grading transforms.
 */
export function applyPrePresetEnhancements(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  adjustments: ColorAdjustments,
  skipShadowLift: boolean = false
): void {
  const shadowLift = skipShadowLift ? 0 : adjustments.shadowLift ?? 0;
  const autoLevels = adjustments.autoLevels ?? 0;
  const inkDarkness = adjustments.inkDarkness ?? 0;

  if (shadowLift <= 0 && autoLevels <= 0 && inkDarkness <= 0) return;

  // 1. Adaptive shadow & uneven lighting removal
  if (shadowLift > 0) {
    const bgMap = buildAdaptiveBackgroundMap(data, width, height);
    const alpha = shadowLift / 100;
    const scaleY = height > 1 ? (bgMap.gridH - 1) / (height - 1) : 0;

    let i = 0;
    for (let y = 0; y < height; y++) {
      const gy = y * scaleY;
      const gy0 = Math.floor(gy);
      const gy1 = gy0 + 1 < bgMap.gridH ? gy0 + 1 : bgMap.gridH - 1;
      const fy = gy - gy0;
      const fyInv = 1 - fy;
      const row0 = gy0 * bgMap.gridW;
      const row1 = gy1 * bgMap.gridW;

      for (let x = 0; x < width; x++, i += 4) {
        if (data[i + 3] === 0) continue;

        const x0 = bgMap.xIdx0[x];
        const x1 = bgMap.xIdx1[x];
        const fx = bgMap.xFrac[x];
        const fxInv = 1 - fx;

        const w00 = fxInv * fyInv;
        const w10 = fx * fyInv;
        const w01 = fxInv * fy;
        const w11 = fx * fy;

        const idx00 = row0 + x0;
        const idx10 = row0 + x1;
        const idx01 = row1 + x0;
        const idx11 = row1 + x1;

        const bgR = bgMap.r[idx00] * w00 + bgMap.r[idx10] * w10 + bgMap.r[idx01] * w01 + bgMap.r[idx11] * w11;
        const bgG = bgMap.g[idx00] * w00 + bgMap.g[idx10] * w10 + bgMap.g[idx01] * w01 + bgMap.g[idx11] * w11;
        const bgB = bgMap.b[idx00] * w00 + bgMap.b[idx10] * w10 + bgMap.b[idx01] * w01 + bgMap.b[idx11] * w11;

        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        let nr = (r / bgR) * 255;
        let ng = (g / bgG) * 255;
        let nb = (b / bgB) * 255;
        if (nr > 255) nr = 255;
        if (ng > 255) ng = 255;
        if (nb > 255) nb = 255;

        // Clean faint bright paper grain softly when shadowLift >= 40
        if (alpha >= 0.4) {
          const maxC = nr > ng ? (nr > nb ? nr : nb) : ng > nb ? ng : nb;
          const minC = nr < ng ? (nr < nb ? nr : nb) : ng < nb ? ng : nb;
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
          if (lum > 220 && sat < 0.16) {
            const tLum = lum >= 242 ? 1 : (lum - 220) / 22;
            const whiten = tLum * (1 - sat / 0.16) * alpha;
            nr += (255 - nr) * whiten;
            ng += (255 - ng) * whiten;
            nb += (255 - nb) * whiten;
          }
        }

        const outR = r + (nr - r) * alpha;
        const outG = g + (ng - g) * alpha;
        const outB = b + (nb - b) * alpha;

        data[i] = outR < 0 ? 0 : outR > 255 ? 255 : outR;
        data[i + 1] = outG < 0 ? 0 : outG > 255 ? 255 : outG;
        data[i + 2] = outB < 0 ? 0 : outB > 255 ? 255 : outB;
      }
    }
  }

  // 2. Histogram Auto-Levels & 3. Faint-Ink Darkness LUT in a single fast pass
  const totalPixels = width * height;
  const levelLUT = autoLevels > 0 ? buildAutoLevelsLUT(data, totalPixels, autoLevels) : null;

  let inkScaleLUT: Float32Array | null = null;
  if (inkDarkness > 0) {
    inkScaleLUT = new Float32Array(256);
    const gamma = 1 + (inkDarkness / 100) * 0.85;
    for (let l = 0; l < 256; l++) {
      if (l > 0 && l < 190) {
        const target = 190 * Math.pow(l / 190, gamma);
        inkScaleLUT[l] = target / l;
      } else {
        inkScaleLUT[l] = 1;
      }
    }
  }

  if (levelLUT || inkScaleLUT) {
    const len = data.length;
    for (let i = 0; i < len; i += 4) {
      if (data[i + 3] === 0) continue;

      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      if (levelLUT) {
        r = levelLUT[r];
        g = levelLUT[g];
        b = levelLUT[b];
      }

      if (inkScaleLUT) {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) | 0;
        const scale = inkScaleLUT[lum < 0 ? 0 : lum > 255 ? 255 : lum];
        if (scale !== 1) {
          r *= scale;
          g *= scale;
          b *= scale;
        }
      }

      data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
      data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }
}

/**
 * Edge-aware luminance unsharp mask using a 3-row rolling buffer.
 * Sharpens text strokes & line art crisply while ignoring flat paper noise (coring threshold).
 */
export function applyEdgeAwareClarity(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  clarityAmount: number
): void {
  if (clarityAmount <= 0 || width < 3 || height < 3) return;

  const strength = (clarityAmount / 100) * 1.65;
  const coringThreshold = 5;
  const maxBoost = 48;

  const computeLumRow = (rowIdx: number, out: Float32Array) => {
    const base = rowIdx * width * 4;
    for (let x = 0; x < width; x++) {
      const p = base + x * 4;
      out[x] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
  };

  let lumPrev = new Float32Array(width);
  let lumCurr = new Float32Array(width);
  let lumNext = new Float32Array(width);

  computeLumRow(0, lumPrev);
  computeLumRow(1, lumCurr);

  for (let y = 1; y < height - 1; y++) {
    computeLumRow(y + 1, lumNext);
    const rowOffset = y * width * 4;

    for (let x = 1; x < width - 1; x++) {
      const idx = rowOffset + x * 4;
      if (data[idx + 3] === 0) continue;

      const center = lumCurr[x];
      const blur =
        (4 * center +
          2 * (lumPrev[x] + lumNext[x] + lumCurr[x - 1] + lumCurr[x + 1]) +
          (lumPrev[x - 1] + lumPrev[x + 1] + lumNext[x - 1] + lumNext[x + 1])) *
        0.0625;

      const detail = center - blur;
      if (detail > -coringThreshold && detail < coringThreshold) continue;

      const effectiveDetail = detail > 0 ? detail - coringThreshold : detail + coringThreshold;
      let delta = effectiveDetail * strength;
      if (delta > maxBoost) delta = maxBoost;
      else if (delta < -maxBoost) delta = -maxBoost;

      const r = data[idx] + delta;
      const g = data[idx + 1] + delta;
      const b = data[idx + 2] + delta;

      data[idx] = r < 0 ? 0 : r > 255 ? 255 : r;
      data[idx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      data[idx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }

    const tmp = lumPrev;
    lumPrev = lumCurr;
    lumCurr = lumNext;
    lumNext = tmp;
  }
}
