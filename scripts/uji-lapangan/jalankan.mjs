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
import { existsSync, mkdirSync, rmSync } from 'node:fs';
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

mkdirSync(hasil, { recursive: true });
rmSync(join(hasil, 'catatan.jsonl'), { force: true });

const args = ['playwright', 'test', '-c', 'playwright.uji-lapangan.config.ts', ...process.argv.slice(2)];
const uji = jalan('npx', args);
console.log(`\nCatatan pengamatan: ${join('uji-data', 'hasil', 'catatan.jsonl')}`);
process.exit(uji.status ?? 1);
