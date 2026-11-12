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
    // T10: waktu Excel tidak lagi meleset satu milidetik (14.30, bukan 14.29).
    expect(rows.map((r) => r[4])).toEqual(['15 Jan 2024, 14.30', '29 Feb 2024, 08.15', '31 Des 2024, 23.45', '(kosong)']);
  });
}

test('angka "12.500" bermakna ganda: dialog impor meminta kepastian, bawaannya terdokumentasi, dan Ubah tipe melaporkan "2.300" (T02, T03)', async ({ page }) => {
  const csv = 'kode;harga;saldo;persen\nA1;12.500;1.250.000;12,5%\nA2;999.900;2.300;0,5%\nA3;7.250;(1.500);100,0%\n';
  await page.getByTestId('import-input').setInputFiles({ name: 'harga.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const dialog = page.getByRole('dialog');
  const box = dialog.getByTestId('number-ambiguity');
  await expect(box).toContainText('Kolom harga berisi angka seperti "12.500"');
  await expect(box.getByRole('radio', { name: /Titik pemisah ribuan/ })).toBeChecked();
  await expect(box).toContainText('Pilihan bawaan: pemisah ribuan');
  await expect(dialog.locator('tbody tr').first()).toContainText('12500');
  // Pilihan sebaliknya langsung terlihat di pratinjau.
  await box.getByRole('radio', { name: /Titik desimal/ }).check();
  await expect(dialog.locator('tbody tr').first()).toContainText('12,5');
  await box.getByRole('radio', { name: /Titik pemisah ribuan/ }).check();
  await expect(dialog.locator('tbody tr').first()).toContainText('12500');
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText('Kolom harga: titik dibaca sebagai pemisah ribuan ("12.500" = 12.500).')).toBeVisible();
  const grid = page.getByTestId('data-grid');
  await expect(grid.getByRole('row').nth(1)).toContainText('12500');

  // Ubah tipe: "saldo" punya kurung, jadi Otomatis tidak memilih format Indonesia diam-diam.
  await grid.locator('button[role="columnheader"][title^="saldo · "]').click();
  const typeDialog = page.getByRole('dialog');
  await typeDialog.locator('#type-select').selectOption({ label: 'Desimal' });
  const status = typeDialog.getByRole('status');
  await expect(status).toContainText('nilai seperti "2.300" dibaca dengan titik sebagai desimal');
  await expect(status).toContainText('Saran: Indonesia (1.234,5) dengan kurung sebagai negatif');
  await status.getByRole('button', { name: 'Pakai saran' }).click();
  await expect(status).toHaveText('Semua nilai dapat dikonversi.');
  await typeDialog.getByRole('button', { name: 'Ubah tipe' }).click();
  await expect(typeDialog).toHaveCount(0);
  await expect(grid.getByRole('row').nth(3)).toContainText('-1500');

  // Persen berformat Indonesia terbaca otomatis (12,5% = 0,125).
  await grid.locator('button[role="columnheader"][title^="persen · "]').click();
  await page.getByRole('dialog').locator('#type-select').selectOption({ label: 'Desimal' });
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Semua nilai dapat dikonversi.');
  await expect(page.getByRole('dialog')).toContainText('Otomatis memakai: Indonesia (1.234,5).');
  await page.getByRole('dialog').getByRole('button', { name: 'Ubah tipe' }).click();
  await expect(grid.getByRole('row').nth(1)).toContainText('0,125');
});

test('ID di atas 2^53: grid, slicer, filter, dan nomor resi 20 digit persis (T04, T05, T21)', async ({ page }) => {
  const csv = [
    'nik;no_resi;nilai',
    '9171172360065937;45878176075302564877;10',
    '9171172360065931;18570391634283007542;20',
    '9171172360065937;46995553104442055914;1',
  ].join('\n');
  await page.getByTestId('import-input').setInputFiles({ name: 'penduduk.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('import-bigint')).toContainText('Kolom no_resi berisi bilangan bulat yang terlalu panjang');
  await expect(dialog.locator('tbody tr').first()).toContainText('9171172360065937');
  await expect(dialog.locator('tbody tr').first()).toContainText('45878176075302564877');
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText('Tabel Penduduk diimpor: 3 baris, 3 kolom')).toBeVisible();
  const grid = page.getByTestId('data-grid');
  await expect(grid.getByRole('row').nth(1)).toContainText('917117236006593745878176075302564877');
  await expect(grid.getByRole('row').nth(2)).toContainText('917117236006593118570391634283007542');

  await page.getByRole('navigation').getByRole('button', { name: 'Laporan' }).click();
  const addTo = async (field: string, well: string) => {
    const row = page.getByTestId(`field-${field}`).locator('..');
    await row.hover();
    await row.getByRole('button', { name: new RegExp(`Tambahkan ${field} ke`) }).click();
    await page.getByRole('menuitem', { name: well, exact: true }).click();
  };
  await page.getByTestId('add-card').click();
  await addTo('nilai', 'Nilai');
  const card = page.getByTestId('visual-card');
  await expect(card).toContainText('31');
  await page.getByTestId('add-slicer').click();
  await addTo('nik', 'Field');
  const slicer = page.getByTestId('visual-slicer');
  await expect(slicer.getByRole('option', { name: '9171172360065931' })).toBeVisible();
  await expect(slicer.getByRole('option', { name: '9171172360065937' })).toBeVisible();
  await slicer.getByRole('option', { name: '9171172360065931' }).locator('input').check();
  await expect(card).toContainText('20');
  await slicer.getByRole('option', { name: '9171172360065931' }).locator('input').uncheck();
  await slicer.getByRole('option', { name: '9171172360065937' }).locator('input').check();
  await expect(card).toContainText('11');
});

test('profil kolom: nilai unik persis pada tabel kecil, min dan maks berformat lokal (T15)', async ({ page }) => {
  const lines = ['id;nilai'];
  for (let i = 1; i <= 300; i++) lines.push(`${i};${String(950 + i * 1.5).replace('.', ',')}`);
  await page.getByTestId('import-input').setInputFiles({ name: 'profil.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\n')) });
  await expect(page.getByRole('dialog').locator('tbody')).toContainText('951,5');
  await page.getByTestId('import-confirm').click();
  await expect(page.getByText('Tabel Profil diimpor: 300 baris, 2 kolom')).toBeVisible();
  await page.getByRole('button', { name: 'Profil kolom' }).click();
  const profil = page.getByRole('complementary', { name: 'Profil kolom' });
  await expect(profil.getByRole('columnheader', { name: 'Unik', exact: true })).toBeVisible();
  const sel = (row: number) => profil.locator('tbody tr').nth(row).locator('td');
  // Kolom: nama, min, maks, unik, rata-rata, kosong.
  await expect(sel(0)).toHaveText(['id', '1', '300', '300', '150,5', '0%']);
  await expect(sel(1)).toHaveText(['nilai', '951,5', '1.400', '300', '1.175,75', '0%']);
});
