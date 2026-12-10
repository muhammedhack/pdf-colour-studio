import React, { useState, useEffect } from 'react';
import type {
  ExportQuality,
  CompressionMode,
  ILovePdfCompressionLevel,
} from '../types/pdf';
import type { FilterTargetMode } from '../hooks/usePDFFilters';
import type { CompressionStats, SavedDriveFileInfo } from '../hooks/usePDFExport';
import { checkILovePdfServerStatus, formatBytes } from '../lib/pdf/iLovePdfClient';
import {
  getConfiguredGoogleClientId,
  getEnvGoogleClientId,
  getUserGoogleClientId,
  setUserGoogleClientId,
  type GoogleDriveSourceInfo,
} from '../lib/pdf/googleDriveApi';
import {
  FileDown,
  Image,
  ShieldCheck,
  Scissors,
  Flame,
  Cloud,
  CloudUpload,
  ExternalLink,
  KeyRound,
  CheckCircle2,
} from 'lucide-react';

interface ExportPanelProps {
  currentPage: number;
  totalPages: number;
  targetMode: FilterTargetMode;
  onTargetModeChange: (mode: FilterTargetMode) => void;
  onExportPDF: (quality: ExportQuality, compressionMode: CompressionMode) => void;
  onSaveToGoogleDrive?: (
    quality: ExportQuality,
    compressionMode: CompressionMode,
    overwriteExisting: boolean,
    explicitClientId?: string
  ) => void;
  onCompressWithILovePdf?: (
    quality: ExportQuality,
    level: ILovePdfCompressionLevel,
    apiKey?: string
  ) => void;
  onExportImage: (format: 'png' | 'jpg', quality: ExportQuality) => void;
  onOpenSplit?: () => void;
  isExporting: boolean;
  compressionStats?: CompressionStats | null;
  driveSource?: GoogleDriveSourceInfo;
  savedDriveFile?: SavedDriveFileInfo | null;
}

const ILOVEPDF_KEY_STORAGE = 'pdf_studio_ilovepdf_public_key';

export const ExportPanel: React.FC<ExportPanelProps> = ({
  currentPage,
  totalPages,
  targetMode,
  onTargetModeChange,
  onExportPDF,
  onSaveToGoogleDrive,
  onCompressWithILovePdf,
  onExportImage,
  onOpenSplit,
  isExporting,
  compressionStats,
  driveSource,
  savedDriveFile,
}) => {
  const [selectedQuality, setSelectedQuality] = useState<ExportQuality>('high');
  const [compressionMode, setCompressionMode] = useState<CompressionMode>('smart');
  const [iLoveLevel, setILoveLevel] = useState<ILovePdfCompressionLevel>('recommended');
  const [hasServerKey, setHasServerKey] = useState<boolean>(false);
  const [overwriteDriveFile, setOverwriteDriveFile] = useState<boolean>(false);
  const [showDriveClientSetup, setShowDriveClientSetup] = useState<boolean>(false);
  const [googleClientId, setGoogleClientId] = useState<string>(() => getUserGoogleClientId());
  const [userApiKey, setUserApiKey] = useState<string>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem(ILOVEPDF_KEY_STORAGE) || '' : '';
    } catch {
      return '';
    }
  });
  const [showKeyInput, setShowKeyInput] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    void checkILovePdfServerStatus().then((configured) => {
      if (!cancelled) {
        setHasServerKey(configured);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleApiKeyChange = (val: string) => {
    setUserApiKey(val);
    try {
      if (val.trim()) {
        window.localStorage.setItem(ILOVEPDF_KEY_STORAGE, val.trim());
      } else {
        window.localStorage.removeItem(ILOVEPDF_KEY_STORAGE);
      }
    } catch {
      // ignore storage failure
    }
  };

  const canRunILovePdf = hasServerKey || userApiKey.trim().length > 0;
  const hasEnvGoogleClient = Boolean(getEnvGoogleClientId());
  const effectiveGoogleClientId = (getConfiguredGoogleClientId() || googleClientId).trim();

  const handleGoogleClientIdChange = (val: string) => {
    setGoogleClientId(val);
    setUserGoogleClientId(val);
  };

  const qualityOptions: { id: ExportQuality; label: string; desc: string; dpi: string }[] = [
    { id: 'high', label: 'High Resolution', desc: 'Optimal crispness for text & graphics', dpi: '220 DPI' },
    { id: 'print', label: 'Ultra Print Sharpness', desc: 'Maximum archival resolution', dpi: '300 DPI' },
    { id: 'standard', label: 'Standard', desc: 'Fast rendering for basic documents', dpi: '150 DPI' },
  ];

  const savedPercent =
    compressionStats && compressionStats.originalBytes > 0
      ? Math.round(
          ((compressionStats.originalBytes - compressionStats.compressedBytes) /
            compressionStats.originalBytes) *
            100
        )
      : null;

  return (
    <div className="space-y-5">
      {/* Scope Selector: Current vs All Pages */}
      <div className="space-y-2">
        <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block">
          Filter Application Scope
        </label>
        <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => onTargetModeChange('current')}
            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              targetMode === 'current'
                ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Current Page (Page {currentPage})
          </button>

          <button
            type="button"
            onClick={() => onTargetModeChange('all')}
            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              targetMode === 'all'
                ? 'bg-white text-indigo-950 shadow-xs ring-1 ring-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All Pages ({totalPages} Pages)
          </button>
        </div>
      </div>

      {/* File Size & Compression Mode Selector */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block">
            File Size & Compression
          </label>
          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
            Local & Fast
          </span>
        </div>

        <div className="space-y-2">
          {/* Option 1: Smart Lossless Compression */}
          <label
            onClick={() => setCompressionMode('smart')}
            className={`flex items-start justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
              compressionMode === 'smart'
                ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-start space-x-2.5">
              <input
                type="radio"
                name="compressionMode"
                checked={compressionMode === 'smart'}
                onChange={() => setCompressionMode('smart')}
                className="accent-indigo-600 w-3.5 h-3.5 mt-0.5"
              />
              <div>
                <div className="flex items-center space-x-1.5">
                  <p className="font-bold text-slate-900">⚡ Smart Lossless Compression</p>
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-indigo-100 text-indigo-800">
                    Recommended
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-tight">
                  Zero visual quality loss. Compresses file size by up to 75% while keeping text crystal-clear.
                </p>
              </div>
            </div>
          </label>

          {/* Option 2: 100% Lossless */}
          <label
            onClick={() => setCompressionMode('lossless')}
            className={`flex items-start justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
              compressionMode === 'lossless'
                ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-start space-x-2.5">
              <input
                type="radio"
                name="compressionMode"
                checked={compressionMode === 'lossless'}
                onChange={() => setCompressionMode('lossless')}
                className="accent-indigo-600 w-3.5 h-3.5 mt-0.5"
              />
              <div>
                <p className="font-bold text-slate-900">🎯 100% Lossless (Zero Artifacts)</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                  Pixel-perfect lossless Flate encoding. Maximum archival quality with zero compromise.
                </p>
              </div>
            </div>
          </label>

          {/* Option 3: Compact */}
          <label
            onClick={() => setCompressionMode('compact')}
            className={`flex items-start justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
              compressionMode === 'compact'
                ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-start space-x-2.5">
              <input
                type="radio"
                name="compressionMode"
                checked={compressionMode === 'compact'}
                onChange={() => setCompressionMode('compact')}
                className="accent-indigo-600 w-3.5 h-3.5 mt-0.5"
              />
              <div>
                <p className="font-bold text-slate-900">📦 Compact (Recommended Share)</p>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                  Balanced compression for emailing, WhatsApp, and fast web uploads.
                </p>
              </div>
            </div>
          </label>

          {/* Option 4: Built-in Extreme Compression */}
          <label
            onClick={() => setCompressionMode('extreme')}
            className={`flex items-start justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
              compressionMode === 'extreme'
                ? 'border-rose-600 bg-rose-50/60 ring-1 ring-rose-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-start space-x-2.5">
              <input
                type="radio"
                name="compressionMode"
                checked={compressionMode === 'extreme'}
                onChange={() => setCompressionMode('extreme')}
                className="accent-rose-600 w-3.5 h-3.5 mt-0.5"
              />
              <div>
                <div className="flex items-center space-x-1.5">
                  <p className="font-bold text-slate-900 flex items-center">
                    <Flame className="w-3.5 h-3.5 mr-1 text-rose-500" />
                    Extreme Compression
                  </p>
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-rose-100 text-rose-800">
                    No Key
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                  Smallest KB/MB output locally in-browser (up to 85–90% reduction). Unlimited & free.
                </p>
              </div>
            </div>
          </label>

          {/* Option 5: No Compression (Current Changes) */}
          <label
            onClick={() => setCompressionMode('original')}
            className={`flex items-start justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
              compressionMode === 'original'
                ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-500/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="flex items-start space-x-2.5">
              <input
                type="radio"
                name="compressionMode"
                checked={compressionMode === 'original'}
                onChange={() => setCompressionMode('original')}
                className="accent-indigo-600 w-3.5 h-3.5 mt-0.5"
              />
              <div>
                <div className="flex items-center space-x-1.5">
                  <p className="font-bold text-slate-900">✨ No Compression (Current Changes)</p>
                  <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800">
                    No Shrink
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                  Saves with your current edits without extra compression. Unedited pages stay in original vector quality.
                </p>
              </div>
            </div>
          </label>
        </div>
      </div>

      {/* Resolution & Quality */}
      <div className="space-y-2">
        <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider block">
          Export DPI Resolution
        </label>
        <div className="space-y-2">
          {qualityOptions.map((opt) => (
            <label
              key={opt.id}
              onClick={() => setSelectedQuality(opt.id)}
              className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
                selectedQuality === opt.id
                  ? 'border-indigo-600 bg-indigo-50/50 ring-1 ring-indigo-500/20'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center space-x-2.5">
                <input
                  type="radio"
                  name="exportQuality"
                  checked={selectedQuality === opt.id}
                  onChange={() => setSelectedQuality(opt.id)}
                  className="accent-indigo-600 w-3.5 h-3.5"
                />
                <div>
                  <p className="font-semibold text-slate-800">{opt.label}</p>
                  <p className="text-[11px] text-slate-500">{opt.desc}</p>
                </div>
              </div>
              <span className="font-mono text-[11px] font-bold text-indigo-700 bg-white px-2 py-0.5 rounded border border-indigo-100">
                {opt.dpi}
              </span>
            </label>
          ))}
        </div>
      </div>

      {/* Official iLovePDF Cloud Compression Card */}
      {onCompressWithILovePdf && (
        <div className="p-3.5 bg-gradient-to-br from-rose-50/80 via-white to-orange-50/50 border border-rose-200/80 rounded-2xl space-y-2.5 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5">
              <Cloud className="w-4 h-4 text-rose-600" />
              <span className="font-bold text-xs text-slate-900">iLovePDF API Compression</span>
            </div>
            {hasServerKey ? (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                <CheckCircle2 className="w-3 h-3 mr-1" />
                API Ready
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setShowKeyInput((prev) => !prev)}
                className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white text-rose-700 border border-rose-200 hover:bg-rose-50 cursor-pointer"
              >
                <KeyRound className="w-3 h-3 mr-1" />
                {userApiKey.trim() ? 'Key Saved' : 'Set Free Key'}
              </button>
            )}
          </div>

          {/* Level Selector */}
          <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg">
            {(['extreme', 'recommended', 'low'] as ILovePdfCompressionLevel[]).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setILoveLevel(lvl)}
                className={`py-1 px-2 rounded-md text-[11px] font-semibold capitalize transition-all cursor-pointer ${
                  iLoveLevel === lvl
                    ? 'bg-white text-rose-700 shadow-2xs ring-1 ring-rose-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl === 'low' ? 'Less' : lvl}
              </button>
            ))}
          </div>

          {/* Optional API Key Input (when no server env key) */}
          {!hasServerKey && showKeyInput && (
            <div className="space-y-1.5 bg-white p-2.5 rounded-xl border border-rose-100">
              <label className="text-[11px] font-semibold text-slate-700 block">
                iLoveAPI Public Key (2,500 free credits/mo)
              </label>
              <input
                type="text"
                value={userApiKey}
                onChange={(e) => handleApiKeyChange(e.target.value)}
                placeholder="project_public_..."
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-rose-500"
              />
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>
                  Get free key at{' '}
                  <a
                    href="https://iloveapi.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-rose-600 underline font-semibold"
                  >
                    iloveapi.com
                  </a>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCompressionMode('extreme');
                    onExportPDF(selectedQuality, 'extreme');
                  }}
                  disabled={isExporting}
                  className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                >
                  Use Local Extreme instead
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={() => {
                if (!canRunILovePdf) {
                  setShowKeyInput(true);
                  return;
                }
                onCompressWithILovePdf(selectedQuality, iLoveLevel, userApiKey.trim() || undefined);
              }}
              className="flex-1 inline-flex items-center justify-center py-2 px-3 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-[0.98] disabled:opacity-50 transition-all shadow-xs cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5 mr-1.5" />
              {canRunILovePdf
                ? `Compress via iLovePDF (${iLoveLevel})`
                : 'Add Key or Click to Setup'}
            </button>

            <a
              href="https://www.ilovepdf.com/compress_pdf"
              target="_blank"
              rel="noreferrer"
              title="Open iLovePDF Compress Web Page"
              className="p-2 rounded-xl bg-white hover:bg-slate-50 text-slate-600 hover:text-rose-600 border border-slate-200 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {/* Split PDF Option Card */}
      {onOpenSplit && (
        <div className="p-3 bg-gradient-to-r from-indigo-50/80 via-blue-50/60 to-slate-50 border border-indigo-200/80 rounded-2xl flex items-center justify-between gap-2 shadow-2xs">
          <div>
            <p className="font-bold text-xs text-indigo-950 flex items-center">
              <Scissors className="w-3.5 h-3.5 mr-1.5 text-indigo-600" />
              Split or Extract Pages
            </p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Extract specific page ranges or split into separate PDFs.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSplit}
            className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 active:scale-95 shadow-xs transition-all cursor-pointer whitespace-nowrap"
          >
            Split Tool
          </button>
        </div>
      )}

      {/* Last Export Size Savings Summary */}
      {compressionStats && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-1">
          <div className="flex items-center justify-between font-bold">
            <span>{compressionStats.engineLabel} Complete</span>
            {savedPercent !== null && savedPercent > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px]">
                {savedPercent}% smaller
              </span>
            )}
          </div>
          <p className="text-[11px] text-emerald-800 font-mono">
            {formatBytes(compressionStats.originalBytes)} → {formatBytes(compressionStats.compressedBytes)}
          </p>
        </div>
      )}

      {/* Transparency / Limitation Disclosure Note */}
      <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-xl text-xs text-indigo-900 space-y-1">
        <div className="flex items-center font-bold text-indigo-950">
          <ShieldCheck className="w-3.5 h-3.5 mr-1.5 flex-shrink-0 text-indigo-600" />
          Zero Quality Drop Guarantee
        </div>
        <p className="text-[11px] leading-relaxed text-indigo-800/90">
          Smart compression preserves crisp font edges, vector geometry, and deep contrast while cutting unnecessary file bloat.
        </p>
      </div>

      {/* Main Download Button */}
      <div className="space-y-2 pt-1">
        <button
          type="button"
          onClick={() => onExportPDF(selectedQuality, compressionMode)}
          disabled={isExporting}
          className="w-full inline-flex items-center justify-center py-3.5 px-4 rounded-xl text-sm font-bold text-white bg-slate-900 hover:bg-slate-800 active:scale-[0.98] transition-all shadow-md shadow-slate-900/10 cursor-pointer disabled:opacity-50"
        >
          <FileDown className="w-4 h-4 mr-2 text-indigo-300" />
          {compressionMode === 'original'
            ? `Download PDF — Current Changes (${totalPages} ${totalPages === 1 ? 'Page' : 'Pages'})`
            : compressionMode === 'lossless'
            ? `Download 100% Lossless PDF (${totalPages} ${totalPages === 1 ? 'Page' : 'Pages'})`
            : compressionMode === 'extreme'
            ? `Download Extreme Compressed PDF (${totalPages} ${totalPages === 1 ? 'Page' : 'Pages'})`
            : `Download Compressed PDF (${totalPages} ${totalPages === 1 ? 'Page' : 'Pages'})`}
        </button>

        {/* Save Back to Google Drive Card */}
        {onSaveToGoogleDrive && (
          <div className="p-3 bg-gradient-to-br from-blue-50/90 to-indigo-50/70 border border-blue-200/80 rounded-2xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-bold text-xs text-blue-950 flex items-center">
                  <CloudUpload className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
                  Save to Google Drive
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {driveSource
                    ? 'Save edited PDF back to Drive or replace the source file.'
                    : 'Upload your edited PDF directly to Google Drive.'}
                </p>
              </div>
              {!hasEnvGoogleClient && (
                <button
                  type="button"
                  onClick={() => setShowDriveClientSetup((prev) => !prev)}
                  className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white text-blue-700 border border-blue-200 hover:bg-blue-50 cursor-pointer flex-shrink-0"
                >
                  <KeyRound className="w-3 h-3 mr-1" />
                  {effectiveGoogleClientId ? 'Client ID Set' : 'Set Client ID'}
                </button>
              )}
            </div>

            {!hasEnvGoogleClient && showDriveClientSetup && (
              <div className="space-y-1 bg-white p-2.5 rounded-xl border border-blue-100">
                <label className="text-[11px] font-semibold text-slate-700 block">
                  Google OAuth Client ID
                </label>
                <input
                  type="text"
                  value={googleClientId}
                  onChange={(e) => handleGoogleClientIdChange(e.target.value)}
                  placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-500 font-mono"
                />
              </div>
            )}

            {driveSource && (
              <label className="flex items-center space-x-2 text-[11px] text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={overwriteDriveFile}
                  onChange={(e) => setOverwriteDriveFile(e.target.checked)}
                  className="accent-blue-600 rounded"
                />
                <span className="truncate">
                  Update original Drive file (<strong>{driveSource.fileName}</strong>)
                </span>
              </label>
            )}

            <button
              type="button"
              disabled={isExporting}
              onClick={() => {
                if (!effectiveGoogleClientId) {
                  setShowDriveClientSetup(true);
                  return;
                }
                onSaveToGoogleDrive(
                  selectedQuality,
                  compressionMode,
                  overwriteDriveFile,
                  effectiveGoogleClientId
                );
              }}
              className="w-full inline-flex items-center justify-center py-2.5 px-3 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50 transition-all shadow-xs cursor-pointer"
            >
              <CloudUpload className="w-3.5 h-3.5 mr-1.5" />
              {!effectiveGoogleClientId
                ? 'Set Google OAuth Client ID to Save'
                : overwriteDriveFile && driveSource
                ? 'Update Original File in Google Drive'
                : 'Save PDF to Google Drive'}
            </button>

            {savedDriveFile && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 flex items-center justify-between gap-2">
                <span className="truncate font-semibold">
                  {savedDriveFile.updatedExisting ? 'Updated' : 'Saved'}: {savedDriveFile.name}
                </span>
                {savedDriveFile.webViewLink && (
                  <a
                    href={savedDriveFile.webViewLink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center space-x-1 text-emerald-700 hover:text-emerald-950 font-bold underline flex-shrink-0"
                  >
                    <span>Open</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {/* Single Page Image Export */}
        <div className="pt-2 border-t border-slate-200/70">
          <span className="text-[11px] font-semibold text-slate-500 block mb-2">
            Export Current Page (Page {currentPage}) as Image
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onExportImage('png', selectedQuality)}
              disabled={isExporting}
              className="inline-flex items-center justify-center py-2 px-3 rounded-lg text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <Image className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
              Save as PNG (Lossless)
            </button>
            <button
              type="button"
              onClick={() => onExportImage('jpg', selectedQuality)}
              disabled={isExporting}
              className="inline-flex items-center justify-center py-2 px-3 rounded-lg text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 transition-colors cursor-pointer"
            >
              <Image className="w-3.5 h-3.5 mr-1.5 text-emerald-600" />
              Save as JPG
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
