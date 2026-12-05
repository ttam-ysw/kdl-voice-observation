import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('./frontend-pilot/', import.meta.url)),
  base: './', plugins: [vue()],
  build: { outDir: '../dist-frontend-pilot', emptyOutDir: false, target: 'es2022', manifest: 'pilot-vite-manifest.json' },
  server: { host: '127.0.0.1', fs: { strict: true, allow: [fileURLToPath(new URL('./', import.meta.url))] } }
});
