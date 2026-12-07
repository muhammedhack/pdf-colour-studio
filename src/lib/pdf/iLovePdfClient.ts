import { PDFDocument } from 'pdf-lib';
import type { ILovePdfCompressionLevel } from '../../types/pdf';

export interface ILovePdfCompressResult {
  bytes: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
}

const VERCEL_SAFE_PROXY_BYTES = 3_800_000; // Stay safely under Vercel's 4.5 MB request body limit

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function checkILovePdfServerStatus(): Promise<boolean> {
  try {
    const res = await fetch('/api/ilovepdf-compress?status=1');
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) return false;
    const data = (await res.json()) as { configured?: boolean };
    return Boolean(data.configured);
  } catch {
    return false;
  }
}

async function runDirectILovePdfPipeline(
  pdfBytes: Uint8Array,
  authHeader: Record<string, string>,
  level: ILovePdfCompressionLevel,
  fileName: string,
  onStatus?: (msg: string) => void
): Promise<ILovePdfCompressResult> {
  onStatus?.('Starting iLovePDF compression task...');
  const startRes = await fetch('https://api.ilovepdf.com/v1/start/compress', {
    method: 'GET',
    headers: authHeader,
  });
  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => '');
    throw new Error(`iLovePDF start failed (${startRes.status}): ${errText || 'Check your API key or credits.'}`);
  }
  const startData = (await startRes.json()) as { server?: string; task?: string };
  if (!startData.server || !startData.task) {
    throw new Error('iLovePDF did not return a processing server.');
  }

  onStatus?.(`Uploading ${formatBytes(pdfBytes.byteLength)} directly to iLovePDF...`);
  const form = new FormData();
  form.append('task', startData.task);
  const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
  form.append('file', blob, fileName);

  const uploadRes = await fetch(`https://${startData.server}/v1/upload`, {
    method: 'POST',
    headers: authHeader,
    body: form,
  });
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`iLovePDF upload failed (${uploadRes.status}): ${errText || 'Upload error.'}`);
  }
  const uploadData = (await uploadRes.json()) as { server_filename?: string };
  if (!uploadData.server_filename) {
    throw new Error('iLovePDF upload did not return server_filename.');
  }

  onStatus?.(`Compressing PDF on iLovePDF (${level})...`);
  const processRes = await fetch(`https://${startData.server}/v1/process`, {
    method: 'POST',
    headers: {
      ...authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      task: startData.task,
      tool: 'compress',
      compression_level: level,
      files: [
        {
          server_filename: uploadData.server_filename,
          filename: fileName,
        },
      ],
    }),
  });
  if (!processRes.ok) {
    const errText = await processRes.text().catch(() => '');
    throw new Error(`iLovePDF compression failed (${processRes.status}): ${errText || 'Processing error.'}`);
  }

  onStatus?.('Downloading compressed PDF from iLovePDF...');
  const downloadRes = await fetch(
    `https://${startData.server}/v1/download/${encodeURIComponent(startData.task)}`,
    {
      method: 'GET',
      headers: authHeader,
    }
  );
  if (!downloadRes.ok) {
    const errText = await downloadRes.text().catch(() => '');
    throw new Error(`iLovePDF download failed (${downloadRes.status}): ${errText || 'Download error.'}`);
  }

  const outBytes = new Uint8Array(await downloadRes.arrayBuffer());
  return {
    bytes: outBytes,
    originalBytes: pdfBytes.byteLength,
    compressedBytes: outBytes.byteLength,
  };
}

async function compressDirectWithPublicKey(
  pdfBytes: Uint8Array,
  publicKey: string,
  level: ILovePdfCompressionLevel,
  fileName: string,
  onStatus?: (msg: string) => void
): Promise<ILovePdfCompressResult> {
  onStatus?.('Authenticating with iLovePDF API...');
  const authRes = await fetch('https://api.ilovepdf.com/v1/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ public_key: publicKey }),
  });
  if (!authRes.ok) {
    const errText = await authRes.text().catch(() => '');
    throw new Error(`iLovePDF authentication failed (${authRes.status}): ${errText || 'Check your Public Key.'}`);
  }
  const authData = (await authRes.json()) as { token?: string };
  if (!authData.token) {
    throw new Error('iLovePDF did not return an auth token.');
  }

  return runDirectILovePdfPipeline(
    pdfBytes,
    { Authorization: `Bearer ${authData.token}` },
    level,
    fileName,
    onStatus
  );
}

async function compressSingleChunkViaProxy(
  pdfBytes: Uint8Array,
  level: ILovePdfCompressionLevel,
  fileName: string,
  apiKey?: string
): Promise<Uint8Array> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/pdf',
  };
  if (apiKey) {
    headers['X-ILovePDF-Key'] = apiKey;
  }

  const res = await fetch(
    `/api/ilovepdf-compress?level=${encodeURIComponent(level)}&filename=${encodeURIComponent(fileName)}`,
    {
      method: 'POST',
      headers,
      body: new Uint8Array(pdfBytes),
    }
  );

  if (res.ok) {
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('application/pdf')) {
      return new Uint8Array(await res.arrayBuffer());
    }
    throw new Error('Server proxy is unavailable.');
  }

  if (res.status === 413) {
    throw new Error('HTTP_413_TOO_LARGE');
  }

  let msg = `iLovePDF API error (HTTP ${res.status}).`;
  try {
    const payload = (await res.json()) as { message?: string };
    if (payload?.message) msg = payload.message;
  } catch {
    // ignore JSON parse errors
  }
  throw new Error(msg);
}

/**
 * Splits a > 3.8 MB PDF into smaller page batches, compresses each batch via /api/ilovepdf-compress,
 * and merges them back into a single compressed PDF (bypasses Vercel's 4.5 MB payload limit).
 */
async function compressChunkedViaProxy(
  pdfBytes: Uint8Array,
  level: ILovePdfCompressionLevel,
  fileName: string,
  apiKey?: string,
  onStatus?: (msg: string) => void
): Promise<ILovePdfCompressResult> {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const estPagesPerBatch = Math.max(
    1,
    Math.floor((totalPages * VERCEL_SAFE_PROXY_BYTES * 0.75) / Math.max(1, pdfBytes.byteLength))
  );

  const mergedDoc = await PDFDocument.create();
  let start = 0;
  let batchNum = 1;

  while (start < totalPages) {
    let batchCount = Math.min(estPagesPerBatch, totalPages - start);
    let batchBytes: Uint8Array | null = null;

    // Shrink batch page count dynamically until batch fits cleanly under 3.8 MB
    while (batchCount >= 1) {
      const batchDoc = await PDFDocument.create();
      const indices = Array.from({ length: batchCount }, (_, i) => start + i);
      const copied = await batchDoc.copyPages(srcDoc, indices);
      copied.forEach((p) => batchDoc.addPage(p));
      const candidate = new Uint8Array(await batchDoc.save({ useObjectStreams: false }));

      if (candidate.byteLength <= VERCEL_SAFE_PROXY_BYTES || batchCount === 1) {
        batchBytes = candidate;
        break;
      }
      batchCount = Math.max(1, Math.floor(batchCount / 2));
    }

    if (!batchBytes || batchBytes.byteLength > VERCEL_SAFE_PROXY_BYTES) {
      throw new Error(
        'A single page exceeds the 4 MB server relay limit. Enter an iLovePDF Public Key (project_public_...) for direct large-file upload, or use Built-in Extreme Compression.'
      );
    }

    onStatus?.(`Compressing pages ${start + 1}-${start + batchCount} of ${totalPages} (batch ${batchNum})...`);
    const compressedBatchBytes = await compressSingleChunkViaProxy(
      batchBytes,
      level,
      `batch_${batchNum}_${fileName}`,
      apiKey
    );

    const compressedBatchDoc = await PDFDocument.load(compressedBatchBytes, { ignoreEncryption: true });
    const mergedPages = await mergedDoc.copyPages(compressedBatchDoc, compressedBatchDoc.getPageIndices());
    mergedPages.forEach((p) => mergedDoc.addPage(p));

    start += batchCount;
    batchNum += 1;
  }

  const finalBytes = new Uint8Array(await mergedDoc.save({ useObjectStreams: false }));
  return {
    bytes: finalBytes,
    originalBytes: pdfBytes.byteLength,
    compressedBytes: finalBytes.byteLength,
  };
}

export async function compressPdfViaILovePdf(
  pdfBytes: Uint8Array,
  options: {
    level: ILovePdfCompressionLevel;
    fileName: string;
    apiKey?: string;
    onStatus?: (msg: string) => void;
  }
): Promise<ILovePdfCompressResult> {
  const { level, fileName, apiKey, onStatus } = options;
  const cleanName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  const trimmedKey = (apiKey || '').trim();

  // 1. If user provided a Public Key (project_public_...), upload DIRECTLY from browser to iLovePDF!
  // This completely bypasses Vercel's 4.5 MB request body limit and supports large multi-MB PDFs.
  if (trimmedKey && !trimmedKey.startsWith('secret_key_')) {
    return compressDirectWithPublicKey(pdfBytes, trimmedKey, level, cleanName, onStatus);
  }

  // 2. If using server-side credentials, first check if server can issue a short-lived public JWT token
  if (!trimmedKey) {
    try {
      const tokenRes = await fetch('/api/ilovepdf-compress?action=token');
      if (tokenRes.ok) {
        const ct = (tokenRes.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const data = (await tokenRes.json()) as { token?: string };
          if (data.token) {
            return await runDirectILovePdfPipeline(
              pdfBytes,
              { Authorization: `Bearer ${data.token}` },
              level,
              cleanName,
              onStatus
            );
          }
        }
      }
    } catch {
      // fall through to proxy path
    }
  }

  // 3. Proxy path (e.g. secret_key_ only): direct if <= 3.8 MB, or chunked batches if larger
  if (pdfBytes.byteLength <= VERCEL_SAFE_PROXY_BYTES) {
    onStatus?.(`Compressing via iLovePDF (${level})...`);
    const outBytes = await compressSingleChunkViaProxy(pdfBytes, level, cleanName, trimmedKey || undefined);
    return {
      bytes: outBytes,
      originalBytes: pdfBytes.byteLength,
      compressedBytes: outBytes.byteLength,
    };
  }

  return compressChunkedViaProxy(pdfBytes, level, cleanName, trimmedKey || undefined, onStatus);
}
