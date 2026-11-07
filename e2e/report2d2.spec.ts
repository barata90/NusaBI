import { expect, test, type Page } from '@playwright/test';

/** Sub-fase 2D-2: halaman Fungsi Lanjutan, sort by column (dialog, undo), dan editor measure dengan fungsi baru. */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name });
const visual = (page: Page, id: string) => page.locator(`[data-visual-id="${id}"]`);
const tableButton = (page: Page, name: RegExp) => page.locator('aside').getByRole('button').filter({ hasText: name }).first();
/** Baris data pertama tabel (baris 0 adalah header). */
const firstDataRow = (page: Page, id: string) => visual(page, id).getByRole('row').nth(1);

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('halaman Fungsi Lanjutan: angka, urutan nama bulan, lalu sort by column diubah dan di-undo', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Fungsi Lanjutan' }).click();
  await expect(visual(page, 'c_fl_atas')).toContainText('Bulan di Atas Rata-rata');
  await expect(visual(page, 'c_fl_atas')).toContainText('5');
  await expect(visual(page, 'c_fl_besar')).toContainText('85');
  await expect(visual(page, 'col_fl_bulan')).toHaveAttribute('data-status', 'ready');
  await expect(visual(page, 'col_fl_bulan').locator('[data-chart-ready="true"]')).toHaveCount(1);
  // Nama bulan diurutkan menurut nomor bulan.
  await expect(firstDataRow(page, 'tb_fl_bulan')).toContainText('Januari');

  // Dialog Urutkan menurut kolom di tampilan Data.
  await nav(page, 'Data').click();
  await tableButton(page, /^Kalender/).click();
  await page.getByTestId('open-sort-by').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('sort-by-list')).toContainText('nama_bulan menurut bulan');
  // Satu kuartal memiliki tiga bulan: ditolak dengan contoh nilai.
  await dialog.getByTestId('sort-by-column').selectOption('kuartal');
  await dialog.getByTestId('sort-by-by').selectOption('bulan');
  await expect(dialog.getByTestId('sort-by-check')).toContainText('Tidak dapat diurutkan: 4 nilai kuartal memiliki lebih dari satu nilai bulan');
  await expect(dialog.getByTestId('sort-by-apply')).toBeDisabled();
  // Kolom yang memenuhi syarat dapat diterapkan.
  await dialog.getByTestId('sort-by-column').selectOption('nama_bulan');
  await expect(dialog.getByTestId('sort-by-by')).toHaveValue('bulan');
  await dialog.getByTestId('sort-by-by').selectOption('');
  await dialog.getByTestId('sort-by-apply').click();
  await expect(dialog).toHaveCount(0);

  // Tanpa kolom pengurut: urutan abjad (Agustus lebih dulu).
  await nav(page, 'Laporan').click();
  await expect(firstDataRow(page, 'tb_fl_bulan')).toContainText('Agustus');
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Urungkan: ubah model');
  await page.getByTestId('undo').click();
  await expect(firstDataRow(page, 'tb_fl_bulan')).toContainText('Januari');
});

test('editor measure: VAR dan context transition, galat yang jelas, dan petunjuk relasi nonaktif', async ({ page }) => {
  await openSample(page);
  await nav(page, 'Model').click();
  await expect(page.getByText('CALCULATE(…, USERELATIONSHIP(Penjualan[tanggal_lunas], Kalender[tanggal]))')).toBeVisible();
  await page.getByTestId('new-measure').click();
  await page.getByLabel('Nama').fill('Bulan Rekor');
  const expr = page.getByTestId('measure-expression');
  await expr.fill('SUMX(Penjualan, [Total Penjualan])');
  await expect(page.getByTestId('measure-error')).toContainText('Context transition hanya didukung pada iterasi atas satu kolom');
  await expr.fill('CALCULATE([Total Penjualan], USERELATIONSHIP(Penjualan[nilai_penjualan], Kalender[tanggal]))');
  await expect(page.getByTestId('measure-error')).toContainText('Tidak ada relasi antara Penjualan[nilai_penjualan] dan Kalender[tanggal]');
  await expr.fill('VAR Tertinggi = MAXX(VALUES(Kalender[tahun_bulan]), [Total Penjualan])\nRETURN COUNTROWS(FILTER(VALUES(Kalender[tahun_bulan]), [Total Penjualan] = Tertinggi))');
  await expect(page.getByTestId('measure-valid')).toBeVisible();
  await expect(page.getByTestId('measure-preview')).toContainText('1');
  await page.getByTestId('save-measure').click();
  await expect(page.getByText('Measure Bulan Rekor disimpan')).toBeVisible();
});
