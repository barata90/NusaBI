import { expect, test, type Locator, type Page } from './csp';

/**
 * Slicer dropdown dipakai dengan mouse saja, pada titik yang terlihat di layar.
 *
 * `click()` dan `check()` Playwright menggulir isi kotak lebih dulu, sehingga daftar pilihan yang
 * terpotong bingkai visual tetap dapat "diklik" oleh test walaupun orang tidak dapat mencapainya.
 * Di sini pilihan diperiksa dengan `elementFromPoint`, lalu diklik lewat koordinatnya.
 */

/** Slicer dropdown di laporan contoh. */
const SLICERS = [
  { page: 'Ringkasan', id: 's_tahun' },
  { page: 'Time Intelligence', id: 's_ti_tahun' },
  { page: 'Format & Navigasi', id: 's_fmt_pulau' },
  { page: 'Insight', id: 's_ins_pulau' },
];

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

const dropdown = (slicer: Locator) => slicer.locator('button[aria-haspopup="listbox"]');

/** Klik di tengah elemen tanpa menggulir, seperti orang mengeklik yang dilihatnya. */
async function press(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Teks elemen yang utuh terlihat: tepi atas, tengah, dan tepi bawahnya tidak terpotong dan tidak tertutup. */
const inSight = (elements: Locator) =>
  elements.evaluateAll((all) =>
    all
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return [r.top + 3, r.top + r.height / 2, r.bottom - 3].every((y) => e.contains(document.elementFromPoint(r.left + r.width / 2, y)));
      })
      .map((e) => e.textContent),
  );

/** Buka setiap slicer dropdown, pilih nilai keduanya, lalu hapus pilihannya; semuanya dengan mouse. */
async function useEverySlicer(page: Page) {
  for (const { page: tab, id } of SLICERS) {
    await test.step(`${tab}: ${id}`, async () => {
      await page.getByRole('tab', { name: tab }).click();
      const slicer = page.locator(`[data-visual-id="${id}"]`);
      await expect(dropdown(slicer)).toHaveText(/Semua/);
      await slicer.evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await press(page, dropdown(slicer));

      const options = slicer.getByRole('option');
      await expect(options.first()).toBeAttached();
      const names = await options.allTextContents();
      expect(names.length).toBeGreaterThan(1);
      expect(await inSight(options)).toEqual(names);

      // Memilih tidak menggeser tombol maupun daftarnya, dan daftar tidak menutupi nilai di tombol.
      const place = async () => [await dropdown(slicer).boundingBox(), await options.first().boundingBox()];
      const before = await place();
      await press(page, options.nth(1));
      await expect(dropdown(slicer)).toHaveText(new RegExp(names[1]!));
      expect(await place()).toEqual(before);
      expect(await inSight(dropdown(slicer))).toHaveLength(1);

      await page.keyboard.press('Escape');
      await expect(options).toHaveCount(0);
      await press(page, slicer.getByRole('button', { name: 'Hapus pilihan' }));
      await expect(dropdown(slicer)).toHaveText(/Semua/);
    });
  }
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await ready(page);
});

for (const [mode, label] of [
  ['edit', 'edit'],
  ['read', 'baca'],
] as const) {
  test(`slicer dropdown: semua pilihan terlihat dan dapat diklik di mode ${label}`, async ({ page }) => {
    await openSample(page);
    await page.getByTestId(`mode-${mode}`).click();
    await useEverySlicer(page);
  });
}

for (const [label, viewport] of [
  ['layar lebar', { width: 1210, height: 756 }],
  ['ponsel', { width: 390, height: 844 }],
] as const) {
  test(`slicer dropdown: semua pilihan terlihat dan dapat diklik di papan baca, ${label}`, async ({ page }) => {
    // Laporan contoh disimpan bersama datanya, lalu dibuka lagi sebagai laporan terbitan lewat publish.json.
    await openSample(page);
    await page.keyboard.press('Control+s');
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('save-confirm').click()]);
    const path = await download.path();
    await page.route('**/publish.json', (r) => r.fulfill({ json: { report: 'terbitan.nusabi.json', title: 'Laporan contoh', lang: 'id' } }));
    await page.route('**/terbitan.nusabi.json', (r) => r.fulfill({ path, contentType: 'application/json' }));
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Laporan contoh' })).toBeVisible();
    await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M', { timeout: 60_000 });
    await useEverySlicer(page);
  });
}

test('slicer dropdown dengan 40 nilai: kotak cari utuh dan nilai terakhir tercapai dengan roda mouse', async ({ page }) => {
  const codes = Array.from({ length: 40 }, (_, i) => `K-${String(i + 1).padStart(2, '0')}`);
  const csv = ['kode;nilai', ...codes.map((c, i) => `${c};${i + 1}`)].join('\n');
  await page.getByTestId('import-input').setInputFiles({ name: 'kode.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText('Tabel Kode diimpor: 40 baris, 2 kolom')).toBeVisible();

  await page.getByRole('navigation').getByRole('button', { name: 'Laporan' }).click();
  await page.getByTestId('add-slicer').click();
  const row = page.getByTestId('field-kode').locator('..');
  await row.hover();
  await row.getByRole('button', { name: /Tambahkan kode ke/ }).click();
  await page.getByRole('menuitem', { name: 'Field', exact: true }).click();
  await page.getByLabel('Gaya slicer').selectOption('dropdown');

  const slicer = page.getByTestId('visual-slicer');
  await press(page, dropdown(slicer));
  const search = slicer.getByRole('searchbox');
  await expect(search).toBeVisible();
  expect((await search.boundingBox())!.height).toBe(32);

  const options = slicer.getByRole('option');
  await expect(options).toHaveCount(40);
  const list = (await slicer.getByRole('listbox').boundingBox())!;
  await page.mouse.move(list.x + list.width / 2, list.y + 20);
  await page.mouse.wheel(0, 5_000);
  await expect.poll(() => inSight(options)).toContain('K-40');
  await press(page, options.last());
  await expect(dropdown(slicer)).toHaveText(/K-40/);
});
