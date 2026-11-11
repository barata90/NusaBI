import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { tableFromIPC } from 'apache-arrow';

/**
 * Alat bantu uji lapangan: menunggu sinyal eksplisit aplikasi (status engine, overlay proses,
 * `data-status`/`data-chart-ready`), mencatat galat konsol dan permintaan jaringan, membaca isi tabel
 * dari laporan tersimpan (Arrow IPC), dan mencatat hasil pengamatan ke uji-data/hasil.
 */

const here = dirname(fileURLToPath(import.meta.url));
export const AKAR = join(here, '..', '..');
export const DATA = join(here, 'data');
export const HASIL = join(AKAR, 'uji-data', 'hasil');
export const BESAR = join(AKAR, 'uji-data', 'generated');

export const dataFile = (name: string) => join(DATA, name);
export const bacaJson = <T = unknown>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

/** Catatan pengamatan (satu baris JSON per catatan) untuk bahan laporan temuan. */
export function catat(area: string, judul: string, isi: unknown): void {
  if (!existsSync(HASIL)) mkdirSync(HASIL, { recursive: true });
  appendFileSync(join(HASIL, 'catatan.jsonl'), JSON.stringify({ waktu: new Date().toISOString(), area, judul, isi }) + '\n');
}

export interface Pantauan {
  galatKonsol: string[];
  galatHalaman: string[];
  pelanggaranCsp: string[];
  permintaanLuar: string[];
}

/** Memasang pencatat galat konsol, galat halaman, pelanggaran CSP, dan permintaan ke host luar. */
export function pantau(page: Page): Pantauan {
  const p: Pantauan = { galatKonsol: [], galatHalaman: [], pelanggaranCsp: [], permintaanLuar: [] };
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Content Security Policy|Refused to/i.test(text)) p.pelanggaranCsp.push(text);
    else p.galatKonsol.push(text);
  });
  page.on('pageerror', (e) => p.galatHalaman.push(e.message));
  page.on('request', (r) => {
    const url = r.url();
    if (/^(blob:|data:)/.test(url)) return;
    const host = new URL(url).host;
    if (!/^localhost(:\d+)?$/.test(host)) p.permintaanLuar.push(url);
  });
  return p;
}

export async function siap(page: Page, path = '/'): Promise<void> {
  await page.goto(path);
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 90_000 });
}

export const nav = (page: Page, name: string | RegExp) => page.getByRole('navigation').getByRole('button', { name });

export async function tidakSibuk(page: Page, timeout = 120_000): Promise<void> {
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0, { timeout });
}

/** Teks semua notifikasi (toast) yang sedang tampil. */
export async function toasts(page: Page): Promise<string[]> {
  return page.locator('[role="status"][aria-live="polite"] p').allTextContents();
}

export async function tutupToasts(page: Page): Promise<void> {
  const tombol = page.locator('[role="status"][aria-live="polite"] button');
  for (let i = (await tombol.count()) - 1; i >= 0; i--) await tombol.nth(i).click().catch(() => undefined);
}

export interface HasilImpor {
  terdeteksi: string;
  pratinjau: Array<{ nama: string; tipe: string }>;
  galatDialog: string | null;
  pesan: string[];
  baris: number | null;
}

export interface OpsiImpor {
  nama?: string;
  /** Dipanggil saat dialog terbuka (setelah pratinjau pertama) untuk mengubah opsi. */
  atur?(dialog: Locator): Promise<void>;
  /** Hanya membuka dialog dan mengambil pratinjau, lalu membatalkan. */
  batal?: boolean;
}

/** Mengimpor satu berkas lewat input berkas dan dialog impor; mengembalikan apa yang tampil ke pengguna. */
export async function impor(page: Page, berkas: string | { name: string; mimeType: string; buffer: Buffer }, opsi: OpsiImpor = {}): Promise<HasilImpor> {
  await tutupToasts(page);
  await page.getByTestId('import-input').setInputFiles(berkas);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const siapPratinjau = async () => {
    await expect(dialog.locator('table, [role="alert"]').first()).toBeVisible({ timeout: 60_000 });
  };
  await siapPratinjau();
  if (opsi.atur) {
    await opsi.atur(dialog);
    await expect(dialog.getByText('Membaca file…')).toHaveCount(0, { timeout: 60_000 });
    await siapPratinjau();
  }
  if (opsi.nama) await dialog.getByLabel('Nama tabel').fill(opsi.nama);
  const galatDialog = (await dialog.locator('[role="alert"]').count()) ? await dialog.locator('[role="alert"]').first().innerText() : null;
  const terdeteksi = (await dialog.getByText(/^Terdeteksi:/).count()) ? await dialog.getByText(/^Terdeteksi:/).innerText() : '';
  const pratinjau = await dialog.locator('thead th').evaluateAll((ths) =>
    ths.map((th) => {
      const spans = th.querySelectorAll(':scope > span');
      return { nama: spans[0]?.textContent?.trim() ?? '', tipe: spans[1]?.textContent?.trim() ?? '' };
    }),
  );
  if (opsi.batal || galatDialog) {
    await dialog.getByRole('button', { name: 'Batal' }).click();
    await expect(dialog).toHaveCount(0);
    return { terdeteksi, pratinjau, galatDialog, pesan: [], baris: null };
  }
  await page.getByTestId('import-confirm').click();
  // Impor yang gagal membiarkan dialog terbuka dan menampilkan notifikasi galat.
  const gagal = page.locator('[role="status"][aria-live="polite"] p', { hasText: /^Impor gagal/ });
  await expect(async () => {
    expect((await dialog.count()) === 0 || (await gagal.count()) > 0).toBe(true);
  }).toPass({ timeout: 300_000 });
  await tidakSibuk(page, 300_000);
  const pesan = await toasts(page);
  if (await dialog.count()) {
    await dialog.getByRole('button', { name: 'Batal' }).click();
    await expect(dialog).toHaveCount(0);
    return { terdeteksi, pratinjau, galatDialog, pesan, baris: null };
  }
  const m = pesan.join(' | ').match(/diimpor: ([\d.]+) baris/);
  return { terdeteksi, pratinjau, galatDialog, pesan, baris: m ? Number(m[1]!.replace(/\./g, '')) : null };
}

// -----------------------------------------------------------------------------
// Membaca laporan tersimpan

export interface TabelTersimpan {
  nama: string;
  baris: number;
  kolom: Array<{ nama: string; tipeArrow: string; tipeModel: string; sqlType: string }>;
  nilai: Record<string, unknown[]>;
}

export interface LaporanTersimpan {
  ukuranByte: number;
  json: Record<string, unknown>;
  tabel: Record<string, TabelTersimpan>;
}

async function unduhanKeBuffer(download: Download): Promise<Buffer> {
  const path = await download.path();
  return readFileSync(path);
}

/** Menyimpan laporan lewat dialog Simpan (Ctrl+S) dan mengembalikan isi berkasnya. */
export async function simpanLaporan(page: Page, opsi: { nama?: string; sertakanData?: boolean } = {}): Promise<{ buffer: Buffer; namaBerkas: string }> {
  await tutupToasts(page);
  await page.locator('header').getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Simpan laporan…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  if (opsi.nama) await dialog.getByLabel('Nama file').fill(opsi.nama);
  const embed = dialog.getByRole('checkbox', { name: /Sertakan data di dalam file/ });
  if (opsi.sertakanData !== undefined) await embed.setChecked(opsi.sertakanData);
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 300_000 }), page.getByTestId('save-confirm').click()]);
  const buffer = await unduhanKeBuffer(download);
  await tidakSibuk(page, 300_000);
  return { buffer, namaBerkas: download.suggestedFilename() };
}

/** Mengurai laporan .nusabi.json dan membuka data tertanam (Arrow IPC + gzip + base64) per tabel. */
export function uraiLaporan(buffer: Buffer): LaporanTersimpan {
  const json = JSON.parse(buffer.toString('utf8')) as {
    model: { tables: Array<{ id: string; name: string; columns: Array<{ name: string; dataType: string; sqlType: string }>; rawColumns?: Array<{ name: string; dataType: string; sqlType: string }> }> };
    data?: Record<string, { rows: number; payload: string }>;
  };
  const tabel: Record<string, TabelTersimpan> = {};
  for (const t of json.model.tables) {
    const d = json.data?.[t.id];
    if (!d) continue;
    const arrow = tableFromIPC(gunzipSync(Buffer.from(d.payload, 'base64')));
    const nilai: Record<string, unknown[]> = {};
    const meta = t.rawColumns ?? t.columns;
    const kolom = arrow.schema.fields.map((f) => {
      const vec = arrow.getChild(f.name)!;
      nilai[f.name] = Array.from({ length: arrow.numRows }, (_, i) => normalkan(vec.get(i), String(f.type)));
      const m = meta.find((c) => c.name === f.name);
      return { nama: f.name, tipeArrow: String(f.type), tipeModel: m?.dataType ?? '?', sqlType: m?.sqlType ?? '?' };
    });
    tabel[t.name] = { nama: t.name, baris: arrow.numRows, kolom, nilai };
  }
  return { ukuranByte: buffer.length, json: json as unknown as Record<string, unknown>, tabel };
}

function normalkan(v: unknown, tipe: string): unknown {
  if (v === null || v === undefined) return null;
  if (/^Date/.test(tipe)) return new Date(Number(v)).toISOString().slice(0, 10);
  if (/^Timestamp/.test(tipe)) return new Date(Number(v)).toISOString().slice(0, 19).replace('T', ' ');
  if (typeof v === 'bigint') return v;
  if (/^Decimal/.test(tipe)) return Number(String(v)) / 10 ** Number(tipe.match(/,\s*(\d+)/)?.[1] ?? 0);
  return v;
}

export interface Ringkasan {
  kosong: number;
  jumlah?: number;
  min?: number | string | null;
  maks?: number | string | null;
  unik?: number;
}

/** Ringkasan kolom dari nilai yang tersimpan (jumlah, min, maks, kosong) untuk dibandingkan dengan oracle. */
export function ringkas(nilai: unknown[]): Ringkasan {
  const isi = nilai.filter((v) => v !== null && v !== '');
  const kosong = nilai.length - isi.length;
  if (isi.length && isi.every((v) => typeof v === 'number' || typeof v === 'bigint')) {
    const angka = isi.map((v) => Number(v));
    return { kosong, jumlah: angka.reduce((a, b) => a + b, 0), min: Math.min(...angka), maks: Math.max(...angka), unik: new Set(isi.map(String)).size };
  }
  const teks = isi.map(String).sort();
  return { kosong, min: teks[0] ?? null, maks: teks[teks.length - 1] ?? null, unik: new Set(teks).size };
}

export const dekat = (a: number | undefined | null, b: number | undefined | null, tol = 0.005) =>
  a !== undefined && a !== null && b !== undefined && b !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b) * 1e-6 + 1);

/** Mengurai angka berformat Indonesia ("1.234,56", "12,5%", "Rp 1,2 jt" tidak didukung) menjadi number. */
export function angkaId(teks: string): number | null {
  const t = teks.replace(/ | /g, ' ').trim();
  if (!t || /kosong/i.test(t)) return null;
  const persen = t.endsWith('%');
  const bersih = t.replace(/^Rp\s*/, '').replace(/%$/, '').replace(/\s/g, '').replace(/\./g, '').replace(',', '.').replace(/−/g, '-');
  const n = Number(bersih);
  if (!Number.isFinite(n)) return null;
  return persen ? n / 100 : n;
}

// -----------------------------------------------------------------------------
// Tampilan Data

export async function pilihTabel(page: Page, nama: string): Promise<void> {
  await nav(page, 'Data').click();
  await page.getByRole('complementary', { name: 'Tabel' }).getByRole('button', { name: new RegExp(`^${nama.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`) }).first().click();
  await expect(page.locator('#table-name')).toHaveValue(nama);
}

export interface BarisProfil {
  kolom: string;
  min: string;
  maks: string;
  unik: string;
  rataRata: string;
  kosongPersen: string;
}

/** Membuka profil kolom tabel terpilih dan membaca isinya seperti yang tampil ke pengguna. */
export async function profil(page: Page): Promise<BarisProfil[]> {
  const tombol = page.getByRole('button', { name: /^Profil kolom$|^Sembunyikan profil$/ });
  if ((await tombol.getAttribute('aria-pressed')) !== 'true') await tombol.click();
  const panel = page.getByRole('complementary', { name: 'Profil kolom' });
  await expect(panel.locator('tbody tr').first()).toBeVisible({ timeout: 60_000 });
  return panel.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => {
      const td = Array.from(tr.querySelectorAll('td')).map((x) => (x.getAttribute('title') ?? x.textContent ?? '').trim());
      return { kolom: tr.querySelector('td')?.textContent?.trim() ?? '', min: td[1] ?? '', maks: td[2] ?? '', unik: td[3] ?? '', rataRata: td[4] ?? '', kosongPersen: td[5] ?? '' };
    }),
  );
}

/** Tipe kolom seperti yang tampil di header grid (nama → "Kolom X, tipe Y…"). */
export async function tipeGrid(page: Page): Promise<Record<string, string>> {
  const grid = page.getByTestId('data-grid');
  const out: Record<string, string> = {};
  // Grid memvirtualkan kolom; gulir mendatar sampai semua header terbaca.
  const lebar = await grid.evaluate((el) => el.scrollWidth);
  for (let x = 0; x <= lebar; x += 600) {
    await grid.evaluate((el, left) => el.scrollTo({ left }), x);
    await page.waitForTimeout(50);
    const labels = await grid.locator('button[role="columnheader"]').evaluateAll((bs) => bs.map((b) => [b.getAttribute('title') ?? '', b.getAttribute('aria-label') ?? '']));
    for (const [title, label] of labels) {
      const nama = title!.replace(/ · [^·]*$/, '');
      const tipe = label!.match(/, tipe (.+?)\. Tekan/)?.[1] ?? '';
      out[nama] = `${tipe} [${title!.split(' · ').pop()}]`;
    }
  }
  await grid.evaluate((el) => el.scrollTo({ left: 0 }));
  return out;
}

/** Teks sel grid data pada baris (berbasis 0) untuk kolom-kolom yang sedang terlihat. */
export async function selGrid(page: Page, baris: number): Promise<string[]> {
  const row = page.getByTestId('data-grid').locator(`[role="row"][aria-rowindex="${baris + 2}"]`);
  await expect(row.locator('[role="gridcell"]').first()).not.toHaveText('', { timeout: 30_000 });
  return row.locator('[role="gridcell"]').allTextContents();
}

export interface HasilUbahTipe {
  status: string;
  diterapkan: boolean;
}

/** Mengubah tipe kolom lewat header grid; mengembalikan laporan konversi yang tampil di dialog. */
export async function ubahTipe(page: Page, kolom: string, tipe: string, format?: string, terapkan = true): Promise<HasilUbahTipe> {
  const grid = page.getByTestId('data-grid');
  await grid.locator(`button[role="columnheader"][title^="${kolom} · "]`).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#type-select').selectOption({ label: tipe });
  if (format) await dialog.locator('#date-format').selectOption(format);
  await expect(dialog.getByText('Memeriksa nilai…')).toHaveCount(0);
  const status = await dialog.locator('[role="status"]').innerText();
  const tombol = dialog.getByRole('button', { name: 'Ubah tipe' });
  if (terapkan && (await tombol.isEnabled())) {
    await tombol.click();
    await expect(dialog).toHaveCount(0);
    await tidakSibuk(page);
    return { status, diterapkan: true };
  }
  await dialog.getByRole('button', { name: 'Batal' }).click();
  await expect(dialog).toHaveCount(0);
  return { status, diterapkan: false };
}

/** Berkas kecil dari isi teks (untuk kasus yang dibuat di tempat). */
export const berkasTeks = (name: string, isi: string | Buffer, mimeType = 'text/csv') => ({ name, mimeType, buffer: Buffer.isBuffer(isi) ? isi : Buffer.from(isi) });

export interface OracleKolom {
  tipe: string;
  kosong?: number;
  jumlah?: number;
  min?: number | string | null;
  maks?: number | string | null;
  unik?: number;
  contoh?: string[];
}

/** Membandingkan satu kolom tersimpan dengan oracle; mengembalikan daftar selisih (kosong = cocok). */
export function bandingkanKolom(nilai: unknown[] | undefined, o: OracleKolom): string[] {
  if (!nilai) return ['kolom tidak ada'];
  const beda: string[] = [];
  const r = ringkas(nilai);
  if (o.kosong !== undefined && r.kosong !== o.kosong) beda.push(`kosong ${r.kosong} ≠ ${o.kosong}`);
  if (o.tipe === 'angka') {
    if (r.jumlah === undefined) return [...beda, `bukan angka (contoh: ${String(nilai.find((v) => v !== null))})`];
    if (Math.abs(r.jumlah - o.jumlah!) > Math.max(0.01, Math.abs(o.jumlah!) * 1e-9)) beda.push(`jumlah ${r.jumlah} ≠ ${o.jumlah}`);
    if (Number(r.min) !== Number(o.min)) beda.push(`min ${r.min} ≠ ${o.min}`);
    if (Number(r.maks) !== Number(o.maks)) beda.push(`maks ${r.maks} ≠ ${o.maks}`);
  } else if (o.tipe === 'tanggal') {
    if (r.min !== o.min) beda.push(`min ${r.min} ≠ ${o.min}`);
    if (r.maks !== o.maks) beda.push(`maks ${r.maks} ≠ ${o.maks}`);
  } else if (o.tipe === 'teks') {
    if (o.unik !== undefined && r.unik !== o.unik) beda.push(`unik ${r.unik} ≠ ${o.unik}`);
    if (o.contoh) {
      const app = nilai.slice(0, o.contoh.length).map((v) => (v === null ? '' : String(v)));
      if (JSON.stringify(app) !== JSON.stringify(o.contoh)) beda.push(`nilai awal ${JSON.stringify(app)} ≠ ${JSON.stringify(o.contoh)}`);
    }
  }
  return beda;
}

/**
 * Menyimpan gambar bukti kecil untuk temuan (JPEG, skala CSS). Hanya ditulis bila UJI_BUKTI=1,
 * ke docs/uji-lapangan/img/<id>.jpg, agar jalan ulang biasa tidak mengubah berkas yang di-commit.
 */
export async function bukti(page: Page, id: string, target?: Locator): Promise<void> {
  if (process.env.UJI_BUKTI !== '1') return;
  const dir = join(AKAR, 'docs', 'uji-lapangan', 'img');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const opsi = { path: join(dir, `${id}.jpg`), type: 'jpeg' as const, quality: 55, scale: 'css' as const };
  if (target) await target.screenshot(opsi).catch(() => page.screenshot(opsi));
  else await page.screenshot(opsi);
}
