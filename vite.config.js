import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const TARGET = process.env.API_TARGET || 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: '127.0.0.1',
    proxy: {
      '/api': { target: TARGET, changeOrigin: true },
      '/uploads': { target: TARGET, changeOrigin: true },
      '/socket.io': { target: TARGET, ws: true, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});
