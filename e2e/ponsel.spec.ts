import { expect, test, type Page } from './csp';

/**
 * Laporan contoh dibaca di ponsel dan di tablet, lewat publish.json: setiap halamannya selebar layar, setiap visual digambar,
 * dan tidak ada nama, angka, atau isi yang terpotong di tepinya.
 */
async function publishSample(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
  await page.keyboard.press('Control+s');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
  const path = await download.path();
  await page.route('**/publish.json', (r) => r.fulfill({ json: { report: 'terbitan.nusabi.json', title: 'Laporan contoh', lang: 'id' } }));
  await page.route('**/terbitan.nusabi.json', (r) => r.fulfill({ path, contentType: 'application/json' }));
}

/** Yang keluar dari tempatnya: halaman yang lebih lebar dari layar, tulisan dan gambar di luar visualnya, dan isi yang tersembunyi. */
const cut = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) found.push('halamannya lebih lebar dari layar');
    for (const card of document.querySelectorAll<HTMLElement>('[data-visual-id]')) {
      const [name, own] = [card.dataset.visualId!, card.getBoundingClientRect()];
      if (own.left < -1 || own.right > window.innerWidth + 1) found.push(`${name}: di luar layar`);
      for (const el of card.querySelectorAll<SVGElement | HTMLCanvasElement>('svg text, canvas')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.left < own.left - 1 || r.right > own.right + 1 || r.bottom > own.bottom + 1)) found.push(`${name}: ${el.textContent || 'gambarnya'}`);
      }
      for (const el of card.querySelectorAll<HTMLElement>('*')) {
        if (el.clientWidth < 2 || getComputedStyle(el).overflowY !== 'hidden') continue; // satu piksel: tulisan khusus pembaca layar
        if (el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 3) found.push(`${name}: isi tersembunyi di bawah (${el.className.toString().slice(0, 60)})`);
        if (card.matches('[data-testid="visual-card"], [data-testid="visual-kpi"], [data-testid="visual-gauge"]') && el.scrollWidth > el.clientWidth + 1) found.push(`${name}: ${el.textContent} terpotong`);
      }
    }
    return found;
  });

for (const [label, viewport] of [
  ['ponsel', { width: 390, height: 844 }],
  ['tablet tegak', { width: 820, height: 1180 }],
] as const) {
  test(`setiap halaman laporan contoh terbaca utuh di ${label}`, async ({ page }) => {
    test.setTimeout(180_000);
    await publishSample(page);
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Laporan contoh' })).toBeVisible();
    await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
    const tabs = page.getByRole('tab');
    for (let i = 0; i < (await tabs.count()); i++) {
      await tabs.nth(i).click();
      const name = await tabs.nth(i).textContent();
      for (const v of await page.locator('[data-visual-id]').all()) await v.scrollIntoViewIfNeeded();
      await expect.soft.poll(() => cut(page), { message: `halaman ${name}`, timeout: 8_000 }).toEqual([]);
    }
  });
}

test('di ponsel hanya tab halamannya yang tetap di atas, dan baris yang diketuk tidak tertutup penjelasannya', async ({ page }) => {
  await publishSample(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
  const title = page.getByRole('heading', { name: 'Laporan contoh' });
  const tabs = page.getByRole('tablist');
  await expect(title).toBeInViewport();

  // Begitu digulir, judulnya ikut tergulir dan tabnya menempel di tepi atas.
  await page.locator('#main').evaluate((m) => m.scrollTo({ top: 900 }));
  await expect(title).not.toBeInViewport();
  await expect.poll(async () => Math.round((await tabs.boundingBox())!.y)).toBeLessThan(12);

  // Halaman berikutnya terbuka tepat di bawah tab itu.
  await page.getByRole('tab', { name: 'Hasil Transformasi' }).click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(title).not.toBeInViewport();
  await expect(page.getByTestId('visual-card').first()).toBeInViewport();

  // Baris di dekat tepi bawah layar: sesudah diketuk halamannya bergulir sampai baris itu berada di atas penjelasannya.
  const row = page.getByTestId('visual-table').first().getByRole('row').filter({ hasText: 'Kaos Polos' });
  await row.scrollIntoViewIfNeeded();
  await row.evaluate((r) => {
    document.getElementById('main')!.scrollTop += r.getBoundingClientRect().bottom - window.innerHeight + 12;
  });
  await expect.poll(async () => Math.round(844 - (await row.boundingBox())!.y - (await row.boundingBox())!.height)).toBeLessThan(20);
  await row.click({ position: { x: 60, y: 12 } });
  const panel = page.getByTestId('explain');
  await expect(panel).toContainText('Kaos Polos');
  await expect
    .poll(async () => {
      const [r, e] = [(await row.boundingBox())!, (await panel.boundingBox())!];
      return Math.round(e.y - r.y - r.height);
    })
    .toBeGreaterThanOrEqual(0);
});

test('halamannya hampir tidak bergeser selama angkanya dihitung', async ({ page }) => {
  await publishSample(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const w = window as unknown as { moved: number };
    w.moved = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.moved += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
  await expect(page.locator('[data-visual-id][data-status="loading"]')).toHaveCount(0);
  // 0,1 adalah batas "baik" dari ukuran yang dipakai peramban untuk pergeseran tata letak.
  expect(await page.evaluate(() => (window as unknown as { moved: number }).moved)).toBeLessThan(0.1);
});
