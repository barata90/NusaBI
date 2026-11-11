import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  bacaJson,
  bacaTabel,
  buatMeasure,
  bukti,
  catat,
  cocokAngka,
  daftarRelasi,
  dataFile,
  deteksiRelasi,
  imporBanyak,
  nav,
  pantau,
  pilihTabel,
  relasi,
  siap,
  tambahField,
  tambahVisual,
  tidakSibuk,
  toasts,
  visualSiap,
  type Pantauan,
} from './bantu';

/**
 * Area B: model tiga tabel + snowflake, kunci bermasalah, deteksi relasi otomatis, dan ganti nama.
 * Agregasi lintas relasi dibandingkan dengan join manual pandas (oracle-model.json).
 */

type Sel = Record<string, number | string | null>;
interface OracleModel {
  yatim: { kode_tidak_ada: number; kode_kosong: number };
  konteks: Record<string, Record<string, Record<string, Sel>>>;
  kunci_kotor: { baris: number; yatim_bila_peka: number; varian: Record<string, number> };
  auto: { qty_per_produk: Record<string, number> };
}
const O = bacaJson<OracleModel>(dataFile('oracle-model.json'));

let p: Pantauan;
test.beforeEach(async ({ page }) => {
  p = pantau(page);
  await siap(page);
});
test.afterEach(() => {
  expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
});

const MODEL: Array<[string, string]> = [
  ['m_transaksi.csv', 'Transaksi'],
  ['m_produk.csv', 'Produk'],
  ['m_kategori.csv', 'Kategori'],
  ['m_cabang.csv', 'Cabang'],
];
const DASAR = [
  { nama: 'Total Nilai', ekspresi: 'SUM(Transaksi[nilai])' },
  { nama: 'Jumlah Transaksi', ekspresi: 'COUNTROWS(Transaksi)' },
  { nama: 'Produk Terjual', ekspresi: 'DISTINCTCOUNT(Transaksi[kode_produk])' },
];

/** Tabel visual: satu kolom kunci + measure; dibandingkan dengan oracle per kunci dan total. */
async function cekTabel(visual: Locator, oracle: Record<string, Sel>, judul: string): Promise<void> {
  const isi = await bacaTabel(visual);
  const measures = isi.kepala.slice(1);
  const kunciApp = isi.baris.map((r) => r[0]!);
  const kunciOracle = Object.keys(oracle).filter((k) => k !== 'Total' && measures.some((m) => oracle[k]![m] !== null && typeof oracle[k]![m] === 'number'));
  expect.soft([...kunciApp].sort(), `${judul}: daftar baris`).toEqual([...kunciOracle].sort());
  for (const r of isi.baris) {
    measures.forEach((m, i) => {
      const o = oracle[r[0]!]?.[m];
      if (o === undefined) return;
      expect.soft(cocokAngka(r[i + 1]!, o as number | null), `${judul}: ${r[0]} · ${m} tampil "${r[i + 1]}", oracle ${o}`).toBe(true);
    });
  }
  measures.forEach((m, i) => {
    const o = oracle.Total![m] as number | null;
    expect.soft(cocokAngka(isi.total![i + 1]!, o), `${judul}: Total · ${m} tampil "${isi.total![i + 1]}", oracle ${o}`).toBe(true);
  });
}

async function tabelDimensi(page: Page, tabel: string, kolom: string): Promise<Locator> {
  const v = await tambahVisual(page, 'table');
  await tambahField(page, tabel, kolom, 'Kolom');
  for (const m of DASAR) await tambahField(page, null, m.nama, 'Nilai');
  await visualSiap(v);
  return v;
}

test('[T20] model bersih: deteksi otomatis benar, agregasi lintas relasi sama dengan join manual, baris yatim dilaporkan', async ({ page }) => {
  await imporBanyak(page, MODEL);
  const pesan = await deteksiRelasi(page);
  const rel = await daftarRelasi(page);
  catat('B', 'auto-bersih', { pesan, rel });
  expect.soft(rel.sort()).toEqual(
    ['Produk[id_kategori] → Kategori[id_kategori] (Aktif)', 'Transaksi[id_cabang] → Cabang[id_cabang] (Aktif)', 'Transaksi[kode_produk] → Produk[kode_produk] (Aktif)'].sort(),
  );
  // Baris yatim (7 kode P999) seharusnya ikut diberitahukan saat relasi dibuat otomatis.
  expect.soft(pesan.join(' '), '[T20] deteksi otomatis menyebut baris tanpa pasangan').toMatch(/tidak (ditemukan|memiliki pasangan)|yatim|tanpa pasangan/i);
  for (const m of DASAR) expect((await buatMeasure(page, m)).tersimpan, m.nama).toBe(true);
  await nav(page, 'Laporan').click();
  const s = O.konteks.semua!;
  await cekTabel(await tabelDimensi(page, 'Kategori', 'kategori'), s.kategori!, 'kategori (snowflake dua langkah)');
  await cekTabel(await tabelDimensi(page, 'Kategori', 'divisi'), s.divisi!, 'divisi');
  await cekTabel(await tabelDimensi(page, 'Cabang', 'pulau'), s.pulau!, 'pulau');
  await cekTabel(await tabelDimensi(page, 'Cabang', 'cabang'), s.cabang!, 'cabang');
});

test('[lolos] pemeriksaan relasi: baris yatim dan kunci kosong dilaporkan dengan contoh', async ({ page }) => {
  await imporBanyak(page, MODEL.slice(0, 2));
  const r = await relasi(page, ['Transaksi', 'kode_produk'], ['Produk', 'kode_produk']);
  catat('B', 'yatim', r);
  expect.soft(r.status.join(' ')).toContain(`${O.yatim.kode_tidak_ada} baris`);
  expect.soft(r.status.join(' ')).toContain('P999');
  expect.soft(r.dibuat).toBe(true);
});

test('[lolos] kunci dimensi duplikat ditolak dengan contoh nilainya', async ({ page }) => {
  await imporBanyak(page, [['m_transaksi.csv', 'Transaksi'], ['b_produk_duplikat.csv', 'ProdukDup']]);
  const r = await relasi(page, ['Transaksi', 'kode_produk'], ['ProdukDup', 'kode_produk']);
  expect.soft(r.status.join(' ')).toContain('Kolom kunci di sisi satu tidak unik. Contoh nilai duplikat: P005.');
  expect.soft(r.dibuat).toBe(false);
});

test('[T18] kunci berbeda huruf besar/kecil atau berspasi di tepi: dilaporkan sebagai yatim, dengan petunjuk perbaikan', async ({ page }) => {
  await imporBanyak(page, [['b_transaksi_kunci_kotor.csv', 'TrxKotor'], ['m_produk.csv', 'Produk']]);
  const r = await relasi(page, ['TrxKotor', 'kode_produk'], ['Produk', 'kode_produk']);
  catat('B', 'T18', { r, oracle: O.kunci_kotor });
  const teks = r.status.join(' ');
  // Yang wajib: tidak diam-diam. Jumlah baris yatim sama dengan hitungan independen.
  expect.soft(teks, 'jumlah baris yatim').toContain(`${O.kunci_kotor.yatim_bila_peka} baris`);
  expect.soft(teks, 'contoh nilai yatim memuat varian huruf kecil').toMatch(/p001/);
  // Saran: beri tahu bahwa nilai hanya berbeda huruf besar/kecil atau spasi.
  expect.soft(teks, '[T18] petunjuk bahwa perbedaannya hanya huruf besar/kecil atau spasi').toMatch(/huruf besar|spasi|trim/i);
});

test('[lolos] kunci bertipe berbeda (teks "00123" vs angka 123) ditolak', async ({ page }) => {
  await imporBanyak(page, [['b_stok_kode_teks.csv', 'Stok'], ['b_barang_kode_angka.csv', 'Barang']]);
  const r = await relasi(page, ['Stok', 'kode'], ['Barang', 'kode']);
  expect.soft(r.status.join(' ')).toContain('Tipe kolom tidak kompatibel.');
  expect.soft(r.dibuat).toBe(false);
  expect.soft(await deteksiRelasi(page)).toEqual(['Tidak ada relasi yang dapat dideteksi otomatis.']);
});

test('[T17] deteksi otomatis tidak membuat relasi yang seluruh barisnya yatim', async ({ page }) => {
  await imporBanyak(page, [['b_auto_penjualan.csv', 'Penjualan'], ['b_auto_produk.csv', 'Barang']]);
  const pesan = await deteksiRelasi(page);
  const rel = await daftarRelasi(page);
  await bukti(page, 'T17');
  catat('B', 'T17', { pesan, rel });
  // Relasi yang benar memakai nama kolom berbeda (id_produk → id). Kolom "nama" berisi nama pelanggan
  // di fakta dan nama barang di dimensi: tidak ada satu pun nilai yang cocok.
  const salah = rel.filter((x) => x.includes('[nama]'));
  const diperingatkan = /yatim|tanpa pasangan|tidak (ditemukan|cocok)/i.test(pesan.join(' '));
  expect.soft(salah.length === 0 || diperingatkan, `relasi dibuat: ${rel.join('; ')}; pesan: ${pesan.join(' | ')}`).toBe(true);
  if (salah.length) {
    // Akibatnya di visual: semua nilai jatuh ke baris (Kosong).
    await nav(page, 'Laporan').click();
    const v = await tambahVisual(page, 'table');
    await tambahField(page, 'Barang', 'nama', 'Kolom');
    await tambahField(page, 'Penjualan', 'qty', 'Nilai');
    const isi = await bacaTabel(v);
    catat('B', 'T17-akibat', { isi, oracle: O.auto.qty_per_produk });
  }
});

test('[lolos] ganti nama tabel setelah relasi dan measure dibuat', async ({ page }) => {
  await imporBanyak(page, MODEL);
  await deteksiRelasi(page);
  for (const m of DASAR) await buatMeasure(page, m);
  await buatMeasure(page, { nama: 'Harga Katalog Rata', ekspresi: 'AVERAGE(Produk[harga_katalog])', tabel: 'Produk' });
  await nav(page, 'Laporan').click();
  const v = await tabelDimensi(page, 'Kategori', 'kategori');
  await pilihTabel(page, 'Transaksi');
  await page.locator('#table-name').fill('Faktur Penjualan');
  await page.locator('#table-name').press('Enter');
  await pilihTabel(page, 'Produk');
  await page.locator('#table-name').fill('Master Produk');
  await page.locator('#table-name').press('Enter');
  await nav(page, 'Model').click();
  const rel = await daftarRelasi(page);
  expect.soft(rel).toContain('Faktur Penjualan[kode_produk] → Master Produk[kode_produk] (Aktif)');
  await page.getByRole('button', { name: /Total Nilai/ }).first().click();
  const ekspresi = await page.getByTestId('measure-expression').inputValue();
  catat('B', 'ganti-nama-tabel', { rel, ekspresi });
  expect.soft(ekspresi).toBe("SUM('Faktur Penjualan'[nilai])");
  await expect.soft(page.getByTestId('measure-valid')).toBeVisible();
  await nav(page, 'Laporan').click();
  await cekTabel(v, O.konteks.semua!.kategori!, 'setelah ganti nama tabel');
});

test('[T19] ganti nama kolom kunci lewat transformasi setelah relasi dibuat', async ({ page }) => {
  await imporBanyak(page, MODEL);
  await deteksiRelasi(page);
  for (const m of DASAR) await buatMeasure(page, m);
  await nav(page, 'Laporan').click();
  const v = await tabelDimensi(page, 'Kategori', 'kategori');
  await pilihTabel(page, 'Produk');
  await page.getByTestId('open-transform').click();
  const editor = page.getByTestId('transform-editor');
  await page.getByRole('button', { name: 'Tambah langkah' }).click();
  await page.getByRole('menuitem', { name: /Ganti nama kolom/ }).click();
  const form = editor.getByTestId('step-form');
  await form.getByLabel('Kolom').selectOption('kode_produk');
  await form.getByLabel('Nama baru').fill('kode');
  await page.getByTestId('transform-apply').click();
  await tidakSibuk(page);
  const pesan = await toasts(page);
  await page.getByTestId('transform-close').click();
  await nav(page, 'Model').click();
  const rel = await daftarRelasi(page);
  await nav(page, 'Laporan').click();
  await page.waitForTimeout(500);
  const status = await v.getAttribute('data-status');
  const teks = (await v.innerText()).slice(0, 400);
  await bukti(page, 'T19');
  catat('B', 'T19', { pesan, rel, status, teks });
  // Harapan: relasi mengikuti nama baru, atau pengguna diberi tahu bahwa relasi terputus.
  const ikut = rel.some((x) => x.includes('Produk[kode]'));
  const diberiTahu = /relasi/i.test(pesan.join(' ')) || /relasi|kolom .* tidak/i.test(teks);
  expect.soft(ikut || diberiTahu, `relasi: ${rel.join('; ')} | pesan: ${pesan.join(' | ')} | visual(${status}): ${teks.replace(/\s+/g, ' ').slice(0, 160)}`).toBe(true);
  if (ikut) await cekTabel(v, O.konteks.semua!.kategori!, 'setelah ganti nama kolom kunci');
});

test('[T21] ID panjang sebagai kunci visual dan slicer', async ({ page }) => {
  await imporBanyak(page, [['a6_id_panjang.csv', 'Akun']]);
  const csv = readFileSync(dataFile('a6_id_panjang.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(','));
  const nilaiPerNik = new Map<string, number>();
  for (const r of csv) nilaiPerNik.set(r[0]!, (nilaiPerNik.get(r[0]!) ?? 0) + Number(r[4]));
  await nav(page, 'Laporan').click();
  const v = await tambahVisual(page, 'table');
  await tambahField(page, 'Akun', 'nik', 'Kolom');
  await tambahField(page, 'Akun', 'nilai', 'Nilai');
  const isi = await bacaTabel(v);
  const labelSalah = isi.baris.filter((r) => !nilaiPerNik.has(r[0]!)).map((r) => r[0]);
  const labelGanda = isi.baris.length - new Set(isi.baris.map((r) => r[0])).size;
  await bukti(page, 'T21', v);
  expect.soft(isi.baris.length, 'jumlah baris = jumlah NIK unik').toBe(nilaiPerNik.size);
  expect.soft(labelSalah.length, `[T21] label NIK yang tidak ada di sumber (contoh: ${labelSalah.slice(0, 3).join(', ')})`).toBe(0);
  expect.soft(labelGanda, '[T21] label NIK ganda untuk nilai berbeda').toBe(0);
  // Slicer: pilih NIK pertama di sumber (di atas 2^53) dan periksa nilai yang tersaring.
  const s = await tambahVisual(page, 'slicer');
  await tambahField(page, 'Akun', 'nik', 'Field');
  await visualSiap(s);
  const k = await tambahVisual(page, 'card');
  await tambahField(page, 'Akun', 'nilai', 'Nilai');
  await visualSiap(k);
  const target = [...nilaiPerNik.keys()].filter((x) => Number(x) > 2 ** 53).sort()[0]!;
  const opsi = await s.getByRole('option').allTextContents();
  const adaPersis = opsi.map((x) => x.trim()).includes(target);
  expect.soft(adaPersis, `[T21] slicer memuat NIK ${target} persis`).toBe(true);
  const indeks = [...nilaiPerNik.keys()].sort().indexOf(target);
  await s.getByRole('option').nth(indeks).locator('input').check();
  await page.waitForTimeout(400);
  await visualSiap(k);
  const kartu = (await k.innerText()).replace(/\s+/g, ' ');
  catat('B', 'T21', { labelSalah: labelSalah.slice(0, 5), labelGanda, target, opsiDipilih: opsi[indeks], kartu, oracle: nilaiPerNik.get(target) });
  expect.soft(kartu, `[T21] kartu setelah memilih NIK ${target} di slicer (oracle ${nilaiPerNik.get(target)})`).toContain(String(nilaiPerNik.get(target)));
});
