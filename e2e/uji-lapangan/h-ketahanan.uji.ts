import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { BESAR, bukti, catat, dataFile, nav, pantau, siap, tidakSibuk, toasts, tutupToasts, type Pantauan } from './bantu';
import { MODEL_TERSIMPAN, bukaLaporan, modelSiap } from './model';

/**
 * Area H: ketahanan. Aplikasi tidak boleh berakhir dengan layar putih; setiap galat harus berpesan jelas.
 */

let p: Pantauan;
test.beforeEach(async ({ page }) => {
  p = pantau(page);
  await siap(page);
});

interface Berkas {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF_KECIL = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Menjatuhkan berkas ke jendela (seret-lepas) dengan DataTransfer buatan. */
async function jatuhkan(page: Page, daftar: Berkas[]): Promise<void> {
  const data = daftar.map((f) => ({ name: f.name, type: f.mimeType, b64: f.buffer.toString('base64') }));
  await page.evaluate((files) => {
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
    for (const jenis of ['dragenter', 'dragover', 'drop']) window.dispatchEvent(new DragEvent(jenis, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, data);
}

/** Keadaan layar: apakah kerangka aplikasi masih ada, dialog apa yang terbuka, dan notifikasi. */
async function keadaan(page: Page): Promise<{ hidup: boolean; dialog: string | null; pesan: string[] }> {
  await page.waitForTimeout(700);
  const hidup = (await page.locator('header').count()) > 0 && (await page.getByRole('navigation').count()) > 0;
  const d = page.getByRole('dialog');
  // Dari dialog diambil judul, pesan galat (role=alert), dan kaki dialog; daftar opsi tidak diperlukan.
  let dialog: string | null = null;
  if (await d.count()) {
    const judul = await d.first().getByRole('heading').first().innerText();
    await d.first().locator('table, [role="alert"]').first().waitFor({ timeout: 15_000 }).catch(() => undefined);
    const galat = (await d.first().locator('[role="alert"]').allTextContents()).join(' ');
    const kaki = (await d.first().locator('span.mr-auto').allTextContents()).join(' ');
    const kolom = await d.first().locator('thead th').count();
    dialog = `${judul} | galat: ${galat.replace(/\s+/g, ' ').slice(0, 300) || '-'} | pratinjau: ${kolom} kolom | ${kaki}`;
  }
  return { hidup, dialog, pesan: hidup ? await toasts(page) : [] };
}

async function tutupDialog(page: Page): Promise<void> {
  const d = page.getByRole('dialog');
  for (let i = 0; i < 12 && (await d.count()); i++) await d.first().getByRole('button', { name: 'Batal' }).click().catch(() => undefined);
}

const BUKAN_DATA: Array<[string, Berkas, RegExp]> = [
  ['gambar .png', { name: 'foto.png', mimeType: 'image/png', buffer: PNG_1X1 }, /tidak didukung/i],
  ['dokumen .pdf', { name: 'laporan.pdf', mimeType: 'application/pdf', buffer: PDF_KECIL }, /tidak didukung/i],
  ['Excel lama .xls', { name: 'lama.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('bukan xls sungguhan') }, /\.xls lama tidak didukung/i],
  ['CSV kosong (0 byte)', { name: 'kosong.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) }, /kosong/i],
  ['CSV hanya header', { name: 'header.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b,c\n') }, /pratinjau: 3 kolom/],
  ['JSON rusak', { name: 'rusak.json', mimeType: 'application/json', buffer: Buffer.from('{"a": [1, 2,') }, /tidak dapat dibaca|JSON/i],
  ['gambar berekstensi .csv', { name: 'sebenarnya-gambar.csv', mimeType: 'text/csv', buffer: PNG_1X1 }, /tidak dapat dibaca|bukan|encoding|teks/i],
  ['gambar berekstensi .xlsx', { name: 'sebenarnya-gambar.xlsx', mimeType: 'application/octet-stream', buffer: PNG_1X1 }, /tidak dapat dibaca|bukan/i],
  ['teks berekstensi .parquet', { name: 'palsu.parquet', mimeType: 'application/octet-stream', buffer: Buffer.from('ini bukan parquet') }, /tidak dapat dibaca|bukan/i],
];

for (const jalur of ['seret-lepas', 'pemilih berkas'] as const) {
  test(`berkas bukan data lewat ${jalur}: tidak layar putih, pesan jelas`, async ({ page }) => {
    const hasil: Record<string, unknown> = {};
    for (const [label, berkas, pola] of BUKAN_DATA) {
      await tutupToasts(page);
      p.galatHalaman.length = 0;
      if (jalur === 'seret-lepas') await jatuhkan(page, [berkas]);
      else await page.getByTestId('import-input').setInputFiles(berkas);
      const k = await keadaan(page);
      hasil[label] = { ...k, galatHalaman: [...p.galatHalaman] };
      const id = jalur === 'pemilih berkas' ? '[T30] ' : '';
      expect.soft(k.hidup, `${id}${label}: aplikasi masih tampil (galat: ${p.galatHalaman.join(' | ')})`).toBe(true);
      if (!k.hidup) {
        if (jalur === 'pemilih berkas' && label === 'gambar .png') await bukti(page, 'T30');
        await siap(page);
        continue;
      }
      const teks = `${k.dialog ?? ''} ${k.pesan.join(' ')}`;
      expect.soft(teks, `${label}: pesan yang tampil "${teks.slice(0, 200)}"`).toMatch(pola);
      expect.soft(teks, `[T31] ${label}: pesan tanpa galat mentah`).not.toMatch(/LINE \d+:|read_csv|Unexpected (token|end)|at JSON|is not valid JSON|undefined|central directory|Doesn't look like|footer != PAR1|Invalid Input Error/i);
      await tutupDialog(page);
    }
    catat('H', `bukan-data-${jalur}`, hasil);
  });
}

test('laporan .nusabi.json bermasalah: versi lebih baru, terpotong, bukan laporan, data tertanam rusak', async ({ page }) => {
  test.skip(!existsSync(MODEL_TERSIMPAN), 'model-dasar belum dibuat (jalankan c-measure lebih dulu)');
  const asli = readFileSync(MODEL_TERSIMPAN, 'utf8');
  const obj = JSON.parse(asli) as { version: number; data: Record<string, { payload: string }>; model: unknown };
  const kunci = Object.keys(obj.data)[0]!;
  const KASUS: Array<[string, string, RegExp]> = [
    ['versi lebih baru (99)', JSON.stringify({ ...obj, version: 99 }), /format versi 99 yang lebih baru/],
    ['terpotong di tengah', asli.slice(0, Math.floor(asli.length / 2)), /bukan laporan NusaBI yang valid/],
    ['JSON lain', JSON.stringify({ halo: 'dunia' }), /bukan laporan NusaBI yang valid/],
    ['berkas kosong', '', /bukan laporan NusaBI yang valid/],
    ['tanpa bagian model', JSON.stringify({ ...obj, model: undefined }), /bukan laporan NusaBI yang valid/],
    ['data tertanam rusak', JSON.stringify({ ...obj, data: { ...obj.data, [kunci]: { ...obj.data[kunci]!, payload: obj.data[kunci]!.payload.slice(0, 2000) } } }), /bukan laporan NusaBI yang valid|data .*rusak|tidak dapat/i],
  ];
  const hasil: Record<string, unknown> = {};
  for (const [label, isi, pola] of KASUS) {
    p.galatHalaman.length = 0;
    const pesan = await bukaLaporan(page, { name: 'uji.nusabi.json', mimeType: 'application/json', buffer: Buffer.from(isi) }).catch((e: unknown) => [`(tanpa notifikasi) ${String(e).slice(0, 80)}`]);
    const k = await keadaan(page);
    hasil[label] = { pesan, hidup: k.hidup, dialog: k.dialog, galatHalaman: [...p.galatHalaman] };
    expect.soft(k.hidup, `${label}: aplikasi masih tampil`).toBe(true);
    expect.soft(pesan.join(' '), `${label}: pesan`).toMatch(pola);
    expect.soft(pesan.join(' '), `[T31] ${label}: pesan tanpa galat mentah`).not.toMatch(/Unexpected (token|end)|at JSON|in JSON|is not valid JSON|position \d+|incorrect header check|undefined|Failed to fetch|expected (object|")/i);
    if (!k.hidup) await siap(page);
    await tutupDialog(page);
  }
  catat('H', 'laporan-bermasalah', hasil);
  // Setelah semua kegagalan, laporan yang benar tetap dapat dibuka.
  const ok = await bukaLaporan(page, MODEL_TERSIMPAN);
  expect.soft(ok.join(' ')).toContain('dimuat');
});

test('seret banyak berkas sekaligus: antrean impor, berkas yang tidak didukung dilaporkan', async ({ page }) => {
  const csv = (f: string): Berkas => ({ name: f, mimeType: 'text/csv', buffer: readFileSync(dataFile(f)) });
  await jatuhkan(page, [csv('m_transaksi.csv'), csv('m_produk.csv'), { name: 'foto.png', mimeType: 'image/png', buffer: PNG_1X1 }, csv('m_kategori.csv'), csv('m_cabang.csv'), csv('a2_penjualan_koma.csv')]);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const awal = await keadaan(page);
  expect.soft(awal.pesan.join(' ')).toContain('Format file tidak didukung: foto.png');
  expect.soft(awal.dialog ?? '').toContain('4 file lagi dalam antrean');
  const urutan: string[] = [];
  for (let i = 0; i < 5; i++) {
    await expect(dialog.locator('table').first()).toBeVisible({ timeout: 30_000 });
    urutan.push((await dialog.getByRole('heading').innerText()).trim());
    if (i === 1) {
      // Batalkan berkas kedua: antrean berlanjut ke berkas berikutnya.
      await dialog.getByRole('button', { name: 'Batal' }).click();
    } else {
      await page.getByTestId('import-confirm').click();
      await tidakSibuk(page);
    }
    await page.waitForTimeout(300);
  }
  await expect(dialog).toHaveCount(0);
  const tabel = await page.getByRole('complementary', { name: 'Tabel' }).locator('li').allTextContents();
  catat('H', 'banyak-berkas', { urutan, tabel, pesanAwal: awal.pesan });
  expect.soft(tabel.length, 'empat tabel terimpor, satu dibatalkan').toBe(4);
  expect.soft(p.galatHalaman).toEqual([]);
});

test('[T32] membatalkan impor yang sedang berjalan', async ({ page }) => {
  const besar = join(BESAR, 'penjualan_3jt.csv');
  test.skip(!existsSync(besar), 'berkas 3 juta baris tidak ada');
  test.setTimeout(300_000);
  await page.getByTestId('import-input').setInputFiles(besar);
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('table').first()).toBeVisible({ timeout: 120_000 });
  await page.getByTestId('import-confirm').click();
  const overlay = page.getByTestId('busy-overlay');
  await expect(overlay).toBeVisible();
  const teks = (await overlay.innerText()).trim();
  const tombol = await overlay.getByRole('button').allTextContents();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const masihSibuk = await overlay.count();
  catat('H', 'T32', { teksOverlay: teks, tombolDiOverlay: tombol, masihSibukSetelahEscape: masihSibuk });
  expect.soft(tombol.length > 0 || masihSibuk === 0, `impor berjalan dapat dibatalkan (overlay: "${teks}", tombol: ${tombol.join(', ') || 'tidak ada'})`).toBe(true);
  await tidakSibuk(page, 240_000);
  expect.soft(p.galatHalaman).toEqual([]);
});

test('muat ulang halaman saat ada pekerjaan belum disimpan: peringatan muncul', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.type());
    void d.dismiss();
  });
  // Tanpa perubahan: muat ulang tanpa peringatan.
  await page.reload();
  await siap(page);
  expect.soft(dialogs, 'tanpa perubahan tidak ada peringatan').toEqual([]);
  await page.getByTestId('import-input').setInputFiles(dataFile('m_cabang.csv'));
  await page.getByTestId('import-confirm').click();
  await tidakSibuk(page);
  // Muat ulang dipicu dari halaman; peringatan ditolak sehingga navigasi dibatalkan.
  await page.evaluate(() => setTimeout(() => location.reload(), 0));
  await expect(async () => expect(dialogs.length).toBeGreaterThan(0)).toPass({ timeout: 10_000 }).catch(() => undefined);
  await page.waitForTimeout(800);
  const tetap = await page.getByRole('complementary', { name: 'Tabel' }).locator('li').count();
  catat('H', 'muat-ulang', { dialogs, tabelMasihAda: tetap });
  expect.soft(dialogs, 'peringatan beforeunload saat ada perubahan').toEqual(['beforeunload']);
  expect.soft(tetap, 'setelah peringatan ditolak, pekerjaan masih ada').toBe(1);
});

test('tab ganda: dua tab bekerja terpisah tanpa saling mengganggu', async ({ page, context }) => {
  test.setTimeout(240_000);
  await modelSiap(page);
  const kedua = await context.newPage();
  const p2 = pantau(kedua);
  await siap(kedua);
  await kedua.getByTestId('import-input').setInputFiles(dataFile('a2_penjualan_koma.csv'));
  await kedua.getByTestId('import-confirm').click();
  await tidakSibuk(kedua);
  const tabel2 = await kedua.getByRole('complementary', { name: 'Tabel' }).locator('li').allTextContents();
  await nav(page, 'Data').click();
  const tabel1 = await page.getByRole('complementary', { name: 'Tabel' }).locator('li').allTextContents();
  // Ganti bahasa di tab kedua: apakah tab pertama ikut berubah tanpa dimuat ulang?
  await kedua.locator('#lang-select').selectOption('en');
  await page.waitForTimeout(500);
  const bahasaTab1 = await page.locator('#lang-select').inputValue();
  await kedua.locator('#lang-select').selectOption('id');
  catat('H', 'tab-ganda', { tabel1: tabel1.length, tabel2: tabel2.length, bahasaTab1, galat2: p2.galatHalaman });
  expect.soft(tabel1.length, 'tab pertama tetap berisi lima tabel model').toBe(5);
  expect.soft(tabel2.length, 'tab kedua hanya berisi tabelnya sendiri').toBe(1);
  expect.soft([...p.galatHalaman, ...p2.galatHalaman]).toEqual([]);
  await kedua.close();
});
