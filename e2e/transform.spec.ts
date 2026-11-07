import { expect, test, type Page } from '@playwright/test';

/** Alur utama Sub-fase 2A: editor transformasi, penandaan galat, dan penerapan ulang langkah. */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name });
const csvFile = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

async function importCsv(page: Page, name: string, text: string, toast: string) {
  await page.getByTestId('import-input').setInputFiles(csvFile(name, text));
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText(toast)).toBeVisible();
}

async function addStep(page: Page, label: RegExp) {
  await page.getByRole('button', { name: 'Tambah langkah' }).click();
  await page.getByRole('menuitem', { name: label }).click();
}

const PELANGGAN = 'kode,nama,nilai\nA1,Budi,10\nA2,Sari,\nA3,Tono,5\nA4,Rina,8\n';

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('laporan contoh: tabel hasil transformasi dan tabel turunan', async ({ page }) => {
  await page.getByTestId('open-sample').click();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Hasil Transformasi' }).click();
  // Tabel turunan Ringkasan Produk (group by + merge) menghasilkan total yang sama.
  await expect(page.locator('[data-visual-id="c_ring_total"]')).toContainText('Rp 6,1 M');
  await expect(page.locator('[data-visual-id="c_ring_trx"]')).toContainText('6.211');
  await expect(page.locator('[data-visual-id="tb_toko_bersih"]')).toContainText('Jawa Barat');

  await nav(page, 'Data').click();
  await page.getByRole('button', { name: /^Toko/ }).first().click();
  await page.getByTestId('open-transform').click();
  const editor = page.getByTestId('transform-editor');
  await expect(editor.getByTestId('step-5')).toHaveAttribute('data-status', 'ok');
  // Baris kosong dan baris ganda dibuang dengan jumlah yang dilaporkan.
  await editor.getByTestId('step-1').getByRole('button', { name: /Hapus baris/ }).click();
  await expect(editor.getByTestId('transform-preview-title')).toHaveText('Langkah 1 · Pratinjau: 13 baris, 5 kolom');
  await expect(editor).toContainText('1 baris dibuang oleh langkah ini.');
  await editor.getByTestId('step-4').getByRole('button', { name: /Pisah kolom/ }).click();
  await expect(editor.getByTestId('transform-preview').locator('thead')).toContainText('Lokasi.2');
  await expect(editor.getByTestId('transform-preview')).toContainText('DKI Jakarta');
});

test('editor transformasi: tambah, ubah, galat ditandai, nonaktifkan, hapus, urutkan, terapkan', async ({ page }) => {
  await importCsv(page, 'pelanggan.csv', PELANGGAN, 'Tabel Pelanggan diimpor: 4 baris, 3 kolom');
  await page.getByTestId('open-transform').click();
  const editor = page.getByTestId('transform-editor');
  const title = editor.getByTestId('transform-preview-title');
  const form = editor.getByTestId('step-form');
  await expect(title).toHaveText('Sumber · Pratinjau: 4 baris, 3 kolom');

  // 1. Filter nilai > 6: BLANK dan 5 dibuang, dan jumlahnya dilaporkan.
  await addStep(page, /Filter baris/);
  await form.getByLabel('Kolom').selectOption('nilai');
  await form.getByLabel('Operator').selectOption('gt');
  await form.getByLabel('Nilai', { exact: true }).fill('6');
  await expect(title).toHaveText('Langkah 1 · Pratinjau: 2 baris, 3 kolom');
  await expect(editor).toContainText('2 baris dibuang oleh langkah ini.');

  // 2. Kolom kalkulasi.
  await addStep(page, /Kolom kalkulasi/);
  await form.getByLabel('Nama kolom baru').fill('nilai_ganda');
  await form.getByLabel('Ekspresi').fill('[nilai] * 2');
  await expect(title).toHaveText('Langkah 2 · Pratinjau: 2 baris, 4 kolom');
  const preview = editor.getByTestId('transform-preview');
  await expect(preview.locator('thead')).toContainText('nilai_ganda');
  await expect(preview.locator('tbody tr').first()).toContainText('20');

  // 3. Sisipkan "ganti nama nilai → skor" di awal: langkah filter gagal, langkah sesudahnya dilewati.
  await editor.getByRole('button', { name: 'Sumber: pelanggan.csv' }).click();
  await addStep(page, /Ganti nama kolom/);
  await form.getByLabel('Kolom').selectOption('nilai');
  await form.getByLabel('Nama baru').fill('skor');
  await expect(editor.getByTestId('step-2')).toHaveAttribute('data-status', 'error');
  await expect(editor.getByTestId('step-3')).toHaveAttribute('data-status', 'skipped');
  await expect(editor.getByTestId('transform-error')).toContainText('Galat di langkah 2: Kolom "nilai" tidak ditemukan.');

  // Nonaktifkan langkah 1: galat hilang. Lalu hapus langkah itu.
  await editor.getByRole('checkbox', { name: 'Aktifkan langkah 1' }).uncheck();
  await expect(editor.getByTestId('step-2')).toHaveAttribute('data-status', 'ok');
  await expect(editor.getByTestId('step-3')).toHaveAttribute('data-status', 'ok');
  await expect(editor.getByTestId('transform-error')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Hapus langkah 1' }).click();
  await expect(editor.getByTestId('step-3')).toHaveCount(0);

  // Urutkan ulang: kolom kalkulasi sebelum filter (hasil sama).
  await editor.getByRole('button', { name: 'Naikkan langkah 2' }).click();
  await expect(editor.getByTestId('step-1')).toContainText('Kolom kalkulasi');
  await expect(editor.getByTestId('step-2')).toHaveAttribute('data-status', 'ok');

  await page.getByTestId('transform-apply').click();
  await expect(page.getByText('Langkah transformasi tabel Pelanggan diterapkan.')).toBeVisible();
  await page.getByTestId('transform-close').click();
  const grid = page.getByTestId('data-grid');
  await expect(grid).toContainText('nilai_ganda');
  await expect(grid).toContainText('16');
  await expect(page.getByText(/2 baris · 4 kolom · Sumber/)).toBeVisible();
});

test('ganti file sumber: langkah diterapkan ulang, kolom yang hilang ditandai tanpa merusak aplikasi', async ({ page }) => {
  await importCsv(page, 'pelanggan.csv', PELANGGAN, 'Tabel Pelanggan diimpor: 4 baris, 3 kolom');
  await page.getByTestId('open-transform').click();
  const form = page.getByTestId('step-form');
  await addStep(page, /Filter baris/);
  await form.getByLabel('Kolom').selectOption('nilai');
  await form.getByLabel('Operator').selectOption('gt');
  await form.getByLabel('Nilai', { exact: true }).fill('6');
  await expect(page.getByTestId('transform-preview-title')).toHaveText('Langkah 1 · Pratinjau: 2 baris, 3 kolom');
  await page.getByTestId('transform-apply').click();
  await page.getByTestId('transform-close').click();
  await expect(page.getByText(/2 baris · 3 kolom · Sumber/)).toBeVisible();

  // File baru tanpa kolom "nilai".
  await page.getByTestId('replace-source-input').setInputFiles(csvFile('pelanggan_baru.csv', 'kode,nama,skor\nB1,Ani,3\nB2,Edi,9\n'));
  await expect(page.getByText('Kolom berikut tidak ditemukan di pelanggan_baru.csv: nilai')).toBeVisible();
  await expect(page.getByText(/Tabel Pelanggan: langkah 1 gagal/)).toBeVisible();
  // Tabel tetap terbaca (langkah gagal tidak diterapkan) dan ditandai.
  await expect(page.getByTestId('data-grid')).toContainText('Edi');
  await expect(page.getByLabel('Ada langkah transformasi yang galat').first()).toBeVisible();
  await page.getByTestId('open-transform').click();
  await expect(page.getByTestId('step-1')).toHaveAttribute('data-status', 'error');
  await page.getByTestId('transform-close').click();

  // File dengan kolom "nilai" lagi: langkah berjalan kembali dan tanda galat hilang. Kolom "skor"
  // dari file sebelumnya tetap dilaporkan hilang karena pembandingnya skema sumber terakhir.
  await page.getByTestId('replace-source-input').setInputFiles(csvFile('pelanggan_2025.csv', `${PELANGGAN}A5,Joko,12\n`));
  await expect(page.getByText('Kolom berikut tidak ditemukan di pelanggan_2025.csv: skor')).toBeVisible();
  await expect(page.getByText(/3 baris · 3 kolom · Sumber/)).toBeVisible();
  await expect(page.getByTestId('data-grid')).toContainText('Joko');
  await expect(page.getByLabel('Ada langkah transformasi yang galat')).toHaveCount(0);

  // Skema sama dengan sumber terakhir: konfirmasi sukses.
  await page.getByTestId('replace-source-input').setInputFiles(csvFile('pelanggan_2026.csv', `${PELANGGAN}A6,Wati,7\nA7,Yusuf,30\n`));
  await expect(page.getByText('Sumber tabel Pelanggan diganti dengan pelanggan_2026.csv; langkah diterapkan ulang.')).toBeVisible();
  await expect(page.getByText(/4 baris · 3 kolom · Sumber: pelanggan_2026/)).toBeVisible();
  await expect(page.getByTestId('data-grid')).toContainText('Yusuf');
});

test('langkah transformasi tersimpan di .nusabi.json dan diterapkan ulang saat dibuka', async ({ page }) => {
  await importCsv(page, 'pelanggan.csv', PELANGGAN, 'Tabel Pelanggan diimpor: 4 baris, 3 kolom');
  await page.getByTestId('open-transform').click();
  await addStep(page, /Hapus duplikat/);
  await page.getByTestId('transform-apply').click();
  await page.getByTestId('transform-close').click();
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nama file').fill('uji-langkah');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  const path = await download.path();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await page.getByTestId('open-report-input').setInputFiles(path);
  await nav(page, 'Data').click();
  await page.getByRole('button', { name: /^Pelanggan/ }).first().click();
  await page.getByTestId('open-transform').click();
  await expect(page.getByTestId('step-1')).toHaveAttribute('data-status', 'ok');
  await expect(page.getByTestId('transform-preview-title')).toContainText('Langkah 1 · Pratinjau: 4 baris, 3 kolom');
});
