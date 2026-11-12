import { expect, test, type Page } from './csp';

/**
 * Ketahanan antarmuka (T24, T30): tidak ada layar putih. Berkas yang tidak didukung lewat pemilih
 * berkas ditolak dengan notifikasi, visual dapat digeser dengan panah beruntun tanpa macet, dan galat
 * render tertangkap error boundary dengan pilihan pemulihan tanpa kehilangan pekerjaan.
 */

const errors: string[] = [];

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function openSample(page: Page) {
  await page.getByTestId('open-sample').click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  await expect(page.getByTestId('busy-overlay')).toHaveCount(0);
}

const toast = (page: Page, text: string | RegExp) => page.locator('[role="status"][aria-live="polite"] p', { hasText: text });

test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
});

test('pemilih berkas: format tidak didukung dan .xls lama ditolak dengan notifikasi, tanpa layar putih (T30)', async ({ page }) => {
  await openSample(page);
  for (const [name, mimeType, message] of [
    ['foto.png', 'image/png', 'Format file tidak didukung: foto.png'],
    ['laporan.pdf', 'application/pdf', 'Format file tidak didukung: laporan.pdf'],
    ['lama.xls', 'application/vnd.ms-excel', 'Format .xls lama tidak didukung. Simpan ulang file sebagai .xlsx.'],
  ] as const) {
    await page.getByTestId('import-input').setInputFiles({ name, mimeType, buffer: Buffer.from('bukan data') });
    await expect(toast(page, message)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  // Berkas yang didukung bersama yang tidak didukung: yang didukung tetap masuk antrean impor.
  await page.getByTestId('import-input').setInputFiles([
    { name: 'gambar.png', mimeType: 'image/png', buffer: Buffer.from('x') },
    { name: 'kecil.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') },
  ]);
  await expect(toast(page, 'Format file tidak didukung: gambar.png')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('kecil.csv');
  await page.getByRole('dialog').getByRole('button', { name: 'Batal' }).click();
  // Pekerjaan sebelumnya utuh.
  await page.getByRole('navigation').getByRole('button', { name: 'Laporan' }).click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  expect(errors).toEqual([]);
});

test('menggeser visual dengan panah beruntun tidak membuat aplikasi macet (T24)', async ({ page }) => {
  await openSample(page);
  const tabs = page.getByRole('tab');
  const n = await tabs.count();
  await page.getByRole('button', { name: 'Tambah halaman' }).click();
  await expect(tabs).toHaveCount(n + 1);
  await page.getByTestId('add-card').click();
  await page.getByTestId('add-slicer').click();
  const card = page.getByTestId('visual-card');
  await expect(card).toHaveCount(1);
  await expect(page.getByTestId('visual-slicer')).toHaveCount(1);
  const before = (await card.boundingBox())!;
  await card.focus();
  await page.keyboard.press('Enter');
  // Tekan beruntun tanpa jeda: props tata letak berubah lebih cepat daripada grid menyinkronkan diri.
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('panel-boundary')).toHaveCount(0);
  await expect(page.getByTestId('app-boundary')).toHaveCount(0);
  await expect(card).toHaveCount(1);
  await expect.poll(async () => (await card.boundingBox())!.x).toBeGreaterThan(before.x + 100);
  // Slicer yang tertimpa didorong ke bawah kartu (pemadatan vertikal), tidak saling tumpuk.
  const c = (await card.boundingBox())!;
  const s = (await page.getByTestId('visual-slicer').boundingBox())!;
  expect(s.y).toBeGreaterThanOrEqual(c.y + c.height);
  // Satu langkah undo memulihkan posisi awal (geser beruntun digabung).
  await page.keyboard.press('Control+z');
  await expect.poll(async () => Math.round((await card.boundingBox())!.x)).toBe(Math.round(before.x));
  expect(errors).toEqual([]);
});

test('galat render di tampilan Data tertangkap error boundary; coba lagi memulihkan tanpa kehilangan pekerjaan', async ({ page }) => {
  await openSample(page);
  await page.getByRole('navigation').getByRole('button', { name: 'Data' }).click();
  await expect(page.getByTestId('data-grid')).toBeVisible();
  // Galat disuntikkan dari luar aplikasi: format nomor baris grid melempar galat saat dirender.
  await page.evaluate(() => {
    const w = window as unknown as { __ujiGalat?: boolean };
    const asli = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (this: number, ...args: Parameters<typeof asli>) {
      if (w.__ujiGalat) throw new Error('galat uji render');
      return asli.apply(this, args);
    };
    w.__ujiGalat = true;
  });
  await page.getByTestId('data-grid').evaluate((el) => el.scrollTo({ top: 4000 }));
  const fallback = page.getByTestId('panel-boundary');
  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText('Model, data, dan laporan Anda masih utuh');
  // Header dan navigasi tetap berfungsi; simpan tetap tersedia dari fallback.
  await expect(page.locator('header')).toBeVisible();
  await expect(fallback.getByRole('button', { name: 'Simpan laporan…' })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __ujiGalat?: boolean }).__ujiGalat = false;
  });
  await fallback.getByTestId('boundary-retry').click();
  await expect(page.getByTestId('data-grid')).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: 'Laporan' }).click();
  await expect(page.getByTestId('visual-card').first()).toContainText('Rp 6,1 M');
  expect(errors).toEqual([]);
});
