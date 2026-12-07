import * as pdfjs from 'pdfjs-dist';
import { PDFDocument } from 'pdf-lib';
import type { PageDimensions, ExportQuality, ExportProgress, CompressionMode } from '../../types/pdf';
import type { PageFilterConfig } from '../../types/filters';
import { applyFiltersInPlace } from '../filters/canvasFilters';
import {
  resolveSafeExportScale,
  yieldToUi,
  canvasToImageBytes,
  renderFilterAndEncodePage,
  appendEncodedPageToPdf,
} from './fastPdfExportHelper';

export interface ExportOptions {
  doc: pdfjs.PDFDocumentProxy;
  dimensions: PageDimensions[];
  pageConfigs: Map<number, PageFilterConfig>;
  defaultConfig: PageFilterConfig;
  quality: ExportQuality;
  compressionMode?: CompressionMode;
  arrayBuffer?: ArrayBuffer;
  fileName: string;
  skipDownload?: boolean;
  onProgress?: (progress: ExportProgress) => void;
  shouldCancel?: () => boolean;
}

export function triggerBlobDownload(data: BlobPart, downloadName: string, mimeType: string = 'application/pdf'): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Checks whether a page's filter config is completely unmodified ('original' + default sliders)
 */
function isDefaultPageConfig(config: PageFilterConfig): boolean {
  if (config.presetId !== 'original') return false;
  const a = config.adjustments;
  return (
    a.brightness === 100 &&
    a.contrast === 100 &&
    a.saturation === 100 &&
    a.exposure === 0 &&
    a.temperature === 0 &&
    a.hue === 0 &&
    a.sharpness === 0
  );
}

/**
 * Exports all pages into a downloadable PDF using pipelined double-buffered rendering,
 * pixel-safe DPI bounds, and native C++ Deflate / direct JPEG embedding.
 */
export async function exportFilteredPDF({
  doc,
  dimensions,
  pageConfigs,
  defaultConfig,
  quality,
  compressionMode = 'smart',
  arrayBuffer,
  fileName,
  skipDownload = false,
  onProgress,
  shouldCancel,
}: ExportOptions): Promise<Uint8Array> {
  const totalPages = doc.numPages;

  // Original / As-Is (No Compression): Keep untouched pages as original vectors via pdf-lib
  if (compressionMode === 'original' && arrayBuffer && arrayBuffer.byteLength > 0) {
    let anyModified = false;
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const cfg = pageConfigs.get(pageNum) || defaultConfig;
      if (!isDefaultPageConfig(cfg)) {
        anyModified = true;
        break;
      }
    }

    if (!anyModified) {
      const rawBytes = new Uint8Array(arrayBuffer);
      if (!skipDownload) {
        onProgress?.({
          currentPage: totalPages,
          totalPages,
          percentage: 90,
          statusText: 'Preparing original PDF document...',
          isExporting: true,
          canCancel: false,
        });
        await yieldToUi();
        const cleanName = fileName.replace(/\.[^/.]+$/, '');
        triggerBlobDownload(rawBytes, `${cleanName}_filtered.pdf`, 'application/pdf');
        onProgress?.({
          currentPage: totalPages,
          totalPages,
          percentage: 100,
          statusText: 'Download completed successfully!',
          isExporting: false,
          canCancel: false,
        });
      }
      return rawBytes;
    }

    const srcDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();
    const workCanvases = [document.createElement('canvas'), document.createElement('canvas')];
    let pendingCommit: Promise<void> | null = null;

    try {
      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        if (shouldCancel?.()) {
          throw new Error('Export was cancelled by user.');
        }

        const filterConfig = pageConfigs.get(pageNum) || defaultConfig;
        const isUnmodified = isDefaultPageConfig(filterConfig);

        onProgress?.({
          currentPage: pageNum,
          totalPages,
          percentage: Math.max(2, Math.round(((pageNum - 1) / totalPages) * 94)),
          statusText: isUnmodified
            ? `Preserving original vector page ${pageNum} of ${totalPages}...`
            : `Processing page ${pageNum} of ${totalPages}...`,
          isExporting: true,
          canCancel: true,
        });
        await yieldToUi();

        if (isUnmodified) {
          if (pendingCommit) {
            await pendingCommit;
            pendingCommit = null;
          }
          const [copiedPage] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
          outDoc.addPage(copiedPage);
        } else {
          const canvas = workCanvases[(pageNum - 1) & 1];
          const { widthPt, heightPt, encodePromise } = await renderFilterAndEncodePage(
            doc,
            pageNum,
            quality,
            dimensions,
            filterConfig,
            'original',
            canvas
          );

          if (pendingCommit) {
            await pendingCommit;
          }

          pendingCommit = encodePromise.then((encoded) =>
            appendEncodedPageToPdf(outDoc, encoded, widthPt, heightPt)
          );
        }
      }

      if (pendingCommit) {
        await pendingCommit;
      }
    } finally {
      workCanvases[0].width = 0;
      workCanvases[0].height = 0;
      workCanvases[1].width = 0;
      workCanvases[1].height = 0;
    }

    onProgress?.({
      currentPage: totalPages,
      totalPages,
      percentage: 98,
      statusText: 'Assembling PDF document...',
      isExporting: true,
      canCancel: false,
    });
    await yieldToUi();

    const outBytes = new Uint8Array(await outDoc.save({ useObjectStreams: false }));
    if (!skipDownload) {
      const cleanName = fileName.replace(/\.[^/.]+$/, '');
      triggerBlobDownload(outBytes, `${cleanName}_filtered.pdf`, 'application/pdf');

      onProgress?.({
        currentPage: totalPages,
        totalPages,
        percentage: 100,
        statusText: 'Download completed successfully!',
        isExporting: false,
        canCancel: false,
      });
    }
    return outBytes;
  }

  // Pipelined double-buffered export for smart, lossless, and compact modes
  const outDoc = await PDFDocument.create();
  const workCanvases = [document.createElement('canvas'), document.createElement('canvas')];
  let pendingCommit: Promise<void> | null = null;

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      if (shouldCancel?.()) {
        throw new Error('Export was cancelled by user.');
      }

      onProgress?.({
        currentPage: pageNum,
        totalPages,
        percentage: Math.max(2, Math.round(((pageNum - 1) / totalPages) * 94)),
        statusText: `Processing page ${pageNum} of ${totalPages}...`,
        isExporting: true,
        canCancel: true,
      });
      await yieldToUi();

      if (shouldCancel?.()) {
        throw new Error('Export was cancelled by user.');
      }

      const canvas = workCanvases[(pageNum - 1) & 1];
      const filterConfig = pageConfigs.get(pageNum) || defaultConfig;

      const { widthPt, heightPt, encodePromise } = await renderFilterAndEncodePage(
        doc,
        pageNum,
        quality,
        dimensions,
        filterConfig,
        compressionMode,
        canvas
      );

      if (pendingCommit) {
        await pendingCommit;
      }

      pendingCommit = encodePromise.then((encoded) =>
        appendEncodedPageToPdf(outDoc, encoded, widthPt, heightPt)
      );
    }

    if (pendingCommit) {
      await pendingCommit;
    }
  } finally {
    workCanvases[0].width = 0;
    workCanvases[0].height = 0;
    workCanvases[1].width = 0;
    workCanvases[1].height = 0;
  }

  onProgress?.({
    currentPage: totalPages,
    totalPages,
    percentage: 98,
    statusText: 'Assembling final PDF document...',
    isExporting: true,
    canCancel: false,
  });
  await yieldToUi();

  const outBytes = new Uint8Array(await outDoc.save({ useObjectStreams: false }));
  if (!skipDownload) {
    const cleanName = fileName.replace(/\.[^/.]+$/, '');
    triggerBlobDownload(outBytes, `${cleanName}_filtered.pdf`, 'application/pdf');

    onProgress?.({
      currentPage: totalPages,
      totalPages,
      percentage: 100,
      statusText: 'Download completed successfully!',
      isExporting: false,
      canCancel: false,
    });
  }
  return outBytes;
}

/**
 * Exports a single page as a standalone image (PNG or JPG)
 */
export async function exportSinglePageImage(
  doc: pdfjs.PDFDocumentProxy,
  pageNum: number,
  filterConfig: PageFilterConfig,
  format: 'png' | 'jpg',
  quality: ExportQuality = 'high',
  fileName: string = 'page'
): Promise<void> {
  const page = await doc.getPage(pageNum);
  const baseVp = page.getViewport({ scale: 1 });
  const scale = resolveSafeExportScale(baseVp.width, baseVp.height, quality);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Could not get 2D rendering context.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas: null,
    }).promise;
    page.cleanup();

    applyFiltersInPlace(canvas, filterConfig.presetId, filterConfig.adjustments);

    const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
    const bytes = await canvasToImageBytes(canvas, mimeType, format === 'jpg' ? 0.95 : undefined);
    const cleanName = fileName.replace(/\.[^/.]+$/, '');
    triggerBlobDownload(new Uint8Array(bytes), `${cleanName}_p${pageNum}_filtered.${format}`, mimeType);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
