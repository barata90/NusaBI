/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * Server dirakit menjadi satu berkas (`server/dist/main.js`). Kode model, formula, dan transformasi diambil dari `src/`
 * aplikasi, sehingga browser dan server memakai aturan yang sama persis. Penghubung database tetap berupa paket terpisah.
 */
const { dependencies } = JSON.parse(readFileSync(fileURLToPath(new URL('package.json', import.meta.url)), 'utf8')) as { dependencies: Record<string, string> };

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0') },
  ssr: { noExternal: true, external: Object.keys(dependencies) },
  build: { ssr: 'src/main.ts', outDir: 'dist', target: 'node22', rolldownOptions: { output: { entryFileNames: 'main.js' } } },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 60_000, hookTimeout: 180_000 },
});
