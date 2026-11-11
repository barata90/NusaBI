import { expect, test, type Page } from '@playwright/test';
import {
  bacaJson,
  bandingkanKolom,
  berkasTeks,
  bukti,
  catat,
  dataFile,
  impor,
  pantau,
  pilihTabel,
  profil,
  selGrid,
  siap,
  simpanLaporan,
  tipeGrid,
  ubahTipe,
  uraiLaporan,
  type OracleKolom,
  type Pantauan,
  type TabelTersimpan,
} from './bantu';

/**
 * Area A: impor data nyata-ala-Indonesia (CSV dan Excel) dibandingkan dengan oracle independen
 * (scripts/uji-lapangan/bangkit_data.py). Judul test memuat ID temuan ([Txx]) bila harapan itu saat
 * laporan ditulis belum terpenuhi; "[lolos]" berarti perilaku sudah sesuai harapan.
 */

interface OracleBerkas {
  baris: number;
  kolom: Record<string, OracleKolom>;
  [k: string]: unknown;
}
const ORACLE = bacaJson<{ impor: Record<string, OracleBerkas>; excel: Record<string, OracleBerkas> }>(dataFile('oracle-impor.json'));

let p: Pantauan;
test.beforeEach(async ({ page }) => {
  p = pantau(page);
  await siap(page);
});
test.afterEach(() => {
  expect.soft(p.galatHalaman, 'galat halaman (pageerror)').toEqual([]);
  expect.soft(p.pelanggaranCsp, 'pelanggaran CSP').toEqual([]);
  expect.soft(p.permintaanLuar, 'permintaan ke host luar').toEqual([]);
});

/** Mengimpor berkas dengan opsi bawaan lalu membaca isi tabel dari laporan tersimpan (data tertanam). */
async function imporDanBaca(page: Page, berkas: string, nama = 'T'): Promise<{ tabel: TabelTersimpan; pesan: string[] }> {
  const h = await impor(page, dataFile(berkas), { nama });
  expect(h.baris, `impor ${berkas}: ${h.galatDialog ?? h.pesan.join(' | ')}`).not.toBeNull();
  const { buffer } = await simpanLaporan(page, { sertakanData: true });
  return { tabel: uraiLaporan(buffer).tabel[nama]!, pesan: h.pesan };
}

function cocokkan(tabel: TabelTersimpan, oracle: OracleBerkas, peta: Record<string, string> = {}, lewati: string[] = []): void {
  expect.soft(tabel.baris, 'jumlah baris').toBe(oracle.baris);
  for (const [nama, o] of Object.entries(oracle.kolom)) {
    if (lewati.includes(nama)) continue;
    const beda = bandingkanKolom(tabel.nilai[peta[nama] ?? nama], o);
    expect.soft(beda, `kolom "${nama}"`).toEqual([]);
  }
}

test.describe('A. Impor CSV', () => {
  test('[lolos] titik koma, desimal koma, ribuan titik, BOM, CRLF, kutip bersarang, baris baru di sel, baris kosong di akhir', async ({ page }) => {
    const f = 'a1_penjualan_titikkoma.csv';
    const { tabel } = await imporDanBaca(page, f);
    cocokkan(tabel, ORACLE.impor[f]!);
    expect.soft(tabel.kolom.map((k) => k.nama)).toEqual(['No. Faktur', 'Tanggal', 'Kode Produk', 'Nama Pelanggan', 'Catatan', 'Qty', 'Harga (Rp)', 'Diskon %', 'Total Bayar']);
    // Kode dengan nol di depan tetap teks.
    expect.soft(tabel.nilai['Kode Produk']!.every((v) => typeof v === 'string' && v.length === 5)).toBe(true);
  });

  test('[lolos] koma, desimal titik, LF, tanggal ISO, teks berkoma', async ({ page }) => {
    const f = 'a2_penjualan_koma.csv';
    const { tabel } = await imporDanBaca(page, f);
    cocokkan(tabel, ORACLE.impor[f]!);
  });

  test('[lolos] tanggal dd/mm/yyyy yang seluruhnya ambigu dibaca sebagai hari/bulan', async ({ page }) => {
    const f = 'a5_tanggal_semua_ambigu.csv';
    const { tabel } = await imporDanBaca(page, f);
    cocokkan(tabel, ORACLE.impor[f]!);
    const perBulan: Record<string, number> = {};
    tabel.nilai.tanggal!.forEach((t, i) => {
      const b = String(Number(String(t).slice(5, 7)));
      perBulan[b] = (perBulan[b] ?? 0) + Number(tabel.nilai.nilai![i]);
    });
    expect.soft(perBulan).toEqual(ORACLE.impor[f]!.nilai_per_bulan);
  });

  test('[lolos] hari > 12 baru muncul di baris akhir; kolom mm/dd/yyyy tetap teks (terlihat)', async ({ page }) => {
    const f = 'a5_tanggal_ambigu_akhir.csv';
    const { tabel } = await imporDanBaca(page, f);
    cocokkan(tabel, ORACLE.impor[f]!, {}, ['tgl_mdy']);
    expect.soft(tabel.kolom.find((k) => k.nama === 'tgl_mdy')!.tipeModel).toBe('text');
  });

  test('[lolos] berkas tanpa baris header: tidak ada baris yang hilang', async ({ page }) => {
    const f = 'a8_tanpa_header.csv';
    const { tabel } = await imporDanBaca(page, f);
    expect.soft(tabel.baris).toBe(ORACLE.impor[f]!.baris);
    expect.soft(Object.values(tabel.nilai).map((v) => String(v[0]))).toEqual(ORACLE.impor[f]!.baris_pertama);
  });

  test('[T02] titik sebagai pemisah ribuan tanpa desimal ("12.500") tidak boleh dibaca 12,5 diam-diam', async ({ page }) => {
    const f = 'a7_ribuan_tanpa_desimal.csv';
    const { tabel, pesan } = await imporDanBaca(page, f);
    await pilihTabel(page, 'T');
    await selGrid(page, 0);
    await bukti(page, 'T02', page.getByTestId('data-grid'));
    catat('A', 'T02', { tipe: tabel.kolom, contohHarga: tabel.nilai.harga!.slice(0, 6), mentah: ORACLE.impor[f]!.mentah, pesan });
    for (const kolom of ['harga', 'stok']) {
      const beda = bandingkanKolom(tabel.nilai[kolom], ORACLE.impor[f]!.kolom[kolom]!);
      const tetapTeks = tabel.kolom.find((k) => k.nama === kolom)!.tipeModel === 'text';
      const adaPeringatan = pesan.some((m) => /ribuan|desimal|periksa/i.test(m));
      // Lolos bila angkanya benar, atau kolom dibiarkan teks, atau pengguna diberi peringatan.
      expect.soft(beda.length === 0 || tetapTeks || adaPeringatan, `kolom ${kolom}: ${beda.join('; ')}`).toBe(true);
    }
  });

  test('[T04][T05] ID panjang: nilai tersimpan dan tampilan grid harus persis', async ({ page }) => {
    const f = 'a6_id_panjang.csv';
    const { tabel } = await imporDanBaca(page, f);
    const o = ORACLE.impor[f]!;
    expect.soft(tabel.baris).toBe(o.baris);
    const teks = (k: string) => tabel.nilai[k]!.slice(0, 5).map((v) => (typeof v === 'number' ? v.toFixed(0) : String(v)));
    expect.soft(teks('nik'), 'NIK tersimpan').toEqual(o.kolom.nik!.contoh);
    expect.soft(teks('no_rekening'), 'nomor rekening tersimpan').toEqual(o.kolom.no_rekening!.contoh);
    expect.soft(teks('no_resi'), '[T05] nomor resi 20 digit tersimpan').toEqual(o.kolom.no_resi!.contoh);
    expect.soft(teks('kode'), 'kode dengan nol di depan').toEqual(o.kolom.kode!.contoh);
    await pilihTabel(page, 'T');
    const b0 = await selGrid(page, 0);
    const b1 = await selGrid(page, 1);
    await bukti(page, 'T04', page.getByTestId('data-grid'));
    catat('A', 'T04', { grid: [b0, b1], oracle: [o.kolom.nik!.contoh!.slice(0, 2), o.kolom.no_rekening!.contoh!.slice(0, 2)] });
    expect.soft([b0[0], b1[0]], '[T04] NIK di grid').toEqual(o.kolom.nik!.contoh!.slice(0, 2));
    expect.soft([b0[1], b1[1]], '[T04] nomor rekening di grid').toEqual(o.kolom.no_rekening!.contoh!.slice(0, 2));
  });

  test('[T07][T08] CSV Windows-1252: dapat diimpor, atau galatnya menuntun ke opsi Encoding', async ({ page }) => {
    const f = 'a3_win1252.csv';
    const otomatis = await impor(page, dataFile(f), { nama: 'W', batal: true });
    catat('A', 'T08', { galat: otomatis.galatDialog });
    if (otomatis.galatDialog) {
      expect.soft(otomatis.galatDialog, '[T08] pesan galat tidak memuat potongan SQL').not.toMatch(/read_csv|LINE 1|sample_size/);
      expect.soft(otomatis.galatDialog, '[T08] pesan galat menyebut opsi Encoding').toMatch(/[Ee]ncoding/);
    }
    const pilihan = await (async () => {
      await page.getByTestId('import-input').setInputFiles(dataFile(f));
      const d = page.getByRole('dialog');
      const opsi = await d.locator('#imp-enc option').allTextContents();
      await d.getByRole('button', { name: 'Batal' }).click();
      return opsi;
    })();
    const latin = await impor(page, dataFile(f), {
      nama: 'W',
      atur: async (d) => {
        await d.locator('#imp-enc').selectOption(pilihan.some((x) => /1252/.test(x)) ? { label: pilihan.find((x) => /1252/.test(x))! } : 'latin-1');
      },
    });
    catat('A', 'T07', { pilihan, galat: latin.galatDialog, pesan: latin.pesan });
    expect.soft(latin.baris, `[T07] impor dengan encoding yang tersedia (${pilihan.join(', ')}): ${latin.galatDialog ?? ''}`).toBe(ORACLE.impor[f]!.baris);
  });

  test('[lolos] CSV Latin-1 murni dapat diimpor setelah memilih Latin-1', async ({ page }) => {
    const isi = ['id;nama;nilai', '1;Café Señor;10,5', '2;Müller & Söhne;20,25'].join('\r\n') + '\r\n';
    const h = await impor(page, berkasTeks('latin1.csv', Buffer.from(isi, 'latin1')), { nama: 'L', atur: async (d) => void (await d.locator('#imp-enc').selectOption('latin-1')) });
    expect.soft(h.baris).toBe(2);
    await pilihTabel(page, 'L');
    expect.soft(await selGrid(page, 0)).toEqual(['1', 'Café Señor', '10,5']);
  });

  test('[T09] CSV ekspor Excel dengan judul di atas header: header dapat ditentukan saat impor', async ({ page }) => {
    const f = 'a8_ekspor_excel.csv';
    const h = await impor(page, dataFile(f), { nama: 'E' });
    catat('A', 'T09-csv', h);
    expect.soft(h.pratinjau.map((k) => k.nama), 'nama kolom dari baris header yang sebenarnya').toEqual(expect.arrayContaining(['Kode', 'Nama Barang', 'Qty', 'Nilai']));
    expect.soft(h.baris, 'baris data tanpa judul').toBeLessThanOrEqual(Number(ORACLE.impor[f]!.baris_dengan_total));
  });

  test('[T11][T12][T13] angka dan tanggal kotor: tidak ada salah tafsir diam-diam; konversi dilaporkan', async ({ page }) => {
    const f = 'a4_kotor.csv';
    const o = ORACLE.impor[f]!;
    const { tabel } = await imporDanBaca(page, f);
    expect.soft(tabel.baris).toBe(o.baris);
    // Yang harus tetap benar tanpa campur tangan pengguna.
    for (const [nama, asli] of [['Tgl Slash', 'Tgl Slash'], ['Kode', 'Kode'], ['Nilai#1', 'Nilai'], ['Nilai#2', 'Nilai_1'], ['(tanpa nama)', 'column14']] as const) {
      expect.soft(bandingkanKolom(tabel.nilai[asli], o.kolom[nama]!), `kolom ${nama}`).toEqual([]);
    }
    expect.soft(tabel.nilai['ID Panjang']!.slice(0, 5).map(String), 'ID 18 digit tersimpan persis').toEqual(o.kolom['ID Panjang']!.contoh);
    await pilihTabel(page, 'T');
    const tipe = await tipeGrid(page);
    catat('A', 'a4-tipe', tipe);
    // Nilai kotor boleh tetap teks (terlihat), tetapi tidak boleh menjadi angka/tanggal yang keliru.
    for (const kolom of ['Nilai Rp', 'Persen', 'Saldo', 'Stok', 'Campur']) {
      const t = tabel.kolom.find((k) => k.nama === kolom)!;
      const benar = bandingkanKolom(tabel.nilai[kolom], o.kolom[kolom]!).length === 0;
      expect.soft(t.tipeModel === 'text' || benar, `kolom ${kolom} bertipe ${t.tipeModel}`).toBe(true);
    }
    expect.soft(tipe['Tgl ISO'], '[T12] tanggal ISO tanpa jam dikenali sebagai Tanggal').toMatch(/^Tanggal \[/);

    // Laporan konversi saat tipe diubah.
    const stok = await ubahTipe(page, 'Stok', 'Bilangan bulat', undefined, false);
    expect.soft(stok.status, '[lolos] "-", "N/A", "NULL" dilaporkan menjadi kosong').toMatch(/^53 nilai tidak dapat dikonversi/);
    const strip = await ubahTipe(page, 'Tgl Strip', 'Tanggal', '%d-%m-%Y', false);
    expect.soft(strip.status, '[lolos] dd-mm-yyyy dengan format eksplisit').toBe('Semua nilai dapat dikonversi.');
    const persen = await ubahTipe(page, 'Persen', 'Desimal', undefined, false);
    expect.soft(persen.status, '[T11] "12,5%" dapat dikonversi').toBe('Semua nilai dapat dikonversi.');
    const rp = await ubahTipe(page, 'Nilai Rp', 'Desimal', undefined, false);
    expect.soft(rp.status, '[T11] "Rp 1.234.567" dapat dikonversi').toBe('Semua nilai dapat dikonversi.');
    const panjang = await ubahTipe(page, 'Tgl Panjang', 'Tanggal', undefined, false);
    expect.soft(panjang.status, '[T13] "12 Januari 2024" dapat dikonversi').toBe('Semua nilai dapat dikonversi.');
    const serial = await ubahTipe(page, 'Tgl Serial', 'Tanggal', undefined, false);
    expect.soft(serial.status, '[T13] serial tanggal Excel dapat dikonversi').toBe('Semua nilai dapat dikonversi.');
    catat('A', 'a4-konversi', { stok, strip, persen, rp, panjang, serial });
  });

  test('[T03][T06] ubah tipe teks → desimal: "2.300" tidak boleh menjadi 2,3 diam-diam; grid ikut diperbarui', async ({ page }) => {
    const f = 'a4_kotor.csv';
    const o = ORACLE.impor[f]!;
    await impor(page, dataFile(f), { nama: 'K' });
    await pilihTabel(page, 'K');
    const sebelum = await selGrid(page, 0);
    const saldo = await ubahTipe(page, 'Saldo', 'Desimal');
    const sesudah = await selGrid(page, 0);
    const prof = (await profil(page)).find((r) => r.kolom === 'Saldo')!;
    await bukti(page, 'T03-T06');
    catat('A', 'T03', { laporan: saldo.status, profilSaldo: prof, oracle: o.kolom.Saldo, gridSebelum: sebelum.slice(0, 3), gridSesudah: sesudah.slice(0, 3) });
    // Oracle: maksimum 1.250.000. "2.300" (dua ribu tiga ratus) yang menjadi 2,3 membuat minimum 2,3.
    const nilaiSalah = Number(prof.min) === 2.3;
    const dilaporkan = /"2\.300"/.test(saldo.status);
    expect.soft(!nilaiSalah || dilaporkan, `[T03] Saldo min setelah konversi = ${prof.min}; laporan: ${saldo.status}`).toBe(true);
    // Baris pertama berisi "1.250.000" yang gagal dikonversi, jadi grid harus menampilkan (kosong).
    expect.soft(sesudah[2], '[T06] sel grid setelah konversi (nilai sebenarnya sudah kosong)').toBe('(kosong)');
  });
});

test.describe('A. Impor Excel dan JSON di bawah CSP produksi', () => {
  test('[T01] impor Excel (.xlsx) berhasil di build produksi', async ({ page }) => {
    const h = await impor(page, dataFile('x1_laporan.xlsx'), { nama: 'X' });
    await bukti(page, 'T01');
    catat('A', 'T01-excel', h);
    expect.soft(h.baris, `impor Excel: ${h.pesan.join(' | ')}`).toBe(ORACLE.excel.Data!.baris);
  });

  test('[T01] impor JSON berhasil di build produksi', async ({ page }) => {
    const h = await impor(page, berkasTeks('kecil.json', JSON.stringify([{ kota: 'Medan', nilai: 10 }, { kota: 'Palu', nilai: 5 }]), 'application/json'), { nama: 'J' });
    catat('A', 'T01-json', h);
    expect.soft(h.baris, `impor JSON: ${h.pesan.join(' | ')}`).toBe(2);
  });
});

test.describe('A. Perilaku parser Excel (CSP dilewati agar parser dapat diamati walau T01 belum diperbaiki)', () => {
  test.use({ bypassCSP: true });
  // Playwright tidak dapat melonggarkan larangan eval CSP di WebKit, jadi bagian ini hanya berjalan di Chromium.
  test.skip(({ browserName }) => browserName !== 'chromium', 'pelonggaran CSP untuk eval hanya tersedia di Chromium');

  async function imporSheet(page: Page, sheet: string, nama: string) {
    let daftar: string[] = [];
    const h = await impor(page, dataFile('x1_laporan.xlsx'), {
      nama,
      atur: async (d) => {
        daftar = await d.locator('#imp-sheet option').allTextContents();
        await d.locator('#imp-sheet').selectOption(sheet);
      },
    });
    return { h, daftar };
  }

  test('[lolos] sheet bersih: tanggal bertipe tanggal, kode teks, sel formula, sel kosong', async ({ page }) => {
    const { h } = await imporSheet(page, 'Data', 'X');
    expect(h.baris).toBe(ORACLE.excel.Data!.baris);
    const { buffer } = await simpanLaporan(page, { sertakanData: true });
    cocokkan(uraiLaporan(buffer).tabel.X!, ORACLE.excel.Data!);
  });

  test('[T09] sheet laporan: judul di atas header, sel gabungan, kolom kosong, baris total', async ({ page }) => {
    const o = ORACLE.excel.Laporan!;
    const { h } = await imporSheet(page, 'Laporan', 'X');
    await pilihTabel(page, 'X');
    await selGrid(page, 0);
    await bukti(page, 'T09');
    catat('A', 'T09-excel', h);
    expect.soft(h.pratinjau.map((k) => k.nama), 'nama kolom dari baris header yang sebenarnya (baris 4)').toEqual(expect.arrayContaining(['Wilayah', 'Bulan', 'Unit', 'Penjualan', 'Target']));
    expect.soft(h.baris, 'jumlah baris data (tanpa judul dan baris total)').toBe(o.baris);
    const { buffer } = await simpanLaporan(page, { sertakanData: true });
    const t = uraiLaporan(buffer).tabel.X!;
    const kolomPenjualan = t.nilai.Penjualan ?? t.nilai['Kolom 5'];
    const jumlah = (kolomPenjualan ?? []).map(Number).filter((v) => Number.isFinite(v)).reduce((a, b) => a + b, 0);
    catat('A', 'T09-excel-jumlah', { jumlahSemuaAngkaDiKolom: jumlah, oracle: o.kolom.Penjualan!.jumlah });
    // Baris total yang ikut terimpor menggandakan jumlah bila kolom dijumlahkan.
    expect.soft(jumlah, 'jumlah Penjualan tidak ikut menghitung baris TOTAL').toBe(o.kolom.Penjualan!.jumlah);
  });

  test('[T14] sheet tersembunyi diberi tanda di daftar sheet', async ({ page }) => {
    await page.getByTestId('import-input').setInputFiles(dataFile('x1_laporan.xlsx'));
    const d = page.getByRole('dialog');
    await expect(d.locator('#imp-sheet')).toBeVisible();
    const daftar = await d.locator('#imp-sheet option').allTextContents();
    await d.getByRole('button', { name: 'Batal' }).click();
    catat('A', 'T14', daftar);
    const rahasia = daftar.find((s) => s.startsWith('Rahasia'));
    expect.soft(rahasia === undefined || /tersembunyi|hidden/i.test(rahasia), `daftar sheet: ${daftar.join(', ')}`).toBe(true);
  });

  test('[T10] tipe campuran, ID, persen, waktu', async ({ page }) => {
    const o = ORACLE.excel.Tipe!;
    const { h } = await imporSheet(page, 'Tipe', 'X');
    expect(h.baris).toBe(o.baris);
    const { buffer } = await simpanLaporan(page, { sertakanData: true });
    const t = uraiLaporan(buffer).tabel.X!;
    for (const k of ['tgl_tanggal', 'kode_teks', 'id_teks', 'id_angka', 'persen']) expect.soft(bandingkanKolom(t.nilai[k], o.kolom[k]!), `kolom ${k}`).toEqual([]);
    expect.soft(t.nilai.aktif!.filter((v) => v === true).length).toBe((o.kolom.aktif as unknown as { benar: number }).benar);
    // Kolom campuran (tanggal bertipe + tanggal teks, angka + teks) tetap teks: terlihat, tidak ada yang hilang.
    expect.soft(t.kolom.find((k) => k.nama === 'tgl_campur')!.tipeModel).toBe('text');
    expect.soft(t.nilai.campur!.filter((v) => v === null).length, 'kolom campur tidak kehilangan nilai').toBe(0);
    await pilihTabel(page, 'X');
    await selGrid(page, 0);
    await bukti(page, 'T10', page.getByTestId('data-grid'));
    const waktu = t.nilai.waktu!.map(String).sort();
    catat('A', 'T10', { app: [waktu[0], waktu[waktu.length - 1]], oracle: o.kolom.waktu });
    expect.soft(waktu[0], '[T10] waktu paling awal').toBe(String(o.kolom.waktu!.min));
    expect.soft(waktu[waktu.length - 1], '[T10] waktu paling akhir').toBe(String(o.kolom.waktu!.maks));
  });
});
