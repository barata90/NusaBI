import { expect, test, type Locator } from '@playwright/test';
import { HASIL, bacaMatriks, bacaTabel, buatMeasure, bukti, catat, cocokAngka, nav, pantau, siap, simpanLaporan, tambahField, tambahVisual, visualSiap, type Pantauan } from './bantu';
import { mkdirSync, writeFileSync } from 'node:fs';
import { MEASURES, MODEL_TERSIMPAN, ORACLE, bangunModel, modelSiap, type Sel } from './model';

/**
 * Area C: 21 measure dibandingkan per baris, subtotal, dan total dengan oracle pandas; ekspresi yang
 * salah; dan nilai ekstrem.
 */

let p: Pantauan;
test.beforeEach(async ({ page }) => {
  p = pantau(page);
  await siap(page);
});
test.afterEach(() => {
  expect.soft(p.galatHalaman, 'galat halaman').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
});

const NUMERIK = MEASURES.map((m) => m.nama).filter((n) => n !== 'Kelas Nilai');

function banding(tampil: string, oracle: number | string | null | undefined): boolean {
  if (typeof oracle === 'string') return tampil === oracle;
  return cocokAngka(tampil, oracle ?? null);
}

/** Selisih antara matriks Tahun > Bulan yang tampil dan oracle; kunci "2023", "2023|4", "Total", "(Kosong)". */
async function selisihMatriks(visual: Locator, oracle: Record<string, Sel>, measures: string[]): Promise<{ selisih: string[]; dicek: number }> {
  const isi = await bacaMatriks(visual);
  const kolom = isi.kepala.slice(1);
  const selisih: string[] = [];
  let dicek = 0;
  const app = new Map<string, string[]>();
  let tahun = '';
  for (const r of isi.baris) {
    if (r.level === 1) {
      tahun = r.label;
      app.set(tahun, r.sel);
    } else app.set(`${tahun}|${r.label}`, r.sel);
  }
  if (isi.total) app.set('Total', isi.total);
  for (const [kunci, o] of Object.entries(oracle)) {
    const sel = app.get(kunci);
    for (const m of measures) {
      const i = kolom.indexOf(m);
      if (i < 0) continue;
      const harap = o[m];
      const tampil = sel ? sel[i]! : '';
      dicek++;
      if (!banding(tampil, harap)) selisih.push(`${kunci} · ${m}: tampil "${tampil}", oracle ${harap}`);
    }
  }
  // Baris yang tampil tetapi tidak ada di oracle.
  for (const k of app.keys()) if (!(k in oracle) && !/\|\(Kosong\)$/.test(k)) selisih.push(`baris tak terduga: ${k}`);
  return { selisih, dicek };
}

async function selisihTabel(visual: Locator, oracle: Record<string, Sel>): Promise<{ selisih: string[]; dicek: number }> {
  const isi = await bacaTabel(visual);
  const kolom = isi.kepala.slice(1);
  const selisih: string[] = [];
  let dicek = 0;
  const app = new Map(isi.baris.map((r) => [r[0]!, r.slice(1)]));
  if (isi.total) app.set('Total', isi.total.slice(1));
  for (const [kunci, o] of Object.entries(oracle)) {
    const sel = app.get(kunci);
    kolom.forEach((m, i) => {
      dicek++;
      const tampil = sel ? sel[i]! : '';
      if (!banding(tampil, o[m])) selisih.push(`${kunci} · ${m}: tampil "${tampil}", oracle ${o[m]}`);
    });
  }
  return { selisih, dicek };
}

test('21 measure: setiap baris, subtotal, dan total sama dengan hitungan independen', async ({ page }) => {
  test.setTimeout(400_000);
  const h = await bangunModel(page);
  catat('C', 'bangun-model', h);
  // Model tanpa visual disimpan untuk area D sampai G (dibuka lewat "Buka laporan").
  mkdirSync(HASIL, { recursive: true });
  writeFileSync(MODEL_TERSIMPAN, (await simpanLaporan(page, { nama: 'model-dasar', sertakanData: true })).buffer);
  expect.soft(h.pesanKalender.join(' '), 'tabel tanggal dibuat 731 hari').toContain('(731 hari)');
  expect.soft(h.relasi).toContain('Transaksi[tanggal] → Kalender[Tanggal] (Aktif)');
  expect.soft(h.relasi, 'relasi tanggal kirim dibuat nonaktif (jalur ganda)').toContain('Transaksi[tanggal_kirim] → Kalender[Tanggal] (Nonaktif)');
  for (const m of h.measure) expect.soft(m.galat, `measure ${m.nama}`).toBeNull();
  // Pratinjau nilai total di editor.
  const total = h.measure.find((m) => m.nama === 'Total Nilai')!;
  expect.soft(cocokAngka(total.pratinjau ?? '', ORACLE.konteks.semua!.tanggal.Total!['Total Nilai'] as number), `pratinjau Total Nilai: ${total.pratinjau}`).toBe(true);

  await nav(page, 'Laporan').click();
  const s = ORACLE.konteks.semua!;
  // Matriks Tahun > Bulan dengan semua measure numerik.
  const mx = await tambahVisual(page, 'matrix');
  await tambahField(page, 'Kalender', 'Tahun', 'Baris');
  await tambahField(page, 'Kalender', 'Bulan', 'Baris');
  for (const n of NUMERIK) await tambahField(page, null, n, 'Nilai');
  await visualSiap(mx);
  const a = await selisihMatriks(mx, s.tanggal, NUMERIK);
  catat('C', 'matriks-tanggal', a);
  await bukti(page, 'C-matriks');
  expect.soft(a.selisih, `matriks Tahun > Bulan (${a.dicek} sel dicek)`).toEqual([]);

  // Tabel per dimensi, termasuk measure teks.
  for (const [tabel, kolom, kunci] of [['Kategori', 'kategori', 'kategori'], ['Cabang', 'pulau', 'pulau'], ['Kategori', 'divisi', 'divisi']] as const) {
    const tb = await tambahVisual(page, 'table');
    await tambahField(page, tabel, kolom, 'Kolom');
    for (const m of MEASURES) await tambahField(page, null, m.nama, 'Nilai');
    await visualSiap(tb);
    const b = await selisihTabel(tb, s[kunci]);
    catat('C', `tabel-${kunci}`, b);
    expect.soft(b.selisih, `tabel per ${kunci} (${b.dicek} sel dicek)`).toEqual([]);
  }

});

test('ekspresi yang salah menghasilkan pesan galat yang jelas dan tidak dapat disimpan', async ({ page }) => {
  await modelSiap(page);
  const KASUS: Array<[string, string, RegExp]> = [
    ['kurung tidak seimbang', 'SUM(Transaksi[nilai]', /kurung|\)|tutup/i],
    ['kurung berlebih', 'SUM(Transaksi[nilai]))', /kurung|\)|tak terduga|tidak terduga/i],
    ['kolom tidak dikenal', 'SUM(Transaksi[nilaii])', /Kolom "nilaii" tidak ada di tabel Transaksi/],
    ['tabel tidak dikenal', 'SUM(Penjualan[nilai])', /Tabel .*Penjualan.* tidak/i],
    ['measure tidak dikenal', '[Total Nilay] * 2', /Total Nilay/],
    ['fungsi tidak dikenal', 'SUMM(Transaksi[nilai])', /SUMM/],
    ['kolom tanpa agregasi', 'Transaksi[nilai] * 2', /agregasi/i],
    ['jumlah argumen salah', 'DIVIDE([Total Nilai])', /DIVIDE membutuhkan 2–3 argumen, diberikan 1/],
    ['teks dijumlahkan', 'SUM(Produk[nama_produk])', /angka|numerik|teks/i],
    ['tipe campur: teks + angka', '"abc" + 1', /teks|angka|tipe/i],
    ['[T22] tipe campur: tanggal dibanding teks', 'CALCULATE([Total Nilai], Kalender[Tanggal] > "kemarin")', /tanggal|teks|tipe/i],
    ['string tidak ditutup', 'IF([Total Nilai] > 0, "ya, "tidak")', /teks|kutip|tak terduga|tidak terduga|,/i],
    ['referensi melingkar', '[Uji Galat] + 1', /melingkar|tidak ada|Uji Galat/i],
    ['[T23] ekspresi kosong', '', /kosong|wajib|ekspresi/i],
    ['operator menggantung', '[Total Nilai] +', /akhir|tak terduga|tidak terduga|operan|ekspresi/i],
    ['context transition yang belum didukung', 'SUMX(Transaksi, [Total Nilai])', /Context transition hanya didukung/],
  ];
  const hasil: Array<{ kasus: string; ekspresi: string; galat: string | null; pratinjau: string | null; bisaSimpan: boolean }> = [];
  for (const [kasus, ekspresi, pola] of KASUS) {
    const r = await buatMeasure(page, { nama: 'Uji Galat', ekspresi }, false);
    const bisaSimpan = await page.getByTestId('save-measure').isEnabled();
    hasil.push({ kasus, ekspresi, galat: r.galat, pratinjau: r.pratinjau, bisaSimpan });
    expect.soft(bisaSimpan, `${kasus}: tombol simpan nonaktif`).toBe(false);
    expect.soft(r.galat ?? '', `${kasus}: pesan galat "${r.galat}"`).toMatch(pola);
    // Pesan tidak boleh berupa galat mentah mesin SQL.
    expect.soft(r.galat ?? '', `${kasus}: tanpa galat mentah SQL`).not.toMatch(/Binder Error|Parser Error|Catalog Error|LINE \d+:/);
  }
  catat('C', 'ekspresi-salah', hasil);
});

test('nilai ekstrem: nol baris, semua BLANK, pembagian nol, angka sangat besar dan kecil, negatif', async ({ page }) => {
  await modelSiap(page);
  const KASUS: Array<[string, string, (v: string) => boolean, string]> = [
    ['nol baris: SUM', 'CALCULATE(SUM(Transaksi[nilai]), Transaksi[qty] > 1000)', (v) => /Kosong/i.test(v), '(Kosong)'],
    ['nol baris: COUNTROWS', 'CALCULATE(COUNTROWS(Transaksi), Transaksi[qty] > 1000)', (v) => /Kosong/i.test(v), '(Kosong)'],
    ['nol baris + 0', 'CALCULATE(COUNTROWS(Transaksi), Transaksi[qty] > 1000) + 0', (v) => v === '0', '0'],
    ['pembagian nol dengan DIVIDE', 'DIVIDE([Total Nilai], 0)', (v) => /Kosong/i.test(v), '(Kosong)'],
    ['DIVIDE dengan alternatif', 'DIVIDE([Total Nilai], 0, -1)', (v) => v === '-1', '-1'],
    ['pembagian nol dengan /', '[Total Nilai] / 0', (v) => /Kosong/i.test(v), '(Kosong), berbeda dari DAX (terdokumentasi)'],
    ['angka sangat besar', '[Total Nilai] * 1000000000000', (v) => cocokAngka(v, 5663517615 * 1e12), '5,66e21'],
    ['[T23] angka sangat kecil', '[Total Nilai] / 1e15', (v) => v !== '0' && v !== '', 'bukan "0" (nilai sebenarnya 0,0000056635)'],
    ['negatif', 'SUM(Transaksi[nilai]) * -1', (v) => cocokAngka(v, -5663517615), '-5.663.517.615'],
    ['[T22] akar bilangan negatif', 'SQRT(-1)', (v) => /Kosong|NaN/i.test(v), '(Kosong), atau galat yang jelas di editor'],
    ['rata-rata kolom dengan BLANK', 'AVERAGE(Transaksi[diskon])', (v) => v !== '', 'rata-rata tanpa baris BLANK'],
    ['semua BLANK', 'SUM(Transaksi[diskon]) * BLANK()', (v) => /Kosong/i.test(v), '(Kosong)'],
    ['BLANK + 5', 'BLANK() + 5', (v) => v === '5', '5'],
  ];
  const hasil: Array<{ kasus: string; ekspresi: string; galat: string | null; pratinjau: string | null; harapan: string }> = [];
  for (const [kasus, ekspresi, cek, harapan] of KASUS) {
    const r = await buatMeasure(page, { nama: 'Uji Ekstrem', ekspresi }, false);
    hasil.push({ kasus, ekspresi, galat: r.galat, pratinjau: r.pratinjau, harapan });
    // Lolos bila nilainya sesuai harapan, atau editor menampilkan galat (bukan "valid" tanpa nilai).
    expect.soft(r.galat !== null ? /T22/.test(kasus) : cek(r.pratinjau ?? ''), `${kasus}: pratinjau "${r.pratinjau}", galat "${r.galat}", harapan ${harapan}`).toBe(true);
  }
  catat('C', 'nilai-ekstrem', hasil);
});

test('[T22] measure yang lolos validasi tetapi gagal saat dijalankan: galat tampil di editor dan visual berpesan jelas', async ({ page }) => {
  await modelSiap(page);
  const r = await buatMeasure(page, { nama: 'Sejak Kemarin', ekspresi: 'CALCULATE([Total Nilai], Kalender[Tanggal] > "kemarin")' });
  const statusEditor = await page.locator('#m-expr-status').innerText();
  await nav(page, 'Laporan').click();
  const kartu = await tambahVisual(page, 'card');
  if (r.tersimpan) await tambahField(page, null, 'Sejak Kemarin', 'Nilai');
  await expect(kartu).not.toHaveAttribute('data-status', 'loading');
  await page.waitForTimeout(600);
  const teks = (await kartu.innerText()).replace(/\s+/g, ' ');
  await bukti(page, 'T22', kartu);
  catat('C', 'T22', { editor: statusEditor, pratinjau: r.pratinjau, tersimpan: r.tersimpan, kartu: teks });
  expect.soft(r.tersimpan && r.pratinjau === null, `editor: "${statusEditor}" tanpa nilai pratinjau dan tanpa galat`).toBe(false);
  expect.soft(teks, 'pesan di visual tanpa potongan SQL').not.toMatch(/LINE \d+:|WHERE \(/);
});
