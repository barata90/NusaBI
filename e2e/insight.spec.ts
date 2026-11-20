import { expect, test, type Page } from './csp';

/**
 * Sub-fase 3A: visual Insight otomatis (kartu, "Jelaskan", slicer) dan deteksi anomali grafik garis
 * (pita, catatan, tampilan tabel, pengaturan di panel Format dengan undo). Angka yang diperiksa sama
 * dengan oracle di `src/test/sampleReport3a.test.ts`.
 */

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openInsightPage(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Insight' }).click();
}

const visual = (page: Page, id: string) => page.locator(`[data-visual-id="${id}"]`);
const insightCard = (page: Page, id: string, kind: string) => visual(page, id).locator(`[data-testid="insight-card"][data-kind="${kind}"]`);

test.beforeEach(async ({ page }) => {
  await ready(page);
});

test('visual Insight: periode terakhir, penyumbang, anomali dengan metode, "Jelaskan", dan slicer pulau', async ({ page }) => {
  await openInsightPage(page);
  const ins = visual(page, 'ins_total');
  await expect(ins).toHaveAttribute('data-status', 'ready');
  await expect(insightCard(page, 'ins_total', 'latest').locator('h4')).toHaveText('Des 2024: Rp 369,4 jt');
  await expect(insightCard(page, 'ins_total', 'latest')).toContainText('Dibanding Nov 2024 (Rp 257,6 jt): naik 43,4% (+Rp 111,8 jt).');
  const drivers = insightCard(page, 'ins_total', 'drivers');
  await expect(drivers.locator('h4')).toHaveText('Penyumbang perubahan Nov 2024 → Des 2024');
  await expect(drivers).toContainText('Menurut pulau: Jawa +Rp 85,8 jt (76,8%)');
  const anomaly = insightCard(page, 'ins_total', 'anomaly').first();
  await expect(anomaly.locator('h4')).toHaveText('Anomali: Des 2023 di atas rentang harapan');
  await expect(anomaly.getByTestId('insight-method')).toContainText('Skor-z termodifikasi +5,72 (ambang ±3,5)');
  await expect(insightCard(page, 'ins_total', 'outlier').first()).toContainText('Elektronik');
  await expect(ins.getByTestId('visual-notes')).toContainText('metode_bayar: hanya 4 nilai; pencilan dinilai mulai 5 nilai.');

  // "Jelaskan" anomali Desember 2023: penyumbang dihitung untuk Nov 2023 → Des 2023, lalu kembali.
  await anomaly.getByRole('button', { name: 'Jelaskan perubahan Nov 2023 → Des 2023' }).click();
  await expect(drivers.locator('h4')).toHaveText('Penyumbang perubahan Nov 2023 → Des 2023');
  await expect(drivers).toContainText('Menurut kategori: Elektronik +Rp 176,8 jt (86,8%)');
  await drivers.getByTestId('insight-reset').click();
  await expect(drivers.locator('h4')).toHaveText('Penyumbang perubahan Nov 2024 → Des 2024');

  // Slicer pulau: deret dihitung ulang hanya untuk toko di Jawa.
  await visual(page, 's_ins_pulau').getByRole('button', { name: 'Semua' }).click();
  await visual(page, 's_ins_pulau').getByRole('option', { name: 'Jawa' }).locator('input').check();
  await expect(insightCard(page, 'ins_total', 'latest').locator('h4')).toHaveText('Des 2024: Rp 184,3 jt');
  await expect(drivers).toContainText('Menurut pulau: Jawa +Rp 85,8 jt (100,0%)');
});

test('Insight measure tidak aditif: catatan deret pendek dan selisih yang tidak aditif', async ({ page }) => {
  await openInsightPage(page);
  const ins = visual(page, 'ins_rata');
  await expect(ins).toHaveAttribute('data-status', 'ready');
  await expect(insightCard(page, 'ins_rata', 'drivers').locator('h4')).toHaveText('Penyumbang perubahan K3 2024 → K4 2024');
  await expect(insightCard(page, 'ins_rata', 'drivers')).toContainText('karena measure tidak aditif');
  await expect(ins.getByTestId('visual-notes')).toContainText('Deret hanya 8 periode bernilai; anomali dan perubahan besar dinilai mulai 10 periode.');
});

test('deteksi anomali grafik garis: pita, catatan, tampilan tabel, lalu ambang dan nonaktif di panel Format dengan undo', async ({ page }) => {
  await openInsightPage(page);
  const line = visual(page, 'line_ins_bulan');
  await expect(line).toHaveAttribute('data-status', 'ready');
  await expect(line.locator('[data-chart-ready="true"]')).toHaveCount(1);
  await expect(line.getByTestId('anomaly-legend')).toContainText('Rentang harapan');
  await expect(line.getByTestId('visual-notes')).toContainText('Anomali: 1 dari 24 titik (skor-z termodifikasi, ambang ±3,5; median bergerak 5 titik).');
  await expect(visual(page, 'line_ins_harian').getByTestId('visual-notes')).toContainText('Anomali: 1 dari 731 titik');

  // Tampilan tabel: kolom nilai harapan, rentang, skor-z, dan status.
  await line.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  const table = line.getByTestId('visual-data-table');
  await expect(table.getByRole('columnheader', { name: 'Skor-z termodifikasi' })).toBeVisible();
  await expect(table.getByRole('row').filter({ hasText: '2023-12' })).toContainText('di atas rentang');
  await line.getByRole('button', { name: 'Lihat sebagai grafik' }).click();

  // Panel Format: ambang 2,5 menandai tiga bulan; nonaktif menghapus pita dan catatan; undo memulihkan.
  await line.locator('h3').click();
  const settings = page.getByTestId('anomaly-settings');
  await expect(settings.getByTestId('opt-anomaly')).toBeChecked();
  await settings.getByTestId('anomaly-threshold').fill('2.5');
  await expect(line.getByTestId('visual-notes')).toContainText('Anomali: 3 dari 24 titik (skor-z termodifikasi, ambang ±2,5;');
  await settings.getByTestId('opt-anomaly').uncheck();
  await expect(line.getByTestId('anomaly-legend')).toHaveCount(0);
  await expect(line.getByTestId('visual-notes')).toHaveCount(0);
  // Perubahan beruntun pada opsi visual yang sama dalam jeda singkat digabung menjadi satu langkah
  // riwayat (seperti mengetik judul), sehingga satu undo memulihkan keadaan sebelum ambang diubah.
  await page.getByTestId('undo').click();
  await expect(settings.getByTestId('opt-anomaly')).toBeChecked();
  await expect(line.getByTestId('anomaly-legend')).toBeVisible();
  await expect(line.getByTestId('visual-notes')).toContainText('Anomali: 1 dari 24 titik (skor-z termodifikasi, ambang ±3,5;');
});

test('visual Insight baru dari panel Visualisasi dan mode baca', async ({ page }) => {
  await openInsightPage(page);
  await page.getByTestId('add-insight').click();
  const added = page.getByTestId('visual-insight').last();
  await expect(added).toContainText('Tambahkan field untuk menampilkan visual ini.');
  await expect(page.getByTestId('insight-settings')).toBeVisible();
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('visual-insight')).toHaveCount(2);

  // Mode baca: tombol "Jelaskan" tetap bekerja (keadaan interaksi, bukan penyusunan).
  await page.getByTestId('mode-read').click();
  const anomaly = insightCard(page, 'ins_total', 'anomaly').first();
  await anomaly.getByTestId('insight-explain').click();
  await expect(insightCard(page, 'ins_total', 'drivers').locator('h4')).toHaveText('Penyumbang perubahan Nov 2023 → Des 2023');
});

test('sumbu tanggal lengkap: grafik garis harian dari panel, lalu deteksi anomali atas 731 hari', async ({ page }) => {
  await openInsightPage(page);
  await page.getByTestId('add-line').click();
  const added = page.getByTestId('visual-line').last();
  const fields = page.getByRole('complementary', { name: 'Data' });
  const kalender = fields.locator('xpath=.//button[normalize-space(.)="Kalender"]/ancestor::div[contains(@class,"mb-1")][1]');
  await kalender.getByRole('button', { name: 'Tambahkan tanggal ke…' }).click();
  await page.getByRole('menuitem', { name: 'Sumbu' }).click();
  await fields.getByRole('button', { name: 'Tambahkan Jumlah Transaksi ke…' }).click();
  await page.getByRole('menuitem', { name: 'Nilai' }).click();
  // Hierarki otomatis Tahun → Kuartal → Bulan diganti tanggal lengkap.
  const axis = page.getByTestId('well-axis');
  await expect(axis.getByTestId('well-date-part')).toHaveCount(3);
  await axis.getByTestId('well-date-part').first().selectOption('');
  await axis.getByRole('button', { name: /^Hapus tanggal/ }).last().click();
  await axis.getByRole('button', { name: /^Hapus tanggal/ }).last().click();
  await expect(axis.getByTestId('well-date-part')).toHaveCount(1);
  await expect(axis.getByTestId('well-date-part')).toHaveValue('');
  await page.locator('#opt-max').fill('800');
  await page.getByTestId('anomaly-settings').getByTestId('opt-anomaly').check();
  await expect(added.getByTestId('visual-notes')).toContainText('dari 731 titik');
});
