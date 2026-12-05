import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleFetchPdfRequest } from './api/fetch-pdf.ts';

export function drivePdfProxyPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url && req.url.startsWith('/api/fetch-pdf')) {
      void handleFetchPdfRequest(req, res);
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
