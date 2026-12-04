import { expect, test, type Page } from './csp';

/**
 * Sub-fase 3B: template laporan. Alur data contoh (UCI Online Retail II) dan alur data pengguna dengan
 * angka teks format Indonesia, kolom ganda yang menghalangi penerapan, dan ringkasan hasil.
 */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

const card = (page: Page, label: string) => page.locator('[data-visual-id]').filter({ hasText: label }).first();
const csvFile = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('template penjualan dengan data contoh: pencocokan otomatis, ringkasan, dan angka kartu', async ({ page }) => {
  await page.getByTestId('open-templates').click();
  const gallery = page.getByRole('dialog');
  await expect(gallery.getByTestId('template-finance')).toBeVisible();
  await expect(gallery.getByTestId('template-inventory')).toBeVisible();
  // Tanpa tabel, tombol "Pakai data saya" tidak aktif.
  await expect(gallery.getByTestId('template-sales').getByRole('button', { name: 'Pakai data saya' })).toBeDisabled();
  await gallery.getByTestId('template-sales').getByRole('button', { name: 'Coba dengan data contoh' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Cocokkan kolom: Penjualan' })).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByTestId('template-currency')).toHaveValue('GBP');
  await expect(dialog.getByTestId('template-col-sales-date')).toHaveValue('InvoiceDate');
  await expect(dialog.getByTestId('template-col-sales-date-status')).toHaveText('diubah menjadi tanggal');
  await expect(dialog.getByTestId('template-col-sales-amount-status')).toHaveText('dibentuk: jumlah × harga satuan');
  await expect(dialog.getByTestId('template-table-product-source')).toHaveValue('fromFact');
  await expect(dialog.getByTestId('template-issues')).toContainText('Kolom InvoiceDate berisi jam');
  await expect(dialog.getByTestId('template-issues')).toContainText('Akan dibuat 2 halaman, 12 visual, 8 measure, dan 2 relasi.');
  await dialog.getByTestId('template-apply').click();

  const done = page.getByTestId('template-done');
  await expect(done).toContainText('Halaman baru: Ringkasan Penjualan, Produk dan Pelanggan.', { timeout: 60_000 });
  await expect(done).toContainText('Model: 1 tabel diubah, 2 tabel dibuat, 2 relasi, dan 8 measure.');
  await expect(done).toContainText('Visual Penjualan per Toko di halaman Ringkasan Penjualan tidak dibuat karena data ini tidak ada: Toko[Nama Toko].');
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();

  // Angka dicek terhadap perhitungan langsung pada transaksi.csv: 19.417 baris, 960 faktur, 155 pelanggan.
  await expect(page.getByRole('tab', { name: 'Ringkasan Penjualan' })).toBeVisible();
  await expect(card(page, 'Total Penjualan')).toContainText('£887,5 rb');
  await expect(card(page, 'Jumlah Transaksi')).toContainText('960');
  await expect(card(page, 'Rata-rata per Transaksi')).toContainText('£924');
  await expect(card(page, 'Jumlah Pelanggan')).toContainText('155');
  await expect(card(page, '10 Produk Teratas')).toContainText('Menampilkan 10 kategori pertama.');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  // Treemap kategori dilewati, sehingga matriks produk melebar mengisi baris.
  await page.getByRole('tab', { name: 'Produk dan Pelanggan' }).click();
  const matrix = card(page, 'Kinerja Produk');
  await expect(matrix).toContainText('Nama Produk');
  // Lebar 24 kolom grid dibandingkan visual sebar 12 kolom di baris berikutnya.
  const half = (await card(page, 'Unit dan Nilai per Produk').boundingBox())!.width;
  expect((await matrix.boundingBox())!.width).toBeGreaterThan(half * 1.8);
});

test('data pengguna: angka teks format Indonesia, kolom ganda menghalangi penerapan, langkah tercatat', async ({ page }) => {
  // Harga berisi "n/a", sehingga impor menyimpannya sebagai teks.
  const text = [
    'tanggal,no_faktur,kode_barang,jumlah,harga,kota',
    '2024-01-05,F001,B1,2,15.000,Bandung',
    '2024-01-05,F001,B2,1,40.000,Bandung',
    '2024-02-10,F002,B1,3,15.000,Bogor',
    '2024-03-15,F003,B3,5,8.000,Bekasi',
    '2024-03-16,F004,B3,1,n/a,Bekasi',
  ].join('\n');
  await page.getByTestId('import-input').setInputFiles(csvFile('penjualan_saya.csv', text));
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText('Tabel Penjualan Saya diimpor: 5 baris, 6 kolom')).toBeVisible();

  await page.locator('button[aria-haspopup="menu"]', { hasText: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan dari template…' }).click();
  await page.getByRole('dialog').getByTestId('template-sales').getByRole('button', { name: 'Pakai data saya' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('template-table-sales-source')).toHaveValue(/.+/);
  await expect(dialog.getByTestId('template-col-sales-quantity')).toHaveValue('jumlah');
  await expect(dialog.getByTestId('template-col-sales-price')).toHaveValue('harga');
  await expect(dialog.getByTestId('template-col-sales-transaction')).toHaveValue('no_faktur');
  await expect(dialog.getByTestId('template-col-sales-region')).toHaveValue('kota');
  await expect(dialog.getByTestId('template-currency')).toHaveValue('IDR');

  // Kolom yang sama untuk dua kolom template: galat, tombol Terapkan nonaktif.
  await dialog.getByTestId('template-col-sales-price').selectOption('jumlah');
  await expect(dialog.getByTestId('template-issues')).toContainText('Kolom jumlah dipilih untuk Jumlah dan Harga Satuan sekaligus.');
  await expect(dialog.getByTestId('template-apply')).toBeDisabled();
  await dialog.getByTestId('template-col-sales-price').selectOption('harga');

  // Tidak semua nilai terbaca, sehingga tafsir angka otomatis memakai titik desimal; pengguna memilih format Indonesia.
  await expect(dialog.getByTestId('template-col-sales-price-status')).toContainText('1 nilai gagal dikonversi');
  await dialog.getByTestId('template-col-sales-price-number').selectOption('id');
  await expect(dialog.getByTestId('template-col-sales-price-status')).toContainText('contoh: "n/a"');
  await expect(dialog.getByTestId('template-apply')).toBeEnabled();
  await dialog.getByTestId('template-apply').click();
  await expect(page.getByTestId('template-done')).toContainText('Halaman baru: Ringkasan Penjualan', { timeout: 60_000 });
  await page.getByRole('dialog').getByRole('button', { name: 'Tutup' }).last().click();

  // 2 × 15.000 + 40.000 + 3 × 15.000 + 5 × 8.000 = 155.000; baris "n/a" bernilai kosong.
  await expect(card(page, 'Total Penjualan')).toContainText('155');
  await expect(card(page, 'Jumlah Transaksi')).toContainText('4');

  // Langkah template tercatat di tabel pengguna (tampilan Data).
  await page.getByRole('navigation').getByRole('button', { name: 'Data' }).click();
  await page.getByRole('region', { name: 'Penjualan' }).getByRole('button', { name: 'Transformasi' }).click();
  await expect(page.getByText('Penjualan: ganti nama kolom sesuai template').first()).toBeVisible();
  await expect(page.getByText('Penjualan: kolom Nilai Penjualan').first()).toBeVisible();
});
