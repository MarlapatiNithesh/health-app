import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Every backend route group the app calls. `/auth` must be here: without it sign-in,
// refresh and password reset would be answered by the dev server with the app's own HTML page.
const API_PREFIXES = [
  '/auth', '/v1', '/medibot', '/wearables', '/api', '/notifications',
  '/medications', '/wellness', '/health',
];

const BACKEND = process.env.VITE_API_TARGET || 'http://127.0.0.1:4000';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    host: '0.0.0.0',
    proxy: Object.fromEntries(API_PREFIXES.map((prefix) => [prefix, { target: BACKEND, changeOrigin: true }])),
  },
});
