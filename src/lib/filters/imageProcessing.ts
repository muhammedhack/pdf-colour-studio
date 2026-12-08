import type { FilterPresetId, ColorAdjustments } from '../../types/filters';
import {
  isDocumentScanPreset,
  buildAdaptiveBackgroundMap,
  applyDocumentScanPass,
} from './documentScanner';
import {
  applyPrePresetEnhancements,
  applyEdgeAwareClarity,
} from './pageEnhancer';

/**
 * Fast clamp utility
 */
export function clamp(val: number, min: number = 0, max: number = 255): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Applies a 3x3 unsharp mask convolution kernel using a 3-row rolling buffer
 * (avoids allocating a full-page copy of the pixel buffer, ~1000x less memory)
 */
export function applyConvolutionSharpness(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sharpnessAmount: number // 0 to 100
): void {
  if (sharpnessAmount <= 0 || width < 3 || height < 3) return;
  const k = (sharpnessAmount / 100) * 0.8;
  const center = 1 + 4 * k;
  const edge = -k;

  const rowStride = width * 4;
  let rowPrev = new Uint8ClampedArray(rowStride);
  let rowCurr = new Uint8ClampedArray(rowStride);
  let rowNext = new Uint8ClampedArray(rowStride);

  rowPrev.set(data.subarray(0, rowStride));
  rowCurr.set(data.subarray(rowStride, rowStride * 2));

  for (let y = 1; y < height - 1; y++) {
    const nextOffset = (y + 1) * rowStride;
    rowNext.set(data.subarray(nextOffset, nextOffset + rowStride));

    const outRowOffset = y * rowStride;
    for (let x = 1; x < width - 1; x++) {
      const p = x * 4;
      const outIdx = outRowOffset + p;

      const r =
        rowCurr[p] * center +
        (rowPrev[p] + rowNext[p] + rowCurr[p - 4] + rowCurr[p + 4]) * edge;
      const g =
        rowCurr[p + 1] * center +
        (rowPrev[p + 1] + rowNext[p + 1] + rowCurr[p - 3] + rowCurr[p + 5]) * edge;
      const b =
        rowCurr[p + 2] * center +
        (rowPrev[p + 2] + rowNext[p + 2] + rowCurr[p - 2] + rowCurr[p + 6]) * edge;

      data[outIdx] = r < 0 ? 0 : r > 255 ? 255 : r;
      data[outIdx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      data[outIdx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }

    // Rotate row buffers with zero allocations
    const tmp = rowPrev;
    rowPrev = rowCurr;
    rowCurr = rowNext;
    rowNext = tmp;
  }
}

/**
 * Main fast pixel processing function that applies both the Preset and the Adjustments
 */
export function processImageData(
  imageData: ImageData,
  presetId: FilterPresetId,
  adjustments: ColorAdjustments
): void {
  const data = imageData.data;
  const width = imageData.width;
  const height = imageData.height;
  const len = data.length;

  const {
    brightness = 100,
    contrast = 100,
    saturation = 100,
    exposure = 0,
    temperature = 0,
    hue = 0,
    sharpness = 0,
    bwThreshold = 128,
    clarity = 0,
  } = adjustments;

  const hasExposure = exposure !== 0;
  const hasBrightness = brightness !== 100;
  const hasContrast = contrast !== 100;
  const hasSaturation = saturation !== 100;
  const hasTemperature = temperature !== 0;
  const hasHue = hue !== 0;
  const hasAnyPostAdjust =
    hasExposure || hasBrightness || hasContrast || hasSaturation || hasTemperature || hasHue;

  // Precompute adjustment constants once before pixel loop
  const bMult = brightness / 100;
  const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));
  const satMult = saturation / 100;
  const expMult = Math.pow(2, exposure / 50);
  const tempFactor = temperature * 0.5;

  // Precompute 3x3 hue rotation matrix once
  let h00 = 1, h01 = 0, h02 = 0;
  let h10 = 0, h11 = 1, h12 = 0;
  let h20 = 0, h21 = 0, h22 = 1;
  if (hasHue) {
    const rad = (hue * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    h00 = 0.213 + cosA * 0.787 - sinA * 0.213;
    h01 = 0.715 - cosA * 0.715 - sinA * 0.715;
    h02 = 0.072 - cosA * 0.072 + sinA * 0.928;
    h10 = 0.213 - cosA * 0.213 + sinA * 0.143;
    h11 = 0.715 + cosA * 0.285 + sinA * 0.140;
    h12 = 0.072 - cosA * 0.072 - sinA * 0.283;
    h20 = 0.213 - cosA * 0.213 - sinA * 0.787;
    h21 = 0.715 - cosA * 0.715 + sinA * 0.715;
    h22 = 0.072 + cosA * 0.928 + sinA * 0.072;
  }

  // 0. Pre-Preset Page Enhancement (Adaptive Shadow Removal, Auto Levels, Faint Ink Boost)
  const isScanPreset = isDocumentScanPreset(presetId);
  applyPrePresetEnhancements(data, width, height, adjustments, isScanPreset);

  // 1. Fast Document Scan Path (zero heap allocations, precomputed LUTs)
  if (isScanPreset) {
    const bgMap = buildAdaptiveBackgroundMap(data, width, height);
    applyDocumentScanPass(data, width, height, presetId, bwThreshold, bgMap);

    if (hasAnyPostAdjust) {
      for (let i = 0; i < len; i += 4) {
        if (data[i + 3] === 0) continue;
        let r = data[i];
        let g = data[i + 1];
        let b = data[i + 2];

        if (hasExposure) {
          r *= expMult;
          g *= expMult;
          b *= expMult;
        }
        if (hasBrightness) {
          r *= bMult;
          g *= bMult;
          b *= bMult;
        }
        if (hasContrast) {
          r = (r - 128) * contrastFactor + 128;
          g = (g - 128) * contrastFactor + 128;
          b = (b - 128) * contrastFactor + 128;
        }
        if (hasSaturation) {
          const gray = 0.299 * r + 0.587 * g + 0.114 * b;
          r = gray + (r - gray) * satMult;
          g = gray + (g - gray) * satMult;
          b = gray + (b - gray) * satMult;
        }
        if (hasTemperature) {
          r += tempFactor;
          b -= tempFactor;
        }
        if (hasHue) {
          const rx = h00 * r + h01 * g + h02 * b;
          const gx = h10 * r + h11 * g + h12 * b;
          const bx = h20 * r + h21 * g + h22 * b;
          r = rx;
          g = gx;
          b = bx;
        }

        data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
        data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      }
    }

    if (clarity > 0) {
      applyEdgeAwareClarity(data, width, height, clarity);
    }

    if (sharpness > 0) {
      applyConvolutionSharpness(data, width, height, sharpness);
    }
    return;
  }

  // 2. Standard & Reading Presets + Post-Adjustments Unified Loop
  const bwWindowHalf = 20;
  const bwHigh = bwThreshold + bwWindowHalf;
  const bwLow = bwThreshold - bwWindowHalf;
  const bwSpan = 2 * bwWindowHalf;

  for (let i = 0; i < len; i += 4) {
    if (data[i + 3] === 0) continue;

    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    switch (presetId) {
      case 'original':
        break;

      case 'grayscale': {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray;
        g = gray;
        b = gray;
        break;
      }

      case 'blackAndWhite': {
        const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
        const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
        const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
        let lum = 0.299 * r + 0.587 * g + 0.114 * b;

        if (sat > 0.15 && lum < 240) {
          lum *= 1 - sat * 0.45;
        }

        let bw: number;
        if (lum >= bwHigh) {
          bw = 255;
        } else if (lum <= bwLow) {
          bw = 0;
        } else {
          const norm = (lum - bwLow) / bwSpan;
          bw = norm * norm * (3 - 2 * norm) * 255;
        }
        r = bw;
        g = bw;
        b = bw;
        break;
      }

      case 'highContrast': {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        const hc = (lum - 128) * 1.6 + 128;
        r = (r - lum) * 1.2 + hc;
        g = (g - lum) * 1.2 + hc;
        b = (b - lum) * 1.2 + hc;
        break;
      }

      case 'light': {
        r = r * 1.15 + 15;
        g = g * 1.15 + 15;
        b = b * 1.15 + 15;
        break;
      }

      case 'dark': {
        r = r * 0.85 - 10;
        g = g * 0.85 - 10;
        b = b * 0.85 - 10;
        break;
      }

      case 'sepia': {
        const sr = 0.393 * r + 0.769 * g + 0.189 * b;
        const sg = 0.349 * r + 0.686 * g + 0.168 * b;
        const sb = 0.272 * r + 0.534 * g + 0.131 * b;
        r = sr;
        g = sg;
        b = sb;
        break;
      }

      case 'invertColors': {
        r = 255 - r;
        g = 255 - g;
        b = 255 - b;
        break;
      }

      case 'softContrast': {
        r = (r - 128) * 0.85 + 130;
        g = (g - 128) * 0.85 + 130;
        b = (b - 128) * 0.85 + 130;
        break;
      }
    }

    if (hasAnyPostAdjust) {
      if (hasExposure) {
        r *= expMult;
        g *= expMult;
        b *= expMult;
      }
      if (hasBrightness) {
        r *= bMult;
        g *= bMult;
        b *= bMult;
      }
      if (hasContrast) {
        r = (r - 128) * contrastFactor + 128;
        g = (g - 128) * contrastFactor + 128;
        b = (b - 128) * contrastFactor + 128;
      }
      if (hasSaturation) {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray + (r - gray) * satMult;
        g = gray + (g - gray) * satMult;
        b = gray + (b - gray) * satMult;
      }
      if (hasTemperature) {
        r += tempFactor;
        b -= tempFactor;
      }
      if (hasHue) {
        const rx = h00 * r + h01 * g + h02 * b;
        const gx = h10 * r + h11 * g + h12 * b;
        const bx = h20 * r + h21 * g + h22 * b;
        r = rx;
        g = gx;
        b = bx;
      }
    }

    data[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
    data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }

  if (clarity > 0) {
    applyEdgeAwareClarity(data, width, height, clarity);
  }

  if (sharpness > 0) {
    applyConvolutionSharpness(data, width, height, sharpness);
  }
}
