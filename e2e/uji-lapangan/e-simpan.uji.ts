import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { HASIL, bacaTabel, bukti, catat, cocokAngka, dataFile, nav, nilaiKartu, pantau, pilihSlicer, pilihTabel, siap, simpanLaporan, tambahField, tambahVisual, tidakSibuk, toasts, tutupToasts, uraiLaporan, visualSiap, type Pantauan } from './bantu';
import { ORACLE, bukaLaporan, modelSiap, type Sel } from './model';

/**
 * Area E: simpan dan buka ulang (dengan dan tanpa data tertanam), pencocokan ulang berkas sumber,
 * Ganti file sumber, serta ekspor PNG dan PDF.
 */

let p: Pantauan;
test.beforeEach(async ({ page }) => {
  p = pantau(page);
  await siap(page);
});
test.afterEach(() => {
  expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
  expect.soft(p.permintaanLuar, 'permintaan ke host luar').toEqual([]);
});

const K = ORACLE.konteks;
const UKUR = ['Total Nilai', 'Jumlah Transaksi', 'Nilai Diskon Besar', 'Nilai per Unit'];
const berkas = (sumber: string, nama = sumber) => ({ name: nama, mimeType: 'text/csv', buffer: readFileSync(dataFile(sumber)) });
const SUMBER = ['m_transaksi.csv', 'm_produk.csv', 'm_kategori.csv', 'm_cabang.csv'];

interface Halaman {
  kartu: Locator;
  slicer: Locator;
  tabel: Locator;
}
const halaman = (page: Page): Halaman => ({ kartu: page.getByTestId('visual-card').first(), slicer: page.getByTestId('visual-slicer').first(), tabel: page.getByTestId('visual-table').first() });

async function bangun(page: Page): Promise<Halaman> {
  await modelSiap(page);
  await nav(page, 'Laporan').click();
  await tambahVisual(page, 'card');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  await tambahVisual(page, 'slicer');
  await tambahField(page, 'Cabang', 'pulau', 'Field');
  await tambahVisual(page, 'table');
  await tambahField(page, 'Kategori', 'kategori', 'Kolom');
  for (const m of UKUR) await tambahField(page, null, m, 'Nilai');
  const h = halaman(page);
  for (const v of Object.values(h)) await visualSiap(v);
  return h;
}

async function selisih(h: Halaman, oracle: Record<string, Sel>, total: number | null): Promise<string[]> {
  const out: string[] = [];
  const kartu = await nilaiKartu(h.kartu);
  if (!cocokAngka(kartu, total)) out.push(`kartu: tampil "${kartu}", oracle ${total}`);
  const isi = await bacaTabel(h.tabel);
  const app = new Map(isi.baris.map((r) => [r[0]!, r.slice(1)]));
  if (isi.total) app.set('Total', isi.total.slice(1));
  for (const [kunci, o] of Object.entries(oracle)) {
    if (o['Total Nilai'] === null) continue;
    isi.kepala.slice(1).forEach((m, i) => {
      if (!(m in o)) return;
      const tampil = app.get(kunci)?.[i] ?? '';
      if (!cocokAngka(tampil, o[m] as number | null)) out.push(`${kunci} · ${m}: tampil "${tampil}", oracle ${o[m]}`);
    });
  }
  return out;
}

async function laporanBaru(page: Page): Promise<void> {
  await page.locator('header').getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Laporan baru' }).click();
  const ya = page.getByRole('button', { name: 'Ya, lanjutkan' });
  if (await ya.isVisible().catch(() => false)) await ya.click();
  await expect(page.getByTestId('visual-card')).toHaveCount(0);
}

/** Membuka laporan tanpa data lalu mengisi dialog "Hubungkan ulang data". */
async function bukaTanpaData(page: Page, laporan: Buffer, isi: (dialog: Locator) => Promise<void>): Promise<{ status: string[]; pesan: string[] }> {
  await tutupToasts(page);
  await page.getByTestId('open-report-input').setInputFiles({ name: 'tanpa-data.nusabi.json', mimeType: 'application/json', buffer: laporan });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Hubungkan ulang data', { timeout: 60_000 });
  await isi(dialog);
  const status = await dialog.locator('li').evaluateAll((lis) => lis.map((li) => li.textContent!.replace(/\s+/g, ' ').trim()));
  await page.getByTestId('relink-load').click();
  await expect(dialog).toHaveCount(0, { timeout: 120_000 });
  await tidakSibuk(page);
  return { status, pesan: await toasts(page) };
}

test('simpan dengan dan tanpa data tertanam, buka ulang, cocokkan dengan berkas sumber', async ({ page }) => {
  test.setTimeout(300_000);
  const h = await bangun(page);
  await pilihSlicer(h.slicer, 'Jawa');
  expect.soft(await selisih(h, K.pulau_jawa!.kategori, K.pulau_jawa!.tanggal.Total!['Total Nilai'] as number), 'sebelum disimpan (slicer Jawa)').toEqual([]);
  const denganData = await simpanLaporan(page, { nama: 'uji dengan data', sertakanData: true });
  const tanpaData = await simpanLaporan(page, { nama: 'uji tanpa data', sertakanData: false });
  const csvByte = SUMBER.reduce((n, f) => n + readFileSync(dataFile(f)).length, 0);
  const urai = uraiLaporan(denganData.buffer);
  catat('E', 'ukuran', {
    denganDataByte: denganData.buffer.length,
    tanpaDataByte: tanpaData.buffer.length,
    csvSumberByte: csvByte,
    rasio: Math.round((denganData.buffer.length / csvByte) * 100) / 100,
    nama: [denganData.namaBerkas, tanpaData.namaBerkas],
    tabelTertanam: Object.values(urai.tabel).map((t) => `${t.nama}:${t.baris}`),
  });
  expect.soft(denganData.namaBerkas).toBe('uji dengan data.nusabi.json');
  expect.soft(Object.keys(urai.tabel).sort(), 'tabel tertanam (tabel tanggal dibangkitkan ulang, tidak disimpan)').toEqual(['Cabang', 'Kategori', 'Produk', 'Transaksi']);
  expect.soft(urai.tabel.Transaksi!.baris).toBe(ORACLE.baris.transaksi);
  expect.soft((JSON.parse(tanpaData.buffer.toString()) as { data?: unknown }).data, 'laporan tanpa data tidak memuat data').toBeUndefined();

  // (1) Buka ulang dengan data tertanam: angka, slicer, dan susunan sama.
  await laporanBaru(page);
  const pesan = await bukaLaporan(page, { name: denganData.namaBerkas, mimeType: 'application/json', buffer: denganData.buffer });
  expect.soft(pesan.join(' ')).toContain('Laporan uji dengan data dimuat');
  const h2 = halaman(page);
  await expect(h2.slicer.getByRole('option', { name: 'Jawa', exact: true }).locator('input')).toBeChecked();
  expect.soft(await selisih(h2, K.pulau_jawa!.kategori, K.pulau_jawa!.tanggal.Total!['Total Nilai'] as number), 'setelah dibuka ulang dengan data (slicer Jawa tersimpan)').toEqual([]);
  await h2.slicer.getByRole('button', { name: 'Hapus pilihan' }).click();
  expect.soft(await selisih(h2, K.semua!.kategori, K.semua!.tanggal.Total!['Total Nilai'] as number), 'setelah dibuka ulang, slicer dihapus').toEqual([]);
  // Menyimpan lagi laporan yang baru dibuka menghasilkan data tertanam yang sama.
  const ulang = uraiLaporan((await simpanLaporan(page, { nama: 'ulang', sertakanData: true })).buffer);
  expect.soft(JSON.stringify(ulang.tabel.Transaksi!.nilai.nilai), 'data tertanam stabil setelah simpan-buka-simpan').toBe(JSON.stringify(urai.tabel.Transaksi!.nilai.nilai));

  // (2) Tanpa data, nama berkas sama: dicocokkan otomatis lewat "Pilih beberapa file sekaligus".
  await laporanBaru(page);
  const sama = await bukaTanpaData(page, tanpaData.buffer, async (d) => {
    await d.getByTestId('relink-files').setInputFiles(SUMBER.map((f) => berkas(f)));
    await expect(d.getByText(/^Siap:/)).toHaveCount(4);
  });
  catat('E', 'relink-sama', sama);
  await halaman(page).slicer.getByRole('button', { name: 'Hapus pilihan' }).click();
  expect.soft(await selisih(halaman(page), K.semua!.kategori, K.semua!.tanggal.Total!['Total Nilai'] as number), 'tanpa data + berkas bernama sama').toEqual([]);

  // (3) Tanpa data, nama berkas berbeda: pencocokan otomatis tidak menemukan; dipilih per tabel.
  await laporanBaru(page);
  const beda = await bukaTanpaData(page, tanpaData.buffer, async (d) => {
    await d.getByTestId('relink-files').setInputFiles([berkas('m_transaksi.csv', 'transaksi_november.csv'), berkas('m_produk.csv'), berkas('m_kategori.csv'), berkas('m_cabang.csv')]);
    const otomatis = await d.getByText(/^Siap:/).count();
    catat('E', 'relink-beda-otomatis', { siap: otomatis, daftar: await d.locator('li').allTextContents() });
    expect.soft(otomatis, 'tiga dari empat berkas cocok otomatis').toBe(3);
    await d.locator('li', { hasText: 'Transaksi' }).locator('input[type="file"]').setInputFiles(berkas('m_transaksi.csv', 'transaksi_november.csv'));
    await expect(d.getByText(/^Siap:/)).toHaveCount(4);
  });
  catat('E', 'relink-beda', beda);
  await halaman(page).slicer.getByRole('button', { name: 'Hapus pilihan' }).click();
  expect.soft(await selisih(halaman(page), K.semua!.kategori, K.semua!.tanggal.Total!['Total Nilai'] as number), 'tanpa data + berkas bernama lain (dipilih manual)').toEqual([]);
});

test('[T25] buka tanpa data lalu sumber kehilangan kolom atau berubah tipe: dilaporkan dan visual berpesan jelas', async ({ page }) => {
  test.setTimeout(240_000);
  await bangun(page);
  const tanpaData = await simpanLaporan(page, { nama: 'uji tanpa data', sertakanData: false });
  const hasil: Record<string, unknown> = {};
  for (const [label, pengganti] of [['kolom hilang (diskon)', 'e_transaksi_tanpa_diskon.csv'], ['tipe berubah (qty teks "12 pcs")', 'e_transaksi_qty_teks.csv']] as const) {
    await laporanBaru(page);
    const r = await bukaTanpaData(page, tanpaData.buffer, async (d) => {
      await d.getByTestId('relink-files').setInputFiles([berkas(pengganti, 'm_transaksi.csv'), berkas('m_produk.csv'), berkas('m_kategori.csv'), berkas('m_cabang.csv')]);
    });
    await page.waitForTimeout(800);
    const h = halaman(page);
    const kartu = { status: await h.kartu.getAttribute('data-status'), nilai: await h.kartu.locator('div[title]').first().getAttribute('title').catch(() => null) };
    const tabelStatus = await h.tabel.getAttribute('data-status');
    const tabelTeks = (await h.tabel.innerText()).replace(/\s+/g, ' ').slice(0, 300);
    hasil[label] = { pesan: r.pesan, kartu, tabelStatus, tabelTeks };
    if (label.startsWith('kolom')) await bukti(page, 'T25');
    // Wajib: pengguna diberi tahu (notifikasi menyebut kolom atau tipe), dan angka yang tidak terpengaruh tetap benar.
    expect.soft(r.pesan.join(' '), `${label}: notifikasi menyebut masalahnya`).toMatch(label.startsWith('kolom') ? /diskon/ : /qty|tipe/i);
    expect.soft(cocokAngka(kartu.nilai ?? '', ORACLE.ganti_sumber.tanpa_diskon.total_nilai), `${label}: kartu Total Nilai tetap benar (${kartu.nilai})`).toBe(true);
    // Visual yang memakai kolom bermasalah tidak boleh menampilkan galat mentah mesin SQL.
    expect.soft(tabelTeks, `${label}: pesan visual tanpa galat mentah`).not.toMatch(/Binder Error|Conversion Error|Catalog Error|LINE \d+:/);
  }
  catat('E', 'T25', hasil);
});

test('Ganti file sumber: angka mengikuti berkas baru', async ({ page }) => {
  const h = await bangun(page);
  await pilihTabel(page, 'Transaksi');
  await tutupToasts(page);
  await page.getByTestId('replace-source-input').setInputFiles(berkas('e_transaksi_baru.csv'));
  await tidakSibuk(page);
  const pesan = await toasts(page);
  const judul = await page.locator('main').getByText(/baris · \d+ kolom · Sumber:/).first().innerText();
  catat('E', 'ganti-sumber', { pesan, judul });
  expect.soft(judul).toContain(`${ORACLE.ganti_sumber.baru.baris.toLocaleString('id-ID')} baris`);
  expect.soft(judul).toContain('e_transaksi_baru.csv');
  await nav(page, 'Laporan').click();
  const o = ORACLE.ganti_sumber.baru;
  const kartu = await nilaiKartu(h.kartu);
  expect.soft(cocokAngka(kartu, o.total_nilai), `kartu setelah ganti sumber: ${kartu}, oracle ${o.total_nilai}`).toBe(true);
  const isi = await bacaTabel(h.tabel);
  for (const r of isi.baris) expect.soft(cocokAngka(r[1]!, o.per_kategori[r[0]!] ?? null), `kategori ${r[0]}: ${r[1]} vs ${o.per_kategori[r[0]!]}`).toBe(true);
  expect.soft(isi.baris.length).toBe(Object.keys(o.per_kategori).length);
});

interface StatGambar {
  lebar: number;
  tinggi: number;
  sudut: number[][];
  warnaUnik: number;
  porsiBukanLatar: number;
}

/** Statistik piksel PNG (dihitung di kanvas browser): ukuran, warna sudut, keragaman warna. */
async function statPng(page: Page, png: Buffer): Promise<StatGambar> {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    const px = (x: number, y: number) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3));
    const sudut = [px(2, 2), px(bmp.width - 3, 2), px(2, bmp.height - 3), px(bmp.width - 3, bmp.height - 3)];
    const latar = sudut[0]!.join(',');
    const unik = new Set<string>();
    let bukan = 0;
    let n = 0;
    for (let y = 0; y < bmp.height; y += Math.max(1, Math.floor(bmp.height / 120))) {
      for (let x = 0; x < bmp.width; x += Math.max(1, Math.floor(bmp.width / 160))) {
        const k = px(x, y).join(',');
        unik.add(k);
        if (k !== latar) bukan++;
        n++;
      }
    }
    return { lebar: bmp.width, tinggi: bmp.height, sudut, warnaUnik: unik.size, porsiBukanLatar: Math.round((bukan / n) * 1000) / 1000 };
  }, png.toString('base64'));
}

async function ekspor(page: Page, jenis: 'PNG' | 'PDF'): Promise<{ buffer: Buffer; nama: string; pesan: string[] }> {
  await tutupToasts(page);
  await page.locator('header').getByRole('button', { name: 'File' }).click();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.getByRole('menuitem', { name: `Ekspor halaman ke ${jenis}` }).click()]);
  const buffer = readFileSync(await download.path());
  await tidakSibuk(page);
  return { buffer, nama: download.suggestedFilename(), pesan: await toasts(page) };
}

test('[T26] ekspor PNG dan PDF satu halaman, tema terang dan gelap', async ({ page }) => {
  test.setTimeout(240_000);
  const h = await bangun(page);
  await tambahVisual(page, 'column');
  await tambahField(page, 'Cabang', 'pulau', 'Sumbu');
  await tambahField(page, null, 'Total Nilai', 'Nilai');
  const kolom = page.getByTestId('visual-column');
  await visualSiap(kolom);
  await expect(kolom.locator('[data-chart-ready="true"]')).toHaveCount(1);
  await visualSiap(h.tabel);
  const hasil: Record<string, unknown> = {};
  for (const tema of ['terang', 'gelap'] as const) {
    if (tema === 'gelap') {
      await page.getByRole('button', { name: 'Ganti tema terang/gelap' }).click();
      await expect(page.locator('html')).toHaveClass(/dark/);
      await expect(kolom.locator('[data-chart-ready="true"]')).toHaveCount(1);
      await page.waitForTimeout(500);
    }
    const png = await ekspor(page, 'PNG');
    const stat = await statPng(page, png.buffer);
    const pdf = await ekspor(page, 'PDF');
    const teksPdf = pdf.buffer.toString('latin1');
    // Berkas disimpan agar dapat diperiksa dengan pembaca PDF dan gambar di luar aplikasi.
    mkdirSync(join(HASIL, 'ekspor'), { recursive: true });
    writeFileSync(join(HASIL, 'ekspor', `${tema}.png`), png.buffer);
    writeFileSync(join(HASIL, 'ekspor', `${tema}.pdf`), pdf.buffer);
    const info = {
      png: { nama: png.nama, byte: png.buffer.length, ...stat, tandaPng: png.buffer.subarray(1, 4).toString() },
      pdf: {
        nama: pdf.nama,
        byte: pdf.buffer.length,
        kepala: teksPdf.slice(0, 8),
        halaman: (teksPdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length,
        gambar: (teksPdf.match(/\/Subtype\s*\/Image/g) ?? []).length,
        operatorTeks: (teksPdf.match(/\)\s*Tj\b/g) ?? []).length,
        kotak: teksPdf.match(/\/MediaBox\s*\[[^\]]+\]/)?.[0],
      },
    };
    hasil[tema] = info;
    expect.soft(info.png.tandaPng, `${tema}: tanda berkas PNG`).toBe('PNG');
    expect.soft(info.png.lebar, `${tema}: lebar PNG`).toBeGreaterThan(1000);
    expect.soft(info.png.warnaUnik, `${tema}: PNG tidak kosong (ragam warna)`).toBeGreaterThan(20);
    expect.soft(info.png.porsiBukanLatar, `${tema}: PNG berisi gambar`).toBeGreaterThan(0.05);
    const terang = info.png.sudut[0]!.reduce((a, b) => a + b, 0) / 3;
    expect.soft(tema === 'gelap' ? terang < 80 : terang > 180, `${tema}: warna latar PNG ${info.png.sudut[0]!.join(',')}`).toBe(true);
    expect.soft(info.pdf.kepala, `${tema}: kepala PDF`).toMatch(/^%PDF-1\./);
    expect.soft(info.pdf.halaman, `${tema}: PDF satu halaman`).toBe(1);
    expect.soft(info.pdf.gambar, `${tema}: PDF memuat gambar halaman`).toBeGreaterThanOrEqual(1);
    // PDF satu halaman seharusnya tidak jauh lebih besar dari PNG halaman yang sama.
    expect.soft(info.pdf.byte, `[T26] ${tema}: ukuran PDF ${info.pdf.byte} byte vs PNG ${info.png.byte} byte`).toBeLessThan(info.png.byte * 5);
    // Saran: teks PDF dapat dicari dan dipilih (sekarang seluruh halaman berupa satu gambar).
    expect.soft(info.pdf.operatorTeks, `[T26] ${tema}: PDF memuat teks yang dapat dicari`).toBeGreaterThan(0);
  }
  catat('E', 'ekspor', hasil);
});
