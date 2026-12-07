import {
  PDFDocument,
  pushGraphicsState,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
} from 'pdf-lib';
import type * as pdfjs from 'pdfjs-dist';
import type { ExportQuality, CompressionMode, PageDimensions } from '../../types/pdf';
import type { PageFilterConfig } from '../../types/filters';
import { applyFiltersInPlace } from '../filters/canvasFilters';

export const DPI_SCALES: Record<ExportQuality, number> = {
  standard: 150 / 72, // ~2.08x
  high: 220 / 72,     // ~3.05x
  print: 300 / 72,    // ~4.17x
};

const QUALITY_PIXEL_LIMITS: Record<ExportQuality, { maxEdge: number; maxPixels: number }> = {
  standard: { maxEdge: 1850, maxPixels: 3_000_000 },
  high: { maxEdge: 2650, maxPixels: 5_500_000 },
  print: { maxEdge: 3550, maxPixels: 9_500_000 },
};

/**
 * Computes a pixel-safe export scale: preserves exact 150/220/300 DPI for standard A4/Letter
 * documents while preventing oversized phone-camera PDFs (e.g. 2400x3200 pt) from exploding to 100+ MP.
 */
export function resolveSafeExportScale(
  baseWidthPt: number,
  baseHeightPt: number,
  quality: ExportQuality,
  compressionMode: CompressionMode = 'smart'
): number {
  const targetScale =
    compressionMode === 'extreme'
      ? Math.min(DPI_SCALES[quality] || DPI_SCALES.high, 130 / 72)
      : DPI_SCALES[quality] || DPI_SCALES.high;

  const limits =
    compressionMode === 'extreme'
      ? { maxEdge: 1450, maxPixels: 1_650_000 }
      : QUALITY_PIXEL_LIMITS[quality] || QUALITY_PIXEL_LIMITS.high;

  const safeW = Math.max(1, baseWidthPt);
  const safeH = Math.max(1, baseHeightPt);
  const maxEdgeScale = limits.maxEdge / Math.max(safeW, safeH);
  const maxAreaScale = Math.sqrt(limits.maxPixels / (safeW * safeH));

  return Math.max(0.25, Math.min(targetScale, maxEdgeScale, maxAreaScale));
}

export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function canvasToImageBytes(
  canvas: HTMLCanvasElement,
  mimeType: 'image/png' | 'image/jpeg',
  quality?: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Failed to encode filtered page to ${mimeType}.`));
          return;
        }
        blob
          .arrayBuffer()
          .then((buf) => resolve(new Uint8Array(buf)))
          .catch(reject);
      },
      mimeType,
      quality
    );
  });
}

function isGrayscaleOutput(config: PageFilterConfig): boolean {
  const isGrayPreset =
    config.presetId === 'grayscale' ||
    config.presetId === 'driveGray' ||
    config.presetId === 'blackAndWhite' ||
    config.presetId === 'driveBW';

  if (isGrayPreset) {
    return config.adjustments.hue === 0 && config.adjustments.temperature === 0;
  }

  return (
    config.adjustments.saturation === 0 &&
    config.adjustments.hue === 0 &&
    config.adjustments.temperature === 0
  );
}

function shouldUseLosslessForPage(
  filterConfig: PageFilterConfig,
  compressionMode: CompressionMode
): boolean {
  const isBW =
    filterConfig.presetId === 'blackAndWhite' ||
    filterConfig.presetId === 'driveBW';

  return (
    compressionMode === 'original' ||
    compressionMode === 'lossless' ||
    (compressionMode === 'smart' && isBW)
  );
}

async function compressWithNativeDeflate(rawBytes: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  // Start reading concurrently before writing so large buffers never stall on stream backpressure
  const readPromise = new Response(cs.readable).arrayBuffer();
  const writer = cs.writable.getWriter();
  const chunk = new Uint8Array(rawBytes.buffer as ArrayBuffer, rawBytes.byteOffset, rawBytes.byteLength);
  await writer.write(chunk);
  await writer.close();
  const compressedBuffer = await readPromise;
  return new Uint8Array(compressedBuffer);
}

export type EncodedPdfPage =
  | {
      kind: 'flate';
      compressedBytes: Uint8Array;
      width: number;
      height: number;
      colorSpace: 'DeviceGray' | 'DeviceRGB';
    }
  | { kind: 'jpg'; bytes: Uint8Array }
  | { kind: 'png'; bytes: Uint8Array };

/**
 * Renders a PDF.js page onto a reusable canvas, applies filters in-place,
 * and starts asynchronous off-thread image encoding / native deflate.
 */
export async function renderFilterAndEncodePage(
  doc: pdfjs.PDFDocumentProxy,
  pageNum: number,
  quality: ExportQuality,
  dimensions: PageDimensions[],
  filterConfig: PageFilterConfig,
  compressionMode: CompressionMode,
  canvas: HTMLCanvasElement
): Promise<{
  widthPt: number;
  heightPt: number;
  encodePromise: Promise<EncodedPdfPage>;
}> {
  const page = await doc.getPage(pageNum);
  const baseVp = page.getViewport({ scale: 1 });
  const originalDim = dimensions[pageNum - 1] || {
    width: baseVp.width,
    height: baseVp.height,
    orientation: baseVp.width > baseVp.height ? ('landscape' as const) : ('portrait' as const),
  };

  const scale = resolveSafeExportScale(baseVp.width, baseVp.height, quality, compressionMode);
  const viewport = page.getViewport({ scale });

  const targetW = Math.max(1, Math.floor(viewport.width));
  const targetH = Math.max(1, Math.floor(viewport.height));
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not get 2D rendering context.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);

  try {
    await page.render({
      canvasContext: ctx,
      viewport,
      canvas: null,
    }).promise;
  } finally {
    page.cleanup();
  }

  const useLossless = shouldUseLosslessForPage(filterConfig, compressionMode);
  const canUseNativeDeflate = useLossless && typeof CompressionStream !== 'undefined';

  // Skip putImageData when compressing raw pixels directly via CompressionStream
  let processedImageData = applyFiltersInPlace(
    canvas,
    filterConfig.presetId,
    filterConfig.adjustments,
    { skipPutImageData: canUseNativeDeflate }
  );

  let encodePromise: Promise<EncodedPdfPage>;

  if (canUseNativeDeflate) {
    if (!processedImageData) {
      processedImageData = ctx.getImageData(0, 0, targetW, targetH);
    }

    const rgba = processedImageData.data;
    const pixelCount = targetW * targetH;
    const grayMode = isGrayscaleOutput(filterConfig);

    let rawChannelBytes: Uint8Array;
    let colorSpace: 'DeviceGray' | 'DeviceRGB';

    if (grayMode) {
      colorSpace = 'DeviceGray';
      rawChannelBytes = new Uint8Array(pixelCount);
      for (let p = 0, s = 0; p < pixelCount; p++, s += 4) {
        rawChannelBytes[p] = rgba[s];
      }
    } else {
      colorSpace = 'DeviceRGB';
      rawChannelBytes = new Uint8Array(pixelCount * 3);
      for (let d = 0, s = 0; s < rgba.length; d += 3, s += 4) {
        rawChannelBytes[d] = rgba[s];
        rawChannelBytes[d + 1] = rgba[s + 1];
        rawChannelBytes[d + 2] = rgba[s + 2];
      }
    }

    encodePromise = compressWithNativeDeflate(rawChannelBytes).then((compressedBytes) => ({
      kind: 'flate',
      compressedBytes,
      width: targetW,
      height: targetH,
      colorSpace,
    }));
  } else if (useLossless) {
    encodePromise = canvasToImageBytes(canvas, 'image/png').then((bytes) => ({
      kind: 'png',
      bytes,
    }));
  } else {
    const jpegQuality =
      compressionMode === 'extreme'
        ? 0.62
        : compressionMode === 'compact'
        ? 0.8
        : 0.94;
    encodePromise = canvasToImageBytes(canvas, 'image/jpeg', jpegQuality).then((bytes) => ({
      kind: 'jpg',
      bytes,
    }));
  }

  return {
    widthPt: originalDim.width,
    heightPt: originalDim.height,
    encodePromise,
  };
}

let xObjectCounter = 0;

export async function appendEncodedPageToPdf(
  outDoc: PDFDocument,
  encoded: EncodedPdfPage,
  widthPt: number,
  heightPt: number
): Promise<void> {
  const page = outDoc.addPage([widthPt, heightPt]);

  if (encoded.kind === 'flate') {
    const stream = outDoc.context.stream(encoded.compressedBytes, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: encoded.width,
      Height: encoded.height,
      BitsPerComponent: 8,
      ColorSpace: encoded.colorSpace,
      Filter: 'FlateDecode',
    });
    const ref = outDoc.context.register(stream);
    xObjectCounter += 1;
    const xObjName = page.node.newXObject(`Img${xObjectCounter}`, ref);
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(widthPt, 0, 0, heightPt, 0, 0),
      drawObject(xObjName),
      popGraphicsState()
    );
  } else if (encoded.kind === 'jpg') {
    const jpgImage = await outDoc.embedJpg(encoded.bytes);
    page.drawImage(jpgImage, { x: 0, y: 0, width: widthPt, height: heightPt });
  } else {
    const pngImage = await outDoc.embedPng(encoded.bytes);
    page.drawImage(pngImage, { x: 0, y: 0, width: widthPt, height: heightPt });
  }
}
