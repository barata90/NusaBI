import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Browser, type Page } from '@playwright/test';

/** Server NusaBI dari sudut pandang orangnya: pembaca, penyusun, dan pengelola. */

async function signIn(page: Page, name: string, password = `coba-nusabi-${name}`): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Nama', { exact: true }).fill(name);
  await page.getByLabel('Kata sandi', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
}

const ask = (page: Page, sql: string, id = 'penjualan') =>
  page.evaluate(async ([q, r]) => (await (await fetch(`/api/reports/${r}/query`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: q }) })).json()) as { rows?: unknown[][]; error?: string }, [sql, id] as const);

const visitor = async (browser: Browser) => (await browser.newContext({ baseURL: 'http://localhost:8181' })).newPage();

test('kata sandi yang salah tidak membuka apa pun, dan yang benar membuka daftar laporan', async ({ page }) => {
  await signIn(page, 'direktur', 'salah-semua');
  await expect(page.getByRole('alert')).toHaveText('Nama atau kata sandinya tidak cocok.');
  await signIn(page, 'direktur');
  await expect(page.getByTestId('team-reports').getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Penjualan NusaMart' })).toBeVisible();
  // Pembaca biasa tidak melihat tombol penyusun.
  await expect(page.getByText('Buat laporan')).toHaveCount(0);
  await expect(page.getByText('Pembaruan', { exact: true })).toHaveCount(0);
});

test('laporan dihitung di server: browser tidak mengunduh mesin maupun datanya', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (r) => loaded.push(r.url()));
  await signIn(page, 'direktur');
  await page.getByRole('link', { name: 'Penjualan NusaMart' }).click();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp');
  await expect(page.getByTestId('reader-data')).toContainText('Data ');
  expect(loaded.filter((u) => /wasm|duckdb|\.csv/.test(u))).toEqual([]);
  // Penjelasan setiap klik bekerja sama seperti di laporan biasa.
  await page.getByTestId('invite').getByRole('button').click();
  await expect(page.locator('.reader-explain')).toBeVisible();
  expect(loaded.filter((u) => u.includes('/query')).length).toBeGreaterThan(5);
});

test('setiap peran hanya menerima barisnya sendiri', async ({ page, browser }) => {
  await signIn(page, 'direktur');
  await page.getByRole('link', { name: 'Penjualan NusaMart' }).click();
  await expect(page.locator('[data-visual-id="c_total"]')).toContainText('Rp');
  const all = await ask(page, 'SELECT count(*), sum(nilai_penjualan), count(DISTINCT id_toko) FROM tbl_penjualan');
  const wanted = await ask(page, `SELECT count(*), sum(nilai_penjualan), count(DISTINCT id_toko) FROM tbl_penjualan WHERE id_toko IN (SELECT id_toko FROM tbl_toko WHERE pulau = 'Jawa')`);
  const manager = await visitor(browser);
  await signIn(manager, 'manajer');
  await expect(manager.getByText('Hanya baris untuk Kepala wilayah Jawa')).toBeVisible();
  await manager.getByRole('link', { name: 'Penjualan NusaMart' }).click();
  await expect(manager.getByTestId('reader-data')).toContainText('Hanya baris untuk Kepala wilayah Jawa');
  await expect(manager.locator('[data-visual-id="c_total"]')).toContainText('Rp');
  expect((await ask(manager, 'SELECT DISTINCT pulau FROM tbl_toko')).rows).toEqual([['Jawa']]);
  const own = await ask(manager, 'SELECT count(*), sum(nilai_penjualan), count(DISTINCT id_toko) FROM tbl_penjualan');
  expect(own.rows).toEqual(wanted.rows);
  expect(own.rows).not.toEqual(all.rows);
  // Aturan data tetap menunjukkan hasil pemeriksaan seluruh baris.
  await manager.getByTestId('about-data').click();
  await expect(manager.getByTestId('about-summary')).toContainText('4 dari 5 aturan');
});

test('penyusun mengimpor dari database, menerbitkan, dan membagikan menurut peran', async ({ page, browser }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Buat laporan' }).click();
  await page.getByTestId('empty-database').click();
  await page.getByTestId('db-tables').getByRole('button', { name: /^toko/ }).click();
  await expect(page.getByTestId('db-preview')).toContainText('NusaMart Kemang');
  await page.getByTestId('db-import').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'File', exact: true }).or(page.getByRole('button', { name: 'Berkas', exact: true })).first().click();
  await page.getByRole('menuitem', { name: 'Impor dari database' }).click();
  await page.getByRole('button', { name: 'Tulis SELECT' }).click();
  await page.getByTestId('db-sql').fill('DROP TABLE toko');
  await page.getByTestId('db-run').click();
  await expect(page.getByRole('alert')).toContainText('Only one SELECT');
  await page.getByTestId('db-sql').fill('SELECT id_toko, count(*) AS transaksi, sum(nilai_penjualan) AS nilai FROM penjualan GROUP BY 1');
  await page.getByTestId('db-run').click();
  await expect(page.getByTestId('db-preview')).toContainText('T01');
  await page.getByLabel('Nama tabel di laporan').fill('Toko ringkas');
  await page.getByTestId('db-import').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'File', exact: true }).or(page.getByRole('button', { name: 'Berkas', exact: true })).first().click();
  await page.getByRole('menuitem', { name: 'Terbitkan ke server' }).click();
  await page.getByLabel('Judul laporan').fill('Ringkasan toko');
  await page.getByLabel('Dewi, direktur').selectOption('*');
  await page.getByTestId('publish-go').click();
  await expect(page.getByText('Data "Ringkasan toko" sudah baru.')).toBeVisible({ timeout: 30_000 });

  const reader = await visitor(browser);
  await signIn(reader, 'direktur');
  await expect(reader.getByRole('link', { name: 'Ringkasan toko' })).toBeVisible();
  const other = await visitor(browser);
  await signIn(other, 'manajer');
  await expect(other.getByRole('link', { name: 'Penjualan NusaMart' })).toBeVisible();
  await expect(other.getByText('Ringkasan toko')).toHaveCount(0);
  expect((await ask(other, 'SELECT 1', 'ringkasan-toko')).error).toBe('notFound');

  // Dibuka lagi di penyunting: tabelnya dibaca ulang dari database, bukan dari berkas.
  await page.goto('/?report=ringkasan-toko&edit');
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByTestId('reread')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('14 baris').first()).toBeVisible();
});

test('riwayat pembaruan menyebut aturan yang dilanggar, dan datanya dapat diperbarui dengan satu tombol', async ({ page }) => {
  await signIn(page, 'admin');
  const row = page.getByTestId('team-reports').getByRole('listitem').filter({ hasText: 'Penjualan NusaMart' });
  await row.getByRole('button', { name: 'Pembaruan' }).click();
  await expect(page.getByTestId('team-runs')).toContainText('Penjualan[id_produk]');
  const before = await page.getByTestId('team-runs').getByText('Data baru dipakai').count();
  await page.getByTestId('update-now').click();
  await expect(page.getByText('Data "Penjualan NusaMart" sudah baru.')).toBeVisible();
  await expect(page.getByTestId('team-runs').getByText('Data baru dipakai')).toHaveCount(before + 1);
});

/** Mengubah database sumbernya, seperti yang dilakukan sistem kasir sebuah toko. */
const inDatabase = (sql: string) => {
  const db = new DatabaseSync(join(tmpdir(), 'nusabi-e2e-8181', 'data', 'penjualan.sqlite'));
  db.exec(sql);
  db.close();
};

const NEW_SALE = `INSERT INTO penjualan SELECT 'TRX-900001', tanggal, id_produk, id_toko, jumlah, harga_satuan, diskon, 900000000, metode_bayar FROM penjualan ORDER BY tanggal DESC LIMIT 1`;

test('halaman yang terbuka berganti sendiri begitu orang lain memperbarui datanya', async ({ page, browser }) => {
  const reader = await visitor(browser);
  await signIn(reader, 'direktur');
  await reader.getByRole('link', { name: 'Penjualan NusaMart' }).click();
  const total = reader.locator('[data-visual-id="c_total"]');
  await expect(total).toContainText('Rp');
  const before = await total.innerText();
  inDatabase(NEW_SALE);
  await signIn(page, 'admin');
  await page.getByTestId('team-reports').getByRole('listitem').filter({ hasText: 'Penjualan NusaMart' }).getByRole('button', { name: 'Pembaruan' }).click();
  await page.getByTestId('update-now').click();
  await expect(page.getByText('Data "Penjualan NusaMart" sudah baru.')).toBeVisible();
  // Tidak ada yang disentuh di layar pembaca.
  await expect.poll(() => total.innerText(), { timeout: 25_000 }).not.toBe(before);
  await expect(total).toContainText('Rp');
  inDatabase(`DELETE FROM penjualan WHERE id_transaksi = 'TRX-900001'`);
});

test('laporan mengikuti database selama dibaca, dan hanya membaca hari-hari terakhir', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Buat laporan' }).click();
  await page.getByTestId('empty-database').click();
  await page.getByTestId('db-tables').getByRole('button', { name: /^penjualan/ }).click();
  await expect(page.getByTestId('db-preview')).toContainText('TRX-000001');
  await page.getByTestId('db-import').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'File', exact: true }).or(page.getByRole('button', { name: 'Berkas', exact: true })).first().click();
  await page.getByRole('menuitem', { name: 'Terbitkan ke server' }).click();
  await page.getByLabel('Judul laporan').fill('Kasir');
  await page.getByTestId('publish-live').check();
  await page.getByRole('combobox', { name: 'Ikuti sumbernya' }).selectOption('1');
  await page.getByTestId('publish-big').click();
  await page.getByTestId('publish-recent').getByRole('combobox').selectOption({ label: 'Hari terakhir menurut tanggal' });
  await page.getByTestId('publish-recent').getByRole('spinbutton').fill('14');
  await page.getByLabel('Dewi, direktur').selectOption('*');
  await page.getByTestId('publish-go').click();
  await expect(page.getByText('Data "Kasir" sudah baru.')).toBeVisible({ timeout: 30_000 });

  const reader = await visitor(browser);
  await signIn(reader, 'direktur');
  await reader.getByRole('link', { name: 'Kasir' }).click();
  const head = reader.getByTestId('reader-data');
  await expect(head).toContainText('Dibaca lagi setiap menit');
  const count = () => reader.evaluate(async () => ((await (await fetch('/api/reports/kasir')).json()) as { file: { model: { tables: Array<{ rowCount: number }> } } }).file.model.tables[0]!.rowCount);
  const before = await count();
  expect(before).toBeGreaterThan(1000);
  const shown = await head.innerText();
  // Satu transaksi baru masuk ke database. Tidak ada yang menekan tombol, di layar mana pun.
  inDatabase(NEW_SALE);
  await expect.poll(() => head.innerText(), { timeout: 100_000 }).not.toBe(shown);
  expect(await count()).toBe(before + 1);

  await page.goto('/');
  await page.getByTestId('team-reports').getByRole('listitem').filter({ hasText: 'Kasir' }).getByRole('button', { name: 'Pembaruan' }).click();
  const newest = page.getByTestId('team-runs').getByRole('row').nth(1);
  await expect(newest).toContainText('otomatis');
  await expect(newest).toContainText(/\d+ dibaca/);
  await page.getByTestId('update-all').click();
  await expect(page.getByText('Data "Kasir" sudah baru.')).toBeVisible();
  await expect(newest).toContainText('admin');
  await expect(newest).not.toContainText('dibaca');
  inDatabase(`DELETE FROM penjualan WHERE id_transaksi = 'TRX-900001'`);
});

test('komentar di samping grafik sampai ke orang yang boleh melihatnya, tanpa memuat ulang halaman', async ({ page, browser }) => {
  await signIn(page, 'direktur');
  await page.getByRole('link', { name: 'Penjualan NusaMart' }).click();
  await expect(page.locator('[data-visual-id="bar_kat"]')).toHaveAttribute('data-status', 'ready');
  const manager = await visitor(browser);
  await signIn(manager, 'manajer');
  await manager.getByRole('link', { name: 'Penjualan NusaMart' }).click();
  await expect(manager.locator('[data-visual-id="c_total"]')).toContainText('Rp');

  await page.getByTestId('comments-open').click();
  const panel = page.getByTestId('comments');
  const title = (await page.locator('[data-visual-id="bar_kat"]').getAttribute('aria-label'))!;
  await panel.getByLabel('Tentang').selectOption({ label: title });
  await panel.getByLabel('Komentar Anda').fill('Stok kategori ini perlu dibahas di rapat Senin.');
  await panel.getByRole('button', { name: 'Simpan komentar' }).click();
  await expect(panel.getByRole('listitem')).toHaveCount(1);
  await expect(panel.getByRole('listitem')).toContainText('Dewi, direktur');
  await expect(page.locator('[data-visual-id="bar_kat"]').getByRole('button', { name: '1 komentar' })).toBeVisible();
  await panel.getByLabel('Tentang').selectOption({ label: 'Seluruh halaman' });
  await panel.getByLabel('Komentar Anda').fill('Angka Desember baru lengkap minggu depan.');
  await panel.getByLabel('Perlihatkan kepada semua pembaca laporan ini').check();
  await panel.getByRole('button', { name: 'Simpan komentar' }).click();
  await expect(page.getByTestId('comments-open')).toHaveText('Komentar (2)');

  // Manajer wilayah hanya mendapat yang diperlihatkan kepada semua orang, di halaman yang sudah terbuka.
  await expect(manager.getByTestId('comments-open')).toHaveText('Komentar (1)', { timeout: 25_000 });
  await manager.getByTestId('comments-open').click();
  await expect(manager.getByTestId('comments').getByRole('listitem')).toContainText('Angka Desember baru lengkap minggu depan.');
  await expect(manager.getByTestId('comments').getByRole('button', { name: /^Hapus/ })).toHaveCount(0);
  await manager.getByLabel('Komentar Anda').fill('Baik, saya tunggu.');
  await manager.getByRole('button', { name: 'Simpan komentar' }).click();
  await expect(page.getByTestId('comments-open')).toHaveText('Komentar (3)', { timeout: 25_000 });

  await panel.getByRole('listitem').filter({ hasText: 'rapat Senin' }).getByRole('button', { name: /^Hapus/ }).click();
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(panel.getByRole('listitem')).toHaveCount(2);
  await expect(page.locator('[data-visual-id="bar_kat"]').getByRole('button', { name: /komentar/ })).toHaveCount(0);
});

test('pembaca meminta laporannya lewat email, dengan batas angka dan slide', async ({ page }) => {
  await signIn(page, 'direktur');
  const row = page.getByTestId('team-reports').getByRole('listitem').filter({ hasText: 'Penjualan NusaMart' });
  await row.getByRole('button', { name: 'Email' }).click();
  await expect(page.getByTestId('mail-form')).toContainText('dewi@contoh.id');
  await page.getByLabel('Hanya bila sebuah angka melewati batas').check();
  // Tanpa batas, permintaannya belum lengkap.
  await expect(page.getByTestId('mail-save')).toBeDisabled();
  await page.getByLabel('Batas', { exact: true }).fill('5000000000');
  await page.getByLabel('Lampiran').selectOption('pptx');
  await page.getByTestId('mail-now').click();
  await expect(page.getByText('Contoh email sudah dikirim ke dewi@contoh.id.')).toBeVisible();
  await page.getByTestId('mail-save').click();
  await expect(row).toContainText('Dikirim ke email Anda');
  await row.getByRole('button', { name: 'Email' }).click();
  await expect(page.getByLabel('Batas', { exact: true })).toHaveValue('5000000000');
  await page.getByRole('button', { name: 'Hentikan' }).click();
  await expect(row).not.toContainText('Dikirim ke email Anda');
});

test('orang baru mendapat kata sandi sekali pakai dan memilih kata sandinya sendiri', async ({ page, browser }) => {
  await signIn(page, 'admin');
  await page.getByRole('link', { name: 'Orang' }).click();
  await page.getByTestId('add-person').click();
  await page.getByLabel('Nama untuk masuk').fill('sari');
  await page.getByLabel('Nama lengkap').fill('Sari Dewi');
  await page.getByRole('dialog').getByLabel('Penjualan NusaMart').selectOption('peran_jawa');
  await page.getByTestId('save-person').click();
  const once = await page.getByTestId('once').locator('code').innerText();
  await expect(page.getByTestId('team-people')).toContainText('Penjualan NusaMart (Kepala wilayah Jawa)');

  const sari = await visitor(browser);
  await signIn(sari, 'sari', once);
  await expect(sari.getByRole('heading', { name: 'Pilih kata sandi Anda sendiri' })).toBeVisible();
  await sari.getByLabel('Kata sandi sekarang').fill(once);
  await sari.getByLabel('Kata sandi baru').fill('teh-manis-di-teras');
  await sari.getByRole('button', { name: 'Simpan dan lanjutkan' }).click();
  await expect(sari.getByRole('link', { name: 'Penjualan NusaMart' })).toBeVisible();

  await page.getByRole('button', { name: 'Sunting Sari Dewi' }).click();
  await page.getByRole('button', { name: 'Hapus', exact: true }).click();
  await page.getByRole('dialog').last().getByRole('button').last().click();
  await expect(page.getByTestId('team-people')).not.toContainText('Sari Dewi');
  await sari.reload();
  await expect(sari.getByRole('button', { name: 'Masuk', exact: true })).toBeVisible();
});

test('layarnya muat di ponsel dan dapat dipakai dalam bahasa Inggris', async ({ browser }) => {
  const page = await (await browser.newContext({ baseURL: 'http://localhost:8181', viewport: { width: 390, height: 844 } })).newPage();
  await page.goto('/');
  await page.getByRole('combobox').selectOption('en');
  await page.getByLabel('Name', { exact: true }).fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('coba-nusabi-admin');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  for (const path of ['/', '/?people', '/?report=penjualan']) {
    await page.goto(path);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
  }
});
