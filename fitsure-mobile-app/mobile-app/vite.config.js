import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The APK opens the built app from file:///android_asset/app/index.html. Chromium blocks module scripts
// and "crossorigin" loads on file://, so the build is one classic (IIFE) script that runs after the page parses.
const fileProtocolFriendlyHtml = () => ({
  name: 'file-protocol-friendly-html',
  enforce: 'post',
  transformIndexHtml(html) {
    const scripts = [];
    const withoutScripts = html.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, (_m, src) => {
      scripts.push(src);
      return '';
    });
    return withoutScripts
      .replace(/<link rel="stylesheet" crossorigin /g, '<link rel="stylesheet" ')
      .replace('</body>', `${scripts.map((src) => `<script defer src="${src}"></script>`).join('')}</body>`);
  },
});

export default defineConfig({
  base: './',
  plugins: [react(), fileProtocolFriendlyHtml()],
  build: {
    rollupOptions: { output: { format: 'iife', inlineDynamicImports: true } },
  },
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: {
      '/auth': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/me': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/shared': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/webhooks': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/phone': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/medibot': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/wearables': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/notifications': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/medications': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/wellness': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:4000',
        changeOrigin: true,
      },
    },
  },
});
