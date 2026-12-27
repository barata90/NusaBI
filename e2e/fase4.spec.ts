import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test, type Page } from './csp';

/**
 * Fase 4: halaman Analisis, angka hidup, panduan halaman, tata kelola, SQL, unduhan, dan perbandingan versi.
 * Angka acuan sama dengan `src/test/sampleReport4.test.ts` (dihitung terpisah dengan pandas).
 */
const nav = (page: Page, name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
const visual = (page: Page, id: string) => page.locator(`[data-visual-id="${id}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
});

const analisis = (page: Page) => page.getByRole('tab', { name: 'Analisis' }).click();
const save = async (page: Page, click: () => Promise<void>) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), click()]);
  return { name: d.suggestedFilename(), bytes: readFileSync(await d.path()) };
};

test('halaman Analisis: kesimpulan tiap visual, dan angka di dalam teks mengikuti klik dan penggeser', async ({ page }) => {
  await analisis(page);
  const head = visual(page, 'an_teks').getByRole('heading');
  await expect(head).toHaveText('Rp 6,1 M dari 6.211 transaksi');
  await expect(visual(page, 'an_faktor').getByTestId('verdict')).toContainText('Elektronik (kategori) paling menonjol: 62,8%');
  await visual(page, 'an_beda').scrollIntoViewIfNeeded();
  await expect(visual(page, 'an_beda').getByTestId('verdict')).toContainText('Tidak ada dari 3 kelompok yang jelas berbeda');

  // Mengeklik faktor Elektronik menyaring halaman: 1.006 transaksi.
  await visual(page, 'an_faktor').getByRole('button', { name: /Elektronik/ }).first().click();
  await expect(head).toContainText('dari 1.006 transaksi');
  await page.keyboard.press('Escape');
  await visual(page, 'an_faktor').getByRole('button', { name: 'Hapus pilihan' }).click();
  await expect(head).toContainText('6.211');

  // Penggeser harga +20%: 6,1 M menjadi 7,3 M di kartu skenario.
  const slider = visual(page, 'an_x_harga').getByRole('slider');
  await slider.scrollIntoViewIfNeeded();
  await slider.focus();
  await page.keyboard.press('End');
  await expect(visual(page, 'an_skenario')).toContainText('Rp 7,3 M');
});

test('memilih grafik mana yang mengubah sebuah visual, dan saat membaca seluruh bidang gambar menerima klik', async ({ page }) => {
  const [total, trx, bar] = [visual(page, 'c_total'), visual(page, 'c_trx'), visual(page, 'bar_kat')];
  await expect(trx).toContainText('6.211');
  // Kartu Total Penjualan tidak lagi mengikuti pilihan di grafik batang.
  await total.click();
  const reactions = page.getByTestId('reactions');
  await reactions.getByRole('checkbox', { name: 'Batang' }).uncheck();
  await expect(reactions.getByRole('checkbox', { name: 'Tahun' })).toBeChecked();

  // Klik di kanan batang terpendek, di luar batangnya. Saat menyunting klik itu tidak memilih apa pun.
  await bar.scrollIntoViewIfNeeded();
  const canvas = bar.locator('canvas').first();
  await expect(bar.locator('[data-chart-ready]').first()).toHaveAttribute('data-chart-ready', 'true');
  const box = (await canvas.boundingBox())!;
  const beside = { position: { x: box.width * 0.9, y: box.height * 0.8 } };
  await canvas.click(beside);
  await expect(trx).toContainText('6.211');
  await page.getByTestId('mode-read').click();
  await expect(bar.locator('[data-chart-ready]').first()).toHaveAttribute('data-chart-ready', 'true');
  await canvas.click(beside);
  await expect(trx).not.toContainText('6.211');
  await expect(total).toContainText('Rp 6,1 M');
  // Klik yang sama sekali lagi menghapus pilihannya.
  await canvas.click(beside);
  await expect(trx).toContainText('6.211');
});

test('grafik batang dapat tetap menampilkan semuanya dan menandai pilihan di grafik lain', async ({ page }) => {
  const [bar, column] = [visual(page, 'bar_kat'), visual(page, 'col_tren')];
  await bar.scrollIntoViewIfNeeded();
  await bar.getByRole('heading').click();
  await page.getByTestId('react-follow').selectOption('mark');
  await expect(bar.getByTestId('mark-legend')).toHaveCount(0);
  await page.getByTestId('mode-read').click();
  await column.scrollIntoViewIfNeeded();
  const canvas = column.locator('canvas').first();
  await expect(column.locator('[data-chart-ready]').first()).toHaveAttribute('data-chart-ready', 'true');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width * 0.3, y: box.height * 0.2 } });
  await expect(bar.getByTestId('mark-legend')).toContainText('Pilihan ini');
  // Angkanya di tampilan tabel: semuanya, dan bagian tahun 2023 di sampingnya.
  await bar.getByRole('button', { name: 'Lihat sebagai tabel' }).click();
  await expect(bar.getByRole('columnheader')).toHaveText(['kategori', 'Total Penjualan', 'Pilihan ini', 'Porsi Penjualan', 'Unit Terjual']);
  await expect(bar.getByRole('row').nth(1)).toContainText('Elektronik');
  const [all, part] = await bar.getByRole('row').nth(1).getByRole('cell').allInnerTexts().then((c) => c.slice(1));
  expect(all).toContain('Rp');
  expect(part).toContain('Rp');
  expect(part).not.toBe(all);
});

test('panduan halaman menunjuk visual satu per satu dan dapat dijalankan dengan papan ketik', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  const words = page.getByTestId('tour-text');
  await expect(words).toContainText('Total Penjualan: Rp 6,1 M');
  await expect(page.getByTestId('tour')).toContainText('1 dari');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('tour')).toContainText('2 dari');
  await expect(words).toContainText('Otomatis');
  await expect(page.locator('[data-tour-now]')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('tour')).toContainText('1 dari');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page.locator('[data-tour-now]')).toHaveCount(0);
});

test('tata kelola: aturan yang dilanggar, usulan aturan, asal-usul, dan melihat sebagai peran', async ({ page }) => {
  await nav(page, 'Kelola').click();
  await expect(page.getByText('4 dari 5 aturan dipenuhi. Beri catatan pada angkanya: Penjualan[id_produk].')).toBeVisible();
  await expect(page.getByText('3 dari 6.211 baris')).toBeVisible();
  await page.getByRole('button', { name: 'Usulkan aturan dari data' }).click();
  await expect(page.getByText(/\d+ aturan baru ditambahkan/)).toBeVisible();

  await page.getByRole('tab', { name: 'Asal-usul angka' }).click();
  await expect(page.getByRole('button', { name: 'penjualan.csv' })).toBeVisible();

  await page.getByRole('tab', { name: 'Siapa melihat apa' }).click();
  await expect(page.getByTestId('role-rows')).toContainText('Penjualan 3.365 dari 6.211 baris');
  await page.getByTestId('view-as').click();
  await expect(page.getByText('Anda melihat laporan sebagai Kepala wilayah Jawa.')).toBeVisible();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 3,1 M');
  await page.getByRole('button', { name: 'Berhenti' }).click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
});

test('SQL: hasil dibaca otomatis, perintah yang mengubah data ditolak, dan query menjadi skrip Python', async ({ page }) => {
  await nav(page, 'SQL').click();
  await expect(page.getByTestId('lab-result')).toBeVisible();
  const sql = page.getByTestId('lab-sql');
  await sql.fill('SELECT metode_bayar, COUNT(*) AS banyaknya FROM Penjualan GROUP BY 1 ORDER BY 2 DESC');
  await page.getByTestId('lab-run').click();
  await expect(page.getByTestId('lab-count')).toContainText('4 baris');
  await expect(page.getByTestId('lab-reading')).toContainText('Tertinggi QRIS dengan 2.519');
  const python = await save(page, () => page.getByTestId('lab-python').click());
  const files = unzipSync(new Uint8Array(python.bytes));
  expect(Object.keys(files).sort()).toEqual(['analysis.py', 'data/penjualan.csv', 'query.sql']);
  await sql.fill('DROP TABLE Penjualan');
  await page.getByTestId('lab-run').click();
  await expect(page.getByTestId('lab-error')).toContainText('Hanya query yang membaca data');
});

test('unduhan: PowerPoint, Excel, proyek Power BI, dan proyek dbt', async ({ page }) => {
  const menu = async (item: string) => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  const pptx = unzipSync(new Uint8Array((await save(page, () => menu('PowerPoint, halaman ini'))).bytes));
  expect(Object.keys(pptx).filter((n) => /^ppt\/charts\/chart\d+\.xml$/.test(n)).length).toBeGreaterThan(1);
  const xlsx = unzipSync(new Uint8Array((await save(page, () => menu('Excel, halaman ini'))).bytes));
  expect(strFromU8(xlsx['xl/workbook.xml']!)).toContain('<sheet ');
  const pbi = await save(page, () => menu('Proyek Power BI (.zip)'));
  expect(pbi.name).toMatch(/Power BI\.zip$/);
  const project = unzipSync(new Uint8Array(pbi.bytes));
  const model = strFromU8(project[Object.keys(project).find((n) => n.endsWith('/tables/Penjualan.tmdl'))!]!);
  expect(model).toContain("measure 'Total Penjualan' = SUM(Penjualan[nilai_penjualan])");
  expect(Object.keys(project).some((n) => n.endsWith('/roles/Kepala wilayah Jawa.tmdl'))).toBe(true);
  expect(strFromU8(project['data/Penjualan.csv']!).split('\r\n')).toHaveLength(6213);
  const dbt = unzipSync(new Uint8Array((await save(page, () => menu('Pembaruan harian: proyek dbt (.zip)'))).bytes));
  expect(strFromU8(dbt['models/penjualan.sql']!)).toContain("{{ ref('penjualan__sumber') }}");
  expect(strFromU8(dbt['models/models.yml']!).match(/name: rule_/g)).toHaveLength(5);
  expect(strFromU8(dbt['models/numbers.sql']!)).toContain("'Total Penjualan' as number");
});

test('membandingkan dengan versi lain menampilkan apa yang berubah', async ({ page }) => {
  await page.getByTestId('compare-input').setInputFiles({ name: 'versi lama.nusabi.json', mimeType: 'application/json', buffer: Buffer.from(readFileSync('samples/contoh-penjualan.nusabi.json', 'utf8').replace('"SUM(Penjualan[jumlah])"', '"COUNT(Penjualan[jumlah])"').replace('"name": "Peramalan"', '"name": "Ramalan"')) });
  await expect(page.getByTestId('compare-head')).toContainText('sejak versi lama.nusabi.json');
  const list = page.getByTestId('version-change');
  await expect(list.filter({ hasText: 'Unit Terjual' })).toContainText('COUNT(Penjualan[jumlah]) SUM(Penjualan[jumlah])');
  await expect(list.filter({ hasText: 'Peramalan' })).toContainText('Ramalan');
});

test('alamat ?lang=en membuka aplikasi dalam bahasa Inggris', async ({ page }) => {
  await page.goto('/?lang=en');
  await expect(nav(page, 'Govern')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
