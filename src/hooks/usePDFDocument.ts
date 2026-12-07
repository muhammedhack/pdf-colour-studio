import { useState, useCallback, useRef } from 'react';
import type { LoadedPDF } from '../lib/pdf/pdfLoader';
import { loadPDFDocument } from '../lib/pdf/pdfLoader';
import { fetchPdfFromRemoteUrl } from '../lib/pdf/googleDriveLoader';
import { generateSamplePDF } from '../lib/pdf/samplePdf';
import { PDFPageRenderer } from '../lib/pdf/pdfRenderer';

export function usePDFDocument() {
  const [loadedPDF, setLoadedPDF] = useState<LoadedPDF | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rendererRef = useRef<PDFPageRenderer | null>(null);

  const resetDocument = useCallback(() => {
    if (rendererRef.current) {
      rendererRef.current.clearCache();
      rendererRef.current = null;
    }
    if (loadedPDF?.doc) {
      loadedPDF.doc.cleanup();
    }
    setLoadedPDF(null);
    setError(null);
    setIsLoading(false);
    setLoadingStatus(null);
  }, [loadedPDF]);

  const loadFile = useCallback(async (file: File) => {
    setIsLoading(true);
    setLoadingStatus('Reading local PDF file...');
    setError(null);

    try {
      if (rendererRef.current) {
        rendererRef.current.clearCache();
        rendererRef.current = null;
      }

      const result = await loadPDFDocument(file, file.name);
      rendererRef.current = new PDFPageRenderer(result.doc);
      setLoadedPDF(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load PDF file.';
      setError(message);
      setLoadedPDF(null);
    } finally {
      setIsLoading(false);
      setLoadingStatus(null);
    }
  }, []);

  const loadFromUrl = useCallback(async (url: string) => {
    setIsLoading(true);
    setLoadingStatus('Validating Google Drive / PDF link...');
    setError(null);

    try {
      if (rendererRef.current) {
        rendererRef.current.clearCache();
        rendererRef.current = null;
      }

      const { arrayBuffer, fileName } = await fetchPdfFromRemoteUrl(url, (status) => {
        setLoadingStatus(status);
      });

      setLoadingStatus('Parsing PDF pages and generating previews...');
      const result = await loadPDFDocument(arrayBuffer, fileName);
      rendererRef.current = new PDFPageRenderer(result.doc);
      setLoadedPDF(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load PDF from link.';
      setError(message);
      setLoadedPDF(null);
    } finally {
      setIsLoading(false);
      setLoadingStatus(null);
    }
  }, []);

  const loadSample = useCallback(async () => {
    setIsLoading(true);
    setLoadingStatus('Preparing sample PDF...');
    setError(null);

    try {
      if (rendererRef.current) {
        rendererRef.current.clearCache();
        rendererRef.current = null;
      }

      const sampleBuffer = generateSamplePDF();
      const result = await loadPDFDocument(sampleBuffer, 'PDF_Color_Studio_Showcase.pdf');
      rendererRef.current = new PDFPageRenderer(result.doc);
      setLoadedPDF(result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load sample PDF.';
      setError(message);
      setLoadedPDF(null);
    } finally {
      setIsLoading(false);
      setLoadingStatus(null);
    }
  }, []);

  /**
   * Atomically replaces the active PDF document buffer after in-studio page edits
   * (insert, delete, duplicate, reorder, rotate) without leaving the workspace.
   */
  const replaceDocumentBuffer = useCallback(
    async (nextArrayBuffer: ArrayBuffer): Promise<LoadedPDF> => {
      const currentName = loadedPDF?.info.name || 'document.pdf';
      const prevDoc = loadedPDF?.doc;
      const prevRenderer = rendererRef.current;

      const result = await loadPDFDocument(nextArrayBuffer, currentName);
      rendererRef.current = new PDFPageRenderer(result.doc);
      setLoadedPDF(result);

      if (prevRenderer) {
        prevRenderer.clearCache();
      }
      if (prevDoc) {
        try {
          prevDoc.cleanup();
        } catch {
          // ignore cleanup error
        }
      }

      return result;
    },
    [loadedPDF]
  );

  return {
    loadedPDF,
    isLoading,
    loadingStatus,
    error,
    renderer: rendererRef.current,
    loadFile,
    loadFromUrl,
    loadSample,
    replaceDocumentBuffer,
    resetDocument,
    setError,
  };
}
