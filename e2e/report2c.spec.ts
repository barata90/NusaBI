import { expect, test, type Page } from '@playwright/test';

/** Sub-fase 2C-1: format kondisional, bookmark, dan tombol navigasi. */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  // Sinyal eksplisit bahwa seluruh tabel contoh selesai dimuat (overlay proses hilang).
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

/** Pilih visual lewat judulnya (klik di area judul, bukan isi). */
async function selectVisual(page: Page, visualId: string) {
  await page.locator(`[data-visual-id="${visualId}"] h3`).click();
}

async function saveAndReopen(page: Page, name: string) {
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nama file').fill(name);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  const path = await download.path();
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await expect(page.getByTestId('open-sample')).toBeVisible();
  await page.getByTestId('open-report-input').setInputFiles(path);
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('format kondisional: data bar, aturan warna dengan penanda, ikon, lalu tersimpan di laporan', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Produk' }).click();
  const table = page.locator('[data-visual-id="tb_produk"]');
  await expect(table).toContainText('Kain Batik Tulis');
  await selectVisual(page, 'tb_produk');
  await page.getByTestId('cf-add').click();
  const editor = page.getByTestId('cf-editor');
  await expect(editor).toBeVisible();

  // Data bar pada Total Penjualan: setiap baris bernilai mendapat batang.
  await editor.getByTestId('cf-kind').selectOption('dataBar');
  const row = (name: string) => table.getByRole('row').filter({ hasText: name });
  await expect(row('Kain Batik Tulis').locator('[data-cf-bar]')).toHaveCount(1);
  await expect(page.getByTestId('cf-preview')).toBeVisible();

  // Aturan warna latar: > 300 jt (pratinjau langsung di kanvas), dengan penanda bentuk.
  await editor.getByTestId('cf-kind').selectOption('background');
  await editor.getByTestId('cf-value').first().fill('300000000');
  await expect(row('Kain Batik Tulis').locator('[data-cf-bg]')).toHaveAttribute('data-cf-icons', 'circle');
  await expect(row('Kaos Polos').locator('[data-cf-bg]')).toHaveCount(0);
  // Ganti kondisi menjadi "lebih kecil dari": format langsung berpindah ke produk bernilai kecil.
  await editor.getByTestId('cf-op').first().selectOption('lt');
  await expect(row('Kaos Polos').locator('[data-cf-bg]')).toHaveCount(1);
  await expect(row('Kain Batik Tulis').locator('[data-cf-bg]')).toHaveCount(0);

  // Tambah format ikon dengan dasar measure lain (Porsi Penjualan) dan ambang persen.
  await page.getByRole('button', { name: 'Selesai' }).click();
  await page.getByTestId('cf-add').click();
  await page.getByTestId('cf-editor').getByTestId('cf-kind').selectOption('icons');
  await page.getByTestId('cf-editor').getByTestId('cf-basis').selectOption({ label: 'Porsi Penjualan' });
  await expect(table.locator('[data-cf-icons="up"]').first()).toBeVisible();
  await expect(page.getByTestId('cf-item')).toHaveCount(2);

  await saveAndReopen(page, 'uji-format');
  await page.getByRole('tab', { name: 'Produk' }).click();
  const reopened = page.locator('[data-visual-id="tb_produk"]');
  await expect(reopened.getByRole('row').filter({ hasText: 'Kaos Polos' }).locator('[data-cf-bg]')).toHaveCount(1);
  await expect(reopened.locator('[data-cf-icons="up"]').first()).toBeVisible();
  await selectVisual(page, 'tb_produk');
  await expect(page.getByTestId('cf-item')).toHaveCount(2);
});

test('format kondisional matriks: subtotal dan total dapat diatur', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Produk' }).click();
  const matrix = page.locator('[data-visual-id="mx_produk"]');
  await selectVisual(page, 'mx_produk');
  await page.getByTestId('cf-add').click();
  const editor = page.getByTestId('cf-editor');
  await editor.getByText('Skala gradasi').click();
  const subtotalRow = matrix.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Elektronik' }) });
  const totalRow = matrix.locator('tfoot tr');
  // Bawaan: hanya sel nilai.
  await expect(matrix.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Laptop' }) }).locator('[data-cf-bg]').first()).toBeVisible();
  await expect(subtotalRow.locator('[data-cf-bg]')).toHaveCount(0);
  await expect(totalRow.locator('[data-cf-bg]')).toHaveCount(0);
  await editor.getByTestId('cf-scope-subtotals').check();
  await expect(subtotalRow.locator('[data-cf-bg]').first()).toBeVisible();
  await editor.getByTestId('cf-scope-totals').check();
  await expect(totalRow.locator('[data-cf-bg]').first()).toBeVisible();
});

test('bookmark dan tombol navigasi: simpan keadaan, terapkan, elemen hilang dilaporkan, simpan dan buka ulang', async ({ page }) => {
  await openSample(page);
  const card = page.locator('[data-visual-id="c_total"]');
  await page.getByTestId('toggle-bookmarks').click();
  const pane = page.getByTestId('bookmarks-pane');

  // Simpan keadaan: kategori Elektronik di halaman Ringkasan.
  await page.locator('[data-visual-id="s_kat"]').getByRole('option', { name: 'Elektronik' }).locator('input').check();
  await expect(card).toContainText('Rp 4,4 M');
  await page.getByTestId('bookmark-add').click();
  await pane.getByRole('button', { name: /Opsi bookmark Bookmark 5/ }).click();
  await page.getByRole('menuitem', { name: 'Ganti nama' }).click();
  await pane.getByLabel('Nama bookmark').fill('Hanya Elektronik');
  await pane.getByLabel('Nama bookmark').press('Enter');
  await expect(pane.getByTestId('bookmark-Hanya Elektronik')).toBeVisible();
  await page.locator('[data-visual-id="s_kat"]').getByRole('button', { name: 'Hapus pilihan' }).click();
  await expect(card).toContainText('Rp 6,1 M');

  // Tombol di halaman Produk yang menerapkan bookmark.
  await page.getByRole('tab', { name: 'Produk' }).click();
  await page.getByTestId('add-button').click();
  await page.getByLabel('Teks tombol').fill('Lihat Elektronik');
  await page.getByTestId('btn-action').selectOption('bookmark');
  await page.getByTestId('btn-bookmark').selectOption({ label: 'Hanya Elektronik' });
  const button = page.getByRole('button', { name: 'Lihat Elektronik', exact: true });
  // Mode edit (bawaan): Enter hanya memilih tombol; Ctrl+Enter menjalankan aksinya.
  await expect(button).toHaveAttribute('title', /^Terapkan bookmark Hanya Elektronik · Mode edit: Ctrl\/Cmd\+klik/);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Produk' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('tab', { name: 'Ringkasan' })).toHaveAttribute('aria-selected', 'true');
  await expect(card).toContainText('Rp 4,4 M');
  // Kembali ke halaman sebelumnya.
  await page.getByTestId('page-back').click();
  await expect(page.getByRole('tab', { name: 'Produk' })).toHaveAttribute('aria-selected', 'true');

  // Simpan dan buka ulang: bookmark dan tombol tetap berfungsi.
  await page.getByRole('tab', { name: 'Ringkasan' }).click();
  await page.locator('[data-visual-id="s_kat"]').getByRole('button', { name: 'Hapus pilihan' }).click();
  await saveAndReopen(page, 'uji-bookmark');
  // Panel bookmark tetap terbuka (pilihan panel disimpan per browser).
  await expect(page.getByTestId('toggle-bookmarks')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('bookmarks-pane').getByTestId('bookmark-Hanya Elektronik')).toBeVisible();
  await page.getByRole('tab', { name: 'Produk' }).click();
  await page.getByRole('button', { name: 'Lihat Elektronik', exact: true }).click({ modifiers: ['Control'] });
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 4,4 M');

  // Hapus slicer yang dirujuk bookmark: bookmark ditandai dan diterapkan sebagian tanpa merusak laporan.
  await page.locator('[data-visual-id="s_kat"]').getByRole('button', { name: 'Hapus pilihan' }).click();
  await selectVisual(page, 's_kat');
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-visual-id="s_kat"]')).toHaveCount(0);
  const item = page.getByTestId('bookmarks-pane').getByTestId('bookmark-item').filter({ hasText: 'Hanya Elektronik' });
  await expect(item.getByTestId('bookmark-issue')).toBeVisible();
  await expect(item).toContainText('slicer "kategori" sudah dihapus');
  await item.getByTestId('bookmark-Hanya Elektronik').click();
  await expect(page.getByText(/diterapkan sebagian/)).toBeVisible();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
});

test('tombol dan bookmark contoh: Elektronik 2024, drill kuartal, hapus filter, kembali', async ({ page }) => {
  await openSample(page);
  // Mode baca: klik tombol langsung menjalankan aksinya.
  await page.getByTestId('mode-read').click();
  await page.getByRole('tab', { name: 'Format & Navigasi' }).click();
  await expect(page.locator('[data-visual-id="tb_fmt_toko"] [data-cf-icons="check"]').first()).toBeVisible();
  await page.getByRole('button', { name: 'Elektronik 2024', exact: true }).click();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 2,3 M');
  await page.getByTestId('page-back').click();
  await page.getByRole('button', { name: 'Tren kuartal 2024', exact: true }).click();
  await expect(page.locator('[data-visual-id="col_tren"] h3')).toHaveText('Total Penjualan menurut Kuartal');
  // Bookmark kuartal tidak memilih slicer; tombol hapus filter di halaman Format.
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
  await page.getByTestId('page-back').click();
  await page.locator('[data-visual-id="s_fmt_pulau"]').getByRole('button', { name: 'Semua' }).click();
  await page.locator('[data-visual-id="s_fmt_pulau"]').getByRole('option', { name: 'Jawa' }).locator('input').check();
  await expect(page.locator('[data-visual-id="tb_fmt_toko"]')).not.toContainText('Sumatera');
  await page.getByRole('button', { name: 'Hapus filter', exact: true }).click();
  await expect(page.locator('[data-visual-id="tb_fmt_toko"]')).toContainText('Sumatera');
});
