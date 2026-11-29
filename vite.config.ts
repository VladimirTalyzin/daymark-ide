import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    reportCompressedSize: true,
    // Prettier's language plugins are lazy, on-demand chunks. The core editor stays ~160 KB gzip.
    chunkSizeWarningLimit: 1000,
  },
});
