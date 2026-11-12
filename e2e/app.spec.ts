import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from './csp';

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

const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name });

/**
 * Menunggu sinyal eksplisit bahwa grafik siap diklik: data visual sudah final (`data-status`)
 * dan ECharts selesai menggambar opsi terakhir (`data-chart-ready`), tanpa waktu tunggu tetap.
 */
async function chartReady(page: Page, visualId: string) {
  const visual = page.locator(`[data-visual-id="${visualId}"]`);
  await expect(visual).toHaveAttribute('data-status', 'ready');
  await expect(visual.locator('[data-chart-ready="true"]')).toHaveCount(1);
  return visual;
}

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
  test.info().annotations.push({ type: 'errors', description: errors.join('\n') });
});

test('laporan contoh dimuat dengan angka yang benar', async ({ page }) => {
  await openSample(page);
  await expect(page.locator('[data-visual-id="c_trx"]')).toContainText('6.211');
  await expect(page.locator('[data-visual-id="mx_produk"]')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Produk' }).click();
  await expect(page.locator('[data-visual-id="mx_produk"]')).toContainText('Elektronik');
  await expect(page.locator('[data-visual-id="tb_produk"]')).toContainText('Total');
  // T27: angka tabel tidak terpotong elipsis, dan kolom baris total sejajar dengan kolom judul.
  const tabel = page.locator('[data-visual-id="tb_produk"] [role="table"]');
  const tata = await tabel.evaluate((t) => {
    const rows = t.querySelectorAll<HTMLElement>('[role="row"]');
    const header = rows[0]!;
    const total = t.querySelector<HTMLElement>(':scope > [role="row"]')!;
    const left = (row: HTMLElement) => Array.from(row.querySelectorAll<HTMLElement>('[role="columnheader"], [role="cell"]'), (c) => Math.round(c.getBoundingClientRect().left));
    const numeric = Array.from(t.querySelectorAll<HTMLElement>('[role="cell"].tabular-nums'));
    return {
      header: left(header),
      total: left(total),
      terpotong: numeric.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent),
      angka: numeric.length,
    };
  });
  expect(tata.angka).toBeGreaterThan(0);
  expect(tata.terpotong).toEqual([]);
  expect(tata.total).toEqual(tata.header);
});

test('slicer dan cross-filter memfilter visual lain', async ({ page }) => {
  await openSample(page);
  const card = page.locator('[data-visual-id="c_total"]');
  await page.locator('[data-visual-id="s_kat"]').getByRole('option', { name: 'Elektronik' }).locator('input').check();
  await expect(card).toContainText('Rp 4,4 M');
  await page.locator('[data-visual-id="s_kat"]').getByRole('button', { name: 'Hapus pilihan' }).click();
  await expect(card).toContainText('Rp 6,1 M');
  // Klik batang 2024 pada grafik kolom (cross-filter) setelah grafik selesai dirender.
  await expect(card).toContainText('Rp 6,1 M');
  const canvas = (await chartReady(page, 'col_tren')).locator('canvas').first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.73, box.y + box.height * 0.6);
  await expect(card).toContainText('Rp 3,2 M');
});

test('drill-down hierarki tanggal', async ({ page }) => {
  await openSample(page);
  const visual = await chartReady(page, 'col_tren');
  await visual.getByRole('button', { name: /Mode telusur/ }).click();
  await expect(visual.getByRole('button', { name: /Mode telusur/ })).toHaveAttribute('aria-pressed', 'true');
  await chartReady(page, 'col_tren');
  const canvas = visual.locator('canvas').first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.73, box.y + box.height * 0.6);
  await expect(visual.locator('h3')).toHaveText('Total Penjualan menurut Kuartal');
  await visual.getByRole('button', { name: 'Naik satu level' }).click();
  await expect(visual.locator('h3')).toHaveText('Total Penjualan menurut Tahun');
});

test('impor CSV berformat Indonesia (titik koma, desimal koma, dd/mm/yyyy)', async ({ page }) => {
  const csv = 'id;tanggal;nilai\n1;05/01/2024;1.234,50\n2;13/02/2024;7,25\n';
  await page.getByTestId('import-input').setInputFiles({ name: 'uji.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Terdeteksi: pemisah ";", desimal ","');
  await expect(dialog.locator('tbody')).toContainText('1234,5');
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText('Tabel Uji diimpor: 2 baris, 3 kolom')).toBeVisible();
  const grid = page.getByTestId('data-grid');
  await expect(grid).toContainText('1234,5');
  await expect(grid).toContainText('13 Feb 2024');
});

test('editor measure: galat jelas, pratinjau nilai, dan simpan', async ({ page }) => {
  await openSample(page);
  await nav(page, 'Model').click();
  await page.getByTestId('new-measure').click();
  await page.getByLabel('Nama').fill('Rata-rata Unit');
  const expr = page.getByTestId('measure-expression');
  await expr.fill('AVERAGE(Penjualan[jumlahh])');
  await expect(page.getByTestId('measure-error')).toContainText('Kolom "jumlahh" tidak ada di tabel Penjualan');
  await expr.fill('DIVIDE([Unit Terjual], [Jumlah Transaksi])');
  await expect(page.getByTestId('measure-valid')).toBeVisible();
  await expect(page.getByTestId('measure-preview')).not.toBeEmpty();
  await page.getByTestId('save-measure').click();
  await expect(page.getByText('Measure Rata-rata Unit disimpan')).toBeVisible();
});

test('membangun visual lewat menu field (alternatif keyboard) dan drag-and-drop', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Tambah halaman' }).click();
  // Kartu: tambahkan measure lewat tombol "+" pada daftar field.
  await page.getByTestId('add-card').click();
  const fieldRow = page.getByTestId('field-Total Penjualan').locator('..');
  await fieldRow.hover();
  await fieldRow.getByRole('button', { name: /Tambahkan Total Penjualan ke/ }).click();
  await page.getByRole('menuitem', { name: 'Nilai' }).click();
  await expect(page.getByTestId('visual-card')).toContainText('Rp 6,1 M');
  // Kolom: seret field ke sumur.
  await page.getByTestId('add-column').click();
  const drag = async (field: string, well: string) => {
    const from = (await page.getByTestId(field).boundingBox())!;
    const to = (await page.getByTestId(well).boundingBox())!;
    await page.mouse.move(from.x + 10, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + 20, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
    await page.mouse.up();
  };
  const search = page.getByRole('searchbox', { name: 'Cari field…' });
  await search.fill('pulau');
  await drag('field-pulau', 'well-axis');
  // Tunggu hasil seret masuk sumur, lalu pastikan pencarian benar-benar kosong (seret-lepas yang baru
  // selesai dapat menelan pengosongan pertama saat mesin sibuk).
  await expect(page.getByTestId('well-axis')).toContainText('pulau');
  await expect(async () => {
    await search.fill('');
    await expect(page.getByTestId('field-Total Penjualan')).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await drag('field-Total Penjualan', 'well-values');
  const col = page.getByTestId('visual-column');
  await expect(col.locator('h3')).toHaveText('Total Penjualan menurut pulau');
  await expect(col.locator('canvas').first()).toBeVisible();
});

test('simpan laporan dengan data tertanam lalu buka kembali', async ({ page }) => {
  await openSample(page);
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nama file').fill('uji-simpan');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  expect(download.suggestedFilename()).toBe('uji-simpan.nusabi.json');
  const path = await download.path();
  // Laporan baru (sudah tersimpan, jadi tanpa konfirmasi), lalu buka file yang disimpan.
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await expect(page.getByTestId('open-sample')).toBeVisible();
  await page.getByTestId('open-report-input').setInputFiles(path);
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp 6,1 M');
  await expect(page.locator('[data-visual-id="c_trx"]')).toContainText('6.211');
});

test('ekspor halaman ke PNG dan PDF', async ({ page }) => {
  await openSample(page);
  for (const [label, ext] of [
    ['Ekspor halaman ke PNG', '.png'],
    ['Ekspor halaman ke PDF', '.pdf'],
  ] as const) {
    await page.getByRole('button', { name: 'File' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: label }).click()]);
    expect(download.suggestedFilename()).toBe(`Ringkasan${ext}`);
  }
});

test('impor dan gulir 1 juta baris', async ({ page }) => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'nusabi-'));
  const file = join(dir, 'sejuta.csv');
  const lines = ['id,kode,nilai'];
  for (let i = 1; i <= 1_000_000; i++) lines.push(`${i},K${i % 97},${(i % 1000) / 4}`);
  writeFileSync(file, lines.join('\n'));
  await page.getByTestId('import-input').setInputFiles(file);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText(/Tabel Sejuta diimpor: 1\.000\.000 baris/)).toBeVisible({ timeout: 120_000 });
  const grid = page.getByTestId('data-grid');
  await grid.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(grid.getByRole('rowheader', { name: '1.000.000' })).toBeVisible();
  await expect(grid).toContainText('K27');
});
