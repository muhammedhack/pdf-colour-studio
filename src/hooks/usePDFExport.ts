import { useState, useCallback, useRef } from 'react';
import confetti from 'canvas-confetti';
import type {
  ExportProgress,
  ExportQuality,
  PageDimensions,
  CompressionMode,
  ILovePdfCompressionLevel,
} from '../types/pdf';
import type { PageFilterConfig } from '../types/filters';
import {
  exportFilteredPDF,
  exportSinglePageImage,
  triggerBlobDownload,
} from '../lib/pdf/pdfExporter';
import { compressPdfViaILovePdf } from '../lib/pdf/iLovePdfClient';
import * as pdfjs from 'pdfjs-dist';

export interface CompressionStats {
  originalBytes: number;
  compressedBytes: number;
  engineLabel: string;
}

export function usePDFExport() {
  const [progress, setProgress] = useState<ExportProgress>({
    currentPage: 0,
    totalPages: 0,
    percentage: 0,
    statusText: '',
    isExporting: false,
    canCancel: true,
  });
  const [error, setError] = useState<string | null>(null);
  const [compressionStats, setCompressionStats] = useState<CompressionStats | null>(null);
  const cancelRequestedRef = useRef<boolean>(false);

  const triggerExport = useCallback(
    async (
      doc: pdfjs.PDFDocumentProxy,
      dimensions: PageDimensions[],
      pageConfigs: Map<number, PageFilterConfig>,
      defaultConfig: PageFilterConfig,
      quality: ExportQuality,
      fileName: string,
      compressionMode: CompressionMode = 'smart',
      arrayBuffer?: ArrayBuffer
    ) => {
      cancelRequestedRef.current = false;
      setError(null);
      setCompressionStats(null);
      setProgress({
        currentPage: 0,
        totalPages: doc.numPages,
        percentage: 2,
        statusText: 'Preparing document export...',
        isExporting: true,
        canCancel: true,
      });

      try {
        const outBytes = await exportFilteredPDF({
          doc,
          dimensions,
          pageConfigs,
          defaultConfig,
          quality,
          compressionMode,
          arrayBuffer,
          fileName,
          onProgress: (p) => setProgress(p),
          shouldCancel: () => cancelRequestedRef.current,
        });

        if (arrayBuffer && arrayBuffer.byteLength > 0) {
          setCompressionStats({
            originalBytes: arrayBuffer.byteLength,
            compressedBytes: outBytes.byteLength,
            engineLabel:
              compressionMode === 'extreme'
                ? 'Built-in Extreme'
                : compressionMode === 'compact'
                ? 'Built-in Compact'
                : compressionMode === 'lossless'
                ? '100% Lossless'
                : compressionMode === 'original'
                ? 'No Compression'
                : 'Smart Compression',
          });
        }

        try {
          confetti({
            particleCount: 75,
            spread: 70,
            origin: { y: 0.6 },
          });
        } catch {
          // non-critical
        }
      } catch (err: unknown) {
        if (cancelRequestedRef.current) {
          setProgress((prev) => ({
            ...prev,
            isExporting: false,
            statusText: 'Export cancelled.',
          }));
        } else {
          const message = err instanceof Error ? err.message : 'Export failed.';
          setError(message);
          setProgress((prev) => ({
            ...prev,
            isExporting: false,
            statusText: 'Export encountered an error.',
          }));
        }
      } finally {
        setTimeout(() => {
          setProgress((prev) => ({ ...prev, isExporting: false }));
        }, 1200);
      }
    },
    []
  );

  const triggerILovePdfCompress = useCallback(
    async (
      doc: pdfjs.PDFDocumentProxy,
      dimensions: PageDimensions[],
      pageConfigs: Map<number, PageFilterConfig>,
      defaultConfig: PageFilterConfig,
      quality: ExportQuality,
      fileName: string,
      level: ILovePdfCompressionLevel,
      apiKey?: string,
      arrayBuffer?: ArrayBuffer
    ) => {
      cancelRequestedRef.current = false;
      setError(null);
      setCompressionStats(null);
      setProgress({
        currentPage: 0,
        totalPages: doc.numPages,
        percentage: 5,
        statusText: 'Preparing PDF for iLovePDF compression...',
        isExporting: true,
        canCancel: true,
      });

      try {
        let anyModified = false;
        for (let p = 1; p <= doc.numPages; p++) {
          const cfg = pageConfigs.get(p) || defaultConfig;
          const a = cfg.adjustments;
          if (
            cfg.presetId !== 'original' ||
            a.brightness !== 100 ||
            a.contrast !== 100 ||
            a.saturation !== 100 ||
            a.exposure !== 0 ||
            a.temperature !== 0 ||
            a.hue !== 0 ||
            a.sharpness !== 0
          ) {
            anyModified = true;
            break;
          }
        }

        // Preserve exact original bytes if unedited; otherwise build crisp smart-encoded PDF for fast iLovePDF upload
        const baseBytes = await exportFilteredPDF({
          doc,
          dimensions,
          pageConfigs,
          defaultConfig,
          quality,
          compressionMode: anyModified ? 'smart' : 'original',
          arrayBuffer,
          fileName,
          skipDownload: true,
          onProgress: (p) =>
            setProgress({
              ...p,
              percentage: Math.max(5, Math.round(p.percentage * 0.45)),
              statusText: `Preparing document (${p.statusText})`,
            }),
          shouldCancel: () => cancelRequestedRef.current,
        });

        if (cancelRequestedRef.current) {
          throw new Error('Export was cancelled by user.');
        }

        setProgress({
          currentPage: doc.numPages,
          totalPages: doc.numPages,
          percentage: 55,
          statusText: `Compressing via iLovePDF (${level})...`,
          isExporting: true,
          canCancel: false,
        });

        const result = await compressPdfViaILovePdf(baseBytes, {
          level,
          fileName,
          apiKey,
          onStatus: (msg) =>
            setProgress((prev) => ({
              ...prev,
              percentage: Math.min(92, prev.percentage + 8),
              statusText: msg,
            })),
        });

        const cleanName = fileName.replace(/\.[^/.]+$/, '');
        triggerBlobDownload(
          new Uint8Array(result.bytes),
          `${cleanName}_ilovepdf_${level}.pdf`,
          'application/pdf'
        );

        setCompressionStats({
          originalBytes: result.originalBytes,
          compressedBytes: result.compressedBytes,
          engineLabel: `iLovePDF (${level})`,
        });

        setProgress({
          currentPage: doc.numPages,
          totalPages: doc.numPages,
          percentage: 100,
          statusText: 'iLovePDF compression completed!',
          isExporting: false,
          canCancel: false,
        });

        try {
          confetti({
            particleCount: 80,
            spread: 75,
            origin: { y: 0.6 },
          });
        } catch {
          // non-critical
        }
      } catch (err: unknown) {
        if (cancelRequestedRef.current) {
          setProgress((prev) => ({
            ...prev,
            isExporting: false,
            statusText: 'Export cancelled.',
          }));
        } else {
          const message = err instanceof Error ? err.message : 'iLovePDF compression failed.';
          setError(message);
          setProgress((prev) => ({
            ...prev,
            isExporting: false,
            statusText: 'iLovePDF compression failed.',
          }));
        }
      } finally {
        setTimeout(() => {
          setProgress((prev) => ({ ...prev, isExporting: false }));
        }, 1200);
      }
    },
    []
  );

  const exportSingleImage = useCallback(
    async (
      doc: pdfjs.PDFDocumentProxy,
      pageNum: number,
      config: PageFilterConfig,
      format: 'png' | 'jpg',
      quality: ExportQuality,
      fileName: string
    ) => {
      try {
        await exportSinglePageImage(doc, pageNum, config, format, quality, fileName);
        try {
          confetti({
            particleCount: 40,
            spread: 50,
            origin: { y: 0.7 },
          });
        } catch {}
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Image export failed.';
        setError(message);
      }
    },
    []
  );

  const cancelExport = useCallback(() => {
    cancelRequestedRef.current = true;
    setProgress((prev) => ({
      ...prev,
      statusText: 'Cancelling export...',
      canCancel: false,
    }));
  }, []);

  return {
    progress,
    exportError: error,
    compressionStats,
    triggerExport,
    triggerILovePdfCompress,
    exportSingleImage,
    cancelExport,
  };
}
