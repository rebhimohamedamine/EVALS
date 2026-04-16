import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5090,
    proxy: {
      '/dashboard/api': {
        target: 'http://localhost:4097',
        changeOrigin: true,
        // Long-running DB queries can take 90+ s before the composite index is created.
        // Without this, Vite kills the connection and the client sees a fake 500.
        proxyTimeout: 120_000,
        timeout: 120_000,
      },
      '/evaluation': {
        target: 'http://localhost:4097',
        changeOrigin: true,
        proxyTimeout: 120_000,
        timeout: 120_000,
      },
    },
  },
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
  },
});
