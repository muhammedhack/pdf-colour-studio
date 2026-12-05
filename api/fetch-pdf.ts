import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_PDF_BYTES = 150 * 1024 * 1024; // 150 MB safety limit
const REQUEST_TIMEOUT_MS = 45_000;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function sendJsonError(res: ServerResponse, status: number, code: string, message: string): void {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify({ error: code, message }));
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  // Block private IPv4 ranges
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }

  return false;
}

function extractGoogleDriveFileId(rawUrl: string): {
  kind: 'drive' | 'gdoc' | 'gslides' | 'gsheets' | 'direct';
  fileId?: string;
  directUrl: string;
} {
  const trimmed = rawUrl.trim();

  // Google Docs / Slides / Sheets -> PDF export URL
  const docsMatch = trimmed.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/i);
  if (docsMatch) {
    return {
      kind: 'gdoc',
      fileId: docsMatch[1],
      directUrl: `https://docs.google.com/document/d/${docsMatch[1]}/export?format=pdf`,
    };
  }

  const slidesMatch = trimmed.match(/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/i);
  if (slidesMatch) {
    return {
      kind: 'gslides',
      fileId: slidesMatch[1],
      directUrl: `https://docs.google.com/presentation/d/${slidesMatch[1]}/export/pdf`,
    };
  }

  const sheetsMatch = trimmed.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/i);
  if (sheetsMatch) {
    return {
      kind: 'gsheets',
      fileId: sheetsMatch[1],
      directUrl: `https://docs.google.com/spreadsheets/d/${sheetsMatch[1]}/export?format=pdf`,
    };
  }

  // Google Drive file patterns
  const patterns = [
    /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/open\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
    /drive\.usercontent\.google\.com\/download\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
  ];

  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match && match[1]) {
      return {
        kind: 'drive',
        fileId: match[1],
        directUrl: `https://drive.usercontent.google.com/download?id=${match[1]}&export=download&confirm=t`,
      };
    }
  }

  return {
    kind: 'direct',
    directUrl: trimmed,
  };
}

function parseFilenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null;

  // Check filename*=UTF-8''...
  const utf8Match = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
  if (utf8Match && utf8Match[1]) {
    try {
      return decodeURIComponent(utf8Match[1].replace(/^["']|["']$/g, '').trim());
    } catch {
      // fall through
    }
  }

  // Check filename="..."
  const quotedMatch = header.match(/filename\s*=\s*"([^"]+)"/i);
  if (quotedMatch && quotedMatch[1]) {
    return quotedMatch[1].trim();
  }

  const plainMatch = header.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (plainMatch && plainMatch[1]) {
    return plainMatch[1].trim();
  }

  return null;
}

function isPdfBuffer(buf: Uint8Array): boolean {
  const checkLen = Math.min(buf.length, 1024);
  const headerText = Buffer.from(buf.subarray(0, checkLen)).toString('latin1');
  return headerText.includes('%PDF-');
}

function extractDriveConfirmUrlFromHtml(html: string, fileId: string): string | null {
  const actionMatch =
    html.match(/<form[^>]*id=["']download-form["'][^>]*action=["']([^"']+)["']/i) ||
    html.match(/<form[^>]*action=["'](https:\/\/drive\.usercontent\.google\.com\/download[^"']*)["']/i);

  if (actionMatch && actionMatch[1]) {
    const actionUrl = actionMatch[1].replace(/&amp;/g, '&');
    const urlObj = new URL(actionUrl);

    const inputRegex = /<input[^>]*type=["']hidden["'][^>]*>/gi;
    const inputs = html.match(inputRegex) || [];
    for (const inputTag of inputs) {
      const nameMatch = inputTag.match(/name=["']([^"']+)["']/i);
      const valueMatch = inputTag.match(/value=["']([^"']*)["']/i);
      if (nameMatch && nameMatch[1]) {
        urlObj.searchParams.set(nameMatch[1], valueMatch ? valueMatch[1] : '');
      }
    }
    if (!urlObj.searchParams.has('id')) {
      urlObj.searchParams.set('id', fileId);
    }
    if (!urlObj.searchParams.has('confirm')) {
      urlObj.searchParams.set('confirm', 't');
    }
    return urlObj.toString();
  }

  const confirmMatch = html.match(/confirm=([0-9A-Za-z_-]+)/);
  const uuidMatch = html.match(/uuid=([0-9A-Za-z_-]+)/);
  if (confirmMatch) {
    const fallback = new URL('https://drive.usercontent.google.com/download');
    fallback.searchParams.set('id', fileId);
    fallback.searchParams.set('export', 'download');
    fallback.searchParams.set('confirm', confirmMatch[1]);
    if (uuidMatch) {
      fallback.searchParams.set('uuid', uuidMatch[1]);
    }
    return fallback.toString();
  }

  return null;
}

function looksLikePrivateDriveHtml(html: string, finalUrl: string): boolean {
  const lowerUrl = finalUrl.toLowerCase();
  const lowerHtml = html.toLowerCase();
  return (
    lowerUrl.includes('accounts.google.com') ||
    lowerHtml.includes('servicelogin') ||
    lowerHtml.includes('you need access') ||
    lowerHtml.includes('request access') ||
    lowerHtml.includes('sign in to continue')
  );
}

async function fetchWithTimeout(targetUrl: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(targetUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/pdf,application/octet-stream,text/html;q=0.9,*/*;q=0.8',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readLimitedBuffer(response: Response): Promise<Uint8Array> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const expectedLength = Number(contentLengthHeader);
    if (Number.isFinite(expectedLength) && expectedLength > MAX_PDF_BYTES) {
      throw new Error('FILE_TOO_LARGE');
    }
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_PDF_BYTES) {
    throw new Error('FILE_TOO_LARGE');
  }
  return new Uint8Array(arrayBuffer);
}

export async function handleFetchPdfRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const requestUrl = new URL(req.url || '/', 'http://localhost');
    const rawTarget = requestUrl.searchParams.get('url');

    if (!rawTarget || !rawTarget.trim()) {
      sendJsonError(res, 400, 'MISSING_URL', 'Please provide a valid Google Drive or PDF URL.');
      return;
    }

    let parsedTarget: URL;
    try {
      parsedTarget = new URL(rawTarget.trim());
    } catch {
      sendJsonError(res, 400, 'INVALID_URL', 'The provided link is not a valid URL.');
      return;
    }

    if (parsedTarget.protocol !== 'http:' && parsedTarget.protocol !== 'https:') {
      sendJsonError(res, 400, 'INVALID_PROTOCOL', 'Only HTTP and HTTPS URLs are supported.');
      return;
    }

    if (isBlockedHostname(parsedTarget.hostname)) {
      sendJsonError(res, 403, 'BLOCKED_HOST', 'Local or private network URLs cannot be fetched.');
      return;
    }

    const parsedSource = extractGoogleDriveFileId(parsedTarget.toString());
    const candidateUrls: string[] = [parsedSource.directUrl];

    if (parsedSource.kind === 'drive' && parsedSource.fileId) {
      candidateUrls.push(
        `https://drive.google.com/uc?export=download&id=${parsedSource.fileId}&confirm=t`,
        `https://drive.google.com/uc?export=download&id=${parsedSource.fileId}`
      );
    }

    let lastStatus = 502;
    let detectedPrivate = false;

    for (const candidateUrl of candidateUrls) {
      const response = await fetchWithTimeout(candidateUrl);
      lastStatus = response.status;

      if (response.status === 401 || response.status === 403) {
        detectedPrivate = true;
        continue;
      }

      if (!response.ok) {
        continue;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      let bytes = await readLimitedBuffer(response);
      let finalResponse = response;

      if (!isPdfBuffer(bytes) && (contentType.includes('text/html') || bytes[0] === 0x3c)) {
        const html = Buffer.from(bytes).toString('utf8');

        if (looksLikePrivateDriveHtml(html, response.url)) {
          detectedPrivate = true;
          continue;
        }

        if (parsedSource.kind === 'drive' && parsedSource.fileId) {
          const confirmUrl = extractDriveConfirmUrlFromHtml(html, parsedSource.fileId);
          if (confirmUrl) {
            const confirmResponse = await fetchWithTimeout(confirmUrl);
            if (confirmResponse.ok) {
              const confirmBytes = await readLimitedBuffer(confirmResponse);
              if (isPdfBuffer(confirmBytes)) {
                bytes = confirmBytes;
                finalResponse = confirmResponse;
              }
            }
          }
        }
      }

      if (isPdfBuffer(bytes)) {
        const filename =
          parseFilenameFromContentDisposition(finalResponse.headers.get('content-disposition')) ||
          (parsedSource.fileId ? `GoogleDrive_${parsedSource.fileId.slice(0, 10)}.pdf` : 'remote_document.pdf');

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Length', String(bytes.byteLength));
        res.setHeader('X-PDF-Filename', encodeURIComponent(filename));
        res.setHeader('Cache-Control', 'no-store');
        res.end(Buffer.from(bytes));
        return;
      }
    }

    if (detectedPrivate) {
      sendJsonError(
        res,
        403,
        'PRIVATE_FILE',
        'This Google Drive file appears to be private or restricted. Please change its Share setting to "Anyone with the link" (Viewer) and try again.'
      );
      return;
    }

    sendJsonError(
      res,
      lastStatus >= 400 ? lastStatus : 422,
      'NOT_A_PDF',
      'Could not retrieve a valid PDF from this link. Make sure it points to a PDF file and is shared publicly ("Anyone with the link").'
    );
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'FILE_TOO_LARGE') {
      sendJsonError(res, 413, 'FILE_TOO_LARGE', 'The linked PDF exceeds the 150 MB limit.');
      return;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      sendJsonError(res, 504, 'TIMEOUT', 'Timed out while downloading the PDF from Google Drive.');
      return;
    }
    const msg = err instanceof Error ? err.message : 'Failed to fetch remote PDF.';
    sendJsonError(res, 500, 'PROXY_ERROR', msg);
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleFetchPdfRequest(req, res);
}
