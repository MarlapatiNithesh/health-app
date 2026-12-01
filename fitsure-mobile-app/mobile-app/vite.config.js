import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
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
