/// <reference types="vitest/config" />
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { arrowTanpaEval, pemeriksaEval } from './scripts/cspTanpaEval.ts';
import type * as AssistantHandler from './src/assistant/server/handler.ts';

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
        // Mesin sudah disediakan situs yang memuat aplikasi: salinannya tidak perlu ikut dirakit.
        if (process.env.VITE_DUCKDB_URL) {
          delete bundle[fileName];
          continue;
        }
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

/**
 * Server pengembangan: /api/asisten dijalankan oleh handler yang sama dengan Pages Function
 * (functions/api/asisten.ts). Kunci API dibaca dari variabel lingkungan shell yang menjalankan
 * `npm run dev` (ANTHROPIC_API_KEY, DEEPSEEK_API_KEY, dan/atau OPENROUTER_API_KEY, ditambah
 * ASSISTANT_PROVIDER, DEEPSEEK_MODEL, dan OPENROUTER_MODEL yang opsional); tanpa kunci, asisten
 * melaporkan belum dikonfigurasi.
 */
function assistantDevApi(): Plugin {
  return {
    name: 'nusabi:asisten-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/asisten', (req, res, next) => {
        void (async () => {
          const handler = (await server.ssrLoadModule('/src/assistant/server/handler.ts')) as typeof AssistantHandler;
          const { ANTHROPIC_API_KEY, DEEPSEEK_API_KEY, DEEPSEEK_MODEL, DEEPSEEK_URL, AI_GATEWAY_API_KEY, AI_GATEWAY_MODEL, OPENROUTER_API_KEY, OPENROUTER_MODEL, ASSISTANT_PROVIDER } = process.env;
          const env = { ANTHROPIC_API_KEY, DEEPSEEK_API_KEY, DEEPSEEK_MODEL, DEEPSEEK_URL, AI_GATEWAY_API_KEY, AI_GATEWAY_MODEL, OPENROUTER_API_KEY, OPENROUTER_MODEL, ASSISTANT_PROVIDER };
          let response: Response;
          if (req.method === 'GET') {
            response = handler.handleAssistantStatus(env);
          } else {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value);
            const request = new Request(`http://localhost/api/asisten`, { method: req.method, headers, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
            response = await handler.handleAssistantRequest(request, env);
          }
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        })().catch(next);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  // Aplikasi dapat dirakit untuk subfolder situs lain, mis. NUSABI_BASE=/report/ (lihat docs/DECISIONS.md butir 88).
  base: process.env.NUSABI_BASE ?? '/',
  // arrowTanpaEval dan pemeriksaEval: kode produksi tidak boleh membutuhkan 'unsafe-eval' (T01, DECISIONS.md butir 57).
  plugins: [arrowTanpaEval(), react(), tailwindcss(), splitDuckdbWasm(), pemeriksaEval(), assistantDevApi()],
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
    rolldownOptions: {
      output: {
        // Kunjungan pertama membutuhkan beberapa berkas saja, sehingga lebih sedikit yang dapat gagal di jaringan yang lemah.
        // Pustaka dipisah dari kode NusaBI: setelah versi baru terbit, browser hanya mengambil yang berubah.
        codeSplitting: {
          groups: [
            { name: 'libraries', tags: ['$initial'], test: /node_modules/, priority: 5 },
            { name: 'nusabi', tags: ['$initial'], priority: 4 },
            { name: 'charts', test: /node_modules[\\/](echarts|zrender)[\\/]/, minShareCount: 2, priority: 3 },
            // Grafik ECharts yang lazim. Peta dan treemap tetap terpisah: besar, dan jarang dipakai.
            { name: 'drawing', test: /[\\/]src[\\/]visuals[\\/](EChart|Cartesian|Waterfall|Funnel|Pie|Scatter|Heatmap|Gauge)/, priority: 2 },
            // Yang dibutuhkan sesudah halaman pertama tampil: penjelasan, panduan, keterangan data, dan analisis lanjutan.
            {
              name: 'reading',
              test: /[\\/]src[\\/](visuals[\\/](Compare|Drivers|Breakdown|Groups|Cohort|Multiples|Parameter|Sensitivity|Insight)Visual|ui[\\/]reader[\\/](ExplainPanel|Tour|AboutData|example)\.)/,
              priority: 1,
            },
          ],
        },
      },
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
}));
