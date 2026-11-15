import { defineConfig } from 'vitest/config';

// Base relativa: o jogo funciona em qualquer subcaminho (GitHub Pages, arquivo local servido, etc.).
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
  worker: {
    format: 'es',
  },
  server: {
    host: true,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 120000,
  },
});
