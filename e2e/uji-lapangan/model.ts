import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { HASIL, bacaJson, buatMeasure, daftarRelasi, dataFile, deteksiRelasi, imporBanyak, nav, relasi, simpanLaporan, tidakSibuk, toasts, tutupToasts, type DefMeasure } from './bantu';

/**
 * Model uji bersama (area C sampai G): fakta Transaksi, dimensi Produk dan Cabang, snowflake Kategori,
 * tabel tanggal Kalender yang dibuat di aplikasi, relasi nonaktif tanggal kirim, dan 21 measure yang
 * lazim dipakai analis. Semuanya dibuat lewat antarmuka. Nilai pembanding ada di oracle-model.json.
 */

export type Sel = Record<string, number | string | null>;
export interface OracleModel {
  ambang: { tinggi: number; sedang: number };
  baris: Record<string, number>;
  yatim: { kode_tidak_ada: number; kode_kosong: number; kirim_di_luar_kalender: number };
  konteks: Record<string, { nama: string; tanggal: Record<string, Sel>; kategori: Record<string, Sel>; divisi: Record<string, Sel>; pulau: Record<string, Sel>; cabang: Record<string, Sel> }>;
  ganti_sumber: { baru: { baris: number; total_nilai: number; per_kategori: Record<string, number> }; tanpa_diskon: { baris: number; total_nilai: number } };
}
export const ORACLE = bacaJson<OracleModel>(dataFile('oracle-model.json'));

export const TABEL: Array<[string, string]> = [
  ['m_transaksi.csv', 'Transaksi'],
  ['m_produk.csv', 'Produk'],
  ['m_kategori.csv', 'Kategori'],
  ['m_cabang.csv', 'Cabang'],
];

const T = 'Kalender[Tanggal]';
const LY = `CALCULATE([Total Nilai], SAMEPERIODLASTYEAR(${T}))`;
const PM = `CALCULATE([Total Nilai], DATEADD(${T}, -1, MONTH))`;
const JENDELA = `DATESBETWEEN(${T}, EOMONTH(MAX(${T}), -3) + 1, EOMONTH(MAX(${T}), 0))`;

/** Measure yang lazim dipakai analis Power BI/Excel; nama sama dengan kunci oracle. */
export const MEASURES: DefMeasure[] = [
  { nama: 'Total Nilai', ekspresi: 'SUM(Transaksi[nilai])' },
  { nama: 'Rata-rata Nilai', ekspresi: 'AVERAGE(Transaksi[nilai])' },
  { nama: 'Jumlah Transaksi', ekspresi: 'COUNTROWS(Transaksi)' },
  { nama: 'Produk Terjual', ekspresi: 'DISTINCTCOUNT(Transaksi[kode_produk])' },
  { nama: 'Nilai per Unit', ekspresi: 'DIVIDE([Total Nilai], SUM(Transaksi[qty]))' },
  { nama: 'Porsi dari Semua', ekspresi: 'DIVIDE([Total Nilai], CALCULATE([Total Nilai], ALL(Transaksi)))' },
  { nama: 'Porsi Total Visual', ekspresi: 'DIVIDE([Total Nilai], CALCULATE([Total Nilai], ALLSELECTED()))' },
  { nama: 'Nilai Retur', ekspresi: 'CALCULATE(SUM(Transaksi[nilai]), Transaksi[qty] < 0)' },
  { nama: 'Nilai Diskon Besar', ekspresi: 'CALCULATE([Total Nilai], Transaksi[diskon] >= 0.2)' },
  { nama: 'Nilai Divisi Peralatan', ekspresi: 'CALCULATE([Total Nilai], Kategori[divisi] = "Peralatan")' },
  { nama: 'Nilai per Cabang Aktif', ekspresi: 'VAR total = [Total Nilai]\nVAR n = DISTINCTCOUNT(Transaksi[id_cabang])\nRETURN DIVIDE(total, n)' },
  {
    nama: 'Kelas Nilai',
    ekspresi: `SWITCH(TRUE(), [Total Nilai] >= ${ORACLE.ambang.tinggi}, "Tinggi", [Total Nilai] >= ${ORACLE.ambang.sedang}, "Sedang", "Rendah")`,
  },
  { nama: 'Nilai menurut Tgl Kirim', ekspresi: `CALCULATE([Total Nilai], USERELATIONSHIP(Transaksi[tanggal_kirim], ${T}))` },
  { nama: 'Nilai Kumulatif', ekspresi: `VAR Akhir = MAX(${T})\nRETURN CALCULATE([Total Nilai], DATESBETWEEN(${T}, BLANK(), Akhir))` },
  { nama: 'Nilai YTD', ekspresi: `TOTALYTD([Total Nilai], ${T})` },
  { nama: 'Nilai MTD', ekspresi: `TOTALMTD([Total Nilai], ${T})` },
  { nama: 'Nilai Tahun Lalu', ekspresi: LY },
  { nama: 'YoY %', ekspresi: `IF(ISBLANK([Total Nilai]), BLANK(), DIVIDE([Total Nilai] - ${LY}, ${LY}))` },
  { nama: 'MoM %', ekspresi: `IF(ISBLANK([Total Nilai]), BLANK(), DIVIDE([Total Nilai] - ${PM}, ${PM}))` },
  {
    nama: 'Rata-rata 3 Bulan',
    ekspresi: `DIVIDE(CALCULATE([Total Nilai], ${JENDELA}), CALCULATE(DATEDIFF(MIN(${T}), MAX(${T}), MONTH) + 1, ${JENDELA}))`,
  },
  { nama: 'Rata-rata Bulanan', ekspresi: 'AVERAGEX(VALUES(Kalender[Tahun-Bulan]), [Total Nilai])' },
];

/** Measure yang nilainya bergantung pada tanggal (tidak dibandingkan di bawah slicer tahun; lihat oracle). */
export const MEASURE_WAKTU = ['Nilai menurut Tgl Kirim', 'Nilai Kumulatif', 'Nilai YTD', 'Nilai MTD', 'Nilai Tahun Lalu', 'YoY %', 'MoM %', 'Rata-rata 3 Bulan', 'Rata-rata Bulanan'];

export interface HasilBangun {
  relasi: string[];
  pesanKalender: string[];
  relasiKirim: { status: string[]; dibuat: boolean };
  measure: Array<{ nama: string; galat: string | null; pratinjau: string | null; tersimpan: boolean }>;
}

/** Membuat tabel tanggal dari Transaksi[tanggal] lewat dialog (tahun penuh, relasi otomatis). */
export async function buatKalender(page: Page): Promise<string[]> {
  await nav(page, 'Data').click();
  await tutupToasts(page);
  await page.getByTestId('new-calendar').click();
  const dialog = page.getByRole('dialog');
  const opsi = await dialog.getByTestId('calendar-source').locator('option').evaluateAll((os) => os.map((o) => [(o as HTMLOptionElement).value, o.textContent ?? '']));
  const pilih = opsi.find(([, teks]) => /Transaksi/.test(teks!) && /tanggal/.test(teks!) && !/kirim/.test(teks!))!;
  await dialog.getByTestId('calendar-source').selectOption(pilih[0]!);
  await expect(dialog.getByTestId('calendar-range')).toContainText('Rentang:');
  await dialog.getByTestId('calendar-create').click();
  await expect(dialog).toHaveCount(0);
  await tidakSibuk(page);
  return toasts(page);
}

/** Membangun seluruh model lewat antarmuka. */
export async function bangunModel(page: Page, measures: DefMeasure[] = MEASURES): Promise<HasilBangun> {
  await imporBanyak(page, TABEL);
  await deteksiRelasi(page);
  const pesanKalender = await buatKalender(page);
  const kirim = await relasi(page, ['Transaksi', 'tanggal_kirim'], ['Kalender', 'Tanggal']);
  const hasil: HasilBangun['measure'] = [];
  for (const m of measures) hasil.push({ nama: m.nama, ...(await buatMeasure(page, m)) });
  await nav(page, 'Model').click();
  return { relasi: await daftarRelasi(page), pesanKalender, relasiKirim: { status: kirim.status, dibuat: kirim.dibuat }, measure: hasil };
}

export const MODEL_TERSIMPAN = join(HASIL, 'model-dasar.nusabi.json');

/**
 * Menyiapkan model untuk area yang tidak menguji pembuatan model itu sendiri: membuka laporan yang
 * disimpan oleh jalan sebelumnya (model yang sama, dibuat lewat antarmuka), atau membangunnya.
 */
export async function modelSiap(page: Page): Promise<void> {
  if (!existsSync(MODEL_TERSIMPAN)) {
    const h = await bangunModel(page);
    expect(h.measure.filter((m) => !m.tersimpan), 'measure yang gagal dibuat').toEqual([]);
    const { buffer } = await simpanLaporan(page, { nama: 'model-dasar', sertakanData: true });
    if (!existsSync(HASIL)) mkdirSync(HASIL, { recursive: true });
    writeFileSync(MODEL_TERSIMPAN, buffer);
    return;
  }
  await bukaLaporan(page, MODEL_TERSIMPAN);
}

/** Membuka berkas laporan lewat input "Buka laporan" dan menunggu sampai selesai dimuat. */
export async function bukaLaporan(page: Page, berkas: string | { name: string; mimeType: string; buffer: Buffer }): Promise<string[]> {
  await tutupToasts(page);
  await page.getByTestId('open-report-input').setInputFiles(berkas);
  await expect(page.locator('[role="status"][aria-live="polite"] p').first()).toBeVisible({ timeout: 120_000 });
  await tidakSibuk(page);
  return toasts(page);
}
