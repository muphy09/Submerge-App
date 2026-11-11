import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: './',
  publicDir: 'public',
  // Browser fixtures supply their own configuration and never use .env.local.
  envDir: mode === 'playwright' ? false : undefined,
  server: {
    port: 5173,
  },
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
  },
}));
