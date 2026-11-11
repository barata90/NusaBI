import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser } from '@playwright/test';
import { AKAR, HASIL, impor, pantau, pilihTabel, profil, siap, tipeGrid } from './bantu';

/**
 * Uji asap atas berkas asli pengguna di uji-data/ (tidak di-commit). Untuk setiap berkas: impor dengan
 * opsi bawaan, tipe terdeteksi, profil kolom, jumlah baris dibandingkan dengan sumber, dan galat konsol.
 * Hasil ditulis ke uji-data/hasil/uji-asap.md TANPA nilai sel: hanya nama kolom, tipe, dan jumlah.
 */

const FOLDER = join(AKAR, 'uji-data');
const EKSTENSI = /\.(csv|tsv|txt|xlsx|xlsm|parquet|pq|json|ndjson|jsonl)$/i;
const daftar = (() => {
  try {
    return readdirSync(FOLDER).filter((f) => EKSTENSI.test(f) && statSync(join(FOLDER, f)).isFile()).sort();
  } catch {
    return [];
  }
})();

/** Jumlah baris data di sumber, dihitung tanpa kode NusaBI. null = tidak dapat dihitung di mesin ini. */
function barisSumber(path: string): { baris: number | null; cara: string } {
  const ext = path.toLowerCase().split('.').pop()!;
  if (['csv', 'tsv', 'txt'].includes(ext)) {
    // Rekaman CSV menurut RFC 4180: baris baru di dalam kutip tidak memisahkan rekaman; baris kosong dilewati.
    const buf = readFileSync(path);
    let rekaman = 0;
    let dalamKutip = false;
    let adaIsi = false;
    for (const b of buf) {
      if (b === 0x22) dalamKutip = !dalamKutip;
      if (b === 0x0a && !dalamKutip) {
        if (adaIsi) rekaman++;
        adaIsi = false;
      } else if (b !== 0x0d && b !== 0x20 && b !== 0xef && b !== 0xbb && b !== 0xbf) adaIsi = true;
    }
    if (adaIsi) rekaman++;
    return { baris: Math.max(0, rekaman - 1), cara: 'rekaman CSV dikurangi satu baris header' };
  }
  if (['json', 'ndjson', 'jsonl'].includes(ext)) {
    const teks = readFileSync(path, 'utf8').trim();
    try {
      const v: unknown = JSON.parse(teks);
      return { baris: Array.isArray(v) ? v.length : null, cara: 'panjang array JSON' };
    } catch {
      return { baris: teks.split(/\r?\n/).filter((l) => l.trim()).length, cara: 'jumlah baris NDJSON' };
    }
  }
  const skrip =
    ext === 'parquet' || ext === 'pq'
      ? 'import sys, pyarrow.parquet as pq; print(pq.ParquetFile(sys.argv[1]).metadata.num_rows)'
      : 'import sys, openpyxl; ws = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True).worksheets[0]; print(sum(1 for r in ws.iter_rows(values_only=True) if any(c is not None and str(c).strip() != "" for c in r)) - 1)';
  const r = spawnSync('python3', ['-I', '-c', skrip, path], { encoding: 'utf8' });
  const n = Number(r.stdout.trim());
  return r.status === 0 && Number.isFinite(n) ? { baris: n, cara: ext === 'parquet' || ext === 'pq' ? 'metadata Parquet (pyarrow)' : 'baris tidak kosong sheet pertama dikurangi header (openpyxl)' } : { baris: null, cara: 'tidak dihitung (Python dengan openpyxl/pyarrow tidak tersedia)' };
}

interface Hasil {
  berkas: string;
  ukuranKb: number;
  cspDilewati: boolean;
  terdeteksi: string;
  berhasil: boolean;
  pesan: string;
  barisApp: number | null;
  barisSumber: number | null;
  caraHitung: string;
  kolom: Array<{ nama: string; tipe: string; kosongPersen: string; unik: string }>;
  galatKonsol: number;
  galatHalaman: number;
  detik: number;
}

async function ujiSatu(browser: Browser, baseURL: string, berkas: string, bypassCSP: boolean): Promise<Hasil> {
  const context = await browser.newContext({ bypassCSP, baseURL, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const p = pantau(page);
  const path = join(FOLDER, berkas);
  const sumber = barisSumber(path);
  const t0 = Date.now();
  const h: Hasil = { berkas, ukuranKb: Math.round(statSync(path).size / 1024), cspDilewati: bypassCSP, terdeteksi: '', berhasil: false, pesan: '', barisApp: null, barisSumber: sumber.baris, caraHitung: sumber.cara, kolom: [], galatKonsol: 0, galatHalaman: 0, detik: 0 };
  try {
    await siap(page);
    const r = await impor(page, path, { nama: 'Uji Asap' });
    h.terdeteksi = r.terdeteksi.replace(/^Terdeteksi: /, '');
    h.barisApp = r.baris;
    h.berhasil = r.baris !== null;
    // Pesan galat dipotong agar tidak memuat kutipan isi berkas.
    h.pesan = h.berhasil ? r.pesan.filter((m) => !/^Tabel Uji Asap diimpor/.test(m)).join(' | ') : (r.galatDialog ?? r.pesan.join(' | ')).split(/Original Line|LINE \d+:/)[0]!.slice(0, 220);
    if (h.berhasil) {
      await pilihTabel(page, 'Uji Asap');
      const tipe = await tipeGrid(page);
      const prof = await profil(page);
      h.kolom = Object.entries(tipe).map(([nama, t]) => {
        const pr = prof.find((x) => x.kolom === nama);
        return { nama, tipe: t, kosongPersen: pr?.kosongPersen ?? '', unik: pr?.unik ?? '' };
      });
    }
  } catch (e) {
    h.pesan = `galat alat uji: ${String(e).split('\n')[0]!.slice(0, 160)}`;
  }
  h.galatKonsol = p.galatKonsol.length;
  h.galatHalaman = p.galatHalaman.length;
  h.detik = Math.round((Date.now() - t0) / 100) / 10;
  await context.close();
  return h;
}

test('uji asap berkas pengguna di uji-data/', async ({ browser, baseURL, browserName }) => {
  test.skip(daftar.length === 0, 'tidak ada berkas pengguna di uji-data/ (taruh CSV, Excel, Parquet, atau JSON di sana)');
  test.setTimeout(daftar.length * 400_000 + 60_000);
  const semua: Hasil[] = [];
  for (const berkas of daftar) {
    const h = await ujiSatu(browser, baseURL!, berkas, false);
    semua.push(h);
    // Impor yang diparse di JavaScript gagal di bawah CSP produksi (T01); ulangi dengan CSP dilewati agar parser tetap teramati.
    if (!h.berhasil && /Content Security Policy/.test(h.pesan) && browserName === 'chromium') semua.push(await ujiSatu(browser, baseURL!, berkas, true));
  }
  const baris: string[] = [`# Uji asap berkas pengguna (${browserName})`, '', `Dijalankan ${new Date().toISOString()}. Laporan ini tidak memuat nilai sel; hanya nama kolom, tipe, dan jumlah.`, ''];
  baris.push('| Berkas | Ukuran | Impor | Baris (aplikasi) | Baris (sumber) | Cocok | Kolom | Galat konsol | Waktu |', '|---|---:|---|---:|---:|---|---:|---:|---:|');
  for (const h of semua) {
    const cocok = h.barisApp === null || h.barisSumber === null ? 'tidak dapat dibandingkan' : h.barisApp === h.barisSumber ? 'ya' : `TIDAK (selisih ${h.barisApp - h.barisSumber})`;
    baris.push(`| ${h.berkas}${h.cspDilewati ? ' (CSP dilewati)' : ''} | ${h.ukuranKb} kB | ${h.berhasil ? 'berhasil' : 'gagal'} | ${h.barisApp ?? '-'} | ${h.barisSumber ?? '-'} | ${cocok} | ${h.kolom.length || '-'} | ${h.galatKonsol + h.galatHalaman} | ${h.detik} s |`);
  }
  for (const h of semua) {
    baris.push('', `## ${h.berkas}${h.cspDilewati ? ' (CSP dilewati)' : ''}`, '');
    if (h.terdeteksi) baris.push(`Terdeteksi: ${h.terdeteksi}.`);
    baris.push(`Cara menghitung baris sumber: ${h.caraHitung}.`);
    if (h.pesan) baris.push(`Pesan aplikasi: ${h.pesan}`);
    if (h.kolom.length) {
      baris.push('', '| Kolom | Tipe terdeteksi | % kosong | ≈ nilai unik |', '|---|---|---:|---:|');
      for (const k of h.kolom) baris.push(`| ${k.nama.replace(/\|/g, '\\|')} | ${k.tipe} | ${k.kosongPersen} | ${k.unik} |`);
    }
  }
  mkdirSync(HASIL, { recursive: true });
  writeFileSync(join(HASIL, 'uji-asap.md'), baris.join('\n') + '\n');
  for (const h of semua.filter((x) => !x.cspDilewati || x.berhasil)) {
    if (h.berhasil && h.barisSumber !== null) expect.soft(h.barisApp, `${h.berkas}: jumlah baris sama dengan sumber`).toBe(h.barisSumber);
    expect.soft(h.galatHalaman, `${h.berkas}: galat halaman`).toBe(0);
  }
  for (const h of semua.filter((x) => !x.cspDilewati)) expect.soft(h.berhasil, `${h.berkas}: impor berhasil (${h.pesan})`).toBe(true);
});
