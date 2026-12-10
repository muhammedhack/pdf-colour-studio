import React, { useState, useEffect, useCallback } from 'react';
import type { LoadedPDF } from '../lib/pdf/pdfLoader';
import { PDFPageRenderer } from '../lib/pdf/pdfRenderer';
import { usePDFFilters } from '../hooks/usePDFFilters';
import { usePDFExport } from '../hooks/usePDFExport';
import { useStudioHistory } from '../hooks/useStudioHistory';
import { FILTER_PRESETS } from '../lib/filters/filterPresets';
import {
  ENHANCE_PROFILES,
  hasActiveEnhancements,
  type EnhanceProfileDefinition,
} from '../lib/filters/pageEnhancer';
import { PageThumbnails } from './PageThumbnails';
import { PDFViewer } from './PDFViewer';
import { FilterPanel } from './FilterPanel';
import { EnhancePanel } from './EnhancePanel';
import { AdjustmentSliders } from './AdjustmentSliders';
import { ExportPanel } from './ExportPanel';
import { ProgressIndicator } from './ProgressIndicator';
import { SplitModal } from './SplitModal';
import { OCRPanel } from './OCRPanel';
import { useOCR } from '../hooks/useOCR';
import { usePageManager } from '../hooks/usePageManager';
import type { ColorAdjustments, FilterPresetId } from '../types/filters';
import type {
  ExportQuality,
  CompressionMode,
  ILovePdfCompressionLevel,
} from '../types/pdf';
import {
  Sparkles,
  Sliders,
  Download,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronUp,
  Scissors,
  Brain,
  Undo2,
  Redo2,
  Wand2,
  X,
} from 'lucide-react';

interface PDFWorkspaceProps {
  loadedPDF: LoadedPDF;
  renderer: PDFPageRenderer;
  targetDriveFolderId?: string;
  onReplaceDocumentBuffer: (nextBuffer: ArrayBuffer) => Promise<LoadedPDF>;
  onOpenNew: () => void;
}

type TabType = 'filters' | 'enhance' | 'adjust' | 'ocr' | 'pages' | 'export';

export const PDFWorkspace: React.FC<PDFWorkspaceProps> = ({
  loadedPDF,
  renderer,
  targetDriveFolderId,
  onReplaceDocumentBuffer,
}) => {
  const { doc, info, dimensions, driveSource } = loadedPDF;
  const totalPages = doc.numPages;

  const {
    currentPage,
    setCurrentPage,
    targetMode,
    setTargetMode,
    activeConfig,
    globalConfig,
    pageConfigs,
    getPageConfig,
    isPageCustomized,
    applyPreset,
    updateAdjustment,
    resetCurrentPage,
    resetAllPages,
    applyCurrentToAll,
    applyEnhancement,
    remapPageConfigs,
    restoreFilterState,
  } = usePDFFilters();

  const {
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
    isApplyingHistory,
    pushSnapshot,
    discardLastSnapshot,
    undo,
    redo,
  } = useStudioHistory({
    currentArrayBuffer: loadedPDF.arrayBuffer,
    globalConfig,
    pageConfigs,
    currentPage,
    restoreFilterState,
    setCurrentPage,
    onReplaceDocumentBuffer,
  });

  const {
    progress,
    exportError,
    compressionStats,
    savedDriveFile,
    triggerExport,
    triggerILovePdfCompress,
    triggerSaveToGoogleDrive,
    exportSingleImage,
    cancelExport,
  } = usePDFExport();

  const {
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
  } = usePageManager({
    loadedPDF,
    currentPage,
    setCurrentPage,
    remapPageConfigs,
    pushHistorySnapshot: pushSnapshot,
    discardLastHistorySnapshot: discardLastSnapshot,
    onReplaceDocumentBuffer,
  });

  const {
    results: ocrResults,
    jobStatus: ocrJobStatus,
    selectedLang: ocrSelectedLang,
    selectedEngine: ocrSelectedEngine,
    enhanceImage: ocrEnhanceImage,
    ttsState: ocrTtsState,
    activeSpokenWord: ocrActiveSpokenWord,
    setSelectedLang: setOcrSelectedLang,
    setSelectedEngine: setOcrSelectedEngine,
    setEnhanceImage: setOcrEnhanceImage,
    recognizePage: recognizeOcrPage,
    recognizeAllPages: recognizeOcrAllPages,
    cancelJob: cancelOcrJob,
    playTTS: playOcrTTS,
    pauseTTS: pauseOcrTTS,
    resumeTTS: resumeOcrTTS,
    stopTTS: stopOcrTTS,
    setTTSRate: setOcrTTSRate,
    copyCurrentPageText: copyOcrCurrentPageText,
    copyAllPagesText: copyOcrAllPagesText,
    downloadCurrentPageTxt: downloadOcrCurrentPageTxt,
    downloadAllTxt: downloadOcrAllTxt,
    downloadAllJSON: downloadOcrAllJSON,
    downloadAllMarkdown: downloadOcrAllMarkdown,
    downloadPDFReport: downloadOcrPDFReport,
  } = useOCR({
    doc,
    renderer,
    docName: info.name,
  });

  const [activeTab, setActiveTab] = useState<TabType>('filters');
  const [isThumbnailsOpen, setIsThumbnailsOpen] = useState<boolean>(true);
  const [isMobileSheetCollapsed, setIsMobileSheetCollapsed] = useState<boolean>(false);
  const [isSplitModalOpen, setIsSplitModalOpen] = useState<boolean>(false);

  const handleApplyPreset = useCallback(
    (presetId: FilterPresetId) => {
      const def = FILTER_PRESETS.find((p) => p.id === presetId);
      pushSnapshot(`Filter: ${def?.name ?? presetId}`);
      applyPreset(presetId);
    },
    [pushSnapshot, applyPreset]
  );

  const handleUpdateAdjustment = useCallback(
    (key: keyof ColorAdjustments, value: number) => {
      const scopeKey = targetMode === 'current' ? String(currentPage) : 'all';
      pushSnapshot(`Adjust ${key}`, `adj:${key}:${targetMode}:${scopeKey}`);
      updateAdjustment(key, value);
    },
    [pushSnapshot, updateAdjustment, targetMode, currentPage]
  );

  const handleResetCurrentPage = useCallback(() => {
    if (!isPageCustomized(currentPage) && activeConfig.presetId === 'original') return;
    pushSnapshot(`Reset Page ${currentPage}`);
    resetCurrentPage();
  }, [pushSnapshot, resetCurrentPage, isPageCustomized, currentPage, activeConfig.presetId]);

  const handleResetAllPages = useCallback(() => {
    if (pageConfigs.size === 0 && globalConfig.presetId === 'original') return;
    pushSnapshot('Reset All Pages');
    resetAllPages();
  }, [pushSnapshot, resetAllPages, pageConfigs.size, globalConfig.presetId]);

  const handleApplyCurrentToAll = useCallback(() => {
    pushSnapshot('Apply Filter to All Pages');
    applyCurrentToAll();
  }, [pushSnapshot, applyCurrentToAll]);

  const handleApplyEnhanceProfile = useCallback(
    (profile: EnhanceProfileDefinition) => {
      pushSnapshot(`Enhance: ${profile.name}`);
      applyEnhancement(profile.adjustments);
    },
    [pushSnapshot, applyEnhancement]
  );

  const handleResetEnhance = useCallback(() => {
    if (!hasActiveEnhancements(activeConfig.adjustments)) return;
    pushSnapshot('Clear Page Enhancement');
    applyEnhancement({
      shadowLift: 0,
      autoLevels: 0,
      inkDarkness: 0,
      clarity: 0,
      sharpness: 0,
    });
  }, [pushSnapshot, applyEnhancement, activeConfig.adjustments]);

  const handleQuickEnhance = useCallback(() => {
    if (!hasActiveEnhancements(activeConfig.adjustments)) {
      const pureClarity = ENHANCE_PROFILES[0];
      pushSnapshot(`Enhance: ${pureClarity.name}`);
      applyEnhancement(pureClarity.adjustments);
    }
    setActiveTab('enhance');
    setIsMobileSheetCollapsed(false);
  }, [activeConfig.adjustments, pushSnapshot, applyEnhancement]);

  const isCurrentPageEnhanced = hasActiveEnhancements(activeConfig.adjustments);

  // Global keyboard shortcuts: Ctrl/Cmd+Z (Undo), Ctrl+Y or Ctrl/Cmd+Shift+Z (Redo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isSplitModalOpen || isMutatingPages || isApplyingHistory) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        const isRangeInput = tag === 'INPUT' && (target as HTMLInputElement).type === 'range';
        if (
          !isRangeInput &&
          (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable)
        ) {
          return;
        }
      }

      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (canUndo) {
          e.preventDefault();
          void undo();
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (canRedo) {
          e.preventDefault();
          void redo();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSplitModalOpen, isMutatingPages, isApplyingHistory, canUndo, canRedo, undo, redo]);

  const handleExportPDF = (quality: ExportQuality, compressionMode: CompressionMode) => {
    triggerExport(
      doc,
      dimensions,
      pageConfigs,
      globalConfig,
      quality,
      info.name,
      compressionMode,
      loadedPDF.arrayBuffer
    );
  };

  const handleSaveToGoogleDrive = (
    quality: ExportQuality,
    compressionMode: CompressionMode,
    overwriteExisting: boolean,
    explicitClientId?: string
  ) => {
    void triggerSaveToGoogleDrive({
      doc,
      dimensions,
      pageConfigs,
      defaultConfig: globalConfig,
      quality,
      fileName: info.name,
      compressionMode,
      arrayBuffer: loadedPDF.arrayBuffer,
      driveSource,
      targetFolderId: targetDriveFolderId,
      overwriteExisting,
      explicitClientId,
    });
  };

  const handleCompressWithILovePdf = (
    quality: ExportQuality,
    level: ILovePdfCompressionLevel,
    apiKey?: string
  ) => {
    triggerILovePdfCompress(
      doc,
      dimensions,
      pageConfigs,
      globalConfig,
      quality,
      info.name,
      level,
      apiKey,
      loadedPDF.arrayBuffer
    );
  };

  const handleExportImage = (format: 'png' | 'jpg', quality: ExportQuality) => {
    exportSingleImage(
      doc,
      currentPage,
      getPageConfig(currentPage),
      format,
      quality,
      info.name
    );
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-4rem)] overflow-hidden bg-slate-100">
      {/* Workspace Sub-header */}
      <div className="bg-white border-b border-slate-200/80 px-3 sm:px-4 py-2 flex items-center justify-between text-xs">
        <div className="flex items-center space-x-2 sm:space-x-3">
          <button
            type="button"
            onClick={() => setIsThumbnailsOpen((prev) => !prev)}
            className="hidden md:inline-flex items-center text-slate-600 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-100 cursor-pointer"
            title="Toggle Page Thumbnails Panel"
          >
            {isThumbnailsOpen ? (
              <PanelLeftClose className="w-4 h-4 mr-1.5" />
            ) : (
              <PanelLeftOpen className="w-4 h-4 mr-1.5" />
            )}
            <span className="font-medium">Thumbnails</span>
          </button>

          <div className="flex items-center space-x-1.5 sm:space-x-2">
            <span className="font-semibold text-slate-800 truncate max-w-[150px] sm:max-w-xs">
              {info.name}
            </span>
            <span className="text-slate-400">•</span>
            <span className="text-slate-500 font-medium">{totalPages} {totalPages === 1 ? 'Page' : 'Pages'}</span>
          </div>
        </div>

        {/* Right sub-header actions: Undo/Redo, Split PDF & custom badge */}
        <div className="flex items-center space-x-1.5 sm:space-x-2">
          {/* Unified Undo / Redo Pill */}
          <div className="inline-flex items-center rounded-lg border border-slate-200/90 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => void undo()}
              disabled={!canUndo || isMutatingPages || isApplyingHistory}
              className="inline-flex items-center space-x-1 px-2 py-1 rounded-md text-xs font-semibold text-slate-700 hover:bg-white hover:text-indigo-700 disabled:opacity-35 disabled:hover:bg-transparent disabled:pointer-events-none transition-colors cursor-pointer"
              title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Undo</span>
            </button>
            <div className="w-px h-3.5 bg-slate-200 mx-0.5" />
            <button
              type="button"
              onClick={() => void redo()}
              disabled={!canRedo || isMutatingPages || isApplyingHistory}
              className="inline-flex items-center space-x-1 px-2 py-1 rounded-md text-xs font-semibold text-slate-700 hover:bg-white hover:text-indigo-700 disabled:opacity-35 disabled:hover:bg-transparent disabled:pointer-events-none transition-colors cursor-pointer"
              title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo (Ctrl+Y)'}
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Redo</span>
            </button>
          </div>

          {/* Prominent Split PDF Trigger */}
          <button
            type="button"
            onClick={() => setIsSplitModalOpen(true)}
            className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 transition-all shadow-2xs active:scale-[0.98] cursor-pointer"
            title="Split or Extract PDF Pages"
          >
            <Scissors className="w-3.5 h-3.5 text-indigo-600" />
            <span>Split PDF</span>
          </button>

          {pageConfigs.size > 0 ? (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium text-[11px]">
              {pageConfigs.size} {pageConfigs.size === 1 ? 'page' : 'pages'} custom
            </span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-slate-50 text-slate-600 border border-slate-200 font-medium text-[11px] hidden sm:inline-block">
              Filter applies to all pages
            </span>
          )}
        </div>
      </div>

      {/* ======================================================== */}
      {/* DESKTOP LAYOUT (>= md): 3-Column Studio                  */}
      {/* ======================================================== */}
      <div className="hidden md:flex flex-1 overflow-hidden relative">
        {/* LEFT PANEL: Page Thumbnails */}
        <div
          className={`transition-all duration-200 flex-shrink-0 ${
            isThumbnailsOpen ? 'w-56 lg:w-64' : 'w-0 overflow-hidden'
          }`}
        >
          <PageThumbnails
            doc={doc}
            currentPage={currentPage}
            totalPages={totalPages}
            onSelectPage={setCurrentPage}
            getPageConfig={getPageConfig}
            isPageCustomized={isPageCustomized}
            onApplyToAll={handleApplyCurrentToAll}
            onResetAll={handleResetAllPages}
            onResetCurrent={handleResetCurrentPage}
            isMutatingPages={isMutatingPages || isApplyingHistory}
            canUndo={canUndo}
            canRedo={canRedo}
            undoLabel={undoLabel}
            redoLabel={redoLabel}
            onAddBlankPage={handleAddBlankPage}
            onInsertFiles={handleInsertFiles}
            onDeletePage={handleDeletePage}
            onDuplicatePage={handleDuplicatePage}
            onMovePage={handleMovePage}
            onRotatePage={handleRotatePage}
            onUndo={() => void undo()}
            onRedo={() => void redo()}
          />
        </div>

        {/* CENTER PANEL: Large PDF Canvas Preview */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <PDFViewer
            renderer={renderer}
            currentPage={currentPage}
            totalPages={totalPages}
            filterConfig={activeConfig}
            onPageChange={setCurrentPage}
            onResetPage={handleResetCurrentPage}
            onQuickEnhance={handleQuickEnhance}
            isEnhanceActive={activeTab === 'enhance'}
            hasEnhanceResult={isCurrentPageEnhanced}
            onOpenOCR={() => {
              setActiveTab('ocr');
              setIsMobileSheetCollapsed(false);
            }}
            isOCRActive={activeTab === 'ocr'}
            hasOCRResult={ocrResults.has(currentPage)}
            isMutatingPages={isMutatingPages || isApplyingHistory}
            canUndo={canUndo}
            canRedo={canRedo}
            undoLabel={undoLabel}
            redoLabel={redoLabel}
            onAddBlankPage={() => handleAddBlankPage(currentPage)}
            onRotateCurrentPage={() => handleRotatePage(currentPage)}
            onDeleteCurrentPage={() => handleDeletePage(currentPage)}
            onCropPages={(crop, target) => handleCropPages(crop, target, currentPage)}
            onStraightenPages={(angle, target) => handleStraightenPages(angle, target, currentPage)}
            onPerspectiveAlignPage={(quad) => handlePerspectiveAlignPage(quad, currentPage)}
            onUndo={() => void undo()}
            onRedo={() => void redo()}
          />
        </div>

        {/* RIGHT PANEL: Controls, Filters & Export */}
        <div className="w-80 lg:w-96 flex-shrink-0 bg-white border-l border-slate-200/80 flex flex-col h-full z-20">
          {/* Desktop Right Panel Tabs */}
          <div className="grid grid-cols-5 border-b border-slate-200/80 p-1.5 gap-1 bg-slate-50/70">
            <button
              type="button"
              onClick={() => setActiveTab('filters')}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                activeTab === 'filters'
                  ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 mb-0.5 text-indigo-600 flex-shrink-0" />
              <span className="truncate">Presets</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('enhance')}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer relative ${
                activeTab === 'enhance'
                  ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5 mb-0.5 text-sky-600 flex-shrink-0" />
              <span className="truncate">Enhance</span>
              {isCurrentPageEnhanced && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 absolute top-1 right-1" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('adjust')}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                activeTab === 'adjust'
                  ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 mb-0.5 text-blue-600 flex-shrink-0" />
              <span className="truncate">Adjust</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ocr')}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer relative ${
                activeTab === 'ocr'
                  ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Brain className="w-3.5 h-3.5 mb-0.5 text-purple-600 flex-shrink-0" />
              <span className="truncate">OCR</span>
              {ocrResults.has(currentPage) && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 absolute top-1 right-1" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('export')}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                activeTab === 'export'
                  ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Download className="w-3.5 h-3.5 mb-0.5 text-emerald-600 flex-shrink-0" />
              <span className="truncate">Export</span>
            </button>
          </div>

          {/* Desktop Panel Tab Content */}
          <div className="flex-1 overflow-y-auto p-4">
            {activeTab === 'filters' && (
              <FilterPanel
                selectedPresetId={activeConfig.presetId}
                onSelectPreset={handleApplyPreset}
                onOpenAdjust={() => setActiveTab('adjust')}
              />
            )}

            {activeTab === 'enhance' && (
              <EnhancePanel
                currentPage={currentPage}
                totalPages={totalPages}
                targetMode={targetMode}
                adjustments={activeConfig.adjustments}
                onTargetModeChange={setTargetMode}
                onApplyProfile={handleApplyEnhanceProfile}
                onChangeAdjustment={handleUpdateAdjustment}
                onApplyEnhanceToAll={handleApplyCurrentToAll}
                onResetEnhance={handleResetEnhance}
              />
            )}

            {activeTab === 'adjust' && (
              <AdjustmentSliders
                adjustments={activeConfig.adjustments}
                activePresetId={activeConfig.presetId}
                onChange={handleUpdateAdjustment}
                onReset={handleResetCurrentPage}
              />
            )}

            {activeTab === 'ocr' && (
              <OCRPanel
                currentPage={currentPage}
                totalPages={totalPages}
                currentResult={ocrResults.get(currentPage)}
                allResults={ocrResults}
                jobStatus={ocrJobStatus}
                selectedLang={ocrSelectedLang}
                selectedEngine={ocrSelectedEngine}
                enhanceImage={ocrEnhanceImage}
                ttsState={ocrTtsState}
                activeSpokenWord={ocrActiveSpokenWord}
                activeFilterConfig={activeConfig}
                onSelectLang={setOcrSelectedLang}
                onSelectEngine={setOcrSelectedEngine}
                onToggleEnhanceImage={setOcrEnhanceImage}
                onRecognizeCurrentPage={() => recognizeOcrPage(currentPage, activeConfig)}
                onRecognizeAllPages={() => recognizeOcrAllPages(totalPages, getPageConfig)}
                onCancelJob={cancelOcrJob}
                onPlayTTS={playOcrTTS}
                onPauseTTS={pauseOcrTTS}
                onResumeTTS={resumeOcrTTS}
                onStopTTS={stopOcrTTS}
                onSetTTSRate={setOcrTTSRate}
                onCopyCurrentPage={() => copyOcrCurrentPageText(currentPage)}
                onCopyAllPages={copyOcrAllPagesText}
                onDownloadCurrentTxt={() => downloadOcrCurrentPageTxt(currentPage)}
                onDownloadAllTxt={downloadOcrAllTxt}
                onDownloadAllJSON={downloadOcrAllJSON}
                onDownloadAllMarkdown={downloadOcrAllMarkdown}
                onDownloadPDFReport={downloadOcrPDFReport}
              />
            )}

            {activeTab === 'export' && (
              <ExportPanel
                currentPage={currentPage}
                totalPages={totalPages}
                targetMode={targetMode}
                onTargetModeChange={setTargetMode}
                onExportPDF={handleExportPDF}
                onSaveToGoogleDrive={handleSaveToGoogleDrive}
                onCompressWithILovePdf={handleCompressWithILovePdf}
                onExportImage={handleExportImage}
                onOpenSplit={() => setIsSplitModalOpen(true)}
                isExporting={progress.isExporting}
                compressionStats={compressionStats}
                driveSource={driveSource}
                savedDriveFile={savedDriveFile}
              />
            )}
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* MOBILE SPLIT STUDIO LAYOUT (< md) - ZERO LAG, LIVE VIEW  */}
      {/* Top: Live Preview | Bottom: Touch-Optimized Tools Sheet  */}
      {/* ======================================================== */}
      <div className="flex md:hidden flex-col flex-1 overflow-hidden relative">
        {/* TOP: Live PDF Preview */}
        <div
          className={`transition-all duration-200 min-w-0 ${
            isMobileSheetCollapsed ? 'h-[calc(100%-3rem)]' : 'h-[44%]'
          }`}
        >
          <PDFViewer
            renderer={renderer}
            currentPage={currentPage}
            totalPages={totalPages}
            filterConfig={activeConfig}
            onPageChange={setCurrentPage}
            onResetPage={handleResetCurrentPage}
            onQuickEnhance={handleQuickEnhance}
            isEnhanceActive={activeTab === 'enhance'}
            hasEnhanceResult={isCurrentPageEnhanced}
            onOpenOCR={() => {
              setActiveTab('ocr');
              setIsMobileSheetCollapsed(false);
            }}
            isOCRActive={activeTab === 'ocr'}
            hasOCRResult={ocrResults.has(currentPage)}
            isMutatingPages={isMutatingPages || isApplyingHistory}
            canUndo={canUndo}
            canRedo={canRedo}
            undoLabel={undoLabel}
            redoLabel={redoLabel}
            onAddBlankPage={() => handleAddBlankPage(currentPage)}
            onRotateCurrentPage={() => handleRotatePage(currentPage)}
            onDeleteCurrentPage={() => handleDeletePage(currentPage)}
            onCropPages={(crop, target) => handleCropPages(crop, target, currentPage)}
            onStraightenPages={(angle, target) => handleStraightenPages(angle, target, currentPage)}
            onPerspectiveAlignPage={(quad) => handlePerspectiveAlignPage(quad, currentPage)}
            onUndo={() => void undo()}
            onRedo={() => void redo()}
          />
        </div>

        {/* BOTTOM: Mobile Tool Drawer with Tabs */}
        <div
          className={`bg-white border-t border-slate-200/90 shadow-lg flex flex-col transition-all duration-200 z-30 ${
            isMobileSheetCollapsed ? 'h-12' : 'h-[56%]'
          }`}
        >
          {/* Mobile Sheet Header / Tab Bar */}
          <div className="flex items-center justify-between border-b border-slate-200/80 bg-slate-50/90 px-2 py-1.5">
            <div className="flex items-center space-x-1 overflow-x-auto scrollbar-none flex-1">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('filters');
                  setIsMobileSheetCollapsed(false);
                }}
                className={`flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'filters' && !isMobileSheetCollapsed
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 mr-1" />
                Filters
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('enhance');
                  setIsMobileSheetCollapsed(false);
                }}
                className={`flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors relative ${
                  activeTab === 'enhance' && !isMobileSheetCollapsed
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5 mr-1" />
                Enhance
                {isCurrentPageEnhanced && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 ml-1" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('adjust');
                  setIsMobileSheetCollapsed(false);
                }}
                className={`flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'adjust' && !isMobileSheetCollapsed
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Sliders className="w-3.5 h-3.5 mr-1" />
                Adjust
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('ocr');
                  setIsMobileSheetCollapsed(false);
                }}
                className={`flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors relative ${
                  activeTab === 'ocr' && !isMobileSheetCollapsed
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Brain className="w-3.5 h-3.5 mr-1 text-purple-400" />
                OCR & Read
                {ocrResults.has(currentPage) && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 ml-1" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('pages');
                  setIsMobileSheetCollapsed(false);
                }}
                className={`flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'pages' && !isMobileSheetCollapsed
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Layers className="w-3.5 h-3.5 mr-1" />
                Pages ({totalPages})
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveTab('export');
                  setIsMobileSheetCollapsed(false);
                }}
                className={`flex items-center px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                  activeTab === 'export' && !isMobileSheetCollapsed
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-200'
                }`}
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                Export
              </button>

              <button
                type="button"
                onClick={() => setIsSplitModalOpen(true)}
                className="flex items-center px-2.5 py-1.5 rounded-lg text-xs font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 whitespace-nowrap transition-colors"
              >
                <Scissors className="w-3.5 h-3.5 mr-1 text-indigo-600" />
                Split
              </button>
            </div>

            {/* Collapse / Expand Tool Sheet Toggle */}
            <button
              type="button"
              onClick={() => setIsMobileSheetCollapsed((prev) => !prev)}
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200 ml-1 transition-colors"
              title={isMobileSheetCollapsed ? 'Open tools' : 'Minimize tools'}
            >
              {isMobileSheetCollapsed ? (
                <ChevronUp className="w-4 h-4 text-indigo-600" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-500" />
              )}
            </button>
          </div>

          {/* Mobile Sheet Content Area */}
          {!isMobileSheetCollapsed && (
            <div className="flex-1 overflow-y-auto p-3">
              {activeTab === 'filters' && (
                <FilterPanel
                  selectedPresetId={activeConfig.presetId}
                  onSelectPreset={handleApplyPreset}
                  onOpenAdjust={() => setActiveTab('adjust')}
                />
              )}

              {activeTab === 'enhance' && (
                <EnhancePanel
                  currentPage={currentPage}
                  totalPages={totalPages}
                  targetMode={targetMode}
                  adjustments={activeConfig.adjustments}
                  onTargetModeChange={setTargetMode}
                  onApplyProfile={handleApplyEnhanceProfile}
                  onChangeAdjustment={handleUpdateAdjustment}
                  onApplyEnhanceToAll={handleApplyCurrentToAll}
                  onResetEnhance={handleResetEnhance}
                />
              )}

              {activeTab === 'adjust' && (
                <AdjustmentSliders
                  adjustments={activeConfig.adjustments}
                  activePresetId={activeConfig.presetId}
                  onChange={handleUpdateAdjustment}
                  onReset={handleResetCurrentPage}
                />
              )}

              {activeTab === 'ocr' && (
                <OCRPanel
                  currentPage={currentPage}
                  totalPages={totalPages}
                  currentResult={ocrResults.get(currentPage)}
                  allResults={ocrResults}
                  jobStatus={ocrJobStatus}
                  selectedLang={ocrSelectedLang}
                  selectedEngine={ocrSelectedEngine}
                  enhanceImage={ocrEnhanceImage}
                  ttsState={ocrTtsState}
                  activeSpokenWord={ocrActiveSpokenWord}
                  activeFilterConfig={activeConfig}
                  onSelectLang={setOcrSelectedLang}
                  onSelectEngine={setOcrSelectedEngine}
                  onToggleEnhanceImage={setOcrEnhanceImage}
                  onRecognizeCurrentPage={() => recognizeOcrPage(currentPage, activeConfig)}
                  onRecognizeAllPages={() => recognizeOcrAllPages(totalPages, getPageConfig)}
                  onCancelJob={cancelOcrJob}
                  onPlayTTS={playOcrTTS}
                  onPauseTTS={pauseOcrTTS}
                  onResumeTTS={resumeOcrTTS}
                  onStopTTS={stopOcrTTS}
                  onSetTTSRate={setOcrTTSRate}
                  onCopyCurrentPage={() => copyOcrCurrentPageText(currentPage)}
                  onCopyAllPages={copyOcrAllPagesText}
                  onDownloadCurrentTxt={() => downloadOcrCurrentPageTxt(currentPage)}
                  onDownloadAllTxt={downloadOcrAllTxt}
                  onDownloadAllJSON={downloadOcrAllJSON}
                  onDownloadAllMarkdown={downloadOcrAllMarkdown}
                  onDownloadPDFReport={downloadOcrPDFReport}
                />
              )}

              {activeTab === 'pages' && (
                <div className="h-full">
                  <PageThumbnails
                    doc={doc}
                    currentPage={currentPage}
                    totalPages={totalPages}
                    onSelectPage={setCurrentPage}
                    getPageConfig={getPageConfig}
                    isPageCustomized={isPageCustomized}
                    onApplyToAll={handleApplyCurrentToAll}
                    onResetAll={handleResetAllPages}
                    onResetCurrent={handleResetCurrentPage}
                    isMutatingPages={isMutatingPages || isApplyingHistory}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    undoLabel={undoLabel}
                    redoLabel={redoLabel}
                    onAddBlankPage={handleAddBlankPage}
                    onInsertFiles={handleInsertFiles}
                    onDeletePage={handleDeletePage}
                    onDuplicatePage={handleDuplicatePage}
                    onMovePage={handleMovePage}
                    onRotatePage={handleRotatePage}
                    onUndo={() => void undo()}
                    onRedo={() => void redo()}
                  />
                </div>
              )}

              {activeTab === 'export' && (
                <ExportPanel
                  currentPage={currentPage}
                  totalPages={totalPages}
                  targetMode={targetMode}
                  onTargetModeChange={setTargetMode}
                  onExportPDF={handleExportPDF}
                  onSaveToGoogleDrive={handleSaveToGoogleDrive}
                  onCompressWithILovePdf={handleCompressWithILovePdf}
                  onExportImage={handleExportImage}
                  onOpenSplit={() => setIsSplitModalOpen(true)}
                  isExporting={progress.isExporting}
                  compressionStats={compressionStats}
                  driveSource={driveSource}
                  savedDriveFile={savedDriveFile}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Split & Extract Modal */}
      <SplitModal
        isOpen={isSplitModalOpen}
        onClose={() => setIsSplitModalOpen(false)}
        doc={doc}
        dimensions={dimensions}
        pageConfigs={pageConfigs}
        defaultConfig={globalConfig}
        arrayBuffer={loadedPDF.arrayBuffer}
        fileName={info.name}
      />

      {/* Export Progress Modal */}
      <ProgressIndicator progress={progress} onCancel={cancelExport} />

      {/* Error alert toast */}
      {exportError && (
        <div className="fixed bottom-16 right-4 z-50 p-4 rounded-xl bg-rose-600 text-white text-xs shadow-xl animate-in fade-in">
          <p className="font-bold">Export Error</p>
          <p>{exportError}</p>
        </div>
      )}

      {pageEditError && (
        <div className="fixed bottom-16 left-4 z-50 p-4 rounded-xl bg-rose-600 text-white text-xs shadow-xl flex items-start gap-3 max-w-sm animate-in fade-in">
          <div className="flex-1">
            <p className="font-bold">Page Edit Error</p>
            <p>{pageEditError}</p>
          </div>
          <button
            type="button"
            onClick={clearPageEditError}
            className="text-white/80 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
