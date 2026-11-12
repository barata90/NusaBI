/// <reference types="vitest/config" />
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { arrowTanpaEval, pemeriksaEval } from './scripts/cspTanpaEval.ts';

const require = createRequire(import.meta.url);

/**
 * Cloudflare Pages menolak file statis > 25 MiB, sedangkan duckdb-eh.wasm ~36 MB.
 * Saat build, berkas wasm dipecah menjadi beberapa bagian (≤ 20 MiB) dan disatukan
 * kembali di browser (lihat src/engine/duckdbBundle.ts). Semua tetap same-origin.
 */
const WASM_PART_SIZE = 20 * 1024 * 1024;
const wasmPath = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm');
const wasmParts = Math.ceil(statSync(wasmPath).size / WASM_PART_SIZE);

function splitDuckdbWasm(): Plugin {
  return {
    name: 'nusabi:split-duckdb-wasm',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== 'asset' || !/duckdb-eh.*\.wasm$/.test(fileName)) continue;
        const source =
          typeof output.source === 'string' ? new TextEncoder().encode(output.source) : output.source;
        for (let i = 0; i * WASM_PART_SIZE < source.length; i++) {
          this.emitFile({
            type: 'asset',
            fileName: `${fileName}.part${i}`,
            source: source.slice(i * WASM_PART_SIZE, (i + 1) * WASM_PART_SIZE),
          });
        }
        delete bundle[fileName];
      }
    },
  };
}

export default defineConfig(({ command }) => ({
  // arrowTanpaEval dan pemeriksaEval: kode produksi tidak boleh membutuhkan 'unsafe-eval' (T01, DECISIONS.md butir 57).
  plugins: [arrowTanpaEval(), react(), tailwindcss(), splitDuckdbWasm(), pemeriksaEval()],
  define: {
    __DUCKDB_WASM_PARTS__: JSON.stringify(command === 'build' ? wasmParts : 0),
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
  },
  optimizeDeps: {
    exclude: ['@duckdb/duckdb-wasm'],
    // Server pengembangan memakai pengganti yang sama agar perilakunya sama dengan build produksi.
    rolldownOptions: { plugins: [arrowTanpaEval()] },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
}));
