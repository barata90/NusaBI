import { expect, test, type Page } from '@playwright/test';

/** Sub-fase 2D-1: undo/redo, panel Filter, slicer yang disinkronkan, mode edit/baca, dan "Lainnya". */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

const card = (page: Page, id: string) => page.locator(`[data-visual-id="${id}"]`);

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('undo/redo: hapus visual, ubah judul, dan filter halaman lewat tombol dan pintasan keyboard', async ({ page }) => {
  await openSample(page);
  await expect(page.getByTestId('undo')).toBeDisabled();

  // Hapus kartu lewat keyboard, lalu Ctrl+Z memulihkannya dan tombol Ulangi menghapusnya lagi.
  await card(page, 'c_trx').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Delete');
  await expect(card(page, 'c_trx')).toHaveCount(0);
  await expect(page.getByTestId('undo')).toHaveAttribute('aria-label', 'Urungkan: ubah visual');
  await page.keyboard.press('Control+z');
  await expect(card(page, 'c_trx')).toContainText('Jumlah Transaksi');
  await page.getByTestId('redo').click();
  await expect(card(page, 'c_trx')).toHaveCount(0);
  await page.getByTestId('undo').click();
  await expect(card(page, 'c_trx')).toContainText('6.211');

  // Judul visual: Ctrl+Z di kolom isian tetap undo teks bawaan browser; di luar kolom mengurungkan perubahan.
  await page.locator('[data-visual-id="col_tren"] h3').click();
  await page.getByLabel('Judul', { exact: true }).fill('Tren penjualan');
  await expect(page.locator('[data-visual-id="col_tren"] h3')).toHaveText('Tren penjualan');
  await page.locator('[data-visual-id="col_tren"] h3').click();
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-visual-id="col_tren"] h3')).toHaveText('Total Penjualan menurut Tahun');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('[data-visual-id="col_tren"] h3')).toHaveText('Tren penjualan');

  // Filter halaman: tambah lalu urungkan; angka kartu mengikuti.
  await page.getByTestId('toggle-filters').click();
  await page.getByTestId('filter-add-page').selectOption({ label: 'kategori' });
  const filterCard = page.getByTestId('filter-section-page').getByTestId('filter-card');
  await filterCard.getByRole('option', { name: 'Elektronik' }).locator('input').check();
  await expect(card(page, 'c_total')).toContainText('Rp 4,4 M');
  await expect(filterCard.getByTestId('filter-summary')).toHaveText('Hanya Elektronik');
  await page.getByTestId('undo').click();
  await expect(card(page, 'c_total')).toContainText('Rp 6,1 M');
  await expect(filterCard.getByTestId('filter-summary')).toHaveText('Semua');
  await page.getByTestId('redo').click();
  await expect(card(page, 'c_total')).toContainText('Rp 4,4 M');

  // Laporan baru mengosongkan riwayat.
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await page.getByRole('button', { name: 'Ya, lanjutkan' }).click();
  await expect(page.getByTestId('open-sample')).toBeVisible();
  await expect(page.getByTestId('undo')).toBeDisabled();
  await expect(page.getByTestId('redo')).toBeDisabled();
});

test('filter tingkat halaman: tahun berjalan, kartu tersembunyi dan terkunci di mode baca, ubah tanggal acuan', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Filter & Interaksi' }).click();
  // Tahun berjalan per 31 Des 2024, tanpa kode P099: 3.155.791.200 dari 3.279 transaksi.
  await expect(card(page, 'c_flt_total')).toContainText('Rp 3,2 M');
  await expect(card(page, 'c_flt_trx')).toContainText('3.279');
  await page.getByTestId('toggle-filters').click();
  const section = page.getByTestId('filter-section-page');
  await expect(section.getByTestId('filter-card')).toHaveCount(2);
  await expect(section.getByTestId('filter-card').nth(1).getByTestId('filter-hide')).toHaveAttribute('aria-pressed', 'true');

  // Mode baca: kartu tersembunyi tidak tampil; panel penyusunan disembunyikan.
  await page.getByTestId('mode-read').click();
  await expect(section.getByTestId('filter-card')).toHaveCount(1);
  await expect(page.getByTestId('filter-add-page')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Visualisasi' })).toHaveCount(0);
  const yearCard = section.locator('[data-testid="filter-card"][data-field="tanggal"]');
  await expect(yearCard.getByTestId('filter-summary')).toContainText('2024');
  await yearCard.getByTestId('filter-card-toggle').click();
  await yearCard.getByTestId('filter-rel-anchor').fill('2023-12-31');
  await expect(yearCard.getByTestId('filter-rel-range')).toContainText('2023');
  await expect(card(page, 'c_flt_total')).toContainText('Rp 2,9 M');

  // Kartu terkunci tidak dapat diubah di mode baca; di mode edit dapat diatur lagi.
  await page.getByTestId('mode-edit').click();
  await yearCard.getByTestId('filter-lock').click();
  await page.getByTestId('mode-read').click();
  await expect(section.getByTestId('filter-card').first()).toContainText('Filter ini dikunci oleh penyusun laporan.');
  await expect(section.getByTestId('filter-rel-anchor')).toHaveCount(0);

  // Pai dengan "Lainnya": nilai dari engine tercantum di tampilan tabel.
  const pie = card(page, 'pie_flt_sub');
  await expect(pie).toHaveAttribute('data-status', 'ready');
  await pie.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  await expect(pie.getByTestId('visual-data-table')).toContainText(/Lainnya \(\d+ kategori\)/);
});

test('slicer yang disinkronkan antar halaman, bookmark dengan filter, dan pengaturan sinkronisasi', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Filter & Interaksi' }).click();
  await card(page, 's_flt_kat').getByRole('option', { name: 'Pakaian' }).locator('input').check();
  // Pakaian 2024 (filter halaman): 494.245.750.
  await expect(card(page, 'c_flt_total')).toContainText('Rp 494,2 jt');

  // Halaman Ringkasan: slicer kategori ikut terpilih (grup "Kategori"), angka semua tahun.
  await page.getByRole('tab', { name: 'Ringkasan' }).click();
  await expect(card(page, 's_kat').getByRole('option', { name: 'Pakaian' }).locator('input')).toBeChecked();
  await expect(card(page, 'c_total')).toContainText('Rp 934,3 jt');
  await card(page, 's_kat').getByRole('button', { name: 'Hapus pilihan' }).click();
  await expect(card(page, 'c_total')).toContainText('Rp 6,1 M');
  await page.getByRole('tab', { name: 'Filter & Interaksi' }).click();
  await expect(card(page, 's_flt_kat').getByRole('option', { name: 'Pakaian' }).locator('input')).not.toBeChecked();
  await expect(card(page, 'c_flt_total')).toContainText('Rp 3,2 M');

  // Bookmark "Top 3 produk" (lewat tombol di mode baca) mengganti filter Top 5 tabel menjadi Top 3.
  const table = card(page, 'tb_flt_top');
  await expect(table.getByRole('row')).toHaveCount(5 + 2);
  await page.getByTestId('mode-read').click();
  await page.getByRole('button', { name: 'Top 3 produk', exact: true }).click();
  await expect(table.getByRole('row')).toHaveCount(3 + 2);
  await page.getByTestId('mode-edit').click();

  // Pengaturan sinkronisasi: tambahkan slicer kategori ke halaman Produk.
  await page.getByRole('tab', { name: 'Ringkasan' }).click();
  await card(page, 's_kat').locator('h3').click();
  const sync = page.getByTestId('sync-settings');
  await expect(sync.getByTestId('sync-group')).toHaveValue('Kategori');
  await expect(sync.getByTestId('sync-page-Filter & Interaksi')).toBeChecked();
  await sync.getByTestId('sync-page-Produk').check();
  await card(page, 's_kat').getByRole('option', { name: 'Elektronik' }).locator('input').check();
  await page.getByRole('tab', { name: 'Produk' }).click();
  await expect(page.getByTestId('visual-slicer').getByRole('option', { name: 'Elektronik' }).locator('input')).toBeChecked();
  // Matriks produk ikut terfilter: hanya kategori Elektronik.
  await expect(card(page, 'mx_produk')).not.toContainText('Pakaian');
});
