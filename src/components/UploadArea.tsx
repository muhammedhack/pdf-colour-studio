import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Upload,
  AlertCircle,
  Loader2,
  Sparkles,
  Link2,
  ArrowRight,
  CloudDownload,
  ClipboardPaste,
  X,
  CheckCircle2,
  FolderOpen,
  KeyRound,
  LogOut,
  FileText,
  RefreshCw,
} from 'lucide-react';
import {
  getConfiguredGoogleClientId,
  getEnvGoogleClientId,
  getGoogleDriveAccessToken,
  getUserGoogleClientId,
  listGoogleDrivePdfFiles,
  setUserGoogleClientId,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  type GoogleDriveFileItem,
  type GoogleDriveLaunchState,
} from '../lib/pdf/googleDriveApi';

function extractPdfOrDriveUrl(rawText: string, strictPdfOrDriveOnly: boolean): string | null {
  if (!rawText || !rawText.trim()) return null;

  const candidates =
    rawText.match(/(?:https?:\/\/|(?:drive|docs)\.google\.com\/)[^\s<>"']+/gi) || [];

  for (const rawCandidate of candidates) {
    const cleaned = rawCandidate.replace(/[),.;!?]+$/, '');
    const withProtocol = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;

    try {
      const parsed = new URL(withProtocol);
      const host = parsed.hostname.toLowerCase();
      const path = parsed.pathname.toLowerCase();

      const isDriveOrDocs =
        host === 'drive.google.com' ||
        host === 'drive.usercontent.google.com' ||
        host === 'docs.google.com';
      const isPdfPath = path.endsWith('.pdf');

      if (!strictPdfOrDriveOnly || isDriveOrDocs || isPdfPath) {
        return withProtocol;
      }
    } catch {
      // ignore invalid URL matches
    }
  }

  return null;
}

interface UploadAreaProps {
  onFileSelect: (file: File) => void;
  onUrlSelect: (url: string) => void;
  onOpenDriveFileId?: (fileId: string, options?: { accessToken?: string }) => void;
  onAuthorizeDriveOpen?: (fileId: string, explicitClientId?: string) => void;
  pendingDriveLaunch?: GoogleDriveLaunchState | null;
  onDismissPendingDrive?: () => void;
  onSampleSelect: () => void;
  isLoading: boolean;
  loadingStatus?: string | null;
  error: string | null;
}

export const UploadArea: React.FC<UploadAreaProps> = ({
  onFileSelect,
  onUrlSelect,
  onOpenDriveFileId,
  onAuthorizeDriveOpen,
  pendingDriveLaunch,
  onDismissPendingDrive,
  onSampleSelect,
  isLoading,
  loadingStatus,
  error,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [driveUrl, setDriveUrl] = useState('');
  const [autoDetectedFromClipboard, setAutoDetectedFromClipboard] = useState(false);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(() => getGoogleDriveAccessToken());
  const [userClientId, setUserClientId] = useState<string>(() => getUserGoogleClientId());
  const [showDriveConfig, setShowDriveConfig] = useState<boolean>(false);
  const [showDriveBrowser, setShowDriveBrowser] = useState<boolean>(false);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveFileItem[]>([]);
  const [driveSearch, setDriveSearch] = useState<string>('');
  const [isLoadingDriveList, setIsLoadingDriveList] = useState<boolean>(false);
  const [driveAuthError, setDriveAuthError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const driveUrlRef = useRef(driveUrl);
  const dismissedClipboardUrlRef = useRef<string | null>(null);

  driveUrlRef.current = driveUrl;

  const tryAutoFillFromClipboard = useCallback(
    async (mode: 'silent' | 'gesture') => {
      if (isLoading || driveUrlRef.current.trim().length > 0) return;
      if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return;

      if (mode === 'silent') {
        try {
          if (!navigator.permissions?.query) return;
          const perm = await navigator.permissions.query({
            name: 'clipboard-read' as PermissionName,
          });
          if (perm.state !== 'granted') return;
        } catch {
          return;
        }
      }

      try {
        const clipText = await navigator.clipboard.readText();
        const extracted = extractPdfOrDriveUrl(clipText, true);
        if (!extracted) return;
        if (dismissedClipboardUrlRef.current === extracted) return;

        setDriveUrl(extracted);
        setAutoDetectedFromClipboard(true);
        setValidationError(null);
      } catch {
        // Silently ignore clipboard permission blocks
      }
    },
    [isLoading]
  );

  // Auto-detect copied Drive / PDF links on mount and whenever user switches back to this tab
  useEffect(() => {
    void tryAutoFillFromClipboard('silent');

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void tryAutoFillFromClipboard('silent');
      }
    };

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [tryAutoFillFromClipboard]);

  const handleManualPaste = async () => {
    if (isLoading) return;
    setValidationError(null);

    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      setValidationError('Clipboard paste is not supported in this browser. Please paste manually.');
      return;
    }

    try {
      const clipText = await navigator.clipboard.readText();
      const extracted = extractPdfOrDriveUrl(clipText, false) || clipText.trim();
      if (!extracted) {
        setValidationError('Clipboard is empty. Copy a Google Drive or PDF link first.');
        return;
      }
      dismissedClipboardUrlRef.current = null;
      setDriveUrl(extracted);
      setAutoDetectedFromClipboard(true);
    } catch {
      setValidationError('Clipboard access was blocked. Please tap inside the box and paste manually.');
    }
  };

  const handleClearDriveUrl = () => {
    if (driveUrl.trim()) {
      dismissedClipboardUrlRef.current = driveUrl.trim();
    }
    setDriveUrl('');
    setAutoDetectedFromClipboard(false);
    setValidationError(null);
  };

  const hasEnvClientId = Boolean(getEnvGoogleClientId());
  const effectiveClientId = (getEnvGoogleClientId() || userClientId.trim() || getConfiguredGoogleClientId()).trim();

  const handleSaveClientId = (val: string) => {
    setUserClientId(val);
    setUserGoogleClientId(val);
    setDriveAuthError(null);
  };

  const refreshDriveFiles = useCallback(async (token: string, query = '') => {
    setIsLoadingDriveList(true);
    setDriveAuthError(null);
    try {
      const files = await listGoogleDrivePdfFiles(token, query, 20);
      setDriveFiles(files);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to fetch Drive files.';
      setDriveAuthError(message);
      if (!getGoogleDriveAccessToken()) {
        setDriveAccessToken(null);
      }
    } finally {
      setIsLoadingDriveList(false);
    }
  }, []);

  const handleSignInDriveAndBrowse = async () => {
    if (!getConfiguredGoogleClientId() && !userClientId.trim()) {
      setShowDriveConfig(true);
      setDriveAuthError('Enter your Google OAuth Client ID first to sign in to Google Drive.');
      return;
    }

    setDriveAuthError(null);
    try {
      const token = await signInWithGoogleDrive(userClientId.trim() || undefined);
      setDriveAccessToken(token);
      setShowDriveBrowser(true);
      await refreshDriveFiles(token, driveSearch);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Google Drive sign-in failed.';
      setDriveAuthError(message);
    }
  };

  const handleSignOutDrive = () => {
    signOutGoogleDrive();
    setDriveAccessToken(null);
    setDriveFiles([]);
    setShowDriveBrowser(false);
    setDriveAuthError(null);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const validateAndProcess = (file: File) => {
    setValidationError(null);

    // Verify MIME type or extension
    const isPDF = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPDF) {
      setValidationError('Please select a valid PDF file (.pdf). Other formats are not supported.');
      return;
    }

    if (file.size === 0) {
      setValidationError('The selected PDF file is empty (0 bytes).');
      return;
    }

    // Max 100MB warning/check
    if (file.size > 100 * 1024 * 1024) {
      setValidationError('This PDF is very large (> 100 MB). Processing may require extra memory.');
    }

    onFileSelect(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      validateAndProcess(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndProcess(e.target.files[0]);
    }
  };

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError(null);
    const trimmed = driveUrl.trim();
    if (!trimmed) {
      setValidationError('Please paste a Google Drive PDF link or direct PDF URL.');
      return;
    }
    onUrlSelect(trimmed);
  };

  const activeError = validationError || error;

  return (
    <div className="w-full max-w-3xl mx-auto px-4 py-8 space-y-5">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !isLoading && fileInputRef.current?.click()}
        className={`relative border-2 border-dashed rounded-3xl p-8 sm:p-12 text-center transition-all cursor-pointer ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70 scale-[1.01]'
            : 'border-slate-300 hover:border-slate-400 bg-white hover:bg-slate-50/70 shadow-sm'
        } ${isLoading ? 'pointer-events-none opacity-80' : ''}`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          onChange={handleFileInputChange}
          className="hidden"
          disabled={isLoading}
        />

        {/* Central Icon */}
        <div className="w-16 h-16 sm:w-20 sm:h-20 mx-auto rounded-2xl bg-indigo-50 flex items-center justify-center text-indigo-600 mb-5 shadow-xs border border-indigo-100/80">
          {isLoading ? (
            <Loader2 className="w-8 h-8 sm:w-10 sm:h-10 animate-spin text-indigo-600" />
          ) : (
            <Upload className="w-8 h-8 sm:w-10 sm:h-10 stroke-[1.75]" />
          )}
        </div>

        {/* Action text */}
        <h3 className="text-lg sm:text-xl font-bold text-slate-800 mb-2">
          {isLoading ? 'Reading and Preparing PDF...' : 'Choose a PDF file or drag & drop here'}
        </h3>
        <p className="text-sm text-slate-500 max-w-md mx-auto mb-6">
          {isLoading
            ? loadingStatus || 'Parsing document structure and generating instant page previews...'
            : 'Select any PDF document from your device. All rendering and color transformations happen locally in your browser.'}
        </p>

        {/* Button & Alternative */}
        {!isLoading && (
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                fileInputRef.current?.click();
              }}
              className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium text-sm transition-colors shadow-xs cursor-pointer"
            >
              Browse Files
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSampleSelect();
              }}
              className="inline-flex items-center px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-sm transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4 mr-1.5 text-indigo-600" />
              Try with Sample Document
            </button>
          </div>
        )}
      </div>

      {/* Google Drive / Remote PDF URL Loader Card */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-4 sm:p-5">
        <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
          <div className="flex items-center space-x-2">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100">
              <CloudDownload className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-slate-800">
                Open from Google Drive or PDF Link
              </h4>
              <p className="text-[11px] text-slate-500">
                Paste a Drive link, open via Drive &ldquo;Open with&rdquo;, or sign in to browse private PDFs
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {autoDetectedFromClipboard && driveUrl.trim() && (
              <span className="inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                <CheckCircle2 className="w-3 h-3 mr-1 text-indigo-600" />
                Copied link ready
              </span>
            )}
            {driveAccessToken ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = !showDriveBrowser;
                    setShowDriveBrowser(next);
                    if (next) {
                      void refreshDriveFiles(driveAccessToken, driveSearch);
                    }
                  }}
                  className="inline-flex items-center space-x-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 cursor-pointer transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{showDriveBrowser ? 'Hide My Drive' : 'Browse My Drive'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSignOutDrive}
                  className="inline-flex items-center space-x-1 text-[11px] font-medium px-2 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 cursor-pointer transition-colors"
                  title="Sign out from Google Drive session"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Sign Out</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => void handleSignInDriveAndBrowse()}
                  className="inline-flex items-center space-x-1 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 cursor-pointer transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Connect My Drive</span>
                </button>
                {!hasEnvClientId && (
                  <button
                    type="button"
                    onClick={() => setShowDriveConfig((prev) => !prev)}
                    className="inline-flex items-center space-x-1 text-[11px] font-medium px-2 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 cursor-pointer transition-colors"
                    title="Configure Google OAuth Client ID"
                  >
                    <KeyRound className="w-3 h-3" />
                    <span>{effectiveClientId ? 'Client ID Set' : 'OAuth ID'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Google Drive ?state= / Private File Launch Prompt */}
        {pendingDriveLaunch?.fileId && (
          <div className="mb-3 p-3.5 rounded-xl bg-blue-50/90 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-bold text-blue-950 flex items-center space-x-1.5">
                <FolderOpen className="w-4 h-4 text-blue-600" />
                <span>Private Google Drive PDF Detected</span>
              </p>
              <p className="text-[11px] text-blue-800/90">
                Authorize your Google account to open Drive file ID{' '}
                <code className="px-1 py-0.5 rounded bg-white/80 text-[10px] font-mono">
                  {pendingDriveLaunch.fileId.slice(0, 14)}...
                </code>{' '}
                and enable saving changes back to Drive.
              </p>
            </div>
            <div className="flex items-center space-x-2 flex-shrink-0">
              {onAuthorizeDriveOpen && (
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => {
                    if (!effectiveClientId) {
                      setShowDriveConfig(true);
                      setDriveAuthError('Enter your Google OAuth Client ID below first.');
                      return;
                    }
                    onAuthorizeDriveOpen(pendingDriveLaunch.fileId!, effectiveClientId);
                  }}
                  className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <span>Authorize &amp; Open</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {onDismissPendingDrive && (
                <button
                  type="button"
                  onClick={onDismissPendingDrive}
                  className="p-1.5 rounded-lg bg-white text-slate-500 hover:text-slate-700 border border-blue-200 cursor-pointer"
                  title="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Optional Google OAuth Client ID Configuration */}
        {!hasEnvClientId && showDriveConfig && (
          <div className="mb-3 p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-700">
                Google OAuth 2.0 Client ID (Web Application)
              </label>
              <span className="text-[10px] text-slate-500">
                Saved locally in browser (or set VITE_GOOGLE_CLIENT_ID)
              </span>
            </div>
            <input
              type="text"
              value={userClientId}
              onChange={(e) => handleSaveClientId(e.target.value)}
              placeholder="1234567890-abcdefg.apps.googleusercontent.com"
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-500 font-mono"
            />
          </div>
        )}

        {/* Google Drive Auth / List Error */}
        {driveAuthError && (
          <div className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between gap-2">
            <span>{driveAuthError}</span>
            <button
              type="button"
              onClick={() => setDriveAuthError(null)}
              className="text-amber-600 hover:text-amber-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Private Google Drive PDF Browser */}
        {driveAccessToken && showDriveBrowser && (
          <div className="mb-3 p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2.5">
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={driveSearch}
                onChange={(e) => setDriveSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void refreshDriveFiles(driveAccessToken, driveSearch);
                  }
                }}
                placeholder="Search PDFs in your Google Drive..."
                className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={isLoadingDriveList}
                onClick={() => void refreshDriveFiles(driveAccessToken, driveSearch)}
                className="inline-flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDriveList ? 'animate-spin text-blue-600' : ''}`} />
                <span>Search</span>
              </button>
            </div>

            {isLoadingDriveList ? (
              <div className="py-4 text-center text-xs text-slate-500 flex items-center justify-center space-x-2">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                <span>Loading your Google Drive PDFs...</span>
              </div>
            ) : driveFiles.length === 0 ? (
              <p className="py-3 text-center text-xs text-slate-500">
                No PDF files matched in your Google Drive.
              </p>
            ) : (
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-200/70 bg-white rounded-lg border border-slate-200">
                {driveFiles.map((file) => {
                  const sizeMb = file.size ? `${(Number(file.size) / (1024 * 1024)).toFixed(2)} MB` : '';
                  return (
                    <button
                      key={file.id}
                      type="button"
                      disabled={isLoading}
                      onClick={() => onOpenDriveFileId?.(file.id, { accessToken: driveAccessToken })}
                      className="w-full px-3 py-2 flex items-center justify-between text-left hover:bg-blue-50/70 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <div className="flex items-center space-x-2 min-w-0">
                        <FileText className="w-4 h-4 text-rose-500 flex-shrink-0" />
                        <span className="text-xs font-semibold text-slate-800 truncate">
                          {file.name}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400 font-mono ml-2 flex-shrink-0">
                        {sizeMb || 'Open'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleUrlSubmit} className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              inputMode="url"
              value={driveUrl}
              onFocus={() => void tryAutoFillFromClipboard('gesture')}
              onChange={(e) => {
                setDriveUrl(e.target.value);
                setAutoDetectedFromClipboard(false);
                if (validationError) setValidationError(null);
              }}
              placeholder="https://drive.google.com/file/d/.../view?usp=sharing"
              disabled={isLoading}
              className="w-full pl-10 pr-20 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 disabled:opacity-60 transition-all"
            />
            {driveUrl.trim() ? (
              <button
                type="button"
                onClick={handleClearDriveUrl}
                disabled={isLoading}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
                title="Clear link"
                aria-label="Clear link"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleManualPaste()}
                disabled={isLoading}
                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200/80 transition-colors cursor-pointer"
                title="Paste copied link from clipboard"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Paste</span>
              </button>
            )}
          </div>

          <button
            type="submit"
            disabled={isLoading || !driveUrl.trim()}
            className="inline-flex items-center justify-center space-x-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-50 text-white font-semibold text-sm shadow-xs transition-all cursor-pointer whitespace-nowrap"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Loading...</span>
              </>
            ) : (
              <>
                <span>Load PDF</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>
      </div>

      {/* Error state alert */}
      {activeError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200/80 flex items-start space-x-3 text-rose-700 animate-in fade-in slide-in-from-top-2">
          <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5 text-rose-600" />
          <div className="text-sm">
            <p className="font-semibold">Unable to open PDF</p>
            <p className="text-rose-600/90">{activeError}</p>
          </div>
        </div>
      )}
    </div>
  );
};
