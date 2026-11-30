import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

const root = import.meta.dirname;

// `npm run dev` is the browser demo on 5173. `npm run dev:app` (wails3 dev)
// picks the port and passes it in WAILS_VITE_PORT.
const port = Number(process.env['WAILS_VITE_PORT']) || 5173;

export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': resolve(root, 'src/controller'),
      '@core': resolve(root, 'src/core'),
      '@app': resolve(root, 'src/app'),
    },
  },
  server: {
    port,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    // WebKitGTK 6 (Ubuntu 24.04), WKWebView and WebView2 all support ES2022.
    target: 'es2022',
    sourcemap: false,
    // One local bundle for a desktop app; there is no network to split it for.
    chunkSizeWarningLimit: 1500,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        present: resolve(root, 'present.html'),
        identify: resolve(root, 'identify.html'),
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
  },
});
