export type RemotePdfSourceKind = 'gdrive' | 'gdocs' | 'direct';

export interface ParsedPdfUrl {
  kind: RemotePdfSourceKind;
  normalizedUrl: string;
  fileId?: string;
  candidateDirectUrls: string[];
  suggestedFileName: string;
}

export interface RemotePdfResult {
  arrayBuffer: ArrayBuffer;
  fileName: string;
  sourceKind: RemotePdfSourceKind;
}

function normalizeUrlInput(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (/^(drive|docs)\.google\.com\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function parseRemotePdfUrl(rawInput: string): ParsedPdfUrl {
  const normalized = normalizeUrlInput(rawInput);

  if (!normalized) {
    throw new Error('Please paste a Google Drive link or PDF URL.');
  }

  let urlObj: URL;
  try {
    urlObj = new URL(normalized);
  } catch {
    throw new Error('Invalid URL format. Please paste a valid Google Drive link (https://drive.google.com/...).');
  }

  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS links are supported.');
  }

  // Google Docs / Slides / Sheets -> PDF export
  const docsMatch = normalized.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/i);
  if (docsMatch && docsMatch[1]) {
    const fileId = docsMatch[1];
    return {
      kind: 'gdocs',
      normalizedUrl: normalized,
      fileId,
      candidateDirectUrls: [`https://docs.google.com/document/d/${fileId}/export?format=pdf`],
      suggestedFileName: `GoogleDoc_${fileId.slice(0, 8)}.pdf`,
    };
  }

  const slidesMatch = normalized.match(/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/i);
  if (slidesMatch && slidesMatch[1]) {
    const fileId = slidesMatch[1];
    return {
      kind: 'gdocs',
      normalizedUrl: normalized,
      fileId,
      candidateDirectUrls: [`https://docs.google.com/presentation/d/${fileId}/export/pdf`],
      suggestedFileName: `GoogleSlides_${fileId.slice(0, 8)}.pdf`,
    };
  }

  const sheetsMatch = normalized.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i);
  if (sheetsMatch && sheetsMatch[1]) {
    const fileId = sheetsMatch[1];
    return {
      kind: 'gdocs',
      normalizedUrl: normalized,
      fileId,
      candidateDirectUrls: [`https://docs.google.com/spreadsheets/d/${fileId}/export?format=pdf`],
      suggestedFileName: `GoogleSheet_${fileId.slice(0, 8)}.pdf`,
    };
  }

  // Google Drive file link patterns
  const drivePatterns = [
    /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/open\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
    /drive\.usercontent\.google\.com\/download\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
  ];

  for (const pattern of drivePatterns) {
    const match = normalized.match(pattern);
    if (match && match[1]) {
      const fileId = match[1];
      return {
        kind: 'gdrive',
        normalizedUrl: normalized,
        fileId,
        candidateDirectUrls: [
          `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`,
          `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`,
        ],
        suggestedFileName: `GoogleDrive_${fileId.slice(0, 8)}.pdf`,
      };
    }
  }

  // Direct PDF link fallback
  const pathParts = urlObj.pathname.split('/').filter(Boolean);
  const lastSegment = pathParts[pathParts.length - 1] || 'remote_document.pdf';
  const cleanName = lastSegment.toLowerCase().endsWith('.pdf') ? lastSegment : `${lastSegment}.pdf`;

  return {
    kind: 'direct',
    normalizedUrl: normalized,
    candidateDirectUrls: [normalized],
    suggestedFileName: decodeURIComponent(cleanName),
  };
}

export function hasPdfMagicHeader(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 5) return false;
  const checkLen = Math.min(buffer.byteLength, 1024);
  const bytes = new Uint8Array(buffer, 0, checkLen);
  let ascii = '';
  for (let i = 0; i < bytes.length; i++) {
    ascii += String.fromCharCode(bytes[i]);
  }
  return ascii.includes('%PDF-');
}

export function ensurePdfExtension(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'document.pdf';
  return trimmed.toLowerCase().endsWith('.pdf') ? trimmed : `${trimmed}.pdf`;
}

export async function fetchPdfFromRemoteUrl(
  rawUrl: string,
  onStatus?: (status: string) => void
): Promise<RemotePdfResult> {
  const parsed = parseRemotePdfUrl(rawUrl);

  const sourceLabel =
    parsed.kind === 'gdrive'
      ? 'Google Drive'
      : parsed.kind === 'gdocs'
      ? 'Google Docs'
      : 'remote link';

  onStatus?.(`Connecting to ${sourceLabel}...`);

  // 1. Primary path: Built-in proxy endpoint (handles Google Drive CORS & virus-scan interstitials)
  let proxyUnavailable = false;
  let proxyResponse: Response | null = null;
  try {
    const proxyEndpoint = `/api/fetch-pdf?url=${encodeURIComponent(parsed.normalizedUrl)}`;
    onStatus?.(`Downloading PDF from ${sourceLabel}...`);
    proxyResponse = await fetch(proxyEndpoint);
  } catch {
    proxyUnavailable = true;
  }

  if (proxyResponse) {
    if (proxyResponse.ok) {
      const contentType = (proxyResponse.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/pdf') || !contentType.includes('text/html')) {
        const buffer = await proxyResponse.arrayBuffer();
        if (hasPdfMagicHeader(buffer)) {
          const headerName = proxyResponse.headers.get('x-pdf-filename');
          let resolvedName = parsed.suggestedFileName;
          if (headerName) {
            try {
              resolvedName = decodeURIComponent(headerName);
            } catch {
              resolvedName = headerName;
            }
          }
          return {
            arrayBuffer: buffer,
            fileName: ensurePdfExtension(resolvedName),
            sourceKind: parsed.kind,
          };
        }
      }
      // Static hosts with SPA fallback return 200 text/html for /api/*
      proxyUnavailable = true;
    } else if (proxyResponse.status === 404 || proxyResponse.status === 405) {
      proxyUnavailable = true;
    } else {
      let errMsg = `Failed to load PDF from ${sourceLabel} (HTTP ${proxyResponse.status}).`;
      try {
        const payload = (await proxyResponse.json()) as { message?: string };
        if (payload?.message) {
          errMsg = payload.message;
        }
      } catch {
        // ignore JSON parse error
      }
      throw new Error(errMsg);
    }
  }

  // 2. Fallback path for purely static hosting (no /api/fetch-pdf available)
  if (proxyUnavailable) {
    const fallbackTargets: string[] = [];

    if (parsed.kind === 'direct') {
      fallbackTargets.push(...parsed.candidateDirectUrls);
    }

    for (const directUrl of parsed.candidateDirectUrls) {
      fallbackTargets.push(`https://corsproxy.io/?url=${encodeURIComponent(directUrl)}`);
      fallbackTargets.push(`https://api.allorigins.win/raw?url=${encodeURIComponent(directUrl)}`);
    }

    for (const target of fallbackTargets) {
      try {
        onStatus?.(`Fetching via fallback relay from ${sourceLabel}...`);
        const res = await fetch(target);
        if (!res.ok) continue;

        const buffer = await res.arrayBuffer();
        if (hasPdfMagicHeader(buffer)) {
          return {
            arrayBuffer: buffer,
            fileName: ensurePdfExtension(parsed.suggestedFileName),
            sourceKind: parsed.kind,
          };
        }
      } catch {
        // try next fallback
      }
    }
  }

  if (parsed.kind === 'gdrive' || parsed.kind === 'gdocs') {
    throw new Error(
      'Unable to download this Google Drive PDF. Please make sure the link is shared as "Anyone with the link" (Viewer) and points to a valid PDF file.'
    );
  }

  throw new Error(
    'Unable to load the PDF from this URL. The server may block cross-origin downloads or the link may not point to a valid PDF.'
  );
}
