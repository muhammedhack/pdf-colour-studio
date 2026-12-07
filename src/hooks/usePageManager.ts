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
} from '../lib/pdf/pdfPageEditor';

interface UndoSnapshot {
  arrayBuffer: ArrayBuffer;
  pageConfigs: Map<number, PageFilterConfig>;
  currentPage: number;
}

interface UsePageManagerOptions {
  loadedPDF: LoadedPDF;
  currentPage: number;
  setCurrentPage: (page: number) => void;
  pageConfigs: Map<number, PageFilterConfig>;
  remapPageConfigs: (
    mapper: (prev: Map<number, PageFilterConfig>) => Map<number, PageFilterConfig>
  ) => void;
  restorePageConfigs: (snapshot: Map<number, PageFilterConfig>) => void;
  onReplaceDocumentBuffer: (nextBuffer: ArrayBuffer) => Promise<LoadedPDF>;
}

const MAX_UNDO_STEPS = 10;

export function usePageManager({
  loadedPDF,
  currentPage,
  setCurrentPage,
  pageConfigs,
  remapPageConfigs,
  restorePageConfigs,
  onReplaceDocumentBuffer,
}: UsePageManagerOptions) {
  const [isMutatingPages, setIsMutatingPages] = useState(false);
  const [pageEditError, setPageEditError] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);

  const pushUndoSnapshot = useCallback(() => {
    const snapshot: UndoSnapshot = {
      arrayBuffer: loadedPDF.arrayBuffer,
      pageConfigs: new Map(pageConfigs),
      currentPage,
    };
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STEPS - 1)), snapshot]);
  }, [loadedPDF.arrayBuffer, pageConfigs, currentPage]);

  const handleAddBlankPage = useCallback(
    async (afterPageNum: number = currentPage) => {
      if (isMutatingPages) return;
      setIsMutatingPages(true);
      setPageEditError(null);

      try {
        pushUndoSnapshot();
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
        setPageEditError(err instanceof Error ? err.message : 'Failed to add blank page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushUndoSnapshot,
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
        pushUndoSnapshot();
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
        setPageEditError(err instanceof Error ? err.message : 'Failed to insert pages.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushUndoSnapshot,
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
        pushUndoSnapshot();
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
      pushUndoSnapshot,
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
        pushUndoSnapshot();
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
            next.set(duplicatedPageNum, { ...copiedConfig });
          }
          return next;
        });

        setCurrentPage(duplicatedPageNum);
      } catch (err: unknown) {
        setPageEditError(err instanceof Error ? err.message : 'Failed to duplicate page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushUndoSnapshot,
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
        pushUndoSnapshot();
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
      pushUndoSnapshot,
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
        pushUndoSnapshot();
        const { arrayBuffer } = await rotatePdfPage(
          loadedPDF.arrayBuffer,
          pageNum,
          deltaDegrees
        );
        await onReplaceDocumentBuffer(arrayBuffer);
      } catch (err: unknown) {
        setPageEditError(err instanceof Error ? err.message : 'Failed to rotate page.');
      } finally {
        setIsMutatingPages(false);
      }
    },
    [
      isMutatingPages,
      currentPage,
      loadedPDF.arrayBuffer,
      pushUndoSnapshot,
      onReplaceDocumentBuffer,
    ]
  );

  const handleUndoPageEdit = useCallback(async () => {
    if (isMutatingPages || undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setIsMutatingPages(true);
    setPageEditError(null);

    try {
      await onReplaceDocumentBuffer(last.arrayBuffer);
      restorePageConfigs(last.pageConfigs);
      setCurrentPage(last.currentPage);
      setUndoStack((prev) => prev.slice(0, -1));
    } catch (err: unknown) {
      setPageEditError(err instanceof Error ? err.message : 'Failed to undo page change.');
    } finally {
      setIsMutatingPages(false);
    }
  }, [isMutatingPages, undoStack, onReplaceDocumentBuffer, restorePageConfigs, setCurrentPage]);

  const clearPageEditError = useCallback(() => {
    setPageEditError(null);
  }, []);

  return {
    isMutatingPages,
    pageEditError,
    canUndoPageEdit: undoStack.length > 0,
    handleAddBlankPage,
    handleInsertFiles,
    handleDeletePage,
    handleDuplicatePage,
    handleMovePage,
    handleRotatePage,
    handleUndoPageEdit,
    clearPageEditError,
  };
}
