import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { drivePdfProxyPlugin } from './viteDriveProxy.ts'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [
      react(),
      tailwindcss(),
      drivePdfProxyPlugin({
        ILOVEPDF_SECRET_KEY: env.ILOVEPDF_SECRET_KEY,
        ILOVEPDF_PUBLIC_KEY: env.ILOVEPDF_PUBLIC_KEY,
      }),
    ],
    optimizeDeps: {
      include: ['pdfjs-dist', 'jspdf']
    }
  };
})
