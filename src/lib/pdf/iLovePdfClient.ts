import type { ILovePdfCompressionLevel } from '../../types/pdf';

export interface ILovePdfCompressResult {
  bytes: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
}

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
    throw new Error(`iLovePDF public key auth failed (${authRes.status}).`);
  }
  const authData = (await authRes.json()) as { token?: string };
  if (!authData.token) {
    throw new Error('iLovePDF did not return an auth token.');
  }
  const authHeader = { Authorization: `Bearer ${authData.token}` };

  onStatus?.('Starting iLovePDF compression task...');
  const startRes = await fetch('https://api.ilovepdf.com/v1/start/compress', {
    method: 'GET',
    headers: authHeader,
  });
  if (!startRes.ok) {
    throw new Error(`iLovePDF start failed (${startRes.status}).`);
  }
  const startData = (await startRes.json()) as { server?: string; task?: string };
  if (!startData.server || !startData.task) {
    throw new Error('iLovePDF did not return a processing server.');
  }

  onStatus?.('Uploading PDF to iLovePDF servers...');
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
    throw new Error(`iLovePDF upload failed (${uploadRes.status}).`);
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
    throw new Error(`iLovePDF process failed (${processRes.status}).`);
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
    throw new Error(`iLovePDF download failed (${downloadRes.status}).`);
  }

  const outBytes = new Uint8Array(await downloadRes.arrayBuffer());
  return {
    bytes: outBytes,
    originalBytes: pdfBytes.byteLength,
    compressedBytes: outBytes.byteLength,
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

  onStatus?.(`Sending PDF to iLovePDF (${level} compression)...`);

  const headers: Record<string, string> = {
    'Content-Type': 'application/pdf',
  };
  if (trimmedKey) {
    headers['X-ILovePDF-Key'] = trimmedKey;
  }

  let proxyUnavailable = false;
  let res: Response | null = null;

  try {
    res = await fetch(
      `/api/ilovepdf-compress?level=${encodeURIComponent(level)}&filename=${encodeURIComponent(cleanName)}`,
      {
        method: 'POST',
        headers,
        body: new Uint8Array(pdfBytes),
      }
    );
  } catch {
    proxyUnavailable = true;
  }

  if (res) {
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/pdf')) {
        const outBytes = new Uint8Array(await res.arrayBuffer());
        return {
          bytes: outBytes,
          originalBytes: pdfBytes.byteLength,
          compressedBytes: outBytes.byteLength,
        };
      }
      // Static host SPA fallback
      proxyUnavailable = true;
    } else if (res.status === 404 || res.status === 405) {
      proxyUnavailable = true;
    } else {
      let msg = `iLovePDF API error (HTTP ${res.status}).`;
      try {
        const payload = (await res.json()) as { message?: string };
        if (payload?.message) msg = payload.message;
      } catch {
        // ignore JSON parse errors
      }
      throw new Error(msg);
    }
  }

  if (proxyUnavailable) {
    if (trimmedKey && !trimmedKey.startsWith('secret_key_')) {
      return compressDirectWithPublicKey(pdfBytes, trimmedKey, level, cleanName, onStatus);
    }
    throw new Error(
      'iLovePDF server endpoint is unavailable on static hosting. Enter an iLovePDF Public Key (project_public_...) or use Built-in Extreme Compression.'
    );
  }

  throw new Error('Failed to compress PDF via iLovePDF.');
}
