import * as pdfjs from 'pdfjs-dist';
import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import type { PageDimensions, ExportQuality, ExportProgress, CompressionMode } from '../../types/pdf';
import type { PageFilterConfig } from '../../types/filters';
import { applyFiltersToCanvas } from '../filters/canvasFilters';

export interface ExportOptions {
  doc: pdfjs.PDFDocumentProxy;
  dimensions: PageDimensions[];
  pageConfigs: Map<number, PageFilterConfig>;
  defaultConfig: PageFilterConfig;
  quality: ExportQuality;
  compressionMode?: CompressionMode;
  arrayBuffer?: ArrayBuffer;
  fileName: string;
  onProgress?: (progress: ExportProgress) => void;
  shouldCancel?: () => boolean;
}

function triggerBlobDownload(data: BlobPart, downloadName: string, mimeType: string = 'application/pdf'): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = downloadName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode filtered page to PNG.'));
        return;
      }
      blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf))).catch(reject);
    }, 'image/png');
  });
}

/**
 * Downloads the exact original PDF bytes as-is without any compression or modification
 */
export function downloadOriginalPDF(arrayBuffer: ArrayBuffer, fileName: string): void {
  const cleanName = fileName.replace(/\.[^/.]+$/, '');
  const exportName = `${cleanName}.pdf`;
  triggerBlobDownload(new Uint8Array(arrayBuffer), exportName, 'application/pdf');
}

const DPI_SCALES: Record<ExportQuality, number> = {
  standard: 150 / 72, // ~2.08x
  high: 220 / 72,     // ~3.05x (ultra crisp)
  print: 300 / 72,    // ~4.17x (archival print)
};

/**
 * Exports all or selected pages into a new downloadable PDF document using jsPDF with smart compression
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
  onProgress,
  shouldCancel,
}: ExportOptions): Promise<void> {
  const totalPages = doc.numPages;
  const scale = DPI_SCALES[quality] || DPI_SCALES.high;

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

    // If no filters/adjustments applied anywhere, download exact original file instantly
    if (!anyModified) {
      if (onProgress) {
        onProgress({
          currentPage: totalPages,
          totalPages,
          percentage: 90,
          statusText: 'Downloading original PDF as-is...',
          isExporting: true,
          canCancel: false,
        });
      }
      downloadOriginalPDF(arrayBuffer, fileName);
      if (onProgress) {
        onProgress({
          currentPage: totalPages,
          totalPages,
          percentage: 100,
          statusText: 'Download completed successfully!',
          isExporting: false,
          canCancel: false,
        });
      }
      return;
    }

    // Hybrid Vector + Uncompressed PNG export: keep untouched pages in original vector state
    const srcDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
    const outDoc = await PDFDocument.create();

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      if (shouldCancel && shouldCancel()) {
        throw new Error('Export was cancelled by user.');
      }

      const filterConfig = pageConfigs.get(pageNum) || defaultConfig;
      const isUnmodified = isDefaultPageConfig(filterConfig);

      if (onProgress) {
        onProgress({
          currentPage: pageNum,
          totalPages,
          percentage: Math.round(((pageNum - 1) / totalPages) * 100),
          statusText: isUnmodified
            ? `Preserving original vector page ${pageNum} of ${totalPages}...`
            : `Rendering filtered page ${pageNum} of ${totalPages} (uncompressed)...`,
          isExporting: true,
          canCancel: true,
        });
      }

      if (isUnmodified) {
        const [copiedPage] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
        outDoc.addPage(copiedPage);
      } else {
        const page = await doc.getPage(pageNum);
        const viewport = page.getViewport({ scale });
        const originalDim = dimensions[pageNum - 1] || {
          width: viewport.width / scale,
          height: viewport.height / scale,
          orientation: viewport.width > viewport.height ? 'landscape' : 'portrait',
        };

        const sourceCanvas = document.createElement('canvas');
        sourceCanvas.width = Math.floor(viewport.width);
        sourceCanvas.height = Math.floor(viewport.height);

        const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Could not get 2D rendering context.');

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);

        await page.render({
          canvasContext: ctx,
          viewport,
          canvas: null,
        }).promise;
        page.cleanup();

        const filteredCanvas = document.createElement('canvas');
        applyFiltersToCanvas(
          sourceCanvas,
          filteredCanvas,
          filterConfig.presetId,
          filterConfig.adjustments
        );

        sourceCanvas.width = 0;
        sourceCanvas.height = 0;

        const pngBytes = await canvasToPngBytes(filteredCanvas);
        filteredCanvas.width = 0;
        filteredCanvas.height = 0;

        const pngImage = await outDoc.embedPng(pngBytes);
        const newPage = outDoc.addPage([originalDim.width, originalDim.height]);
        newPage.drawImage(pngImage, {
          x: 0,
          y: 0,
          width: originalDim.width,
          height: originalDim.height,
        });
      }
    }

    if (onProgress) {
      onProgress({
        currentPage: totalPages,
        totalPages,
        percentage: 99,
        statusText: 'Assembling original-quality PDF document...',
        isExporting: true,
        canCancel: false,
      });
    }

    const outBytes = await outDoc.save({ useObjectStreams: false });
    const cleanName = fileName.replace(/\.[^/.]+$/, '');
    triggerBlobDownload(new Uint8Array(outBytes), `${cleanName}_asis.pdf`, 'application/pdf');

    if (onProgress) {
      onProgress({
        currentPage: totalPages,
        totalPages,
        percentage: 100,
        statusText: 'Download completed successfully!',
        isExporting: false,
        canCancel: false,
      });
    }
    return;
  }

  let pdfDoc: jsPDF | null = null;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    if (shouldCancel && shouldCancel()) {
      throw new Error('Export was cancelled by user.');
    }

    if (onProgress) {
      onProgress({
        currentPage: pageNum,
        totalPages,
        percentage: Math.round(((pageNum - 1) / totalPages) * 100),
        statusText: `Rendering & smart-compressing page ${pageNum} of ${totalPages}...`,
        isExporting: true,
        canCancel: true,
      });
    }

    // 1. Render original page at export DPI scale
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const originalDim = dimensions[pageNum - 1] || {
      width: viewport.width / scale,
      height: viewport.height / scale,
      orientation: viewport.width > viewport.height ? 'landscape' : 'portrait',
    };

    const widthPt = originalDim.width;
    const heightPt = originalDim.height;
    const orientation = originalDim.orientation;

    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = Math.floor(viewport.width);
    sourceCanvas.height = Math.floor(viewport.height);

    const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Could not get 2D rendering context.');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);

    const renderTask = page.render({
      canvasContext: ctx,
      viewport,
      canvas: null,
    });

    await renderTask.promise;
    page.cleanup();

    // 2. Apply filter configuration for this page
    const filterConfig = pageConfigs.get(pageNum) || defaultConfig;
    const filteredCanvas = document.createElement('canvas');
    applyFiltersToCanvas(
      sourceCanvas,
      filteredCanvas,
      filterConfig.presetId,
      filterConfig.adjustments
    );

    // Free sourceCanvas memory immediately
    sourceCanvas.width = 0;
    sourceCanvas.height = 0;

    // 3. Add to jsPDF
    if (!pdfDoc) {
      // First page initializes jsPDF with proper page size and orientation
      pdfDoc = new jsPDF({
        orientation,
        unit: 'pt',
        format: [widthPt, heightPt],
        compress: true, // Enable zlib deflate compression in PDF streams
      });
    } else {
      pdfDoc.addPage([widthPt, heightPt], orientation);
    }

    // 4. Smart Lossless Compression Strategy:
    // If Black & White / Monochrome: PNG has ZERO loss and compresses down to small KB!
    // If Color / Artistic with smart compression: high-quality 0.94 JPEG keeps text crisp with small size.
    // If lossless mode: 100% PNG across all pages.
    const isBW =
      filterConfig.presetId === 'blackAndWhite' ||
      filterConfig.presetId === 'monochrome' ||
      filterConfig.presetId === 'driveBW';

    let imgData: string;
    let imgFormat: 'PNG' | 'JPEG';

    if (
      compressionMode === 'original' ||
      compressionMode === 'lossless' ||
      (compressionMode === 'smart' && isBW)
    ) {
      // Lossless PNG encoding (0% quality drop, crystal-clear text edges)
      imgData = filteredCanvas.toDataURL('image/png');
      imgFormat = 'PNG';
    } else if (compressionMode === 'compact') {
      // Compact size
      imgData = filteredCanvas.toDataURL('image/jpeg', 0.82);
      imgFormat = 'JPEG';
    } else {
      // 'smart' mode for color: High-fidelity 0.94 JPEG with 'SLOW' stream deflate compression
      // Visually indistinguishable from original, with ~70% size reduction
      imgData = filteredCanvas.toDataURL('image/jpeg', 0.94);
      imgFormat = 'JPEG';
    }

    // Use 'SLOW' compression in jsPDF for maximum Deflate compression ratio without loss
    pdfDoc.addImage(imgData, imgFormat, 0, 0, widthPt, heightPt, undefined, 'SLOW');

    // Free filteredCanvas
    filteredCanvas.width = 0;
    filteredCanvas.height = 0;
  }

  if (onProgress) {
    onProgress({
      currentPage: totalPages,
      totalPages,
      percentage: 99,
      statusText: 'Optimizing and assembling final PDF document...',
      isExporting: true,
      canCancel: false,
    });
  }

  if (pdfDoc) {
    // Generate safe filename
    const cleanName = fileName.replace(/\.[^/.]+$/, '');
    const exportName = `${cleanName}_filtered.pdf`;
    pdfDoc.save(exportName);
  }

  if (onProgress) {
    onProgress({
      currentPage: totalPages,
      totalPages,
      percentage: 100,
      statusText: 'Download completed successfully!',
      isExporting: false,
      canCancel: false,
    });
  }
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
  const scale = DPI_SCALES[quality] || DPI_SCALES.high;
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);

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

  const filteredCanvas = document.createElement('canvas');
  applyFiltersToCanvas(canvas, filteredCanvas, filterConfig.presetId, filterConfig.adjustments);

  const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
  const dataUrl = filteredCanvas.toDataURL(mimeType, 0.95);

  const cleanName = fileName.replace(/\.[^/.]+$/, '');
  const link = document.createElement('a');
  link.download = `${cleanName}_p${pageNum}_filtered.${format}`;
  link.href = dataUrl;
  link.click();
}
