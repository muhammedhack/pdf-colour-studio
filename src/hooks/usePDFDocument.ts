import { useState, useCallback, useRef } from 'react';
import type { LoadedPDF } from '../lib/pdf/pdfLoader';
import { loadPDFDocument } from '../lib/pdf/pdfLoader';
import { fetchPdfFromRemoteUrl, parseRemotePdfUrl } from '../lib/pdf/googleDriveLoader';
import {
  downloadFileFromGoogleDrive,
  getGoogleDriveAccessToken,
  signInWithGoogleDrive,
  type GoogleDriveLaunchState,
} from '../lib/pdf/googleDriveApi';
import { generateSamplePDF } from '../lib/pdf/samplePdf';
import { PDFPageRenderer } from '../lib/pdf/pdfRenderer';

export function usePDFDocument() {
  const [loadedPDF, setLoadedPDF] = useState<LoadedPDF | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingStatus, setLoadingStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingDriveLaunch, setPendingDriveLaunch] = useState<GoogleDriveLaunchState | null>(null);
  const [targetDriveFolderId, setTargetDriveFolderId] = useState<string | undefined>(undefined);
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
    setPendingDriveLaunch(null);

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

  const loadFromDriveFileId = useCallback(
    async (
      fileId: string,
      options: { accessToken?: string; silentFallbackToPrompt?: boolean; folderId?: string } = {}
    ) => {
      const cleanId = fileId.trim();
      if (!cleanId) return;

      setIsLoading(true);
      setLoadingStatus('Connecting to Google Drive...');
      setError(null);
      if (options.folderId) {
        setTargetDriveFolderId(options.folderId);
      }

      try {
        if (rendererRef.current) {
          rendererRef.current.clearCache();
          rendererRef.current = null;
        }

        const token = options.accessToken || getGoogleDriveAccessToken();
        if (token) {
          const downloaded = await downloadFileFromGoogleDrive(cleanId, token, (status) => {
            setLoadingStatus(status);
          });
          setLoadingStatus('Parsing PDF pages and generating previews...');
          const result = await loadPDFDocument(downloaded.arrayBuffer, downloaded.fileName);
          rendererRef.current = new PDFPageRenderer(result.doc);
          setLoadedPDF({ ...result, driveSource: downloaded.driveSource });
          setPendingDriveLaunch(null);
          return;
        }

        // If launched directly from Drive ?state= without an active token yet,
        // try public link fetch silently first; if private, prompt Google OAuth button.
        try {
          const shareUrl = `https://drive.google.com/file/d/${encodeURIComponent(cleanId)}/view`;
          const remote = await fetchPdfFromRemoteUrl(shareUrl, (status) => {
            setLoadingStatus(status);
          });
          setLoadingStatus('Parsing PDF pages and generating previews...');
          const result = await loadPDFDocument(remote.arrayBuffer, remote.fileName);
          rendererRef.current = new PDFPageRenderer(result.doc);
          setLoadedPDF({
            ...result,
            driveSource: { fileId: cleanId, fileName: result.info.name },
          });
          setPendingDriveLaunch(null);
          return;
        } catch {
          if (options.silentFallbackToPrompt) {
            setPendingDriveLaunch({
              action: 'open',
              fileId: cleanId,
              fileIds: [cleanId],
              folderId: options.folderId,
            });
            setLoadedPDF(null);
            return;
          }
          throw new Error(
            'This Google Drive file is private. Click "Connect Google Drive & Open" below to authorize access.'
          );
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to open Google Drive PDF.';
        setError(message);
        setLoadedPDF(null);
      } finally {
        setIsLoading(false);
        setLoadingStatus(null);
      }
    },
    []
  );

  const authorizeAndOpenDriveFile = useCallback(
    async (fileId: string, explicitClientId?: string) => {
      setIsLoading(true);
      setLoadingStatus('Signing in with Google Drive...');
      setError(null);

      try {
        const token = await signInWithGoogleDrive(explicitClientId);
        await loadFromDriveFileId(fileId, { accessToken: token });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Google Drive sign-in failed.';
        setError(message);
        setIsLoading(false);
        setLoadingStatus(null);
      }
    },
    [loadFromDriveFileId]
  );

  const handleDriveLaunchState = useCallback(
    async (launchState: GoogleDriveLaunchState) => {
      if (launchState.folderId) {
        setTargetDriveFolderId(launchState.folderId);
      }
      if (launchState.action === 'open' && launchState.fileId) {
        await loadFromDriveFileId(launchState.fileId, {
          silentFallbackToPrompt: true,
          folderId: launchState.folderId,
        });
      }
    },
    [loadFromDriveFileId]
  );

  const loadFromUrl = useCallback(async (url: string) => {
    setIsLoading(true);
    setLoadingStatus('Validating Google Drive / PDF link...');
    setError(null);
    setPendingDriveLaunch(null);

    let parsedDriveFileId: string | undefined;
    try {
      const parsed = parseRemotePdfUrl(url);
      if ((parsed.kind === 'gdrive' || parsed.kind === 'gdocs') && parsed.fileId) {
        parsedDriveFileId = parsed.fileId;
      }

      if (rendererRef.current) {
        rendererRef.current.clearCache();
        rendererRef.current = null;
      }

      const activeToken = parsedDriveFileId ? getGoogleDriveAccessToken() : null;
      if (activeToken && parsedDriveFileId) {
        const downloaded = await downloadFileFromGoogleDrive(parsedDriveFileId, activeToken, (status) => {
          setLoadingStatus(status);
        });
        setLoadingStatus('Parsing PDF pages and generating previews...');
        const result = await loadPDFDocument(downloaded.arrayBuffer, downloaded.fileName);
        rendererRef.current = new PDFPageRenderer(result.doc);
        setLoadedPDF({ ...result, driveSource: downloaded.driveSource });
        return;
      }

      const { arrayBuffer, fileName } = await fetchPdfFromRemoteUrl(url, (status) => {
        setLoadingStatus(status);
      });

      setLoadingStatus('Parsing PDF pages and generating previews...');
      const result = await loadPDFDocument(arrayBuffer, fileName);
      rendererRef.current = new PDFPageRenderer(result.doc);
      setLoadedPDF({
        ...result,
        driveSource: parsedDriveFileId ? { fileId: parsedDriveFileId, fileName: result.info.name } : undefined,
      });
    } catch (err: unknown) {
      if (parsedDriveFileId) {
        setPendingDriveLaunch({
          action: 'open',
          fileId: parsedDriveFileId,
          fileIds: [parsedDriveFileId],
        });
      }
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
      const nextLoaded: LoadedPDF = {
        ...result,
        driveSource: loadedPDF?.driveSource,
      };
      rendererRef.current = new PDFPageRenderer(nextLoaded.doc);
      setLoadedPDF(nextLoaded);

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

      return nextLoaded;
    },
    [loadedPDF]
  );

  return {
    loadedPDF,
    isLoading,
    loadingStatus,
    error,
    pendingDriveLaunch,
    targetDriveFolderId,
    renderer: rendererRef.current,
    loadFile,
    loadFromUrl,
    loadFromDriveFileId,
    authorizeAndOpenDriveFile,
    handleDriveLaunchState,
    clearPendingDriveLaunch: () => setPendingDriveLaunch(null),
    loadSample,
    replaceDocumentBuffer,
    resetDocument,
    setError,
  };
}
