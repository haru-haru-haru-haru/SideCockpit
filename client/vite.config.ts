import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:5123',
      '/uploads': 'http://127.0.0.1:5123',
      '/ws': {
        target: 'ws://127.0.0.1:5123',
        ws: true
      }
    }
  },
  build: {
    outDir: '../server/wwwroot',
    emptyOutDir: true
  }
});
