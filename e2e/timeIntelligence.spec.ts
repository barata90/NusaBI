import { expect, test, type Page } from '@playwright/test';

/** Alur utama Sub-fase 2B: tabel tanggal, penanda tabel tanggal, time intelligence, galeri measure, dan header dari baris pertama. */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name });
const csvFile = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const tableButton = (page: Page, name: RegExp) => page.locator('aside').getByRole('button').filter({ hasText: name }).first();

async function importCsv(page: Page, name: string, text: string, toast: string, header = true) {
  await page.getByTestId('import-input').setInputFiles(csvFile(name, text));
  if (!header) await page.getByRole('dialog').getByLabel('Baris pertama berisi nama kolom').uncheck();
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText(toast)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('halaman Time Intelligence laporan contoh mengikuti slicer tahun', async ({ page }) => {
  await page.getByTestId('open-sample').click();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Time Intelligence' }).click();
  // Tanpa filter: YTD = 2024 (Rp 3,16 M), YTD tahun lalu = 2023 (Rp 2,94 M).
  await expect(page.locator('[data-visual-id="c_ytd"]')).toContainText('Rp 3,2 M');
  await expect(page.locator('[data-visual-id="c_ly"]')).toContainText('Rp 2,9 M');
  await expect(page.locator('[data-visual-id="c_yoy"]')).toContainText('7,3%');
  await expect(page.locator('[data-visual-id="c_bulan"]')).toContainText('Beberapa bulan');
  await expect(page.locator('[data-visual-id="mx_yoy"]')).toContainText('Pertumbuhan YoY');

  // Slicer tahun 2023: YTD = 2023, tahun lalu tidak ada di tabel tanggal (BLANK).
  const slicer = page.locator('[data-visual-id="s_ti_tahun"]');
  await slicer.getByRole('button', { name: 'Semua' }).click();
  await slicer.getByRole('option', { name: '2023' }).locator('input').check();
  await expect(page.locator('[data-visual-id="c_ytd"]')).toContainText('Rp 2,9 M');
  await expect(page.locator('[data-visual-id="c_ly"]')).toContainText('(Kosong)');
});

test('tabel tanggal otomatis: rentang, relasi, penanda, dan galeri measure YTD', async ({ page }) => {
  await importCsv(page, 'transaksi.csv', 'tanggal,nilai\n2024-01-15,10\n2024-02-29,5\n2023-12-31,7\n', 'Tabel Transaksi diimpor: 3 baris, 2 kolom');

  await page.getByTestId('new-calendar').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('calendar-range')).toHaveText('Rentang: 2023-01-01 s.d. 2024-12-31 (731 hari)');
  await dialog.getByLabel('Perluas ke tahun penuh (1 Januari–31 Desember)').uncheck();
  await expect(dialog.getByTestId('calendar-range')).toHaveText('Rentang: 2023-12-31 s.d. 2024-02-29 (61 hari)');
  await dialog.getByLabel('Perluas ke tahun penuh (1 Januari–31 Desember)').check();
  await dialog.getByTestId('calendar-create').click();
  await expect(page.getByText('Tabel tanggal Kalender dibuat (731 hari) dan ditandai sebagai tabel tanggal.')).toBeVisible();
  await expect(page.getByText('Relasi dibuat.')).toBeVisible();
  await expect(page.getByTestId('date-table-badge')).toHaveText('Tabel tanggal: Tanggal');
  const grid = page.getByTestId('data-grid');
  await expect(grid).toContainText('Nama Bulan');
  await expect(grid).toContainText('Januari');
  await expect(grid).toContainText('Minggu');
  await expect(page.getByText(/731 baris · 9 kolom · Tabel tanggal dari Transaksi\[tanggal\]/)).toBeVisible();

  await nav(page, 'Model').click();
  await expect(page.getByText('Kalender[Tanggal]')).toBeVisible();

  // Galeri: YTD dari SUM(Transaksi[nilai]) dengan kolom tanggal tabel tanggal (bawaan).
  await page.getByTestId('open-gallery').click();
  const gallery = page.getByRole('dialog');
  await gallery.getByTestId('gallery-kind-ytd').check();
  await gallery.getByTestId('gallery-base').selectOption({ label: 'SUM(Transaksi[nilai])' });
  await expect(gallery.getByTestId('gallery-date')).toHaveValue(/Tanggal$/);
  await expect(gallery.getByTestId('gallery-expression')).toHaveText('TOTALYTD(SUM(Transaksi[nilai]), Kalender[Tanggal])');
  await expect(gallery.getByTestId('gallery-name')).toHaveValue('nilai YTD');
  await gallery.getByTestId('gallery-create').click();
  await expect(page.getByText('Measure nilai YTD dibuat dan dibuka di editor.')).toBeVisible();
  // Measure langsung dapat diedit; total = YTD 2024 sampai 31 Des 2024 = 10 + 5.
  await expect(page.getByTestId('measure-expression')).toHaveValue('TOTALYTD(SUM(Transaksi[nilai]), Kalender[Tanggal])');
  await expect(page.getByTestId('measure-preview')).toHaveText('15');

  // Simpan lalu buka kembali: tabel tanggal tidak disimpan sebagai data, tetapi dibangun ulang dari sumbernya.
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nama file').fill('uji-kalender');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  const path = await download.path();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await expect(page.getByText('Belum ada measure.', { exact: false })).toBeVisible();
  await page.getByTestId('open-report-input').setInputFiles(path);
  await expect(page.getByText('Laporan uji-kalender dimuat')).toBeVisible();
  await nav(page, 'Data').click();
  await tableButton(page, /^Kalender/).click();
  await expect(page.getByText(/731 baris · 9 kolom · Tabel tanggal dari Transaksi\[tanggal\]/)).toBeVisible();
  await expect(page.getByTestId('date-table-badge')).toHaveText('Tabel tanggal: Tanggal');
});

test('penanda tabel tanggal: masalah dilaporkan dengan jelas dan penanda dapat dihapus', async ({ page }) => {
  await importCsv(page, 'jadwal.csv', 'tgl,x\n2024-01-01,1\n2024-01-01,2\n2024-01-04,3\n', 'Tabel Jadwal diimpor: 3 baris, 2 kolom');
  await page.getByTestId('mark-date-table').click();
  const dialog = page.getByRole('dialog');
  const check = dialog.getByTestId('date-table-check');
  await expect(check).toContainText('1 tanggal muncul lebih dari sekali, mis. 2024-01-01.');
  await expect(check).toContainText('2 tanggal terlewat antara tanggal awal dan akhir, mis. 2024-01-02, 2024-01-03.');
  await expect(dialog.getByTestId('date-table-apply')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Batal' }).click();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Buka laporan contoh' }).click();
  // Tabel Jadwal belum disimpan, jadi aplikasi meminta konfirmasi sebelum laporan diganti.
  await page.getByRole('button', { name: 'Ya, lanjutkan' }).click();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
  await nav(page, 'Data').click();
  await tableButton(page, /^Kalender/).click();
  await expect(page.getByTestId('date-table-badge')).toHaveText('Tabel tanggal: tanggal');
  await page.getByTestId('mark-date-table').click();
  await expect(page.getByRole('dialog').getByTestId('date-table-check')).toContainText('Kolom memenuhi syarat: 731 tanggal, 2023-01-01 s.d. 2024-12-31.');
  await page.getByTestId('date-table-unmark').click();
  await expect(page.getByText('Penanda tabel tanggal Kalender dihapus.')).toBeVisible();
  await expect(page.getByTestId('date-table-badge')).toHaveCount(0);
  await page.getByTestId('mark-date-table').click();
  await page.getByTestId('date-table-apply').click();
  await expect(page.getByTestId('date-table-badge')).toHaveText('Tabel tanggal: tanggal');
});

test('gunakan baris pertama sebagai header di editor transformasi', async ({ page }) => {
  await importCsv(page, 'mentah.csv', 'kode,jumlah\nA1,3\nA2,5\n', 'Tabel Mentah diimpor: 3 baris, 2 kolom', false);
  await page.getByTestId('open-transform').click();
  const editor = page.getByTestId('transform-editor');
  await page.getByRole('button', { name: 'Tambah langkah' }).click();
  await page.getByRole('menuitem', { name: /Gunakan baris pertama sebagai header/ }).click();
  await expect(editor.getByTestId('transform-preview-title')).toHaveText('Langkah 1 · Pratinjau: 2 baris, 2 kolom');
  const head = editor.getByTestId('transform-preview').locator('thead');
  await expect(head).toContainText('kode');
  await expect(head).toContainText('jumlah');
  await page.getByTestId('transform-apply').click();
  await expect(page.getByText('Langkah transformasi tabel Mentah diterapkan.')).toBeVisible();
  await page.getByTestId('transform-close').click();
  await expect(page.getByText(/2 baris · 2 kolom · Sumber/)).toBeVisible();
  await expect(page.getByTestId('data-grid')).toContainText('A2');
});
