import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjs from 'pdfjs-dist';
import type { PageFilterConfig } from '../types/filters';
import { applyFiltersToCanvas } from '../lib/filters/canvasFilters';
import {
  CheckCheck,
  RotateCcw,
  FilePlus2,
  ImagePlus,
  Trash2,
  CopyPlus,
  RotateCw,
  ArrowUp,
  ArrowDown,
  Undo2,
  Redo2,
  Loader2,
} from 'lucide-react';

interface PageThumbnailsProps {
  doc: pdfjs.PDFDocumentProxy;
  currentPage: number;
  totalPages: number;
  onSelectPage: (pageNum: number) => void;
  getPageConfig: (pageNum: number) => PageFilterConfig;
  isPageCustomized: (pageNum: number) => boolean;
  onApplyToAll: () => void;
  onResetAll: () => void;
  onResetCurrent: () => void;
  isMutatingPages?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string | null;
  redoLabel?: string | null;
  onAddBlankPage?: (afterPageNum: number) => void;
  onInsertFiles?: (files: File[], afterPageNum: number) => void;
  onDeletePage?: (pageNum: number) => void;
  onDuplicatePage?: (pageNum: number) => void;
  onMovePage?: (fromPageNum: number, toPageNum: number) => void;
  onRotatePage?: (pageNum: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

const PageThumbnailItem: React.FC<{
  pageNum: number;
  totalPages: number;
  isSelected: boolean;
  isCustomized: boolean;
  isMutatingPages: boolean;
  thumbUrl?: string;
  onSelect: (p: number) => void;
  onRequestRender: (p: number) => void;
  onDeletePage?: (p: number) => void;
  onDuplicatePage?: (p: number) => void;
  onMovePage?: (from: number, to: number) => void;
  onRotatePage?: (p: number) => void;
}> = React.memo(
  ({
    pageNum,
    totalPages,
    isSelected,
    isCustomized,
    isMutatingPages,
    thumbUrl,
    onSelect,
    onRequestRender,
    onDeletePage,
    onDuplicatePage,
    onMovePage,
    onRotatePage,
  }) => {
    const itemRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      const el = itemRef.current;
      if (!el || thumbUrl) return;

      const observer = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) {
            onRequestRender(pageNum);
          }
        },
        { rootMargin: '400px 0px' }
      );

      observer.observe(el);
      return () => observer.disconnect();
    }, [pageNum, thumbUrl, onRequestRender]);

    useEffect(() => {
      if (isSelected && itemRef.current) {
        itemRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }, [isSelected]);

    return (
      <div
        ref={itemRef}
        onClick={() => onSelect(pageNum)}
        className={`relative group rounded-xl p-2 transition-all cursor-pointer border flex flex-col items-center ${
          isSelected
            ? 'border-indigo-600 bg-white ring-2 ring-indigo-500/20 shadow-md'
            : 'border-slate-200 bg-white/70 hover:border-slate-300 hover:bg-white shadow-2xs'
        }`}
      >
        {/* Thumbnail Container */}
        <div className="w-full aspect-[1/1.41] bg-slate-100 rounded-lg overflow-hidden flex items-center justify-center relative shadow-inner border border-slate-100">
          {thumbUrl ? (
            <img
              src={thumbUrl}
              alt={`Page ${pageNum} thumbnail`}
              className="w-full h-full object-contain pointer-events-none transition-transform group-hover:scale-[1.02]"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-xs gap-1">
              <span className="text-[11px] animate-pulse">Loading...</span>
              <span className="text-[10px] text-slate-400/80">Page {pageNum}</span>
            </div>
          )}

          {/* Customized badge */}
          {isCustomized && (
            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500 text-white shadow-xs">
              Custom
            </span>
          )}
        </div>

        {/* Page Number Indicator */}
        <div className="w-full mt-1.5 flex items-center justify-between text-xs px-1">
          <span className={`font-semibold ${isSelected ? 'text-indigo-600' : 'text-slate-600'}`}>
            Page {pageNum}
          </span>
          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-indigo-600"></span>}
        </div>

        {/* Page Actions Bar (visible when selected or hovered) */}
        {(onMovePage || onRotatePage || onDuplicatePage || onDeletePage) && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-0.5 transition-opacity ${
              isSelected ? 'opacity-100' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100'
            }`}
          >
            {onMovePage && (
              <button
                type="button"
                disabled={isMutatingPages || pageNum <= 1}
                onClick={() => onMovePage(pageNum, pageNum - 1)}
                title="Move Page Up"
                className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
            )}

            {onMovePage && (
              <button
                type="button"
                disabled={isMutatingPages || pageNum >= totalPages}
                onClick={() => onMovePage(pageNum, pageNum + 1)}
                title="Move Page Down"
                className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            )}

            {onRotatePage && (
              <button
                type="button"
                disabled={isMutatingPages}
                onClick={() => onRotatePage(pageNum)}
                title="Rotate 90° Clockwise"
                className="p-1 rounded text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 disabled:opacity-30 cursor-pointer"
              >
                <RotateCw className="w-3 h-3" />
              </button>
            )}

            {onDuplicatePage && (
              <button
                type="button"
                disabled={isMutatingPages}
                onClick={() => onDuplicatePage(pageNum)}
                title="Duplicate Page"
                className="p-1 rounded text-slate-500 hover:text-blue-600 hover:bg-blue-50 disabled:opacity-30 cursor-pointer"
              >
                <CopyPlus className="w-3 h-3" />
              </button>
            )}

            {onDeletePage && (
              <button
                type="button"
                disabled={isMutatingPages || totalPages <= 1}
                onClick={() => onDeletePage(pageNum)}
                title={totalPages <= 1 ? 'Cannot delete the only page' : `Delete Page ${pageNum}`}
                className="p-1 rounded text-slate-500 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }
);

PageThumbnailItem.displayName = 'PageThumbnailItem';

export const PageThumbnails: React.FC<PageThumbnailsProps> = ({
  doc,
  currentPage,
  totalPages,
  onSelectPage,
  getPageConfig,
  isPageCustomized,
  onApplyToAll,
  onResetCurrent,
  isMutatingPages = false,
  canUndo = false,
  canRedo = false,
  undoLabel = null,
  redoLabel = null,
  onAddBlankPage,
  onInsertFiles,
  onDeletePage,
  onDuplicatePage,
  onMovePage,
  onRotatePage,
  onUndo,
  onRedo,
}) => {
  const [thumbsByDoc, setThumbsByDoc] = useState<{
    doc: pdfjs.PDFDocumentProxy;
    map: Map<number, string>;
  }>(() => ({ doc, map: new Map() }));

  const renderedThumbs = thumbsByDoc.doc === doc ? thumbsByDoc.map : new Map<number, string>();

  const baseCanvasesRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderQueueRef = useRef<number[]>([]);
  const isProcessingQueueRef = useRef<boolean>(false);
  const activeDocRef = useRef<pdfjs.PDFDocumentProxy>(doc);
  const insertFileInputRef = useRef<HTMLInputElement>(null);
  const maxCachedCanvases = 60;

  // Reset base canvas cache & queue when underlying PDFDocumentProxy is replaced
  useEffect(() => {
    if (activeDocRef.current !== doc) {
      activeDocRef.current = doc;
      for (const canvas of baseCanvasesRef.current.values()) {
        canvas.width = 0;
        canvas.height = 0;
      }
      baseCanvasesRef.current.clear();
      renderQueueRef.current = [];
      isProcessingQueueRef.current = false;
    }
  }, [doc]);

  // Process rendering queue sequentially to keep UI completely smooth
  const processQueue = useCallback(async () => {
    if (isProcessingQueueRef.current) return;
    isProcessingQueueRef.current = true;
    const queueDoc = doc;

    while (renderQueueRef.current.length > 0 && activeDocRef.current === queueDoc) {
      const pageNum = renderQueueRef.current.shift();
      if (!pageNum || pageNum < 1 || pageNum > totalPages) continue;

      try {
        let baseCanvas = baseCanvasesRef.current.get(pageNum);
        if (!baseCanvas) {
          const page = await queueDoc.getPage(pageNum);
          if (activeDocRef.current !== queueDoc) {
            page.cleanup();
            break;
          }

          const baseViewport = page.getViewport({ scale: 1 });
          const thumbScale = Math.min(0.28, 220 / Math.max(1, baseViewport.width, baseViewport.height));
          const viewport = page.getViewport({ scale: thumbScale });
          baseCanvas = document.createElement('canvas');
          baseCanvas.width = Math.max(1, Math.floor(viewport.width));
          baseCanvas.height = Math.max(1, Math.floor(viewport.height));

          const ctx = baseCanvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, baseCanvas.width, baseCanvas.height);
            await page.render({
              canvasContext: ctx,
              viewport,
              canvas: null,
            }).promise;
          }
          page.cleanup();

          if (activeDocRef.current !== queueDoc) {
            baseCanvas.width = 0;
            baseCanvas.height = 0;
            break;
          }

          if (baseCanvasesRef.current.size >= maxCachedCanvases) {
            const firstKey = baseCanvasesRef.current.keys().next().value;
            if (firstKey) {
              const evicted = baseCanvasesRef.current.get(firstKey);
              baseCanvasesRef.current.delete(firstKey);
              if (evicted) {
                evicted.width = 0;
                evicted.height = 0;
              }
            }
          }
          baseCanvasesRef.current.set(pageNum, baseCanvas);
        }

        const config = getPageConfig(pageNum);
        const filtered = document.createElement('canvas');
        applyFiltersToCanvas(baseCanvas, filtered, config.presetId, config.adjustments);
        const dataUrl = filtered.toDataURL('image/jpeg', 0.72);
        filtered.width = 0;
        filtered.height = 0;

        if (activeDocRef.current !== queueDoc) break;

        setThumbsByDoc((prev) => {
          const baseMap = prev.doc === queueDoc ? prev.map : new Map<number, string>();
          const next = new Map(baseMap);
          next.set(pageNum, dataUrl);
          return { doc: queueDoc, map: next };
        });

        await new Promise((r) => setTimeout(r, 4));
      } catch (err) {
        console.error(`Failed to render thumbnail for page ${pageNum}:`, err);
      }
    }

    isProcessingQueueRef.current = false;
  }, [doc, totalPages, getPageConfig]);

  // Request to render a specific page thumbnail
  const requestRender = useCallback(
    (pageNum: number) => {
      setThumbsByDoc((prev) => {
        const currentMap = prev.doc === doc ? prev.map : null;
        if ((!currentMap || !currentMap.has(pageNum)) && !renderQueueRef.current.includes(pageNum)) {
          renderQueueRef.current.push(pageNum);
          void processQueue();
        }
        return prev;
      });
    },
    [doc, processQueue]
  );

  // Initial and priority load: render pages surrounding currentPage immediately
  useEffect(() => {
    const start = Math.max(1, currentPage - 1);
    const end = Math.min(totalPages, currentPage + 6);
    for (let p = start; p <= end; p++) {
      if (!renderQueueRef.current.includes(p)) {
        renderQueueRef.current.unshift(p);
      }
    }
    void processQueue();
  }, [doc, totalPages, currentPage, processQueue]);

  // Re-run filter on cached thumbnails whenever page configs update
  useEffect(() => {
    const timer = setTimeout(() => {
      setThumbsByDoc((prev) => {
        if (prev.doc !== doc || prev.map.size === 0) return prev;
        const next = new Map(prev.map);
        const filtered = document.createElement('canvas');
        baseCanvasesRef.current.forEach((baseCanvas, p) => {
          if (prev.map.has(p)) {
            const config = getPageConfig(p);
            applyFiltersToCanvas(baseCanvas, filtered, config.presetId, config.adjustments);
            next.set(p, filtered.toDataURL('image/jpeg', 0.72));
          }
        });
        filtered.width = 0;
        filtered.height = 0;
        return { doc, map: next };
      });
    }, 80);
    return () => clearTimeout(timer);
  }, [doc, getPageConfig]);

  const handleInsertFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (fileList && fileList.length > 0 && onInsertFiles) {
      onInsertFiles(Array.from(fileList), currentPage);
    }
    e.target.value = '';
  };

  return (
    <div className="flex flex-col h-full bg-slate-50/70 border-r border-slate-200/80">
      {/* Hidden File Input for inserting PDFs or Images */}
      <input
        ref={insertFileInputRef}
        type="file"
        accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
        multiple
        onChange={handleInsertFilesChange}
        className="hidden"
      />

      {/* Top Header & Quick Actions */}
      <div className="p-3 border-b border-slate-200/80 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
            <span>Pages ({totalPages})</span>
            {isMutatingPages && <Loader2 className="w-3 h-3 animate-spin text-indigo-600" />}
          </span>
          <span className="text-[11px] font-medium text-slate-500">
            Selected: <span className="font-semibold text-slate-800">Page {currentPage}</span>
          </span>
        </div>

        {/* Page Add / Undo Bar */}
        {(onAddBlankPage || onInsertFiles) && (
          <div className="flex items-center gap-1.5">
            {onAddBlankPage && (
              <button
                type="button"
                disabled={isMutatingPages}
                onClick={() => onAddBlankPage(currentPage)}
                title={`Insert blank page after Page ${currentPage}`}
                className="flex-1 inline-flex items-center justify-center px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/80 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <FilePlus2 className="w-3.5 h-3.5 mr-1 flex-shrink-0" />
                <span>+ Blank</span>
              </button>
            )}

            {onInsertFiles && (
              <button
                type="button"
                disabled={isMutatingPages}
                onClick={() => insertFileInputRef.current?.click()}
                title={`Insert pages from another PDF or Images after Page ${currentPage}`}
                className="flex-1 inline-flex items-center justify-center px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200/80 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5 mr-1 flex-shrink-0" />
                <span>+ PDF/Img</span>
              </button>
            )}

            {(onUndo || onRedo) && (
              <div className="flex items-center bg-white rounded-lg border border-slate-200/90 p-0.5">
                {onUndo && (
                  <button
                    type="button"
                    disabled={isMutatingPages || !canUndo}
                    onClick={onUndo}
                    title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
                    className="p-1 rounded text-slate-700 hover:text-indigo-700 hover:bg-indigo-50 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {onRedo && (
                  <button
                    type="button"
                    disabled={isMutatingPages || !canRedo}
                    onClick={onRedo}
                    title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
                    className="p-1 rounded text-slate-700 hover:text-indigo-700 hover:bg-indigo-50 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Filter Sync Bar */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onApplyToAll}
            title="Copy current page filter to every page in the PDF"
            className="flex-1 inline-flex items-center justify-center px-2 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200/70 transition-colors cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5 mr-1" />
            Apply to All
          </button>

          <button
            type="button"
            onClick={onResetCurrent}
            title="Reset current page filter to default"
            className="p-1.5 rounded-lg text-xs text-slate-600 hover:text-slate-900 hover:bg-slate-200 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Thumbnails List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
          <PageThumbnailItem
            key={pageNum}
            pageNum={pageNum}
            totalPages={totalPages}
            isSelected={currentPage === pageNum}
            isCustomized={isPageCustomized(pageNum)}
            isMutatingPages={isMutatingPages}
            thumbUrl={renderedThumbs.get(pageNum)}
            onSelect={onSelectPage}
            onRequestRender={requestRender}
            onDeletePage={onDeletePage}
            onDuplicatePage={onDuplicatePage}
            onMovePage={onMovePage}
            onRotatePage={onRotatePage}
          />
        ))}
      </div>
    </div>
  );
};
