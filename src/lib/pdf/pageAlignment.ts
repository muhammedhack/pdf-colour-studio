import { PDFDocument } from 'pdf-lib';
import type * as pdfjs from 'pdfjs-dist';

export interface Point2D {
  x: number; // normalized 0..1 from visual left
  y: number; // normalized 0..1 from visual top
}

export interface PerspectiveQuad {
  tl: Point2D;
  tr: Point2D;
  br: Point2D;
  bl: Point2D;
}

export const DEFAULT_PERSPECTIVE_QUAD: PerspectiveQuad = {
  tl: { x: 0.04, y: 0.04 },
  tr: { x: 0.96, y: 0.04 },
  br: { x: 0.96, y: 0.96 },
  bl: { x: 0.04, y: 0.96 },
};

function toFreshArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Automatically detects document skew/tilt angle (in degrees, -15° to +15°)
 * using vertical intensity gradient projection variance.
 * Returns the correction rotation angle to make text lines horizontal.
 */
export function detectCanvasSkewAngle(sourceCanvas: HTMLCanvasElement): number {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  if (srcW < 20 || srcH < 20) return 0;

  const maxDim = 280;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(24, Math.round(srcW * scale));
  const h = Math.max(24, Math.round(srcH * scale));

  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = w;
  tmpCanvas.height = h;
  const ctx = tmpCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0;

  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  tmpCanvas.width = 0;
  tmpCanvas.height = 0;

  // Compute grayscale luminance
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // Collect strong vertical-edge points (text baselines & horizontal borders), invariant to shadows
  const ptsX: number[] = [];
  const ptsY: number[] = [];
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const marginX = Math.floor(w * 0.06);
  const marginY = Math.floor(h * 0.06);

  for (let y = marginY + 1; y < h - marginY - 1; y++) {
    const row = y * w;
    const prevRow = (y - 1) * w;
    for (let x = marginX; x < w - marginX; x++) {
      const grad = Math.abs(lum[row + x] - lum[prevRow + x]);
      if (grad > 18) {
        ptsX.push(x - halfW);
        ptsY.push(y - halfH);
      }
    }
  }

  // Fallback if page is very faint: use adaptive darkness vs local neighborhood
  if (ptsX.length < 40) {
    for (let y = marginY + 2; y < h - marginY - 2; y += 2) {
      const row = y * w;
      for (let x = marginX + 2; x < w - marginX - 2; x += 2) {
        const localAvg = (lum[row + x - 2] + lum[row + x + 2]) * 0.5;
        if (localAvg - lum[row + x] > 12) {
          ptsX.push(x - halfW);
          ptsY.push(y - halfH);
        }
      }
    }
  }

  if (ptsX.length < 25) return 0;

  const binLen = h * 2;
  const bins = new Int32Array(binLen);
  const offset = h;

  const scoreAngle = (tiltDeg: number): number => {
    bins.fill(0);
    const rad = (tiltDeg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    for (let i = 0; i < ptsX.length; i++) {
      const ry = Math.round(-ptsX[i] * sinA + ptsY[i] * cosA) + offset;
      if (ry >= 0 && ry < binLen) {
        bins[ry] += 1;
      }
    }
    let sumSq = 0;
    for (let i = 0; i < binLen; i++) {
      const c = bins[i];
      sumSq += c * c;
    }
    return sumSq;
  };

  let bestTilt = 0;
  let bestScore = -1;

  for (let d = -15; d <= 15; d += 0.5) {
    const sc = scoreAngle(d);
    if (sc > bestScore) {
      bestScore = sc;
      bestTilt = d;
    }
  }

  let fineTilt = bestTilt;
  for (let d = bestTilt - 0.5; d <= bestTilt + 0.5; d += 0.1) {
    const sc = scoreAngle(d);
    if (sc > bestScore) {
      bestScore = sc;
      fineTilt = d;
    }
  }

  // To straighten a page tilted by +fineTilt°, rotate canvas counter-clockwise (-fineTilt°)
  const correction = Math.round(-fineTilt * 10) / 10;
  return Object.is(correction, -0) ? 0 : correction;
}

function solve8x8LinearSystem(A: number[][], b: number[]): number[] {
  const n = 8;
  const M = A.map((row, idx) => [...row, b[idx]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[maxRow][col])) {
        maxRow = r;
      }
    }

    const tmp = M[col];
    M[col] = M[maxRow];
    M[maxRow] = tmp;

    const pivot = M[col][col];
    if (Math.abs(pivot) < 1e-10) {
      throw new Error('Selected corners are too close or collinear. Please spread the 4 corners apart.');
    }

    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) {
        M[r][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

function computeHomography(
  srcPts: [number, number][],
  dstPts: [number, number][]
): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [x, y] = srcPts[i];
    const [u, v] = dstPts[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solve8x8LinearSystem(A, b);
  return [...h, 1];
}

function resolveAlignmentRenderScale(baseW: number, baseH: number): number {
  const targetScale = 220 / 72; // crisp ~220 DPI
  const maxEdge = 2800;
  const maxPixels = 6_200_000;
  const edgeScale = maxEdge / Math.max(1, baseW, baseH);
  const areaScale = Math.sqrt(maxPixels / Math.max(1, baseW * baseH));
  return Math.max(0.5, Math.min(targetScale, edgeScale, areaScale));
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number = 0.94): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode aligned page.'))),
      'image/jpeg',
      quality
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Straightens (deskews) one page or all pages by `angleDeg` (-45°..+45°)
 * and embeds the clean straightened pages into the PDF.
 */
export async function straightenPdfPages(
  arrayBuffer: ArrayBuffer,
  doc: pdfjs.PDFDocumentProxy,
  angleDeg: number,
  target: 'current' | 'all',
  currentPageNum: number
): Promise<{ arrayBuffer: ArrayBuffer }> {
  if (Math.abs(angleDeg) < 0.05) {
    return { arrayBuffer };
  }

  const srcPdfLib = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();
  const totalPages = doc.numPages;
  const rad = (angleDeg * Math.PI) / 180;

  const srcCanvas = document.createElement('canvas');
  const dstCanvas = document.createElement('canvas');

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const shouldAlign = target === 'all' || pageNum === currentPageNum;
      if (!shouldAlign) {
        const [copied] = await outDoc.copyPages(srcPdfLib, [pageNum - 1]);
        outDoc.addPage(copied);
        continue;
      }

      const page = await doc.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = resolveAlignmentRenderScale(baseVp.width, baseVp.height);
      const vp = page.getViewport({ scale });

      const w = Math.max(1, Math.floor(vp.width));
      const h = Math.max(1, Math.floor(vp.height));
      srcCanvas.width = w;
      srcCanvas.height = h;
      dstCanvas.width = w;
      dstCanvas.height = h;

      const sCtx = srcCanvas.getContext('2d');
      const dCtx = dstCanvas.getContext('2d');
      if (!sCtx || !dCtx) throw new Error('Could not acquire 2D canvas context.');

      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, w, h);

      try {
        await page.render({ canvasContext: sCtx, viewport: vp, canvas: null }).promise;
      } finally {
        page.cleanup();
      }

      dCtx.fillStyle = '#ffffff';
      dCtx.fillRect(0, 0, w, h);
      dCtx.imageSmoothingEnabled = true;
      dCtx.imageSmoothingQuality = 'high';
      dCtx.save();
      dCtx.translate(w / 2, h / 2);
      dCtx.rotate(rad);
      dCtx.drawImage(srcCanvas, -w / 2, -h / 2);
      dCtx.restore();

      const jpgBytes = await canvasToJpegBytes(dstCanvas, 0.94);
      const embedded = await outDoc.embedJpg(jpgBytes);
      const newPage = outDoc.addPage([baseVp.width, baseVp.height]);
      newPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: baseVp.width,
        height: baseVp.height,
      });
    }
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    dstCanvas.width = 0;
    dstCanvas.height = 0;
  }

  const saved = await outDoc.save({ useObjectStreams: false });
  return { arrayBuffer: toFreshArrayBuffer(saved) };
}

/**
 * Applies 4-corner perspective correction (homography warp) to flatten a tilted/skewed
 * photo page into a straight rectangular PDF page.
 */
export async function perspectiveAlignPdfPage(
  arrayBuffer: ArrayBuffer,
  doc: pdfjs.PDFDocumentProxy,
  pageNum: number,
  quad: PerspectiveQuad
): Promise<{ arrayBuffer: ArrayBuffer }> {
  const srcPdfLib = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
  const outDoc = await PDFDocument.create();
  const totalPages = doc.numPages;

  const srcCanvas = document.createElement('canvas');
  const dstCanvas = document.createElement('canvas');

  try {
    for (let p = 1; p <= totalPages; p++) {
      if (p !== pageNum) {
        const [copied] = await outDoc.copyPages(srcPdfLib, [p - 1]);
        outDoc.addPage(copied);
        continue;
      }

      const page = await doc.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      const scale = resolveAlignmentRenderScale(baseVp.width, baseVp.height);
      const vp = page.getViewport({ scale });

      const srcW = Math.max(1, Math.floor(vp.width));
      const srcH = Math.max(1, Math.floor(vp.height));
      srcCanvas.width = srcW;
      srcCanvas.height = srcH;

      const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
      if (!sCtx) throw new Error('Could not acquire 2D canvas context.');

      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, srcW, srcH);

      try {
        await page.render({ canvasContext: sCtx, viewport: vp, canvas: null }).promise;
      } finally {
        page.cleanup();
      }

      const sxTL = quad.tl.x * srcW;
      const syTL = quad.tl.y * srcH;
      const sxTR = quad.tr.x * srcW;
      const syTR = quad.tr.y * srcH;
      const sxBR = quad.br.x * srcW;
      const syBR = quad.br.y * srcH;
      const sxBL = quad.bl.x * srcW;
      const syBL = quad.bl.y * srcH;

      const topW = Math.hypot(sxTR - sxTL, syTR - syTL);
      const botW = Math.hypot(sxBR - sxBL, syBR - syBL);
      const leftH = Math.hypot(sxBL - sxTL, syBL - syTL);
      const rightH = Math.hypot(sxBR - sxTR, syBR - syTR);

      const dstW = Math.max(120, Math.round(Math.max(topW, botW)));
      const dstH = Math.max(120, Math.round(Math.max(leftH, rightH)));

      dstCanvas.width = dstW;
      dstCanvas.height = dstH;
      const dCtx = dstCanvas.getContext('2d');
      if (!dCtx) throw new Error('Could not acquire destination canvas context.');

      const srcImg = sCtx.getImageData(0, 0, srcW, srcH);
      const srcData = srcImg.data;
      const dstImg = dCtx.createImageData(dstW, dstH);
      const dstData = dstImg.data;

      // Inverse homography: destination rectangle -> source quad
      const H = computeHomography(
        [
          [0, 0],
          [dstW - 1, 0],
          [dstW - 1, dstH - 1],
          [0, dstH - 1],
        ],
        [
          [sxTL, syTL],
          [sxTR, syTR],
          [sxBR, syBR],
          [sxBL, syBL],
        ]
      );

      const h0 = H[0], h1 = H[1], h2 = H[2];
      const h3 = H[3], h4 = H[4], h5 = H[5];
      const h6 = H[6], h7 = H[7], h8 = H[8];
      const maxSx = srcW - 2;
      const maxSy = srcH - 2;

      let outIdx = 0;
      for (let dy = 0; dy < dstH; dy++) {
        const yNumX = h1 * dy + h2;
        const yNumY = h4 * dy + h5;
        const yDen = h7 * dy + h8;

        for (let dx = 0; dx < dstW; dx++, outIdx += 4) {
          const wDen = h6 * dx + yDen;
          const sx = (h0 * dx + yNumX) / wDen;
          const sy = (h3 * dx + yNumY) / wDen;

          if (sx < 0 || sy < 0 || sx > srcW - 1 || sy > srcH - 1) {
            dstData[outIdx] = 255;
            dstData[outIdx + 1] = 255;
            dstData[outIdx + 2] = 255;
            dstData[outIdx + 3] = 255;
            continue;
          }

          const x0 = sx < maxSx ? (sx | 0) : maxSx;
          const y0 = sy < maxSy ? (sy | 0) : maxSy;
          const fx = sx - x0;
          const fy = sy - y0;
          const fxInv = 1 - fx;
          const fyInv = 1 - fy;

          const w00 = fxInv * fyInv;
          const w10 = fx * fyInv;
          const w01 = fxInv * fy;
          const w11 = fx * fy;

          const p00 = (y0 * srcW + x0) * 4;
          const p10 = p00 + 4;
          const p01 = p00 + srcW * 4;
          const p11 = p01 + 4;

          dstData[outIdx] =
            srcData[p00] * w00 + srcData[p10] * w10 + srcData[p01] * w01 + srcData[p11] * w11;
          dstData[outIdx + 1] =
            srcData[p00 + 1] * w00 + srcData[p10 + 1] * w10 + srcData[p01 + 1] * w01 + srcData[p11 + 1] * w11;
          dstData[outIdx + 2] =
            srcData[p00 + 2] * w00 + srcData[p10 + 2] * w10 + srcData[p01 + 2] * w01 + srcData[p11 + 2] * w11;
          dstData[outIdx + 3] = 255;
        }
      }

      dCtx.putImageData(dstImg, 0, 0);
      const jpgBytes = await canvasToJpegBytes(dstCanvas, 0.94);
      const embedded = await outDoc.embedJpg(jpgBytes);

      const pagePtW = Math.max(72, dstW / scale);
      const pagePtH = Math.max(72, dstH / scale);
      const newPage = outDoc.addPage([pagePtW, pagePtH]);
      newPage.drawImage(embedded, {
        x: 0,
        y: 0,
        width: pagePtW,
        height: pagePtH,
      });
    }
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    dstCanvas.width = 0;
    dstCanvas.height = 0;
  }

  const saved = await outDoc.save({ useObjectStreams: false });
  return { arrayBuffer: toFreshArrayBuffer(saved) };
}
