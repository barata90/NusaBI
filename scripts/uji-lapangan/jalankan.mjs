#!/usr/bin/env node
/**
 * Menjalankan uji lapangan terhadap hasil build produksi (CSP dari public/_headers).
 *
 * Pemakaian:
 *   npm run uji:lapangan                 semua area di Chromium
 *   npm run uji:lapangan -- a-impor      hanya berkas uji yang namanya memuat "a-impor"
 *   UJI_BROWSER=chromium,webkit npm run uji:lapangan
 *   UJI_TANPA_BUILD=1 npm run uji:lapangan   memakai dist/ yang sudah ada
 *   UJI_BARIS=200000,1000000 npm run uji:lapangan -- f-skala   ukuran data uji skala
 *
 * Test yang judulnya memuat [Txx] memeriksa harapan yang, saat laporan temuan ditulis, belum
 * terpenuhi; test itu gagal sampai temuannya diperbaiki. Kode keluar mengikuti Playwright.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const akar = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const jalan = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: akar, stdio: 'inherit', ...opts });
const hasil = join(akar, 'uji-data', 'hasil');

if (process.env.UJI_TANPA_BUILD !== '1' || !existsSync(join(akar, 'dist', 'index.html'))) {
  const build = jalan('npm', ['run', 'build']);
  if (build.status !== 0) process.exit(build.status ?? 1);
}

// Data kecil dan oracle-nya ikut di-commit; pembangkit hanya dijalankan bila folder data tidak ada.
if (!existsSync(join(akar, 'e2e', 'uji-lapangan', 'data', 'oracle-impor.json'))) {
  const py = jalan('python3', ['scripts/uji-lapangan/bangkit_data.py']);
  if (py.status !== 0) {
    console.error('Gagal membangkitkan data uji kecil. Diperlukan Python 3 dengan openpyxl.');
    process.exit(1);
  }
}

// Data besar untuk uji skala (tidak di-commit). Tanpa Python dengan numpy/pandas/pyarrow, uji skala dilewati.
if (!existsSync(join(akar, 'uji-data', 'generated', 'oracle-besar.json')) && process.env.UJI_TANPA_DATA_BESAR !== '1') {
  const py = jalan('python3', ['scripts/uji-lapangan/bangkit_besar.py', '200000', '1000000', '3000000', '--parquet', '200000', '1000000']);
  if (py.status !== 0) console.warn('Data uji skala tidak dibangkitkan (perlu Python 3 dengan numpy, pandas, pyarrow); area F akan dilewati.');
}

mkdirSync(hasil, { recursive: true });
rmSync(join(hasil, 'catatan.jsonl'), { force: true });

const args = ['playwright', 'test', '-c', 'playwright.uji-lapangan.config.ts', ...process.argv.slice(2)];
const uji = jalan('npx', args);

// Ringkasan: test lolos/gagal dan ID temuan ([Txx]) yang harapannya masih belum terpenuhi.
try {
  const laporan = JSON.parse(readFileSync(join(hasil, 'playwright.json'), 'utf8'));
  const hitung = { lolos: 0, gagal: 0, dilewati: 0 };
  const temuan = new Set();
  const tanpaId = [];
  const telusur = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        const r = t.results[t.results.length - 1];
        if (!r || r.status === 'skipped') hitung.dilewati++;
        else if (r.status === 'passed') hitung.lolos++;
        else {
          hitung.gagal++;
          const teks = [spec.title, ...(r.errors ?? []).map((e) => e.message ?? '')].join(' ');
          const id = teks.match(/\[T\d+\]/g) ?? [];
          id.forEach((x) => temuan.add(x.slice(1, -1)));
          if (id.length === 0) tanpaId.push(`${t.projectName}: ${spec.title}`);
        }
      }
    }
    for (const anak of suite.suites ?? []) telusur(anak);
  };
  for (const s of laporan.suites ?? []) telusur(s);
  const urut = [...temuan].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  console.log(`\nUji lapangan: ${hitung.lolos} test lolos, ${hitung.gagal} gagal, ${hitung.dilewati} dilewati.`);
  console.log(`Temuan yang harapannya belum terpenuhi (${urut.length}): ${urut.join(', ') || '-'}`);
  if (tanpaId.length) console.log(`Test gagal tanpa ID temuan (periksa, mungkin regresi baru):\n  ${tanpaId.join('\n  ')}`);
} catch {
  /* ringkasan bersifat tambahan */
}
console.log(`Catatan pengamatan: ${join('uji-data', 'hasil', 'catatan.jsonl')}; rincian temuan: docs/TEMUAN-UJI-LAPANGAN.md`);
process.exit(uji.status ?? 1);
