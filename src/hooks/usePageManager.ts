import { useState, useCallback } from 'react';
import type { LoadedPDF } from '../lib/pdf/pdfLoader';
import type { PageFilterConfig } from '../types/filters';
import {
  insertBlankPage,
  insertFilesAsPages,
  deletePdfPage,
  duplicatePdfPage,
  movePdfPage,
  rotatePdfPage,
  cropPdfPages,
} from '../lib/pdf/pdfPageEditor';
import type { NormalizedCropBox } from '../lib/pdf/pdfPageEditor';
import {
  straightenPdfPages,
  perspectiveAlignPdfPage,
} from '../lib/pdf/pageAlignment';
import type { PerspectiveQuad } from '../lib/pdf/pageAlignment';

interface UsePageManagerOptions {
  loadedPDF: LoadedPDF;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  remapPageConfigs: (
    mapper: (prev: Map<number, PageFilterConfig>) => Map<number, PageFilterConfig>
  ) => void;
  pushHistorySnapshot: (label: string) => void;
  discardLastHistorySnapshot: () => void;
  onReplaceDocumentBuffer: (nextBuffer: ArrayBuffer) => Promise<LoadedPDF>;
}

export function usePageManager({
  loadedPDF,
  currentPage,
  setCurrentPage,
  remapPageConfigs,
  pushHistorySnapshot,
  discardLastHistorySnapshot,
  onReplaceDocumentBuffer,
}: UsePageManagerOptions) {
  const [isMutatingPages, setIsMutatingPages] = useState(false);
  const [pageEditError, setPageEditError] = useState<string | null>(null);

  const handleAddBlankPage = useCallback(
    async (afterPageNum: number = currentPage) => {
      if (isMutatingPages) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Add Blank Page after Page ${afterPageNum}`);
        const { arrayBuffer, insertedPageNum } = await insertBlankPage(
          loadedPDF.arrayBuffer,
          afterPageNum
        );
        await onReplaceDocumentBuffer(arrayBuffer);

        remapPageConfigs((prev) => {
          const next = new Map<number, PageFilterConfig>();
          prev.forEach((val, key) => {
            next.set(key >= insertedPageNum ? key + 1 : key, val);
          });
          return next;
        });

        setCurrentPage(insertedPageNum);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to add blank page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
      remapPageConfigs,
      setCurrentPage,
    ]
  );

  const handleInsertFiles = useCallback(
    async (files: File[], afterPageNum: number = currentPage) => {
      if (isMutatingPages || files.length === 0) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Insert ${files.length} File${files.length > 1 ? 's' : ''}`);
        const { arrayBuffer, insertedCount, firstInsertedPageNum } = await insertFilesAsPages(
          loadedPDF.arrayBuffer,
          files,
          afterPageNum
        );
        await onReplaceDocumentBuffer(arrayBuffer);

        remapPageConfigs((prev) => {
          const next = new Map<number, PageFilterConfig>();
          prev.forEach((val, key) => {
            next.set(key >= firstInsertedPageNum ? key + insertedCount : key, val);
          });
          return next;
        });

        setCurrentPage(firstInsertedPageNum);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to insert pages.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
      remapPageConfigs,
      setCurrentPage,
    ]
  );

  const handleDeletePage = useCallback(
    async (pageNum: number = currentPage) => {
      if (isMutatingPages) return;
      if (loadedPDF.doc.numPages <= 1) {
        setPageEditError('Cannot delete the only remaining page in the PDF.');
        return;
      }

      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Delete Page ${pageNum}`);
        const { arrayBuffer, nextPageNum } = await deletePdfPage(loadedPDF.arrayBuffer, pageNum);
        await onReplaceDocumentBuffer(arrayBuffer);

        remapPageConfigs((prev) => {
          const next = new Map<number, PageFilterConfig>();
          prev.forEach((val, key) => {
            if (key < pageNum) next.set(key, val);
            else if (key > pageNum) next.set(key - 1, val);
          });
          return next;
        });

        if (currentPage === pageNum) {
          setCurrentPage(nextPageNum);
        } else if (currentPage > pageNum) {
          setCurrentPage(currentPage - 1);
        }
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to delete page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.doc.numPages,
      loadedPDF.arrayBuffer,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
      remapPageConfigs,
      setCurrentPage,
    ]
  );

  const handleDuplicatePage = useCallback(
    async (pageNum: number = currentPage) => {
      if (isMutatingPages) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Duplicate Page ${pageNum}`);
        const { arrayBuffer, duplicatedPageNum } = await duplicatePdfPage(
          loadedPDF.arrayBuffer,
          pageNum
        );
        await onReplaceDocumentBuffer(arrayBuffer);

        remapPageConfigs((prev) => {
          const next = new Map<number, PageFilterConfig>();
          prev.forEach((val, key) => {
            if (key <= pageNum) {
              next.set(key, val);
            } else {
              next.set(key + 1, val);
            }
          });
          const copiedConfig = prev.get(pageNum);
          if (copiedConfig) {
            next.set(duplicatedPageNum, {
              ...copiedConfig,
              adjustments: { ...copiedConfig.adjustments },
            });
          }
          return next;
        });

        setCurrentPage(duplicatedPageNum);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to duplicate page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
      remapPageConfigs,
      setCurrentPage,
    ]
  );

  const handleMovePage = useCallback(
    async (fromPageNum: number, toPageNum: number) => {
      const total = loadedPDF.doc.numPages;
      if (
        isMutatingPages ||
        fromPageNum === toPageNum ||
        toPageNum < 1 ||
        toPageNum > total
      ) {
        return;
      }

      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Move Page ${fromPageNum} to ${toPageNum}`);
        const { arrayBuffer, movedPageNum } = await movePdfPage(
          loadedPDF.arrayBuffer,
          fromPageNum,
          toPageNum
        );
        await onReplaceDocumentBuffer(arrayBuffer);

        const order = Array.from({ length: total }, (_, i) => i + 1);
        const [removed] = order.splice(fromPageNum - 1, 1);
        order.splice(toPageNum - 1, 0, removed);

        remapPageConfigs((prev) => {
          const next = new Map<number, PageFilterConfig>();
          order.forEach((oldPageNum, idx) => {
            const cfg = prev.get(oldPageNum);
            if (cfg) next.set(idx + 1, cfg);
          });
          return next;
        });

        if (currentPage === fromPageNum) {
          setCurrentPage(movedPageNum);
        } else {
          const newCurrentIdx = order.indexOf(currentPage);
          if (newCurrentIdx !== -1) {
            setCurrentPage(newCurrentIdx + 1);
          }
        }
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to reorder page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      loadedPDF.doc.numPages,
      loadedPDF.arrayBuffer,
      currentPage,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
      remapPageConfigs,
      setCurrentPage,
    ]
  );

  const handleRotatePage = useCallback(
    async (pageNum: number = currentPage, deltaDegrees: number = 90) => {
      if (isMutatingPages) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Rotate Page ${pageNum}`);
        const { arrayBuffer } = await rotatePdfPage(
          loadedPDF.arrayBuffer,
          pageNum,
          deltaDegrees
        );
        await onReplaceDocumentBuffer(arrayBuffer);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to rotate page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
    ]
  );

  const handleCropPages = useCallback(
    async (
      crop: NormalizedCropBox,
      target: 'current' | 'all' = 'current',
      pageNum: number = currentPage
    ) => {
      if (isMutatingPages) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(target === 'all' ? 'Crop All Pages' : `Crop Page ${pageNum}`);
        const { arrayBuffer } = await cropPdfPages(
          loadedPDF.arrayBuffer,
          crop,
          target,
          pageNum
        );
        await onReplaceDocumentBuffer(arrayBuffer);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to crop page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
    ]
  );

  const handleStraightenPages = useCallback(
    async (
      angleDeg: number,
      target: 'current' | 'all' = 'current',
      pageNum: number = currentPage
    ) => {
      if (isMutatingPages || Math.abs(angleDeg) < 0.05) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(
          target === 'all'
            ? `Straighten All Pages (${angleDeg.toFixed(1)}°)`
            : `Straighten Page ${pageNum} (${angleDeg.toFixed(1)}°)`
        );
        const { arrayBuffer } = await straightenPdfPages(
          loadedPDF.arrayBuffer,
          loadedPDF.doc,
          angleDeg,
          target,
          pageNum
        );
        await onReplaceDocumentBuffer(arrayBuffer);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to straighten page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      loadedPDF.doc,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
    ]
  );

  const handlePerspectiveAlignPage = useCallback(
    async (quad: PerspectiveQuad, pageNum: number = currentPage) => {
      if (isMutatingPages) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushHistorySnapshot(`Perspective Align Page ${pageNum}`);
        const { arrayBuffer } = await perspectiveAlignPdfPage(
          loadedPDF.arrayBuffer,
          loadedPDF.doc,
          pageNum,
          quad
        );
        await onReplaceDocumentBuffer(arrayBuffer);
      } catch (err: unknown) {
        discardLastHistorySnapshot();
        setPageEditError(err instanceof Error ? err.message : 'Failed to align perspective.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      loadedPDF.doc,
      pushHistorySnapshot,
      discardLastHistorySnapshot,
      onReplaceDocumentBuffer,
    ]
  );

  const clearPageEditError = useCallback(() => {
    setPageEditError(null);
  }, []);

  return {
    isMutatingPages,
    pageEditError,
    handleAddBlankPage,
    handleInsertFiles,
    handleDeletePage,
    handleDuplicatePage,
    handleMovePage,
    handleRotatePage,
    handleCropPages,
    handleStraightenPages,
    handlePerspectiveAlignPage,
    clearPageEditError,
  };
}
