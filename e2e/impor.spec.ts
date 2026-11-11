import { join } from 'node:path';
import { expect, test, type Page } from './csp';

/**
 * Impor Excel, JSON, dan Parquet di build produksi dengan CSP asli (T01). Ketiga berkas berisi data
 * yang sama (e2e/data/bangkit.py); setiap impor harus berhasil tanpa pelanggaran CSP (penjaga di csp.ts)
 * dan menampilkan nilai yang sama di grid data.
 */

const DATA = join(import.meta.dirname, 'data');

async function ready(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('engine-status')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
}

async function importFile(page: Page, file: string, table: string) {
  await page.getByTestId('import-input').setInputFiles(join(DATA, file));
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('tbody')).toContainText('Medan');
  await dialog.getByLabel('Nama tabel').fill(table);
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText(`Tabel ${table} diimpor: 4 baris, 7 kolom`)).toBeVisible();
  await expect(dialog).toHaveCount(0);
}

/** Teks sel baris pertama sampai keempat grid data (tanpa kolom nomor baris). */
async function gridRows(page: Page) {
  const grid = page.getByTestId('data-grid');
  await expect(grid.getByRole('row').nth(4).getByRole('gridcell').first()).not.toHaveText('');
  return grid.getByRole('row').evaluateAll((rows) =>
    rows.slice(1, 5).map((r) => Array.from(r.querySelectorAll('[role="gridcell"]'), (c) => c.textContent ?? '')),
  );
}

test.beforeEach(async ({ page }) => {
  await ready(page);
});

for (const [file, table] of [
  ['impor-kecil.xlsx', 'Excel'],
  ['impor-kecil.json', 'Json'],
  ['impor-kecil.parquet', 'Parquet'],
] as const) {
  test(`impor ${file} di bawah CSP produksi`, async ({ page }) => {
    await importFile(page, file, table);
    const rows = await gridRows(page);
    expect(rows.map((r) => r[0])).toEqual(['Medan', 'Palu', 'Ambon', 'Kupang']);
    expect(rows.map((r) => r[1])).toEqual(['3', '7', '(kosong)', '12']);
    expect(rows.map((r) => r[2])).toEqual(['12,5', '0,25', '100', '-4,75']);
    expect(rows.map((r) => r[3])).toEqual(['15 Jan 2024', '29 Feb 2024', '31 Des 2024', '(kosong)']);
  });
}
