import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

/**
 * Penjaga CSP saat build (temuan T01). CSP produksi (`public/_headers`) tidak mengizinkan
 * `'unsafe-eval'`, sehingga kode yang menyusun JavaScript dari teks (`eval`, `new Function`,
 * `setTimeout("…")`) gagal di browser walaupun lolos di server pengembangan dan test Node.
 *
 * 1. `arrowTanpaEval` mengganti `apache-arrow/builder/valid.mjs` (yang memakai `new Function`)
 *    dengan `src/engine/import/arrowValid.ts`.
 * 2. `pemeriksaEval` memindai setiap berkas JavaScript hasil build. Setiap kemunculan harus cocok
 *    dengan satu entri `IZIN` (kode pihak ketiga yang terbukti tidak berjalan di jalur produksi);
 *    kemunculan lain menggagalkan build dengan lokasi dan potongan kodenya.
 */

export interface Kemunculan {
  berkas: string;
  posisi: number;
  pola: string;
  potongan: string;
}

export interface Izin {
  id: string;
  /** Pola nama berkas hasil build tempat kemunculan boleh berada. */
  berkas: RegExp;
  /** Pola yang harus cocok dengan potongan kode di sekitar kemunculan (200 karakter sebelum, 120 sesudah). */
  konteks: RegExp;
  alasan: string;
}

/** Pemanggilan yang mengompilasi teks menjadi kode. Akses anggota (`WebAssembly.Function`, `x.eval`) dikecualikan. */
const POLA: Array<[string, RegExp]> = [
  ['eval', /(?<![\w$.])eval\s*\(|\(\s*0\s*,\s*eval\s*\)/g],
  ['Function', /(?<![\w$.])(?:new\s+)?Function\s*\(/g],
  ['timer-teks', /(?<![\w$.])set(?:Timeout|Interval)\s*\(\s*["'`]/g],
];

export const IZIN: Izin[] = [
  {
    id: 'echarts-geojson',
    berkas: /^assets\/MapVisual-.*\.js$/,
    konteks: /JSON\.parse\(\w+\):Function\(`return \(`\+\w+\+`\);`\)\(\)/,
    alasan: 'ECharts parseGeoJSON: cadangan bila JSON.parse tidak ada; semua browser modern memilikinya.',
  },
  {
    id: 'core-js-global',
    berkas: /^assets\/index\.es-.*\.js$/,
    konteks: /globalThis.*\(function\(\)\{return this\}\)\(\)\|\|Function\(`return this`\)\(\)/s,
    alasan: 'core-js (dibawa canvg milik jsPDF): cadangan pencarian objek global sesudah globalThis.',
  },
  {
    id: 'emscripten-em-asm',
    berkas: /^assets\/duckdb-browser-eh\.worker-.*\.js$/,
    konteks: /(ASM_CONSTS\[start\]|moduleExports\[name\])=eval\(func\)/,
    alasan: 'Glue emscripten DuckDB-WASM untuk EM_ASM/EM_JS; build duckdb-eh tidak memuat bagian itu.',
  },
  {
    id: 'emscripten-run-script',
    berkas: /^assets\/duckdb-browser-eh\.worker-.*\.js$/,
    konteks: /function _emscripten_run_script(_int|_string)?\(ptr\)\{[^}]*eval\(UTF8ToString\(ptr\)\)/,
    alasan: 'emscripten_run_script hanya berjalan bila kode C memanggilnya; DuckDB tidak.',
  },
  {
    id: 'emscripten-node',
    berkas: /^assets\/duckdb-browser-eh\.worker-.*\.js$/,
    konteks: /if\(ENVIRONMENT_IS_NODE\)\{readAsync\(url,!1\)\.then\(data=>\{eval\(data\)/,
    alasan: 'Cabang khusus Node.js pada pemuat skrip emscripten; tidak berjalan di browser.',
  },
  {
    id: 'arrow-worker',
    berkas: /^assets\/duckdb-browser-eh\.worker-.*\.js$/,
    konteks: /return false;\\n\s*\}"\)\),\w+\.length!==\w+\.length&&\(\w+="if \(x !== x\) return false;\\n"\.concat\(\w+\)\),new Function\("x"/,
    alasan:
      'Salinan apache-arrow di dalam worker DuckDB (berkas pihak ketiga yang disalin apa adanya). Builder Arrow di worker ' +
      'hanya dipakai bila worker membangun tabel dari nilai JavaScript; NusaBI mengirim Arrow IPC dan query, tidak memakai jalur itu. ' +
      'Penjaga CSP di e2e menangkap bila jalur itu terpakai.',
  },
];

export function temukanEval(berkas: string, kode: string): Kemunculan[] {
  const hasil: Kemunculan[] = [];
  for (const [pola, re] of POLA) {
    re.lastIndex = 0;
    for (let m = re.exec(kode); m; m = re.exec(kode)) {
      hasil.push({ berkas, posisi: m.index, pola, potongan: kode.slice(Math.max(0, m.index - 200), m.index + 120) });
    }
  }
  return hasil.sort((a, b) => a.posisi - b.posisi);
}

export function izinUntuk(k: Kemunculan, izin: Izin[] = IZIN): Izin | null {
  return izin.find((z) => z.berkas.test(k.berkas) && z.konteks.test(k.potongan)) ?? null;
}

/** Kemunculan yang tidak diizinkan dari sekumpulan berkas hasil build. */
export function periksaBerkas(berkas: Array<{ nama: string; kode: string }>, izin: Izin[] = IZIN): Kemunculan[] {
  return berkas.flatMap((b) => temukanEval(b.nama, b.kode)).filter((k) => !izinUntuk(k, izin));
}

const ARROW_VALID = /[\\/]apache-arrow[\\/]builder[\\/]valid\.mjs$/;
const PENGGANTI = fileURLToPath(new URL('../src/engine/import/arrowValid.ts', import.meta.url));

export function arrowTanpaEval(): Plugin {
  return {
    name: 'nusabi:arrow-tanpa-eval',
    enforce: 'pre',
    load(id) {
      if (!ARROW_VALID.test(id.split('?')[0]!)) return null;
      return `export { createIsValidFunction } from ${JSON.stringify(PENGGANTI)};`;
    },
  };
}

export function pemeriksaEval(): Plugin {
  return {
    name: 'nusabi:pemeriksa-eval',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const berkas: Array<{ nama: string; kode: string }> = [];
      for (const [nama, out] of Object.entries(bundle)) {
        if (out.type === 'chunk') berkas.push({ nama, kode: out.code });
        else if (/\.(m?js)$/.test(nama)) berkas.push({ nama, kode: typeof out.source === 'string' ? out.source : new TextDecoder().decode(out.source) });
      }
      const terlarang = periksaBerkas(berkas);
      if (terlarang.length) {
        const rincian = terlarang.map((k) => `- ${k.berkas} @${k.posisi} (${k.pola}): …${k.potongan.slice(150, 260).replace(/\s+/g, ' ')}…`).join('\n');
        this.error(
          `Kode yang membutuhkan 'unsafe-eval' masuk ke hasil build (ditolak CSP produksi):\n${rincian}\n` +
            `Hilangkan pemakaiannya, atau bila terbukti tidak berjalan di browser, tambahkan entri IZIN beserta alasannya di scripts/cspTanpaEval.ts.`,
        );
      }
    },
  };
}
