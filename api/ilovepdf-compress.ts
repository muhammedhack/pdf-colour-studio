import type { IncomingMessage, ServerResponse } from 'node:http';

export type ILovePdfCompressionLevel = 'low' | 'recommended' | 'extreme';

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safety cap
const API_TIMEOUT_MS = 120_000;

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readRequestBody(req: IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_UPLOAD_BYTES) {
      throw new Error('FILE_TOO_LARGE');
    }
    chunks.push(buf);
  }

  return new Uint8Array(Buffer.concat(chunks, total));
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function getAuthHeadersFactory(apiKey: string): () => Promise<Record<string, string>> {
  const trimmed = apiKey.trim();

  if (trimmed.startsWith('secret_key_')) {
    return async () => ({
      'X-Api-Key': trimmed,
    });
  }

  // Public key: exchange for a short-lived JWT Bearer token via /v1/auth
  let cachedToken: string | null = null;
  return async () => {
    if (!cachedToken) {
      const authRes = await fetchWithTimeout('https://api.ilovepdf.com/v1/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_key: trimmed }),
      });

      if (!authRes.ok) {
        const errText = await authRes.text().catch(() => '');
        throw new Error(`iLovePDF authentication failed (${authRes.status}): ${errText || 'Invalid Public Key'}`);
      }

      const authJson = (await authRes.json()) as { token?: string };
      if (!authJson.token) {
        throw new Error('iLovePDF auth response did not return a token.');
      }
      cachedToken = authJson.token;
    }

    return {
      Authorization: `Bearer ${cachedToken}`,
    };
  };
}

function normalizeLevel(rawLevel: string | null): ILovePdfCompressionLevel {
  if (rawLevel === 'extreme' || rawLevel === 'low' || rawLevel === 'recommended') {
    return rawLevel;
  }
  return 'recommended';
}

function sanitizePdfFilename(rawName: string | null): string {
  const clean = (rawName || 'document.pdf').replace(/[^\w.\- ()]/g, '_').trim();
  if (!clean) return 'document.pdf';
  return clean.toLowerCase().endsWith('.pdf') ? clean : `${clean}.pdf`;
}

export async function handleILovePdfCompressRequest(
  req: IncomingMessage,
  res: ServerResponse,
  envOverrides: Record<string, string | undefined> = {}
): Promise<void> {
  try {
    const requestUrl = new URL(req.url || '/', 'http://localhost');
    const serverSecretKey =
      envOverrides.ILOVEPDF_SECRET_KEY || process.env.ILOVEPDF_SECRET_KEY || '';
    const serverPublicKey =
      envOverrides.ILOVEPDF_PUBLIC_KEY || process.env.ILOVEPDF_PUBLIC_KEY || '';

    const headerKeyRaw = req.headers['x-ilovepdf-key'];
    const headerKey = Array.isArray(headerKeyRaw) ? headerKeyRaw[0] : headerKeyRaw;
    const resolvedKey = (headerKey || serverSecretKey || serverPublicKey).trim();

    // Status & Token broker endpoint (keeps Secret Key off client & avoids Vercel 4.5 MB payload limit)
    if (req.method === 'GET' || requestUrl.searchParams.get('status') === '1') {
      const action = requestUrl.searchParams.get('action');

      if (action === 'token') {
        if (serverPublicKey) {
          const authRes = await fetchWithTimeout('https://api.ilovepdf.com/v1/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ public_key: serverPublicKey.trim() }),
          });
          if (authRes.ok) {
            const authJson = (await authRes.json()) as { token?: string };
            if (authJson.token) {
              sendJson(res, 200, { token: authJson.token });
              return;
            }
          }
        }
        sendJson(res, 200, {
          useProxy: Boolean(serverSecretKey),
          configured: Boolean(serverSecretKey || serverPublicKey),
        });
        return;
      }

      sendJson(res, 200, {
        configured: Boolean(serverSecretKey || serverPublicKey),
      });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, {
        error: 'METHOD_NOT_ALLOWED',
        message: 'Use POST with PDF body to compress via iLovePDF.',
      });
      return;
    }

    if (!resolvedKey) {
      sendJson(res, 400, {
        error: 'NO_API_KEY',
        message:
          'iLovePDF API key is not configured. Add ILOVEPDF_SECRET_KEY (or ILOVEPDF_PUBLIC_KEY) in environment variables, or enter your free iLovePDF Public Key in the Export panel.',
      });
      return;
    }

    const pdfBytes = await readRequestBody(req);
    if (pdfBytes.byteLength < 5) {
      sendJson(res, 400, {
        error: 'EMPTY_PDF',
        message: 'No PDF bytes were received for compression.',
      });
      return;
    }

    const level = normalizeLevel(requestUrl.searchParams.get('level'));
    const filename = sanitizePdfFilename(requestUrl.searchParams.get('filename'));
    const getAuthHeaders = getAuthHeadersFactory(resolvedKey);

    // 1. Start compress task
    const startRes = await fetchWithTimeout('https://api.ilovepdf.com/v1/start/compress', {
      method: 'GET',
      headers: await getAuthHeaders(),
    });

    if (!startRes.ok) {
      const errBody = await startRes.text().catch(() => '');
      sendJson(res, startRes.status, {
        error: 'ILOVEPDF_START_FAILED',
        message: `iLovePDF start failed (${startRes.status}): ${errBody || 'Check your API key or credits.'}`,
      });
      return;
    }

    const startData = (await startRes.json()) as { server?: string; task?: string };
    if (!startData.server || !startData.task) {
      sendJson(res, 502, {
        error: 'ILOVEPDF_INVALID_START',
        message: 'iLovePDF did not return a processing server and task ID.',
      });
      return;
    }

    const { server, task } = startData;

    // 2. Upload PDF file to assigned processing server
    const formData = new FormData();
    formData.append('task', task);
    const pdfBlob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
    formData.append('file', pdfBlob, filename);

    const uploadRes = await fetchWithTimeout(`https://${server}/v1/upload`, {
      method: 'POST',
      headers: await getAuthHeaders(),
      body: formData,
    });

    if (!uploadRes.ok) {
      const errBody = await uploadRes.text().catch(() => '');
      sendJson(res, uploadRes.status, {
        error: 'ILOVEPDF_UPLOAD_FAILED',
        message: `iLovePDF upload failed (${uploadRes.status}): ${errBody || 'Upload error.'}`,
      });
      return;
    }

    const uploadData = (await uploadRes.json()) as { server_filename?: string };
    if (!uploadData.server_filename) {
      sendJson(res, 502, {
        error: 'ILOVEPDF_INVALID_UPLOAD',
        message: 'iLovePDF upload did not return a server_filename.',
      });
      return;
    }

    // 3. Process compress task
    const processRes = await fetchWithTimeout(`https://${server}/v1/process`, {
      method: 'POST',
      headers: {
        ...(await getAuthHeaders()),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        task,
        tool: 'compress',
        compression_level: level,
        files: [
          {
            server_filename: uploadData.server_filename,
            filename,
          },
        ],
      }),
    });

    if (!processRes.ok) {
      const errBody = await processRes.text().catch(() => '');
      sendJson(res, processRes.status, {
        error: 'ILOVEPDF_PROCESS_FAILED',
        message: `iLovePDF compression failed (${processRes.status}): ${errBody || 'Processing error.'}`,
      });
      return;
    }

    // 4. Download compressed PDF
    const downloadRes = await fetchWithTimeout(`https://${server}/v1/download/${encodeURIComponent(task)}`, {
      method: 'GET',
      headers: await getAuthHeaders(),
    });

    if (!downloadRes.ok) {
      const errBody = await downloadRes.text().catch(() => '');
      sendJson(res, downloadRes.status, {
        error: 'ILOVEPDF_DOWNLOAD_FAILED',
        message: `iLovePDF download failed (${downloadRes.status}): ${errBody || 'Download error.'}`,
      });
      return;
    }

    const outBytes = new Uint8Array(await downloadRes.arrayBuffer());
    const outName = filename.replace(/\.pdf$/i, '_ilovepdf_compressed.pdf');

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(outBytes.byteLength));
    res.setHeader('X-Original-Bytes', String(pdfBytes.byteLength));
    res.setHeader('X-Compressed-Bytes', String(outBytes.byteLength));
    res.setHeader('X-PDF-Filename', encodeURIComponent(outName));
    res.setHeader('Cache-Control', 'no-store');
    res.end(Buffer.from(outBytes));
  } catch (err: unknown) {
    if (err instanceof Error && err.message === 'FILE_TOO_LARGE') {
      sendJson(res, 413, {
        error: 'FILE_TOO_LARGE',
        message: 'PDF exceeds the 100 MB iLovePDF upload limit.',
      });
      return;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      sendJson(res, 504, {
        error: 'TIMEOUT',
        message: 'iLovePDF compression timed out. Please try again or use built-in compression.',
      });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unexpected iLovePDF proxy error.';
    sendJson(res, 500, {
      error: 'ILOVEPDF_PROXY_ERROR',
      message: msg,
    });
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleILovePdfCompressRequest(req, res);
}
