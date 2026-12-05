import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { drivePdfProxyPlugin } from './viteDriveProxy.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    drivePdfProxyPlugin(),
  ],
  optimizeDeps: {
    include: ['pdfjs-dist', 'jspdf']
  }
})
