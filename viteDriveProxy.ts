import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleFetchPdfRequest } from './api/fetch-pdf.ts';
import { handleILovePdfCompressRequest } from './api/ilovepdf-compress.ts';

export function drivePdfProxyPlugin(envOverrides: Record<string, string | undefined> = {}): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url && req.url.startsWith('/api/fetch-pdf')) {
      void handleFetchPdfRequest(req, res);
      return;
    }
    if (req.url && req.url.startsWith('/api/ilovepdf-compress')) {
      void handleILovePdfCompressRequest(req, res, envOverrides);
      return;
    }
    next();
  };

  return {
    name: 'drive-pdf-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
