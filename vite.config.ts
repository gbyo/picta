import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

const root = import.meta.dirname;

// `npm run dev` is the browser demo on 5173. `npm run dev:app` (wails3 dev)
// picks the port and passes it in WAILS_VITE_PORT.
/**
 * Everything the app loads is bundled, so the policy is closed. Local media
 * arrives from the host's own origin (the wails scheme, or wails.localhost on
 * Windows) or, on Linux, from the loopback media server on 127.0.0.1.
 * Production builds only: Vite's dev server injects inline scripts.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: http://127.0.0.1:*",
  "media-src 'self' http://127.0.0.1:*",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function policy(): Plugin {
  return {
    name: 'picta-content-security-policy',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html.replace(
          '<head>',
          `<head>\n    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />`,
        ),
    },
  };
}

const port = Number(process.env['WAILS_VITE_PORT']) || 5173;

export default defineConfig({
  clearScreen: false,
  plugins: [react(), tailwindcss(), policy()],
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
