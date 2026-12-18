import { expect, test, type Page } from './csp';

/**
 * Sub-fase 3D: peramalan grafik garis/area (garis ramalan, pita interval, catatan model dan uji balik,
 * tampilan tabel dengan perbandingan model, pengaturan di panel Format dengan undo). Angka yang
 * diperiksa sama dengan `src/test/sampleReport3d.test.ts`; peramalan berjalan di Web Worker.
 */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page, tab: string) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await page.getByRole('tab', { name: tab }).click();
}

const visual = (page: Page, id: string) => page.locator(`[data-visual-id="${id}"]`);

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('halaman Peramalan: garis dan pita ramalan, catatan model, validasi silang, dan uji balik', async ({ page }) => {
  await openSample(page, 'Peramalan');
  const bulan = visual(page, 'fc_bulan');
  await expect(bulan).toHaveAttribute('data-status', 'ready');
  await expect(bulan.locator('[data-chart-ready="true"]')).toHaveCount(1);
  await expect(bulan.getByTestId('forecast-legend')).toContainText('Ramalan');
  await expect(bulan.getByTestId('forecast-legend')).toContainText('Interval prediksi 95%');
  const notes = bulan.getByTestId('visual-notes');
  await expect(notes).toContainText('Ramalan 6 bulan ke depan: Holt teredam. Dipilih dari 8 model lewat validasi silang 1 lipatan × 7 periode (MASE 0,69). Pembanding Naive musiman: MASE 0,99.');
  await expect(notes).toContainText('Panjang musim 12; model terpilih tidak memakai komponen musiman.');
  await expect(notes).toContainText('Sebagian model musiman belum ikut dinilai: paling sedikit butuh 24 titik latih ditambah 7 periode uji.');
  await expect(notes).toContainText('MAPE 14,91%. 3 dari 3 nilai aktual berada di dalam interval 95%.');

  const kuartal = visual(page, 'fc_kuartal');
  await expect(kuartal.getByTestId('visual-notes')).toContainText('Ramalan 4 kuartal ke depan: Holt tren linear (skala log).');
  await expect(kuartal.getByTestId('forecast-legend')).toContainText('Interval prediksi 80%');

  const harian = visual(page, 'fc_harian');
  await expect(harian.getByTestId('visual-notes')).toContainText(
    'Ramalan 28 hari ke depan: Holt-Winters aditif (skala log). Dipilih dari 14 model lewat validasi silang 5 lipatan × 28 periode (MASE 0,89). Pembanding Naive musiman: MASE 1,48.',
  );
  await expect(harian.getByTestId('visual-notes')).toContainText('Panjang musim 7.');
});

test('tampilan tabel: kolom ramalan dan batas, periode masa depan, dan perbandingan model', async ({ page }) => {
  await openSample(page, 'Peramalan');
  const bulan = visual(page, 'fc_bulan');
  await expect(bulan).toHaveAttribute('data-status', 'ready');
  await expect(bulan.getByTestId('forecast-legend')).toBeVisible();
  await bulan.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  const table = bulan.getByTestId('visual-data-table');
  await expect(table.getByRole('columnheader', { name: 'Ramalan' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Batas bawah 95%' })).toBeVisible();
  // Juni 2025: tanpa nilai aktual, dengan ramalan dan batas.
  const future = table.getByRole('row').filter({ hasText: '2025-06' });
  await expect(future).toHaveCount(1);
  await expect(future.getByRole('cell').nth(2)).toContainText('Rp');
  const compare = bulan.getByTestId('forecast-compare');
  await expect(compare).toContainText('Perbandingan model: validasi silang 1 lipatan × 7 periode');
  await expect(compare.getByRole('row').filter({ hasText: 'Holt teredam' }).first()).toContainText('Dipakai');
  await expect(compare.getByRole('row').filter({ hasText: 'Holt-Winters aditif' }).first()).toContainText('Data kurang (butuh 24 titik)');
});

test('panel Format: model pilihan, tanpa interval, horizon, lalu undo', async ({ page }) => {
  await openSample(page, 'Peramalan');
  const bulan = visual(page, 'fc_bulan');
  await expect(bulan.getByTestId('forecast-legend')).toBeVisible();
  await bulan.locator('h3').click();
  const settings = page.getByTestId('forecast-settings');
  await expect(settings.getByTestId('opt-forecast')).toBeChecked();
  await expect(settings.getByTestId('forecast-horizon')).toHaveValue('6');
  await expect(settings.getByTestId('forecast-ignore')).toHaveValue('3');

  await settings.getByTestId('forecast-model').selectOption('snaive');
  const notes = bulan.getByTestId('visual-notes');
  await expect(notes).toContainText('Ramalan 6 bulan ke depan: Naive musiman. Model dipilih pengguna; validasi silang 1 lipatan × 7 periode (MASE 0,99).');
  await settings.getByTestId('forecast-level').selectOption('0');
  await expect(bulan.getByTestId('forecast-legend')).not.toContainText('Interval prediksi');
  await expect(notes).not.toContainText('Pita: interval prediksi');
  await settings.getByTestId('forecast-horizon').fill('12');
  await expect(notes).toContainText('Ramalan 12 bulan ke depan: Naive musiman.');

  // Perubahan beruntun pada opsi yang sama digabung menjadi satu langkah riwayat.
  await page.getByTestId('undo').click();
  await expect(settings.getByTestId('forecast-model')).toHaveValue('auto');
  await expect(notes).toContainText('Ramalan 6 bulan ke depan: Holt teredam.');
  await expect(bulan.getByTestId('forecast-legend')).toContainText('Interval prediksi 95%');
});

test('mengaktifkan peramalan di grafik lain: musim dan horizon otomatis, alasan bila tidak tersedia', async ({ page }) => {
  await openSample(page, 'Insight');
  const line = visual(page, 'line_ins_bulan');
  await expect(line).toHaveAttribute('data-status', 'ready');
  await line.locator('h3').click();
  await page.getByTestId('forecast-settings').getByTestId('opt-forecast').check();
  await expect(line.getByTestId('forecast-legend')).toBeVisible();
  await expect(line.getByTestId('visual-notes')).toContainText('Ramalan 12 bulan ke depan:');
  // Deteksi anomali dan peramalan tampil bersama.
  await expect(line.getByTestId('anomaly-legend')).toBeVisible();

  // Urutan sumbu menurun: peramalan meminta urutan naik.
  await page.getByRole('tab', { name: 'Peramalan' }).click();
  const kuartal = visual(page, 'fc_kuartal');
  await kuartal.locator('h3').click();
  await page.locator('#opt-sort').selectOption('axisDesc');
  await expect(kuartal.getByTestId('visual-notes')).toContainText('Peramalan membutuhkan urutan sumbu naik.');
  await expect(kuartal.getByTestId('forecast-legend')).toHaveCount(0);
});
