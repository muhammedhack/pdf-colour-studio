import type { FilterPresetId } from '../../types/filters';

export interface AdaptiveBackgroundMap {
  gridW: number;
  gridH: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  xIdx0: Int32Array;
  xIdx1: Int32Array;
  xFrac: Float32Array;
}

const SCAN_PRESET_IDS: ReadonlySet<FilterPresetId> = new Set<FilterPresetId>([
  'driveAuto',
  'driveColor',
  'driveBW',
  'driveGray',
  'driveWhiteboard',
]);

/**
 * Returns true if the preset uses adaptive document background normalization
 */
export function isDocumentScanPreset(presetId: FilterPresetId): boolean {
  return SCAN_PRESET_IDS.has(presetId);
}

/**
 * Separable sliding-window box blur on a Float32Array channel
 */
function boxBlurChannel(
  src: Float32Array,
  dst: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  radius: number
): void {
  // Horizontal pass -> tmp
  for (let y = 0; y < h; y++) {
    const rowOffset = y * w;
    let sum = 0;
    let count = 0;

    for (let x = 0; x <= Math.min(radius, w - 1); x++) {
      sum += src[rowOffset + x];
      count++;
    }

    for (let x = 0; x < w; x++) {
      tmp[rowOffset + x] = sum / count;

      const addX = x + radius + 1;
      if (addX < w) {
        sum += src[rowOffset + addX];
        count++;
      }
      const remX = x - radius;
      if (remX >= 0) {
        sum -= src[rowOffset + remX];
        count--;
      }
    }
  }

  // Vertical pass -> dst
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;

    for (let y = 0; y <= Math.min(radius, h - 1); y++) {
      sum += tmp[y * w + x];
      count++;
    }

    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / count;

      const addY = y + radius + 1;
      if (addY < h) {
        sum += tmp[addY * w + x];
        count++;
      }
      const remY = y - radius;
      if (remY >= 0) {
        sum -= tmp[remY * w + x];
        count--;
      }
    }
  }
}

/**
 * Estimates the smooth local paper background illumination & tint across the page.
 * Removes uneven mobile shadows, creases, and warm/cool lighting casts in ~2-6ms.
 */
export function buildAdaptiveBackgroundMap(
  data: Uint8ClampedArray,
  width: number,
  height: number
): AdaptiveBackgroundMap {
  const maxGrid = 128;
  const scale = Math.min(1, maxGrid / Math.max(width, height));
  const gridW = Math.max(8, Math.round(width * scale));
  const gridH = Math.max(8, Math.round(height * scale));
  const totalCells = gridW * gridH;

  const gridR = new Float32Array(totalCells);
  const gridG = new Float32Array(totalCells);
  const gridB = new Float32Array(totalCells);
  const gridLum = new Float32Array(totalCells);

  // 1. Downsample by capturing the brightest paper pixel in each cell (ignores thin text strokes)
  for (let gy = 0; gy < gridH; gy++) {
    const yStart = Math.floor((gy * height) / gridH);
    const yEnd = Math.max(yStart + 1, Math.floor(((gy + 1) * height) / gridH));
    const stepY = Math.max(1, Math.floor((yEnd - yStart) / 3));

    for (let gx = 0; gx < gridW; gx++) {
      const xStart = Math.floor((gx * width) / gridW);
      const xEnd = Math.max(xStart + 1, Math.floor(((gx + 1) * width) / gridW));
      const stepX = Math.max(1, Math.floor((xEnd - xStart) / 3));

      let bestLum = -1;
      let bestR = 255;
      let bestG = 255;
      let bestB = 255;

      for (let y = yStart; y < yEnd; y += stepY) {
        const rowBase = y * width * 4;
        for (let x = xStart; x < xEnd; x += stepX) {
          const idx = rowBase + x * 4;
          if (data[idx + 3] === 0) continue;

          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;

          if (lum > bestLum) {
            bestLum = lum;
            bestR = r;
            bestG = g;
            bestB = b;
          }
        }
      }

      const cellIdx = gy * gridW + gx;
      if (bestLum < 0) {
        gridR[cellIdx] = 255;
        gridG[cellIdx] = 255;
        gridB[cellIdx] = 255;
        gridLum[cellIdx] = 255;
      } else {
        gridR[cellIdx] = bestR;
        gridG[cellIdx] = bestG;
        gridB[cellIdx] = bestB;
        gridLum[cellIdx] = bestLum;
      }
    }
  }

  // 2. Separable morphological dilation (max-luminance filter) so thick headers/diagrams borrow paper color
  const dilateRadius = Math.max(3, Math.min(9, Math.round(Math.max(gridW, gridH) * 0.05)));
  const tmpR = new Float32Array(totalCells);
  const tmpG = new Float32Array(totalCells);
  const tmpB = new Float32Array(totalCells);
  const tmpLum = new Float32Array(totalCells);

  // Horizontal dilation
  for (let gy = 0; gy < gridH; gy++) {
    const rowBase = gy * gridW;
    for (let gx = 0; gx < gridW; gx++) {
      const kMin = Math.max(0, gx - dilateRadius);
      const kMax = Math.min(gridW - 1, gx + dilateRadius);
      let maxIdx = rowBase + kMin;
      let maxL = gridLum[maxIdx];

      for (let k = kMin + 1; k <= kMax; k++) {
        const cIdx = rowBase + k;
        if (gridLum[cIdx] > maxL) {
          maxL = gridLum[cIdx];
          maxIdx = cIdx;
        }
      }

      const outIdx = rowBase + gx;
      tmpR[outIdx] = gridR[maxIdx];
      tmpG[outIdx] = gridG[maxIdx];
      tmpB[outIdx] = gridB[maxIdx];
      tmpLum[outIdx] = maxL;
    }
  }

  // Vertical dilation
  for (let gx = 0; gx < gridW; gx++) {
    for (let gy = 0; gy < gridH; gy++) {
      const kMin = Math.max(0, gy - dilateRadius);
      const kMax = Math.min(gridH - 1, gy + dilateRadius);
      let maxIdx = kMin * gridW + gx;
      let maxL = tmpLum[maxIdx];

      for (let k = kMin + 1; k <= kMax; k++) {
        const cIdx = k * gridW + gx;
        if (tmpLum[cIdx] > maxL) {
          maxL = tmpLum[cIdx];
          maxIdx = cIdx;
        }
      }

      const outIdx = gy * gridW + gx;
      gridR[outIdx] = tmpR[maxIdx];
      gridG[outIdx] = tmpG[maxIdx];
      gridB[outIdx] = tmpB[maxIdx];
    }
  }

  // 3. Two-pass separable box blur for smooth illumination surface without halos
  const blurRadius = Math.max(2, Math.min(7, Math.round(Math.max(gridW, gridH) * 0.035)));
  boxBlurChannel(gridR, tmpR, tmpLum, gridW, gridH, blurRadius);
  boxBlurChannel(tmpR, gridR, tmpLum, gridW, gridH, blurRadius);

  boxBlurChannel(gridG, tmpG, tmpLum, gridW, gridH, blurRadius);
  boxBlurChannel(tmpG, gridG, tmpLum, gridW, gridH, blurRadius);

  boxBlurChannel(gridB, tmpB, tmpLum, gridW, gridH, blurRadius);
  boxBlurChannel(tmpB, gridB, tmpLum, gridW, gridH, blurRadius);

  // 4. Find global paper reference & protect large dark graphic regions from over-brightening
  let maxPaperLum = 120;
  for (let i = 0; i < totalCells; i++) {
    const lum = 0.299 * gridR[i] + 0.587 * gridG[i] + 0.114 * gridB[i];
    if (lum > maxPaperLum) maxPaperLum = lum;
  }
  const minBgLum = Math.max(68, maxPaperLum * 0.42);

  for (let i = 0; i < totalCells; i++) {
    let br = gridR[i];
    let bg = gridG[i];
    let bb = gridB[i];
    const lum = Math.max(1, 0.299 * br + 0.587 * bg + 0.114 * bb);

    if (lum < minBgLum) {
      const lift = minBgLum / lum;
      br *= lift;
      bg *= lift;
      bb *= lift;
    }

    // Limit per-channel chroma shift so neutral paper casts clean up while colored graphics stay intact
    const effLum = Math.max(minBgLum, 0.299 * br + 0.587 * bg + 0.114 * bb);
    const lo = Math.max(16, effLum * 0.72);
    const hi = Math.min(255, effLum * 1.28);

    gridR[i] = br < lo ? lo : br > hi ? hi : br;
    gridG[i] = bg < lo ? lo : bg > hi ? hi : bg;
    gridB[i] = bb < lo ? lo : bb > hi ? hi : bb;
  }

  // 5. Precompute horizontal bilinear interpolation lookup tables
  const xIdx0 = new Int32Array(width);
  const xIdx1 = new Int32Array(width);
  const xFrac = new Float32Array(width);

  const scaleX = width > 1 ? (gridW - 1) / (width - 1) : 0;
  for (let x = 0; x < width; x++) {
    const gx = x * scaleX;
    const i0 = Math.floor(gx);
    const i1 = Math.min(gridW - 1, i0 + 1);
    xIdx0[x] = i0;
    xIdx1[x] = i1;
    xFrac[x] = gx - i0;
  }

  return { gridW, gridH, r: gridR, g: gridG, b: gridB, xIdx0, xIdx1, xFrac };
}

/**
 * Applies Google Drive-grade document scan enhancement to a single pixel
 * given its interpolated local paper background (bgR, bgG, bgB).
 */
export function processDocumentScanPixel(
  r: number,
  g: number,
  b: number,
  bgR: number,
  bgG: number,
  bgB: number,
  presetId: FilterPresetId,
  bwThreshold: number
): [number, number, number] {
  // Adaptive background normalization (removes shadows + evens lighting + auto white balance)
  let nr = (r / bgR) * 255;
  let ng = (g / bgG) * 255;
  let nb = (b / bgB) * 255;

  if (nr > 255) nr = 255;
  if (ng > 255) ng = 255;
  if (nb > 255) nb = 255;

  const maxC = nr > ng ? (nr > nb ? nr : nb) : ng > nb ? ng : nb;
  const minC = nr < ng ? (nr < nb ? nr : nb) : ng < nb ? ng : nb;
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
  const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;

  switch (presetId) {
    case 'driveAuto': {
      // 1. Clean white paper snap for low-saturation bright pixels
      if (lum > 205 && sat < 0.22) {
        const tLum = lum >= 236 ? 1 : (lum - 205) / 31;
        const tSat = 1 - sat / 0.22;
        const whiten = tLum * tSat;
        nr += (255 - nr) * whiten;
        ng += (255 - ng) * whiten;
        nb += (255 - nb) * whiten;
      }

      // 2. Continuous ink-contrast curve (< 185) + colored ink vibrancy boost
      const postLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      if (postLum < 228) {
        const targetLum =
          postLum < 185 ? 185 * Math.pow(postLum / 185, 1.24) : postLum;
        const inkScale = postLum > 1 ? targetLum / postLum : 1;
        const satBoost = 1.26;

        nr = targetLum + (nr * inkScale - targetLum) * satBoost;
        ng = targetLum + (ng * inkScale - targetLum) * satBoost;
        nb = targetLum + (nb * inkScale - targetLum) * satBoost;
      }
      return [nr, ng, nb];
    }

    case 'driveColor': {
      // Natural color preservation with clean paper background
      if (lum > 220 && sat < 0.18) {
        const tLum = lum >= 242 ? 1 : (lum - 220) / 22;
        const tSat = 1 - sat / 0.18;
        const whiten = tLum * tSat;
        nr += (255 - nr) * whiten;
        ng += (255 - ng) * whiten;
        nb += (255 - nb) * whiten;
      }

      const postLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      if (postLum < 232) {
        const targetLum =
          postLum < 185 ? 185 * Math.pow(postLum / 185, 1.1) : postLum;
        const inkScale = postLum > 1 ? targetLum / postLum : 1;
        const satBoost = 1.14;

        nr = targetLum + (nr * inkScale - targetLum) * satBoost;
        ng = targetLum + (ng * inkScale - targetLum) * satBoost;
        nb = targetLum + (nb * inkScale - targetLum) * satBoost;
      }
      return [nr, ng, nb];
    }

    case 'driveBW': {
      // Adaptive text-preserving B&W (handles shadowed/uneven pages cleanly)
      let adjLum = lum;
      if (sat > 0.12 && adjLum < 245) {
        adjLum *= 1 - sat * 0.42;
      }

      const windowHalf = 18;
      let bw: number;
      if (adjLum >= bwThreshold + windowHalf) {
        bw = 255;
      } else if (adjLum <= bwThreshold - windowHalf) {
        bw = 0;
      } else {
        const norm = (adjLum - (bwThreshold - windowHalf)) / (2 * windowHalf);
        const smooth = norm * norm * (3 - 2 * norm);
        bw = smooth * 255;
      }
      return [bw, bw, bw];
    }

    case 'driveGray': {
      let gray = lum;
      if (gray > 218) {
        const tLum = gray >= 240 ? 1 : (gray - 218) / 22;
        gray += (255 - gray) * tLum;
      } else if (gray < 185) {
        gray = 185 * Math.pow(gray / 185, 1.18);
      }
      return [gray, gray, gray];
    }

    case 'driveWhiteboard': {
      // Aggressive board/glare/gridline cleanup + bold marker ink amplification
      if (lum > 195 && sat < 0.25) {
        const tLum = lum >= 224 ? 1 : (lum - 195) / 29;
        const tSat = 1 - sat / 0.25;
        const whiten = tLum * tSat;
        nr += (255 - nr) * whiten;
        ng += (255 - ng) * whiten;
        nb += (255 - nb) * whiten;
      }

      const postLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      if (postLum < 224) {
        const targetLum =
          postLum < 185 ? 185 * Math.pow(postLum / 185, 1.34) : postLum;
        const inkScale = postLum > 1 ? targetLum / postLum : 1;
        const satBoost = 1.44;

        nr = targetLum + (nr * inkScale - targetLum) * satBoost;
        ng = targetLum + (ng * inkScale - targetLum) * satBoost;
        nb = targetLum + (nb * inkScale - targetLum) * satBoost;
      }
      return [nr, ng, nb];
    }

    default:
      return [nr, ng, nb];
  }
}
