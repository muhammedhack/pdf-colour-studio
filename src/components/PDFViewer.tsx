import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { PageFilterConfig } from '../types/filters';
import type { NormalizedCropBox } from '../lib/pdf/pdfPageEditor';
import {
  DEFAULT_PERSPECTIVE_QUAD,
  detectCanvasSkewAngle,
  type PerspectiveQuad,
} from '../lib/pdf/pageAlignment';
import { PDFPageRenderer } from '../lib/pdf/pdfRenderer';
import { applyFiltersToCanvas } from '../lib/filters/canvasFilters';
import { CropOverlay } from './CropOverlay';
import { AlignOverlay } from './AlignOverlay';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Maximize,
  Minimize,
  RefreshCw,
  Brain,
  FilePlus2,
  RotateCw,
  Trash2,
  Undo2,
  Redo2,
  Wand2,
  Crop,
  Compass,
  Sparkles,
  RotateCcw,
  Check,
  X,
} from 'lucide-react';

const DEFAULT_CROP_BOX: NormalizedCropBox = {
  left: 0.05,
  top: 0.05,
  right: 0.95,
  bottom: 0.95,
};

interface PDFViewerProps {
  renderer: PDFPageRenderer;
  currentPage: number;
  totalPages: number;
  filterConfig: PageFilterConfig;
  onPageChange: (newPage: number) => void;
  onResetPage: () => void;
  onQuickEnhance?: () => void;
  isEnhanceActive?: boolean;
  hasEnhanceResult?: boolean;
  onOpenOCR?: () => void;
  isOCRActive?: boolean;
  hasOCRResult?: boolean;
  isMutatingPages?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  undoLabel?: string | null;
  redoLabel?: string | null;
  onAddBlankPage?: () => void;
  onRotateCurrentPage?: () => void;
  onDeleteCurrentPage?: () => void;
  onCropPages?: (crop: NormalizedCropBox, target: 'current' | 'all') => Promise<void> | void;
  onStraightenPages?: (angleDeg: number, target: 'current' | 'all') => Promise<void> | void;
  onPerspectiveAlignPage?: (quad: PerspectiveQuad) => Promise<void> | void;
  onUndo?: () => void;
  onRedo?: () => void;
}

export const PDFViewer: React.FC<PDFViewerProps> = ({
  renderer,
  currentPage,
  totalPages,
  filterConfig,
  onPageChange,
  onQuickEnhance,
  isEnhanceActive,
  hasEnhanceResult,
  onOpenOCR,
  isOCRActive,
  hasOCRResult,
  isMutatingPages = false,
  canUndo = false,
  canRedo = false,
  undoLabel = null,
  redoLabel = null,
  onAddBlankPage,
  onRotateCurrentPage,
  onDeleteCurrentPage,
  onCropPages,
  onStraightenPages,
  onPerspectiveAlignPage,
  onUndo,
  onRedo,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const displayCanvasRef = useRef<HTMLCanvasElement>(null);
  const pristineCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const [zoomScale, setZoomScale] = useState<number>(isMobile ? 0.95 : 1.25);
  const [isRenderingBase, setIsRenderingBase] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [pageInputVal, setPageInputVal] = useState<string>(String(currentPage));
  const [isCropMode, setIsCropMode] = useState<boolean>(false);
  const [cropBox, setCropBox] = useState<NormalizedCropBox>(DEFAULT_CROP_BOX);
  const [isAlignMode, setIsAlignMode] = useState<boolean>(false);
  const [alignSubMode, setAlignSubMode] = useState<'straighten' | 'perspective'>('straighten');
  const [alignAngle, setAlignAngle] = useState<number>(0);
  const [alignQuad, setAlignQuad] = useState<PerspectiveQuad>(DEFAULT_PERSPECTIVE_QUAD);
  const [displayDimensions, setDisplayDimensions] = useState<{ width: number; height: number } | null>(null);

  const animFrameRef = useRef<number | null>(null);

  // Sync page input field with currentPage
  useEffect(() => {
    setPageInputVal(String(currentPage));
  }, [currentPage]);

  // 2. Render Filter onto Display Canvas instantly (using requestAnimationFrame)
  const renderFilteredDisplay = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
    }

    animFrameRef.current = requestAnimationFrame(() => {
      const source = pristineCanvasRef.current;
      const target = displayCanvasRef.current;
      if (!source || !target) return;

      applyFiltersToCanvas(source, target, filterConfig.presetId, filterConfig.adjustments);
    });
  }, [filterConfig]);

  const renderFilteredDisplayRef = useRef(renderFilteredDisplay);
  useEffect(() => {
    renderFilteredDisplayRef.current = renderFilteredDisplay;
  }, [renderFilteredDisplay]);

  // 1. Render Base PDF Page whenever currentPage or zoomScale changes (never re-runs on filter changes)
  useEffect(() => {
    let isCancelled = false;
    let prefetchTimer: number | null = null;
    setIsRenderingBase(true);

    const renderBasePage = async () => {
      try {
        // High-DPI preview scale (Optimized for mobile 60 FPS)
        const maxDpr = isMobile ? 1.25 : 2;
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        const renderScale = zoomScale * dpr;

        const pristine = await renderer.renderPagePristine(currentPage, renderScale);

        if (!isCancelled) {
          pristineCanvasRef.current = pristine;
          const cssWidth = Math.round(pristine.width / dpr);
          const cssHeight = Math.round(pristine.height / dpr);
          setDisplayDimensions({ width: cssWidth, height: cssHeight });
          setIsRenderingBase(false);
          renderFilteredDisplayRef.current();

          // Prefetch adjacent pages during idle time for instant next/prev navigation
          prefetchTimer = window.setTimeout(() => {
            if (isCancelled) return;
            if (currentPage < totalPages) {
              void renderer.prefetchPage(currentPage + 1, renderScale);
            }
            if (currentPage > 1) {
              void renderer.prefetchPage(currentPage - 1, renderScale);
            }
          }, 120);
        }
      } catch (err: unknown) {
        if (!isCancelled) {
          console.error(`Failed to render page ${currentPage}:`, err);
          setIsRenderingBase(false);
        }
      }
    };

    renderBasePage();

    return () => {
      isCancelled = true;
      if (prefetchTimer !== null) {
        window.clearTimeout(prefetchTimer);
      }
      renderer.cancelPageRender(currentPage);
    };
  }, [renderer, currentPage, totalPages, zoomScale, isMobile]);

  // Trigger fast instant filter update whenever filterConfig changes
  useEffect(() => {
    renderFilteredDisplay();
  }, [renderFilteredDisplay]);

  // Zoom controls
  const handleZoomIn = () => {
    setZoomScale((prev) => Math.min(Number((prev + 0.2).toFixed(2)), 3.0));
  };

  const handleZoomOut = () => {
    setZoomScale((prev) => Math.max(Number((prev - 0.2).toFixed(2)), 0.6));
  };

  const handleFitWidth = () => {
    if (containerRef.current && pristineCanvasRef.current) {
      const containerWidth = containerRef.current.clientWidth - 48; // padding
      const estimatedScale = Math.max(0.8, Math.min(containerWidth / 700, 2.2));
      setZoomScale(Number(estimatedScale.toFixed(2)));
    } else {
      setZoomScale(1.0);
    }
  };

  const handleResetZoom = () => {
    setZoomScale(1.0);
  };

  // Page input submission
  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const p = parseInt(pageInputVal, 10);
    if (!isNaN(p) && p >= 1 && p <= totalPages) {
      onPageChange(p);
    } else {
      setPageInputVal(String(currentPage));
    }
  };

  // Toggle fullscreen
  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative flex flex-col h-full bg-slate-900/5 select-none ${
        isFullscreen ? 'bg-slate-900 p-4' : ''
      }`}
    >
      {/* Top Floating Control Bar */}
      <div className="z-20 w-full px-4 py-2.5 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-2xs flex items-center justify-between flex-wrap gap-2">
        {/* Page Navigation */}
        <div className="flex items-center space-x-1.5">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage <= 1}
            className="p-1.5 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent transition-colors cursor-pointer"
            title="Previous Page (Left Arrow)"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <form onSubmit={handlePageSubmit} className="flex items-center space-x-1">
            <input
              type="text"
              value={pageInputVal}
              onChange={(e) => setPageInputVal(e.target.value)}
              onBlur={handlePageSubmit}
              className="w-10 text-center font-semibold text-xs py-1 px-1 border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-indigo-500"
            />
            <span className="text-xs text-slate-500 font-medium">/ {totalPages}</span>
          </form>

          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage >= totalPages}
            className="p-1.5 rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-transparent transition-colors cursor-pointer"
            title="Next Page (Right Arrow)"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Page Edit & OCR Controls */}
        <div className="flex items-center space-x-1.5">
          {onAddBlankPage && (
            <button
              type="button"
              disabled={isMutatingPages}
              onClick={onAddBlankPage}
              className="inline-flex items-center space-x-1 px-2 py-1 rounded-lg text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 disabled:opacity-40 transition-colors cursor-pointer"
              title={`Add a new blank page after Page ${currentPage}`}
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">+ Page</span>
            </button>
          )}

          {onRotateCurrentPage && (
            <button
              type="button"
              disabled={isMutatingPages}
              onClick={onRotateCurrentPage}
              className="p-1.5 rounded-lg text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 border border-transparent hover:border-indigo-200/70 disabled:opacity-40 transition-colors cursor-pointer"
              title="Rotate Current Page 90°"
            >
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          )}

          {onCropPages && (
            <button
              type="button"
              disabled={isMutatingPages}
              onClick={() => {
                setIsAlignMode(false);
                setAlignAngle(0);
                setCropBox(DEFAULT_CROP_BOX);
                setIsCropMode((prev) => !prev);
              }}
              className={`inline-flex items-center space-x-1 px-2 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                isCropMode
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 border border-slate-200/80'
              }`}
              title={`Crop Page ${currentPage} or All Pages`}
            >
              <Crop className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Crop</span>
            </button>
          )}

          {(onStraightenPages || onPerspectiveAlignPage) && (
            <button
              type="button"
              disabled={isMutatingPages}
              onClick={() => {
                setIsCropMode(false);
                setAlignAngle(0);
                setAlignQuad(DEFAULT_PERSPECTIVE_QUAD);
                setIsAlignMode((prev) => !prev);
              }}
              className={`inline-flex items-center space-x-1 px-2 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer disabled:opacity-40 ${
                isAlignMode
                  ? 'bg-teal-600 text-white shadow-2xs'
                  : 'bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-700 border border-slate-200/80'
              }`}
              title={`Align / Straighten Page ${currentPage}`}
            >
              <Compass className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Align</span>
            </button>
          )}

          {onDeleteCurrentPage && (
            <button
              type="button"
              disabled={isMutatingPages || totalPages <= 1}
              onClick={onDeleteCurrentPage}
              className="p-1.5 rounded-lg text-slate-600 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200/70 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
              title={totalPages <= 1 ? 'Cannot delete the only page' : `Delete Page ${currentPage}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          {(onUndo || onRedo) && (
            <div className="flex items-center bg-slate-100/90 rounded-lg p-0.5 border border-slate-200/80">
              {onUndo && (
                <button
                  type="button"
                  disabled={isMutatingPages || !canUndo}
                  onClick={onUndo}
                  className="p-1.5 rounded-md text-slate-700 hover:text-indigo-700 hover:bg-white disabled:opacity-35 disabled:hover:bg-transparent disabled:pointer-events-none transition-colors cursor-pointer"
                  title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
              )}
              {onRedo && (
                <button
                  type="button"
                  disabled={isMutatingPages || !canRedo}
                  onClick={onRedo}
                  className="p-1.5 rounded-md text-slate-700 hover:text-indigo-700 hover:bg-white disabled:opacity-35 disabled:hover:bg-transparent disabled:pointer-events-none transition-colors cursor-pointer"
                  title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {onQuickEnhance && (
            <button
              type="button"
              onClick={onQuickEnhance}
              className={`flex items-center space-x-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                isEnhanceActive
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80'
              }`}
              title="Enhance page sharpness & clarity without changing colors"
            >
              <Wand2 className={`w-3.5 h-3.5 ${isEnhanceActive ? 'text-white' : 'text-blue-600'}`} />
              <span>Enhance</span>
              {hasEnhanceResult && (
                <span
                  className={`w-2 h-2 rounded-full ${isEnhanceActive ? 'bg-white' : 'bg-emerald-500'} ml-0.5`}
                  title="Page enhanced"
                />
              )}
            </button>
          )}

          {onOpenOCR && (
            <button
              type="button"
              onClick={onOpenOCR}
              className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                isOCRActive
                  ? 'bg-indigo-600 text-white shadow-2xs'
                  : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200/80'
              }`}
              title="Scan & Read text with OCR"
            >
              <Brain className="w-3.5 h-3.5 text-indigo-500 group-hover:text-indigo-600" />
              <span>OCR Read</span>
              {hasOCRResult && (
                <span
                  className={`w-2 h-2 rounded-full ${isOCRActive ? 'bg-white' : 'bg-emerald-500'} ml-0.5`}
                  title="Page text recognized"
                />
              )}
            </button>
          )}
        </div>

        {/* Zoom & View Controls */}
        <div className="flex items-center space-x-1">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoomScale <= 0.6}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
            title="Zoom Out (-)"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleResetZoom}
            className="px-2 py-1 text-xs font-mono font-semibold text-slate-700 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            title="Reset Zoom to 100%"
          >
            {Math.round(zoomScale * 100)}%
          </button>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoomScale >= 3.0}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 transition-colors cursor-pointer"
            title="Zoom In (+)"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <div className="w-[1px] h-4 bg-slate-200 mx-1"></div>

          <button
            type="button"
            onClick={handleFitWidth}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Fit to Width"
          >
            <Maximize2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Interactive Crop Action Bar */}
      {isCropMode && onCropPages && (
        <div className="z-20 w-full px-4 py-2 bg-indigo-50 border-b border-indigo-200 flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center space-x-2">
            <Crop className="w-4 h-4 text-indigo-600" />
            <span className="font-bold text-indigo-950">Crop Mode</span>
            <span className="hidden sm:inline text-indigo-700/80 text-[11px]">
              Drag corners or edges to trim page margins
            </span>
          </div>

          <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
            <button
              type="button"
              onClick={() => setCropBox({ left: 0.05, top: 0.05, right: 0.95, bottom: 0.95 })}
              className="px-2 py-1 rounded-md bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold cursor-pointer"
            >
              Trim 5%
            </button>

            <button
              type="button"
              onClick={() => setCropBox({ left: 0, top: 0, right: 1, bottom: 1 })}
              className="px-2 py-1 rounded-md bg-white hover:bg-indigo-100 text-slate-700 border border-slate-200 text-[11px] font-semibold cursor-pointer"
            >
              Reset Box
            </button>

            <button
              type="button"
              disabled={isMutatingPages}
              onClick={async () => {
                await onCropPages(cropBox, 'current');
                setIsCropMode(false);
              }}
              className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs shadow-xs disabled:opacity-50 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Crop Page {currentPage}</span>
            </button>

            {totalPages > 1 && (
              <button
                type="button"
                disabled={isMutatingPages}
                onClick={async () => {
                  await onCropPages(cropBox, 'all');
                  setIsCropMode(false);
                }}
                className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs shadow-xs disabled:opacity-50 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>Crop All ({totalPages})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsCropMode(false)}
              className="inline-flex items-center space-x-1 px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 font-semibold text-xs cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          </div>
        </div>
      )}

      {/* Interactive Align & Deskew Action Bar */}
      {isAlignMode && (onStraightenPages || onPerspectiveAlignPage) && (
        <div className="z-20 w-full px-4 py-2 bg-teal-50 border-b border-teal-200 flex items-center justify-between flex-wrap gap-2 text-xs">
          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
            <div className="flex items-center space-x-1.5">
              <Compass className="w-4 h-4 text-teal-600" />
              <span className="font-bold text-teal-950">Align</span>
            </div>

            <div className="inline-flex rounded-lg bg-white border border-teal-200 p-0.5">
              <button
                type="button"
                onClick={() => setAlignSubMode('straighten')}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                  alignSubMode === 'straighten'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 hover:text-teal-700'
                }`}
              >
                Straighten
              </button>
              {onPerspectiveAlignPage && (
                <button
                  type="button"
                  onClick={() => {
                    setAlignAngle(0);
                    setAlignSubMode('perspective');
                  }}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                    alignSubMode === 'perspective'
                      ? 'bg-teal-600 text-white'
                      : 'text-slate-600 hover:text-teal-700'
                  }`}
                >
                  4-Corner Fix
                </button>
              )}
            </div>
          </div>

          {alignSubMode === 'straighten' && onStraightenPages ? (
            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
              <button
                type="button"
                onClick={() => {
                  const source = pristineCanvasRef.current || displayCanvasRef.current;
                  if (source) {
                    setAlignAngle(detectCanvasSkewAngle(source));
                  }
                }}
                className="inline-flex items-center space-x-1 px-2 py-1 rounded-md bg-white hover:bg-teal-100 text-teal-700 border border-teal-200 text-[11px] font-semibold cursor-pointer"
                title="Automatically detect skew angle from text lines"
              >
                <Sparkles className="w-3 h-3" />
                <span>Auto Detect</span>
              </button>

              <div className="flex items-center space-x-1.5 bg-white border border-teal-200 rounded-md px-2 py-0.5">
                <input
                  type="range"
                  min={-25}
                  max={25}
                  step={0.1}
                  value={alignAngle}
                  onChange={(e) => setAlignAngle(Number(e.target.value))}
                  className="w-24 sm:w-32 accent-teal-600 cursor-pointer"
                  aria-label="Fine straighten angle"
                />
                <span className="font-mono text-[11px] font-semibold text-slate-700 w-12 text-right">
                  {alignAngle > 0 ? `+${alignAngle.toFixed(1)}°` : `${alignAngle.toFixed(1)}°`}
                </span>
                <button
                  type="button"
                  onClick={() => setAlignAngle(0)}
                  className="text-slate-400 hover:text-teal-700 cursor-pointer"
                  title="Reset angle to 0°"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>

              <button
                type="button"
                disabled={isMutatingPages || Math.abs(alignAngle) < 0.05}
                onClick={async () => {
                  await onStraightenPages(alignAngle, 'current');
                  setAlignAngle(0);
                  setIsAlignMode(false);
                }}
                className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold text-xs shadow-xs disabled:opacity-50 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Apply Page {currentPage}</span>
              </button>

              {totalPages > 1 && (
                <button
                  type="button"
                  disabled={isMutatingPages || Math.abs(alignAngle) < 0.05}
                  onClick={async () => {
                    await onStraightenPages(alignAngle, 'all');
                    setAlignAngle(0);
                    setIsAlignMode(false);
                  }}
                  className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Apply All ({totalPages})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setAlignAngle(0);
                  setIsAlignMode(false);
                }}
                className="inline-flex items-center space-x-1 px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 font-semibold text-xs cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
            </div>
          ) : (
            onPerspectiveAlignPage && (
              <div className="flex items-center space-x-1.5 flex-wrap gap-y-1">
                <span className="hidden md:inline text-teal-700/80 text-[11px] mr-1">
                  Drag the 4 corner handles onto the page corners
                </span>

                <button
                  type="button"
                  onClick={() => setAlignQuad(DEFAULT_PERSPECTIVE_QUAD)}
                  className="px-2 py-1 rounded-md bg-white hover:bg-teal-100 text-slate-700 border border-slate-200 text-[11px] font-semibold cursor-pointer"
                >
                  Reset Corners
                </button>

                <button
                  type="button"
                  disabled={isMutatingPages}
                  onClick={async () => {
                    await onPerspectiveAlignPage(alignQuad);
                    setAlignQuad(DEFAULT_PERSPECTIVE_QUAD);
                    setIsAlignMode(false);
                  }}
                  className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold text-xs shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Flatten Page {currentPage}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAlignQuad(DEFAULT_PERSPECTIVE_QUAD);
                    setIsAlignMode(false);
                  }}
                  className="inline-flex items-center space-x-1 px-2 py-1 rounded-lg bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 font-semibold text-xs cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
            )
          )}
        </div>
      )}

      {/* Main Canvas Scroll Area */}
      <div className="flex-1 overflow-auto p-4 sm:p-8 flex items-center justify-center">
        <div className="relative inline-block shadow-2xl rounded-sm border border-slate-300/60 bg-white">
          {/* Subtle loading indicator overlay while rendering original vector */}
          {isRenderingBase && (
            <div className="absolute inset-0 bg-white/60 backdrop-blur-2xs flex items-center justify-center z-10 transition-opacity">
              <div className="flex items-center space-x-2 bg-slate-900/80 text-white text-xs px-3 py-1.5 rounded-full shadow-lg">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Loading page...</span>
              </div>
            </div>
          )}

          {/* The high-res display canvas */}
          <canvas
            ref={displayCanvasRef}
            className="max-w-none block mx-auto transition-transform duration-75"
            style={{
              width: displayDimensions ? `${displayDimensions.width}px` : 'auto',
              height: displayDimensions ? `${displayDimensions.height}px` : 'auto',
              transform:
                isAlignMode && alignSubMode === 'straighten' && alignAngle !== 0
                  ? `rotate(${alignAngle}deg)`
                  : undefined,
            }}
          />

          {/* Interactive Drag/Resize Crop Overlay */}
          {isCropMode && displayDimensions && (
            <CropOverlay crop={cropBox} onChange={setCropBox} />
          )}

          {/* Interactive Alignment Grid / 4-Corner Perspective Overlay */}
          {isAlignMode && displayDimensions && (
            <AlignOverlay
              mode={alignSubMode}
              quad={alignQuad}
              onQuadChange={setAlignQuad}
            />
          )}
        </div>
      </div>
    </div>
  );
};
