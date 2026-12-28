import type { Route } from '@playwright/test';
import { expect, test, type Page } from './csp';
import { firstVisit } from './terbitan';

/**
 * Jaringan yang tidak lancar: berkas yang ditolak atau tidak sampai. Halamannya tidak pernah kosong tanpa penjelasan, yang gagal
 * diminta lagi dengan sendirinya, dan sesudah laporannya terbuka semua kliknya bekerja tanpa jaringan.
 */
const refuse = (route: Route) => route.fulfill({ status: 403, contentType: 'text/html', body: 'ditolak' });

/** Menolak sejumlah permintaan pertama, lalu meneruskan sisanya. */
async function refuseFirst(page: Page, url: string, times: number) {
  const seen = { asked: 0 };
  await page.route(url, (route) => (++seen.asked <= times ? refuse(route) : route.fallback()));
  return seen;
}

test('berkas pertama yang tidak sampai: halamannya dimuat sekali lagi dengan sendirinya', async ({ page }) => {
  // Dua kali: sekali saat diambil lebih dulu (modulepreload), dan sekali saat dibutuhkan.
  const seen = await refuseFirst(page, '**/assets/libraries-*.js', 2);
  await page.goto('/');
  await expect(page.locator('#start')).toContainText('Halaman ini dimuat sekali lagi');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  expect(seen.asked).toBeGreaterThan(2);
});

test('bila tetap tidak sampai, halamannya mengatakan sebabnya dan memberi tombol', async ({ page }) => {
  await page.route('**/assets/index-*.js', refuse);
  await page.goto('/?lang=en');
  const start = page.locator('#start');
  await expect(start).toContainText('Check your connection', { timeout: 15_000 });
  await page.unroute('**/assets/index-*.js');
  await start.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
});

test('laporan terbitan tetap terbuka walau berkasnya sempat ditolak, dan sesudah itu bekerja tanpa jaringan', async ({ page: author, browser }) => {
  test.setTimeout(120_000);
  const page = await firstVisit(author, browser);
  const lists = [await refuseFirst(page, '**/publish.json', 1), await refuseFirst(page, '**/terbitan.nusabi.json', 1), await refuseFirst(page, '**/assets/CartesianVisual-*.js', 2)];
  await page.goto('/');
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
  await expect(page.locator('[data-visual-id][data-status="ready"] canvas').first()).toBeVisible({ timeout: 20_000 });
  for (const seen of lists) expect(seen.asked).toBeGreaterThan(1);

  // Kode untuk halaman lain dan penjelasannya diambil begitu halaman pertama tampil.
  await page.waitForTimeout(1500);
  await page.waitForLoadState('networkidle');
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

test('grafik yang kodenya tidak sampai dapat diminta lagi', async ({ page: author, browser }) => {
  test.setTimeout(90_000);
  const page = await firstVisit(author, browser);
  await page.route('**/assets/CardVisual-*.js', refuse);
  await page.goto('/');
  const failed = page.getByTestId('visual-boundary').first();
  await expect(failed).toContainText('Grafik ini belum dapat digambar', { timeout: 60_000 });
  await expect(page.locator('[data-visual-id][data-status="ready"] canvas').first()).toBeVisible();
  await page.unroute('**/assets/CardVisual-*.js');
  await failed.getByRole('button', { name: 'Coba lagi' }).click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 20_000 });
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
