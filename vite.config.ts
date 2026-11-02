/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  // Relative paths, so the build works from any folder: GitHub Pages serves it from /videoeditor2/.
  base: './',
  plugins: [vue()],
  resolve: {
    alias: { '@': '/src' },
  },
  // The model library loads parts of itself on demand, which needs module workers.
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['test/**/*.spec.ts'],
    coverage: { provider: 'v8', include: ['src/**'] },
  },
});
