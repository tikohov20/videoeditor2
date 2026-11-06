/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';

const ortVersion: string = JSON.parse(readFileSync(new URL('./node_modules/onnxruntime-web/package.json', import.meta.url), 'utf8')).version;
/** Cloudflare Pages refuses files over this size. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * The model runtime's .wasm is too big for the host and is only needed by the model features, so it
 * loads from a CDN (see ai.worker.ts). This keeps Vite's copy out of the build, and fails the build
 * if anything else ever grows too big to deploy.
 */
const hostableBuild: Plugin = {
  name: 'hostable-build',
  apply: 'build',
  generateBundle(_, bundle) {
    for (const [name, file] of Object.entries(bundle)) {
      if (name.endsWith('.wasm')) {
        delete bundle[name];
        continue;
      }
      const size = file.type === 'asset' ? file.source.length : file.code.length;
      if (size > MAX_FILE_BYTES) this.error(`${name} is ${Math.round(size / 1048576)} MiB, over the 25 MiB limit of the host`);
    }
  },
};

/** The same as public/_headers, so local runs and tests behave like the deployed site. */
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig({
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  // Relative paths, so the build works from any folder.
  base: './',
  define: { __ORT_VERSION__: JSON.stringify(ortVersion) },
  plugins: [vue(), hostableBuild],
  resolve: {
    alias: { '@': '/src' },
  },
  // The model library loads parts of itself on demand, which needs module workers.
  worker: { format: 'es', plugins: () => [hostableBuild] },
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
