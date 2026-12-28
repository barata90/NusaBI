import type { Browser } from '@playwright/test';
import { expect, type Page } from './csp';

/** Menyimpan laporan contoh dari aplikasinya. */
async function saveSample(page: Page): Promise<string> {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  return download.path();
}

/** Menyajikan laporan yang disimpan sebagai laporan terbitan lewat publish.json. */
async function serve(page: Page, path: string) {
  await page.route('**/publish.json', (r) => r.fulfill({ json: { report: 'terbitan.nusabi.json', title: 'Laporan contoh', lang: 'id' } }));
  await page.route('**/terbitan.nusabi.json', (r) => r.fulfill({ path, contentType: 'application/json' }));
}

/** Laporan contoh sebagai laporan terbitan, di halaman yang sama. */
export async function publishSample(page: Page) {
  await serve(page, await saveSample(page));
}

/** Pembaca yang baru pertama kali datang: belum ada satu berkas pun yang tersimpan di browsernya. */
export async function firstVisit(page: Page, browser: Browser): Promise<Page> {
  const path = await saveSample(page);
  const reader = await (await browser.newContext({ locale: 'id-ID', viewport: page.viewportSize() })).newPage();
  await serve(reader, path);
  return reader;
}
