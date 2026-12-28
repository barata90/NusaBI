import type { Route } from '@playwright/test';
import { expect, test, type Page } from './csp';
import { firstVisit } from './terbitan';

/**
 * Jaringan yang tidak lancar: berkas yang ditolak atau tidak sampai. Halamannya tidak pernah kosong tanpa penjelasan, yang gagal
 * diminta lagi dengan sendirinya, dan sesudah laporannya terbuka semua kliknya bekerja tanpa jaringan.
 *
 * Sebagian browser (misalnya Chrome 153) menyimpan kegagalan sebuah berkas kode selama halamannya terbuka, sebagian lagi memintanya
 * lagi. Ujian ini berlaku untuk keduanya.
 */
const refuse = (route: Route) => route.fulfill({ status: 403, contentType: 'text/html', body: 'ditolak' });
const file = (name: string) => new RegExp(`/assets/${name}-[^/]*\\.js`);

/** Menolak sejumlah permintaan pertama, lalu meneruskan sisanya. */
async function refuseFirst(page: Page, url: string | RegExp, times: number) {
  const seen = { asked: 0 };
  await page.route(url, (route) => (++seen.asked <= times ? refuse(route) : route.fallback()));
  return seen;
}

test('berkas pertama yang tidak sampai: halamannya dimuat sekali lagi dengan sendirinya', async ({ page }) => {
  await page.route(file('libraries'), refuse);
  await page.goto('/');
  await expect(page.locator('#start')).toContainText('Halaman ini dimuat sekali lagi');
  await page.unroute(file('libraries'));
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
});

test('bila tetap tidak sampai, halamannya mengatakan sebabnya dan memberi tombol', async ({ page }) => {
  await page.route(file('index'), refuse);
  await page.goto('/?lang=en');
  const start = page.locator('#start');
  await expect(start).toContainText('Check your connection', { timeout: 15_000 });
  await page.unroute(file('index'));
  await start.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
});

test('laporan terbitan tetap terbuka walau berkasnya sempat ditolak, dan sesudah itu bekerja tanpa jaringan', async ({ page: author, browser }) => {
  test.setTimeout(120_000);
  const page = await firstVisit(author, browser);
  const lists = [await refuseFirst(page, '**/publish.json', 1), await refuseFirst(page, '**/terbitan.nusabi.json', 1), await refuseFirst(page, file('drawing'), 1)];
  await page.goto('/');
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
  await expect(page.locator('[data-testid="visual-column"][data-status="ready"] canvas').first()).toBeVisible({ timeout: 20_000 });
  for (const seen of lists) expect(seen.asked).toBeGreaterThan(1);

  // Kode untuk halaman lain dan penjelasannya diambil begitu halaman pertama tampil. Ditunggu sampai tidak ada berkas baru selama dua detik.
  const files = () => page.evaluate(() => performance.getEntriesByType('resource').length);
  for (let [count, same] = [-1, 0]; same < 4; ) {
    await page.waitForTimeout(500);
    const now = await files();
    [count, same] = [now, now === count ? same + 1 : 0];
  }
  await page.context().setOffline(true);
  const tabs = page.getByRole('tab');
  for (let i = (await tabs.count()) - 1; i >= 0; i--) {
    await tabs.nth(i).click();
    await expect(page.locator('[data-visual-id]').first()).toBeVisible();
    await expect(page.locator('[data-visual-id][data-status="loading"]')).toHaveCount(0);
    await expect(page.getByTestId('visual-boundary')).toHaveCount(0);
  }
  await page.getByTestId('invite').getByRole('button').click();
  await expect(page.getByTestId('explain')).toContainText(/\d/);
});

test('grafik yang kodenya tidak sampai: saat membaca halamannya dimuat ulang sekali, lalu ada tombolnya', async ({ page: author, browser }) => {
  test.setTimeout(90_000);
  const page = await firstVisit(author, browser);
  let opened = 0;
  page.on('domcontentloaded', () => opened++);
  await page.route(file('drawing'), refuse);
  // Bagian ECharts yang dipakai bersama hanya ditolak pada kunjungan pertama: muat ulang yang memulihkannya, di browser mana pun.
  await page.route(file('charts'), (route) => (opened < 2 ? refuse(route) : route.fallback()));
  await page.goto('/');
  await expect.poll(() => opened, { timeout: 30_000 }).toBe(2);
  const failed = page.getByTestId('visual-boundary').first();
  await expect(failed).toContainText('Grafik ini belum dapat digambar', { timeout: 60_000 });
  // Yang tidak membutuhkan kode itu tetap tampil dan bekerja.
  await expect(page.getByTestId('visual-slicer').first().getByRole('button').first()).toBeEnabled();
  await page.unroute(file('drawing'));
  await failed.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
});

test('grafik yang kodenya tidak sampai: saat menyusun halamannya tidak dimuat ulang sendiri, dan laporannya masih dapat disimpan', async ({ page }) => {
  test.setTimeout(90_000);
  let opened = 0;
  page.on('domcontentloaded', () => opened++);
  await page.route(file('drawing'), refuse);
  await page.goto('/');
  await page.getByTestId('open-sample').click();
  const failed = page.getByTestId('visual-boundary').first();
  await expect(failed).toContainText('simpan laporannya lalu muat ulang', { timeout: 60_000 });
  await failed.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(failed).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Control+s');
  await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  expect(opened).toBe(1);
});

test('halaman yang mengumumkan laporannya tidak membuka penyunting kosong bila laporannya ditolak', async ({ page }) => {
  await page.route('**/publish.json', refuse);
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace('</head>', '<link rel="preload" as="fetch" crossorigin href="/publish.json"></head>') });
    },
  );
  await page.goto('/');
  await expect(page.getByText('Laporan tidak dapat dibuka.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Coba lagi' })).toBeVisible();
});
