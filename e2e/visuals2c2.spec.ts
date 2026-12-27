import { LATEST_REPORT_VERSION } from '../src/report/migrate';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from './csp';

/** Sub-fase 2C-2: peta choropleth dari GeoJSON contoh dan visual baru lain, termasuk ekspor. */

const SAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', 'samples');

// Halaman baru diberi nama menurut jumlah halaman laporan contoh, dan laporan disimpan dengan versi format terbaru
// (sama dengan versi laporan contoh hasil scripts/generate-samples.mjs).
const SAMPLE = JSON.parse(readFileSync(join(SAMPLES, 'contoh-penjualan.nusabi.json'), 'utf8')) as {
  version: number;
  report: { pages: unknown[] };
};
const NEW_PAGE = `Halaman ${SAMPLE.report.pages.length + 1}`;

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

/** Sinyal eksplisit: data visual final dan ECharts selesai menggambar opsi terakhir. */
async function chartReady(visual: ReturnType<Page['locator']>) {
  await expect(visual).toHaveAttribute('data-status', 'ready');
  await expect(visual.locator('[data-chart-ready="true"]')).toHaveCount(1);
  return visual;
}

async function addFieldVia(page: Page, field: string, well: string) {
  const search = page.getByRole('searchbox', { name: 'Cari field…' });
  await search.fill(field);
  const row = page.getByTestId(`field-${field}`).first().locator('..');
  await row.hover();
  await row.getByRole('button', { name: new RegExp(`Tambahkan ${field} ke`) }).click();
  await page.getByRole('menuitem', { name: well, exact: true }).click();
  await search.fill('');
}

/** Ekspor halaman aktif ke PNG dan PDF; berkas tidak kosong dan berformat benar. */
async function exportPage(page: Page, pageName: string) {
  for (const [label, ext] of [
    ['Ekspor halaman ke PNG', '.png'],
    ['Ekspor halaman ke PDF', '.pdf'],
  ] as const) {
    await page.getByRole('button', { name: 'File' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: label }).click()]);
    expect(download.suggestedFilename()).toBe(`${pageName}${ext}`);
    const path = await download.path();
    const head = readFileSync(path).subarray(0, 4);
    expect(ext === '.png' ? head.subarray(1, 4).toString('latin1') : head.toString('latin1')).toBe(ext === '.png' ? 'PNG' : '%PDF');
    expect(statSync(path).size).toBeGreaterThan(20_000);
  }
}

/** Jumlah penjualan QRIS dari CSV contoh, diformat seperti kartu/gauge (rupiah ringkas). */
function qrisSalesText(): string {
  const lines = readFileSync(join(SAMPLES, 'penjualan.csv'), 'utf8').trim().split('\n');
  const header = lines[0]!.split(',');
  const [iv, im] = [header.indexOf('nilai_penjualan'), header.indexOf('metode_bayar')];
  const sum = lines.slice(1).reduce((s, l) => {
    const c = l.split(',');
    return c[im] === 'QRIS' ? s + Number(c[iv]) : s;
  }, 0);
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', notation: 'compact', maximumFractionDigits: 1, minimumFractionDigits: 0 }).format(sum).replace(/\s/g, ' ');
}

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('peta choropleth dari GeoJSON contoh: impor, pencocokan, laporan tidak cocok, tabel, dan ekspor', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Tambah halaman' }).click();
  await page.getByTestId('add-map').click();
  const map = page.getByTestId('visual-map');
  await addFieldVia(page, 'pulau', 'Lokasi');
  await addFieldVia(page, 'Total Penjualan', 'Nilai');
  await expect(map.getByTestId('map-message')).toContainText('Pilih atau impor GeoJSON');

  // Impor GeoJSON contoh lewat panel Format: properti "nama" dipilih otomatis (kecocokan terbanyak).
  await page.getByTestId('map-geo-input').setInputFiles(join(SAMPLES, 'wilayah-sederhana.geojson'));
  await expect(page.getByText('GeoJSON wilayah-sederhana diimpor: 7 wilayah.')).toBeVisible();
  await chartReady(map);
  await expect(page.getByTestId('map-property')).toContainText('Otomatis: nama');
  await expect(page.getByTestId('map-property').locator('option', { hasText: 'nama (5 cocok)' })).toHaveCount(1);
  const notes = map.getByTestId('visual-notes');
  await expect(notes).toContainText('5 dari 5 lokasi data cocok dengan peta.');
  await expect(notes).toContainText('2 wilayah peta tanpa data: Maluku, Papua.');

  // Properti "kode" tidak cocok dengan nama pulau: semua lokasi dilaporkan, tidak dibuang diam-diam.
  await page.getByTestId('map-property').selectOption('kode');
  await expect(notes).toContainText('0 dari 5 lokasi data cocok dengan peta.');
  await expect(notes).toContainText('5 lokasi data tidak cocok dengan peta: Bali & Nusa Tenggara, Jawa, Kalimantan, Sulawesi, Sumatera.');
  await page.getByTestId('map-property').selectOption('');
  await expect(notes).toContainText('5 dari 5 lokasi data cocok dengan peta.');

  // Tampilan tabel alternatif: status pencocokan per lokasi dan wilayah tanpa data.
  await map.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  const table = map.getByTestId('visual-data-table');
  await expect(table.getByRole('row').filter({ hasText: 'Jawa' })).toContainText('JAWA');
  await expect(table.getByRole('row').filter({ hasText: 'Maluku' })).toContainText('Wilayah tanpa data');
  await map.getByRole('button', { name: 'Lihat sebagai grafik' }).click();
  await chartReady(map);

  // Ganti tema dan palet: peta digambar ulang (warna mengikuti tema).
  await page.getByRole('button', { name: 'Ganti tema terang/gelap' }).click();
  await chartReady(map);
  await page.locator('#palette-select').selectOption('laut');
  await chartReady(map);

  await exportPage(page, NEW_PAGE);

  // Simpan tanpa GeoJSON: metadata tetap tersimpan, peta meminta berkas diimpor ulang setelah dibuka.
  await page.keyboard.press('Control+s');
  await page.getByLabel('Nama file').fill('uji-peta');
  await page.getByTestId('save-embed-geo').uncheck();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  const saved = JSON.parse(readFileSync(await download.path(), 'utf8')) as { version: number; report: { geo: Array<{ fileName: string; data?: unknown }> } };
  // Laporan selalu disimpan dalam format terbaru, dari versi mana pun ia dibuka.
  expect(saved.version).toBe(LATEST_REPORT_VERSION);
  expect(saved.report.geo.map((g) => [g.fileName, 'data' in g])).toEqual([
    ['wilayah-sederhana.geojson', false],
    ['wilayah-sederhana.geojson', false],
  ]);
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  await page.getByTestId('open-report-input').setInputFiles(await download.path());
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await expect(page.getByText(/Laporan memakai GeoJSON yang tidak tersimpan/)).toBeVisible();
  await page.getByRole('tab', { name: NEW_PAGE }).click();
  const reopened = page.getByTestId('visual-map');
  await expect(reopened.getByTestId('map-message')).toContainText('tidak tersimpan di laporan');
  await reopened.locator('input[type="file"]').setInputFiles(join(SAMPLES, 'wilayah-sederhana.geojson'));
  await chartReady(reopened);
  await expect(reopened.getByTestId('visual-notes')).toContainText('5 dari 5 lokasi data cocok dengan peta.');
});

test('label kartu yang panjang terbaca lengkap (dibungkus, dengan tooltip teks penuh)', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Time Intelligence' }).click();
  const label = page.locator('[data-visual-id="c_ly"]').getByTestId('card-label');
  await expect(label).toHaveText('Penjualan YTD Tahun Lalu');
  await expect(label).toHaveAttribute('title', 'Penjualan YTD Tahun Lalu');
  // Tidak ada teks yang terpotong: isi muat di dalam kotak label.
  const clipped = await label.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  expect(clipped).toBe(false);
});

test('visual lanjutan contoh: waterfall, funnel → gauge (cross-filter), drill treemap, heatmap, dan ekspor', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Visual Lanjutan' }).click();
  const wf = await chartReady(page.locator('[data-visual-id="wf_selisih"]'));
  await expect(wf).toContainText('Kenaikan');
  await expect(wf).toContainText('Penurunan');
  // Tabel alternatif waterfall: subtotal per pulau dan total selisih terhadap target.
  await wf.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  const wfTable = wf.getByTestId('visual-data-table');
  await expect(wfTable.getByRole('row').filter({ hasText: 'Subtotal Jawa' })).toHaveCount(1);
  await expect(wfTable.getByRole('row').last()).toContainText('76,9 jt');
  await wf.getByRole('button', { name: 'Lihat sebagai grafik' }).click();

  // Klik tahap QRIS (batang teratas funnel): gauge mengikuti cross-filter.
  const gauge = page.locator('[data-visual-id="g_capaian"]');
  await expect(gauge).toContainText('Rp 6,1 M');
  const funnel = await chartReady(page.locator('[data-visual-id="fn_bayar"]'));
  const canvas = funnel.locator('canvas').first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 8 + (box.height - 16) / 8);
  await expect(gauge).toContainText(qrisSalesText());
  await funnel.getByRole('button', { name: 'Hapus pilihan cross-filter' }).click();
  await expect(gauge).toContainText('Rp 6,1 M');

  // Drill treemap: mode telusur, klik persegi Elektronik (terbesar, kiri atas).
  const tm = await chartReady(page.locator('[data-visual-id="tm_produk"]'));
  await expect(tm.locator('h3')).toHaveText('Total Penjualan menurut kategori');
  await tm.getByRole('button', { name: /Mode telusur/ }).click();
  await chartReady(tm);
  const tbox = (await tm.locator('canvas').first().boundingBox())!;
  await page.mouse.click(tbox.x + tbox.width * 0.3, tbox.y + tbox.height * 0.2);
  await expect(tm.locator('h3')).toHaveText('Total Penjualan menurut subkategori');
  await expect(tm).toContainText('Level: Elektronik › subkategori');
  await tm.getByRole('button', { name: 'Naik satu level' }).click();
  await expect(tm.locator('h3')).toHaveText('Total Penjualan menurut kategori');

  // Heatmap: sel tanpa nilai dilaporkan.
  const hm = await chartReady(page.locator('[data-visual-id="hm_bulan"]'));
  await expect(hm.getByTestId('visual-notes')).toContainText('9 sel tanpa nilai ditampilkan berpola garis.');

  await exportPage(page, 'Visual Lanjutan');
});
