import type { ColorAdjustments } from '../../types/filters';
import { buildAdaptiveBackgroundMap } from './documentScanner';

export interface EnhanceProfileDefinition {
  id: 'enhancePure' | 'enhanceAuto' | 'enhanceText' | 'enhanceDeShadow' | 'enhanceHD';
  name: string;
  badge?: string;
  description: string;
  accentGradient: [string, string];
  adjustments: Partial<ColorAdjustments>;
}

export const ENHANCE_PROFILES: EnhanceProfileDefinition[] = [
  {
    id: 'enhancePure',
    name: 'True Color Clarity',
    badge: 'Zero Color Shift',
    description: 'Sharpens text, handwriting & details with 100% unchanged original colors',
    accentGradient: ['#2563eb', '#06b6d4'],
    adjustments: {
      shadowLift: 0,
      autoLevels: 0,
      inkDarkness: 0,
      clarity: 78,
      sharpness: 14,
    },
  },
  {
    id: 'enhanceAuto',
    name: 'Smart Color-Safe Enhance',
    badge: 'Balanced',
    description: 'Gently lifts uneven shadows & polishes contrast while keeping hues natural',
    accentGradient: ['#6366f1', '#2563eb'],
    adjustments: {
      shadowLift: 35,
      autoLevels: 35,
      inkDarkness: 20,
      clarity: 68,
      sharpness: 10,
    },
  },
  {
    id: 'enhanceText',
    name: 'Crisp Text & Faint Ink',
    badge: 'Faint Ink Fix',
    description: 'Boosts light handwriting & faded printouts without shifting paper tint',
    accentGradient: ['#0f172a', '#334155'],
    adjustments: {
      shadowLift: 45,
      autoLevels: 50,
      inkDarkness: 55,
      clarity: 75,
      sharpness: 14,
    },
  },
  {
    id: 'enhanceDeShadow',
    name: 'Gentle Shadow Lift',
    description: 'Evens dark corners & lighting falloff while preserving exact ink & photo hues',
    accentGradient: ['#0ea5e9', '#14b8a6'],
    adjustments: {
      shadowLift: 75,
      autoLevels: 20,
      inkDarkness: 10,
      clarity: 45,
      sharpness: 8,
    },
  },
  {
    id: 'enhanceHD',
    name: 'HD Print Crispness',
    badge: 'Print Ready',
    description: 'Maximum noise-free edge sharpness for crisp high-DPI printing',
    accentGradient: ['#059669', '#0284c7'],
    adjustments: {
      shadowLift: 30,
      autoLevels: 40,
      inkDarkness: 30,
      clarity: 90,
      sharpness: 20,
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
 * Builds a gentle 256-entry luminance target array for contrast polish
 * without crushing anti-aliased text grays or clipping hues.
 */
function buildLuminanceLevelsTarget(
  data: Uint8ClampedArray,
  totalPixels: number,
  strength: number
): Float32Array | null {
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

  // Conservative percentiles so anti-aliased stroke edges & warm highlights stay intact
  const lowTarget = Math.floor(sampledCount * 0.003);
  const highTarget = Math.floor(sampledCount * 0.99);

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

  if (pHigh - pLow < 35) return null;

  const blackPoint = Math.min(pLow, 42);
  const whitePoint = Math.max(pHigh, 200);
  const range = whitePoint - blackPoint;
  if (range <= 10) return null;

  const alpha = strength / 100;
  const targetLums = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const stretched = ((v - blackPoint) * 255) / range;
    const clamped = stretched < 0 ? 0 : stretched > 255 ? 255 : stretched;
    targetLums[v] = v + (clamped - v) * alpha;
  }

  return targetLums;
}

/**
 * Color-safe pre-preset enhancements:
 * Uses uniform luminance scaling (preserving exact R:G:B ratios / hue & color tint).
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

  // 1. Hue-preserving adaptive shadow lift (scales R,G,B by equal luminance gain)
  if (shadowLift > 0) {
    const bgMap = buildAdaptiveBackgroundMap(data, width, height);
    const alpha = shadowLift / 100;
    const scaleY = height > 1 ? (bgMap.gridH - 1) / (height - 1) : 0;

    // Reference global paper luminance so we lift shadows cleanly without shifting overall brightness/hue
    let refLum = 255;
    let maxBgLum = 160;
    for (let c = 0; c < bgMap.r.length; c++) {
      const l = 0.299 * bgMap.r[c] + 0.587 * bgMap.g[c] + 0.114 * bgMap.b[c];
      if (l > maxBgLum) maxBgLum = l;
    }
    refLum = Math.max(200, Math.min(255, maxBgLum));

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

        const bgLum = Math.max(60, 0.299 * bgR + 0.587 * bgG + 0.114 * bgB);
        const rawGain = refLum / bgLum;
        const clampedGain = rawGain < 1 ? 1 : rawGain > 1.85 ? 1.85 : rawGain;
        const finalGain = 1 + (clampedGain - 1) * alpha;

        if (finalGain !== 1) {
          const r = data[i] * finalGain;
          const g = data[i + 1] * finalGain;
          const b = data[i + 2] * finalGain;

          data[i] = r > 255 ? 255 : r;
          data[i + 1] = g > 255 ? 255 : g;
          data[i + 2] = b > 255 ? 255 : b;
        }
      }
    }
  }

  // 2. Hue-preserving Auto Levels & 3. Faint-Ink Darkness combined into 1 scalar luminance LUT
  const totalPixels = width * height;
  const levelsTarget = autoLevels > 0 ? buildLuminanceLevelsTarget(data, totalPixels, autoLevels) : null;

  if (levelsTarget || inkDarkness > 0) {
    const lumScaleLUT = new Float32Array(256);
    const inkGamma = 1 + (inkDarkness / 100) * 0.72;

    for (let l = 0; l < 256; l++) {
      let target = levelsTarget ? levelsTarget[l] : l;
      if (inkDarkness > 0 && target > 0 && target < 185) {
        target = 185 * Math.pow(target / 185, inkGamma);
      }
      lumScaleLUT[l] = l > 0 ? target / l : 1;
    }

    const len = data.length;
    for (let i = 0; i < len; i += 4) {
      if (data[i + 3] === 0) continue;

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) | 0;
      const scale = lumScaleLUT[lum < 0 ? 0 : lum > 255 ? 255 : lum];

      if (scale !== 1) {
        const nr = r * scale;
        const ng = g * scale;
        const nb = b * scale;
        data[i] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
        data[i + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
        data[i + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
      }
    }
  }
}

/**
 * Color-preserving edge-aware luminance unsharp mask using a 3-row rolling buffer.
 * Sharpens text strokes & diagrams crisply without shifting hues or adding paper noise.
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

      let r: number;
      let g: number;
      let b: number;

      // Multiplicative luminance scaling preserves exact hue/saturation of colored ink & highlights
      if (center >= 12) {
        const scale = Math.max(0, (center + delta) / center);
        r = data[idx] * scale;
        g = data[idx + 1] * scale;
        b = data[idx + 2] * scale;
      } else {
        r = data[idx] + delta;
        g = data[idx + 1] + delta;
        b = data[idx + 2] + delta;
      }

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
