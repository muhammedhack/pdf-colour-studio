import { ensurePdfExtension, hasPdfMagicHeader } from './googleDriveLoader';

export const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
].join(' ');

const DEFAULT_PUBLIC_GOOGLE_CLIENT_ID =
  '622842520002-kipoihe7s547j6vapinakfrtshpl2f62.apps.googleusercontent.com';
const GOOGLE_CLIENT_ID_STORAGE = 'pdf_studio_google_client_id';
const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';

export interface GoogleDriveSourceInfo {
  fileId: string;
  fileName: string;
  parents?: string[];
  webViewLink?: string;
}

export interface GoogleDriveLaunchState {
  action: 'open' | 'create';
  fileIds: string[];
  fileId?: string;
  folderId?: string;
  userId?: string;
}

export interface GoogleDriveFileItem {
  id: string;
  name: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
  parents?: string[];
}

export interface GoogleDriveDownloadResult {
  arrayBuffer: ArrayBuffer;
  fileName: string;
  driveSource: GoogleDriveSourceInfo;
}

export interface GoogleDriveSaveResult {
  id: string;
  name: string;
  webViewLink?: string;
  parents?: string[];
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleIdentityGlobal {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: GisTokenResponse) => void;
        error_callback?: (err: { type?: string; message?: string }) => void;
      }) => GisTokenClient;
      revoke?: (token: string, done?: () => void) => void;
    };
  };
}

let activeAccessToken: string | null = null;
let tokenExpiresAtMs = 0;
let gisLoadPromise: Promise<void> | null = null;

/** Returns the built-in Vite environment Google Client ID, if configured. */
export function getEnvGoogleClientId(): string {
  const envVal = import.meta.env.VITE_GOOGLE_CLIENT_ID;
  return typeof envVal === 'string' ? envVal.trim() : '';
}

/** Returns user-saved Google OAuth Client ID from localStorage, if set. */
export function getUserGoogleClientId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(GOOGLE_CLIENT_ID_STORAGE)?.trim() || '';
  } catch {
    return '';
  }
}

/** Saves or clears a custom Google OAuth Client ID in localStorage. */
export function setUserGoogleClientId(clientId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = clientId.trim();
    if (trimmed) {
      window.localStorage.setItem(GOOGLE_CLIENT_ID_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(GOOGLE_CLIENT_ID_STORAGE);
    }
  } catch {
    // ignore storage restriction
  }
}

/** Resolves the effective Google OAuth Client ID (env, then localStorage, then built-in app client ID). */
export function getConfiguredGoogleClientId(): string {
  return getEnvGoogleClientId() || getUserGoogleClientId() || DEFAULT_PUBLIC_GOOGLE_CLIENT_ID;
}

/** Returns cached in-memory Google Drive OAuth access token if still valid. */
export function getGoogleDriveAccessToken(): string | null {
  if (!activeAccessToken) return null;
  if (Date.now() >= tokenExpiresAtMs - 30_000) {
    activeAccessToken = null;
    tokenExpiresAtMs = 0;
    return null;
  }
  return activeAccessToken;
}

/** Clears cached OAuth token and revokes it with Google Identity Services if loaded. */
export function signOutGoogleDrive(): void {
  const tokenToRevoke = activeAccessToken;
  activeAccessToken = null;
  tokenExpiresAtMs = 0;

  if (tokenToRevoke && typeof window !== 'undefined') {
    const g = (window as unknown as { google?: GoogleIdentityGlobal }).google;
    try {
      g?.accounts?.oauth2?.revoke?.(tokenToRevoke);
    } catch {
      // ignore revoke error
    }
  }
}

/**
 * Parses Google Drive's "?state={...}" launch parameter used when Drive UI
 * opens PDF Color Studio via "Open with -> PDF Color Studio" or "New -> ...".
 */
export function parseGoogleDriveLaunchState(search: string): GoogleDriveLaunchState | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const rawState = params.get('state');
  if (!rawState) return null;

  try {
    const parsed = JSON.parse(rawState) as {
      ids?: unknown;
      exportIds?: unknown;
      action?: unknown;
      folderId?: unknown;
      userId?: unknown;
    };

    const collectIds = (val: unknown): string[] =>
      Array.isArray(val)
        ? val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : [];

    const ids = [...collectIds(parsed.ids), ...collectIds(parsed.exportIds)];
    const action = parsed.action === 'create' ? 'create' : 'open';
    const folderId = typeof parsed.folderId === 'string' && parsed.folderId.trim() ? parsed.folderId.trim() : undefined;
    const userId = typeof parsed.userId === 'string' && parsed.userId.trim() ? parsed.userId.trim() : undefined;

    if (ids.length === 0 && !folderId) {
      return null;
    }

    return {
      action,
      fileIds: ids,
      fileId: ids[0],
      folderId,
      userId,
    };
  } catch {
    return null;
  }
}

/** Dynamically loads Google Identity Services script only when OAuth is needed. */
export function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In requires a browser environment.'));
  }

  const existingGoogle = (window as unknown as { google?: GoogleIdentityGlobal }).google;
  if (existingGoogle?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }

  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector(`script[src="${GIS_SCRIPT_URL}"]`) as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener('load', () => resolve(), { once: true });
      existingScript.addEventListener('error', () => {
        gisLoadPromise = null;
        reject(new Error('Failed to load Google Sign-In script.'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(new Error('Unable to load Google Identity Services. Please check your internet connection.'));
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Triggers Google OAuth 2.0 Token popup for Drive access and caches the short-lived token in memory.
 */
export async function signInWithGoogleDrive(
  explicitClientId?: string,
  options: { forceConsent?: boolean } = {}
): Promise<string> {
  const cached = !options.forceConsent ? getGoogleDriveAccessToken() : null;
  if (cached) return cached;

  const clientId = (explicitClientId || getConfiguredGoogleClientId()).trim();
  if (!clientId) {
    throw new Error(
      'Google OAuth Client ID is not configured. Add your Client ID in Google Drive Setup or set VITE_GOOGLE_CLIENT_ID.'
    );
  }

  await loadGoogleIdentityScript();

  const g = (window as unknown as { google?: GoogleIdentityGlobal }).google;
  const oauth2 = g?.accounts?.oauth2;
  if (!oauth2?.initTokenClient) {
    throw new Error('Google OAuth client failed to initialize. Refresh the page and try again.');
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_DRIVE_SCOPES,
      callback: (response) => {
        if (settled) return;
        settled = true;

        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description ||
                (response.error === 'access_denied'
                  ? 'Google Drive permission was denied.'
                  : 'Google Sign-In did not return an access token.')
            )
          );
          return;
        }

        const expiresInSec = typeof response.expires_in === 'number' && response.expires_in > 0
          ? response.expires_in
          : 3600;
        activeAccessToken = response.access_token;
        tokenExpiresAtMs = Date.now() + expiresInSec * 1000;
        resolve(response.access_token);
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;
        if (err?.type === 'popup_closed') {
          reject(new Error('Google Sign-In popup was closed before completing authorization.'));
        } else if (err?.type === 'popup_failed_to_open') {
          reject(new Error('Browser blocked the Google Sign-In popup. Please allow popups and click again.'));
        } else {
          reject(new Error(err?.message || 'Google Sign-In was cancelled or blocked.'));
        }
      },
    });

    tokenClient.requestAccessToken({
      prompt: options.forceConsent ? 'consent' : '',
    });
  });
}

async function parseDriveApiError(res: Response, fallback: string): Promise<string> {
  if (res.status === 401) {
    activeAccessToken = null;
    tokenExpiresAtMs = 0;
    return 'Google Drive session expired. Please sign in again.';
  }
  try {
    const payload = (await res.json()) as {
      error?: { message?: string; status?: string };
    };
    if (payload?.error?.message) {
      return `Google Drive error: ${payload.error.message}`;
    }
  } catch {
    // ignore JSON error
  }
  return `${fallback} (HTTP ${res.status})`;
}

/**
 * Lists PDF files in the signed-in user's Google Drive for quick in-app selection.
 */
export async function listGoogleDrivePdfFiles(
  accessToken: string,
  searchQuery = '',
  pageSize = 20
): Promise<GoogleDriveFileItem[]> {
  const escapedQuery = searchQuery.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  const qParts = ["trashed = false", "mimeType = 'application/pdf'"];
  if (escapedQuery) {
    qParts.push(`name contains '${escapedQuery}'`);
  }

  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.searchParams.set('q', qParts.join(' and '));
  url.searchParams.set('pageSize', String(pageSize));
  url.searchParams.set('orderBy', 'modifiedTime desc');
  url.searchParams.set('fields', 'files(id,name,size,modifiedTime,webViewLink,parents)');
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('includeItemsFromAllDrives', 'true');

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw new Error(await parseDriveApiError(res, 'Failed to list Google Drive PDFs'));
  }

  const data = (await res.json()) as { files?: GoogleDriveFileItem[] };
  return Array.isArray(data.files) ? data.files : [];
}

/**
 * Downloads a private or shared file (or exports a Google Doc/Slides/Sheet to PDF)
 * directly from Google Drive REST API using an OAuth Bearer token.
 */
export async function downloadFileFromGoogleDrive(
  fileId: string,
  accessToken: string,
  onStatus?: (status: string) => void
): Promise<GoogleDriveDownloadResult> {
  const cleanId = fileId.trim();
  if (!cleanId) {
    throw new Error('Missing Google Drive file ID.');
  }

  onStatus?.('Reading Google Drive file metadata...');
  const metaUrl =
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}` +
    `?fields=id,name,mimeType,size,parents,webViewLink&supportsAllDrives=true`;

  const metaRes = await fetch(metaUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!metaRes.ok) {
    throw new Error(await parseDriveApiError(metaRes, 'Unable to access Google Drive file'));
  }

  const meta = (await metaRes.json()) as {
    id: string;
    name?: string;
    mimeType?: string;
    parents?: string[];
    webViewLink?: string;
  };

  const isGoogleWorkspaceDoc =
    typeof meta.mimeType === 'string' &&
    meta.mimeType.startsWith('application/vnd.google-apps.');

  const downloadUrl = isGoogleWorkspaceDoc
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}/export?mimeType=application/pdf`
    : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cleanId)}?alt=media&supportsAllDrives=true`;

  onStatus?.(
    isGoogleWorkspaceDoc
      ? 'Exporting Google Workspace file as PDF...'
      : `Downloading "${meta.name || 'document.pdf'}" from Google Drive...`
  );

  const fileRes = await fetch(downloadUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!fileRes.ok) {
    throw new Error(await parseDriveApiError(fileRes, 'Failed to download PDF from Google Drive'));
  }

  const arrayBuffer = await fileRes.arrayBuffer();
  if (!hasPdfMagicHeader(arrayBuffer)) {
    throw new Error(
      `The selected Google Drive file ("${meta.name || cleanId}") is not a valid PDF document.`
    );
  }

  const resolvedName = ensurePdfExtension(meta.name || `GoogleDrive_${cleanId.slice(0, 8)}.pdf`);

  return {
    arrayBuffer,
    fileName: resolvedName,
    driveSource: {
      fileId: meta.id || cleanId,
      fileName: resolvedName,
      parents: meta.parents,
      webViewLink: meta.webViewLink,
    },
  };
}

/**
 * Uploads an edited/exported PDF back to Google Drive using multipart/related upload.
 * Supports creating a new PDF (optionally inside a parent folder) or overwriting an existing Drive file.
 */
export async function savePdfToGoogleDrive(options: {
  bytes: Uint8Array;
  fileName: string;
  accessToken: string;
  existingFileId?: string;
  parents?: string[];
  overwriteExisting?: boolean;
}): Promise<GoogleDriveSaveResult> {
  const {
    bytes,
    fileName,
    accessToken,
    existingFileId,
    parents,
    overwriteExisting = false,
  } = options;

  const shouldOverwrite = Boolean(overwriteExisting && existingFileId);
  const safeName = ensurePdfExtension(fileName);
  const metadata: {
    name: string;
    mimeType: string;
    parents?: string[];
  } = {
    name: safeName,
    mimeType: 'application/pdf',
  };

  if (!shouldOverwrite && parents && parents.length > 0) {
    metadata.parents = parents;
  }

  const boundary = `pdf_studio_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const delimiter = `--${boundary}\r\n`;
  const closeDelimiter = `\r\n--${boundary}--`;

  const metadataPart =
    `${delimiter}Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n`;
  const mediaHeader =
    `${delimiter}Content-Type: application/pdf\r\n\r\n`;

  const binaryCopy = new Uint8Array(bytes.byteLength);
  binaryCopy.set(bytes);

  const multipartBody = new Blob([metadataPart, mediaHeader, binaryCopy, closeDelimiter], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const endpoint = shouldOverwrite
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId!)}?uploadType=multipart&fields=id,name,webViewLink,parents&supportsAllDrives=true`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,parents&supportsAllDrives=true`;

  const res = await fetch(endpoint, {
    method: shouldOverwrite ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  });

  if (!res.ok) {
    throw new Error(await parseDriveApiError(res, 'Failed to save PDF to Google Drive'));
  }

  return (await res.json()) as GoogleDriveSaveResult;
}
