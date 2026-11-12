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
  // bigint (mis. kolom BIGINT dari laporan tersimpan) dicatat sebagai teks digit agar tetap persis.
  const baris = JSON.stringify({ waktu: new Date().toISOString(), area, judul, isi }, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  appendFileSync(join(HASIL, 'catatan.jsonl'), baris + '\n');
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
  const t = teks.replace(/\u00a0|\u202f/g, ' ').trim();
  if (!t || /kosong/i.test(t)) return null;
  const persen = t.endsWith('%');
  const bersih = t.replace(/^Rp\s*/, '').replace(/%$/, '').replace(/\s/g, '').replace(/\./g, '').replace(',', '.').replace(/\u2212/g, '-');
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

// -----------------------------------------------------------------------------
// Model dan laporan (dibangun lewat antarmuka)

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Mengimpor beberapa berkas data model berurutan dengan nama tabel yang diberikan. */
export async function imporBanyak(page: Page, daftar: Array<[berkas: string, nama: string]>): Promise<void> {
  for (const [berkas, nama] of daftar) {
    const h = await impor(page, dataFile(berkas), { nama });
    expect(h.baris, `impor ${berkas}: ${h.galatDialog ?? h.pesan.join(' | ')}`).not.toBeNull();
  }
}

export interface HasilRelasi {
  status: string[];
  dibuat: boolean;
  pesan: string[];
}

/** Mengisi formulir relasi di tampilan Model, menekan Periksa, lalu (opsional) Buat relasi. */
export async function relasi(page: Page, dari: [tabel: string, kolom: string], ke: [tabel: string, kolom: string], buat = true): Promise<HasilRelasi> {
  await nav(page, 'Model').click();
  await tutupToasts(page);
  await page.locator('#rel-from-t').selectOption({ label: dari[0] });
  await page.locator('#rel-from-c').selectOption(dari[1]);
  await page.locator('#rel-to-t').selectOption({ label: ke[0] });
  await page.locator('#rel-to-c').selectOption(ke[1]);
  await page.getByRole('button', { name: 'Periksa' }).click();
  const kotak = page.locator('fieldset [role="status"]');
  await expect(kotak).toBeVisible();
  const status = await kotak.locator('p').allTextContents();
  const tombol = page.getByRole('button', { name: 'Buat relasi' });
  let dibuat = false;
  if (buat && (await tombol.isEnabled())) {
    const sebelum = await daftarRelasi(page);
    await tombol.click();
    await expect(async () => expect((await daftarRelasi(page)).length).toBe(sebelum.length + 1)).toPass({ timeout: 15_000 });
    dibuat = true;
  }
  return { status, dibuat, pesan: await toasts(page) };
}

/** Daftar relasi di tampilan Model sebagai teks "Tabel[kolom] → Tabel[kolom] (Aktif|Nonaktif)". */
export async function daftarRelasi(page: Page): Promise<string[]> {
  return page.locator('section[aria-labelledby="rel-title"] ul > li').evaluateAll((lis) =>
    lis.map((li) => {
      const s = li.querySelectorAll('span.font-medium');
      const status = li.querySelector('button[aria-pressed]')?.textContent?.trim() ?? '';
      return `${s[0]?.textContent?.trim()} → ${s[1]?.textContent?.trim()} (${status})`;
    }),
  );
}

export async function deteksiRelasi(page: Page): Promise<string[]> {
  await nav(page, 'Model').click();
  await tutupToasts(page);
  await page.getByRole('button', { name: 'Deteksi otomatis' }).click();
  await tidakSibuk(page);
  await expect(page.locator('[role="status"][aria-live="polite"] p').first()).toBeVisible();
  return toasts(page);
}

export interface DefMeasure {
  nama: string;
  ekspresi: string;
  tabel?: string;
}

/** Membuat measure lewat editor; mengembalikan pesan galat (bila ada) dan nilai pratinjau. */
export async function buatMeasure(page: Page, m: DefMeasure, simpan = true): Promise<{ galat: string | null; pratinjau: string | null; tersimpan: boolean }> {
  await nav(page, 'Model').click();
  await page.getByTestId('new-measure').click();
  await page.getByLabel('Nama', { exact: true }).fill(m.nama);
  if (m.tabel) await page.locator('#m-table').selectOption({ label: m.tabel });
  await page.getByTestId('measure-expression').fill(m.ekspresi);
  const valid = page.getByTestId('measure-valid');
  const galatEl = page.getByTestId('measure-error');
  // Validasi di-debounce 250 ms; tunggu sampai keadaan stabil untuk ekspresi terakhir.
  await page.waitForTimeout(450);
  // Ekspresi kosong tidak menampilkan status apa pun, jadi ketiadaan status bukan galat alat uji.
  await valid.or(galatEl).first().waitFor({ timeout: 5_000 }).catch(() => undefined);
  const galat = (await galatEl.count()) ? (await galatEl.innerText()).trim() : null;
  let pratinjau: string | null = null;
  if (!galat && (await valid.count())) {
    const pv = page.getByTestId('measure-preview');
    // Pratinjau tidak muncul bila query gagal saat dijalankan (galatnya ditelan editor).
    await pv.waitFor({ timeout: 4_000 }).catch(() => undefined);
    pratinjau = (await pv.count()) ? (await pv.innerText()).trim() : null;
  }
  let tersimpan = false;
  const tombol = page.getByTestId('save-measure');
  if (simpan && !galat && (await tombol.isEnabled())) {
    await tombol.click();
    await expect(page.locator('[role="status"][aria-live="polite"] p', { hasText: `Measure ${m.nama} disimpan` }).first()).toBeVisible();
    tersimpan = true;
  }
  return { galat, pratinjau, tersimpan };
}

/** Menambah visual dari panel Visualisasi; visual baru langsung terpilih. */
export async function tambahVisual(page: Page, jenis: string): Promise<Locator> {
  const semua = page.locator('[data-visual-id]');
  const sebelum = await semua.evaluateAll((els) => els.map((e) => e.getAttribute('data-visual-id')));
  await page.getByTestId(`add-${jenis}`).click();
  await expect(semua).toHaveCount(sebelum.length + 1);
  const sesudah = await semua.evaluateAll((els) => els.map((e) => e.getAttribute('data-visual-id')));
  const id = sesudah.find((x) => !sebelum.includes(x))!;
  return page.locator(`[data-visual-id="${id}"]`);
}

/** Menambahkan field ke sumur visual terpilih lewat menu "+" di panel Data (alternatif keyboard). */
export async function tambahField(page: Page, tabel: string | null, field: string, sumur: string): Promise<void> {
  const panel = page.getByRole('complementary', { name: 'Data' });
  const cakupan = tabel
    ? panel.locator('div.mb-1').filter({ has: page.locator('button[aria-expanded]', { hasText: new RegExp(`^${esc(tabel)}$`) }) })
    : panel;
  const baris = cakupan.getByTestId(`field-${field}`).first().locator('..');
  await baris.scrollIntoViewIfNeeded();
  await baris.hover();
  await baris.getByRole('button', { name: `Tambahkan ${field} ke`, exact: false }).click();
  await page.getByRole('menuitem', { name: sumur, exact: true }).click();
}

export async function visualSiap(visual: Locator, timeout = 60_000): Promise<void> {
  await expect(visual).toHaveAttribute('data-status', 'ready', { timeout });
}

export interface IsiTabel {
  kepala: string[];
  baris: string[][];
  total: string[] | null;
}

/** Membaca visual tabel (baris divirtualkan: digulir sampai semua baris terbaca). */
export async function bacaTabel(visual: Locator): Promise<IsiTabel> {
  await visualSiap(visual);
  const tabel = visual.locator('[role="table"]');
  const kepala = await tabel.locator('[role="columnheader"]').evaluateAll((els) => els.map((e) => e.textContent!.replace(/[▲▼]/g, '').trim()));
  const jumlah = Number((await tabel.getAttribute('aria-rowcount')) ?? '1') - 1;
  const terkumpul = new Map<number, string[]>();
  const gulir = tabel.locator('> div').first();
  for (let top = 0; terkumpul.size < jumlah && top < jumlah * 30 + 600; top += 240) {
    await gulir.evaluate((el, y) => el.scrollTo({ top: y }), top);
    await visual.page().waitForTimeout(40);
    const batch = await tabel.locator('[role="row"][aria-rowindex]').evaluateAll((rows) =>
      rows.map((r) => [Number(r.getAttribute('aria-rowindex')), Array.from(r.querySelectorAll('[role="cell"]')).map((c) => c.textContent!.trim())] as [number, string[]]),
    );
    for (const [i, sel] of batch) terkumpul.set(i, sel);
  }
  await gulir.evaluate((el) => el.scrollTo({ top: 0 }));
  const baris = [...terkumpul.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  const totalRow = tabel.locator(':scope > [role="row"]');
  const total = (await totalRow.count()) ? await totalRow.locator('[role="cell"]').allTextContents() : null;
  return { kepala, baris, total: total?.map((s) => s.trim()) ?? null };
}

export interface IsiMatriks {
  kepala: string[];
  /** Baris: label, level (1 = teratas), dan sel nilai. */
  baris: Array<{ label: string; level: number; sel: string[] }>;
  total: string[] | null;
}

export async function bacaMatriks(visual: Locator): Promise<IsiMatriks> {
  await visualSiap(visual);
  const t = visual.locator('table');
  const kepala = await t.locator('thead tr').first().locator('th').allTextContents();
  const baris = await t.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => {
      const th = tr.querySelector('th') as HTMLElement;
      const level = Math.round((parseFloat(th.style.paddingLeft || '8') - 8) / 16) + 1;
      return { label: th.textContent!.replace(/[▾▸]/g, '').trim(), level, sel: Array.from(tr.querySelectorAll('td')).map((td) => td.textContent!.trim()) };
    }),
  );
  const total = (await t.locator('tfoot tr').count()) ? await t.locator('tfoot tr td').allTextContents() : null;
  return { kepala: kepala.map((s) => s.trim()), baris, total: total?.map((s) => s.trim()) ?? null };
}

/** Nilai tampil vs oracle: toleransi mengikuti jumlah desimal yang ditampilkan format otomatis. */
export function cocokAngka(tampil: string, oracle: number | null): boolean {
  const v = angkaId(tampil);
  if (oracle === null) return v === null;
  if (v === null) return false;
  const desimal = (tampil.split(',')[1] ?? '').replace(/\D/g, '').length;
  const tol = 0.5 * 10 ** -desimal + Math.abs(oracle) * 1e-9 + 1e-9;
  return Math.abs(v - oracle) <= tol * 1.02;
}

/** Nilai lengkap kartu (atribut title; teks kartu memakai satuan ringkas). */
export async function nilaiKartu(visual: Locator): Promise<string> {
  await visualSiap(visual);
  return (await visual.locator('div[title]').first().getAttribute('title')) ?? '';
}

/** Membaca "Lihat sebagai tabel" pada grafik lalu mengembalikan grafik ke tampilan semula. */
export async function dataGrafik(visual: Locator): Promise<{ kepala: string[]; baris: string[][] }> {
  await visualSiap(visual);
  await visual.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  const t = visual.locator('table');
  await expect(t).toBeVisible();
  const kepala = (await t.locator('thead th').allTextContents()).map((s) => s.trim());
  const baris = await t.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent!.trim())));
  await visual.getByRole('button', { name: 'Lihat sebagai grafik' }).click();
  return { kepala, baris };
}

export async function tambahHalaman(page: Page, nama: string): Promise<void> {
  const tab = page.getByRole('tab');
  const n = await tab.count();
  await page.getByRole('button', { name: 'Tambah halaman' }).click();
  await expect(tab).toHaveCount(n + 1);
  await tab.nth(n).dblclick();
  const input = page.getByLabel('Ganti nama halaman');
  await input.fill(nama);
  await input.press('Enter');
  await expect(page.getByRole('tab', { name: nama, exact: true })).toHaveAttribute('aria-selected', 'true');
}

export async function gantiNamaHalaman(page: Page, lama: string, baru: string): Promise<void> {
  await page.getByRole('tab', { name: lama, exact: true }).dblclick();
  const input = page.getByLabel('Ganti nama halaman');
  await input.fill(baru);
  await input.press('Enter');
}

export async function pilihSlicer(visual: Locator, nilai: string, pilih = true): Promise<void> {
  await visual.getByRole('option', { name: nilai, exact: true }).locator('input').setChecked(pilih);
}
