#!/usr/bin/env node
/**
 * Membangkitkan dataset demo sintetis NusaBI secara deterministik (seed tetap) di datasets/sintetis/.
 * Jalankan: npm run datasets:sintetis
 *
 * - kunjungan-situs: kunjungan, transaksi, dan pendapatan harian toko daring per kanal dan perangkat
 *   (2023–2024) dengan peristiwa yang disisipkan dan dicatat (peristiwa.csv), untuk demo deteksi
 *   anomali dan insight (Sub-fase 3A) beserta kunci jawabannya.
 * - keuangan: bagan akun, unit, jurnal umum berpasangan (debit = kredit per nomor jurnal), dan
 *   anggaran bulanan, untuk template laporan keuangan (rencana Fase 3).
 * - persediaan: barang, gudang, stok awal, dan mutasi stok hasil simulasi harian (penerimaan dan
 *   susut per hari, pengeluaran penjualan per minggu; stok tidak pernah negatif), untuk template
 *   laporan persediaan (rencana Fase 3).
 * - tanya-jawab-nusamart: pertanyaan berbahasa Indonesia atas laporan contoh NusaMart beserta
 *   ekspresi measure dan jawaban yang dihitung langsung dari CSV, untuk demo dan evaluasi asisten
 *   bahasa alami (rencana Fase 3).
 *
 * Semua nama perusahaan, toko, dan orang bersifat fiktif.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATASETS, ROOT, days, iso, mulberry32, normal, poisson, readCsv, summary, writeCsv } from './bersama.mjs';

const OUT = join(DATASETS, 'sintetis');
const round = (v, step = 1) => Math.round(v / step) * step;
const writeMeta = (dir, meta, files) => writeFileSync(join(OUT, dir, 'meta.json'), JSON.stringify({ ...meta, berkas: files.map(summary) }, null, 2) + '\n');
const between = (d, a, b) => d >= a && d <= b;

// -----------------------------------------------------------------------------
// 1. Kunjungan situs harian dengan peristiwa yang disisipkan (Sub-fase 3A)
{
  const rand = mulberry32(20261120);
  const kanal = [
    ['Organik', 1800, 0.018],
    ['Iklan berbayar', 900, 0.025],
    ['Media sosial', 700, 0.012],
    ['Langsung', 600, 0.03],
    ['Email', 250, 0.035],
  ];
  const perangkat = [
    ['Seluler', 0.72],
    ['Desktop', 0.28],
  ];
  // Peristiwa: [mulai, selesai, kanal|null, perangkat|null, faktor kunjungan, faktor transaksi, jenis, keterangan]
  const peristiwa = [
    ['2023-03-14', '2023-03-14', null, null, 0.25, 0.1, 'Gangguan', 'Server tidak dapat diakses sekitar 18 jam'],
    ['2023-08-17', '2023-08-17', 'Iklan berbayar', null, 3, 3, 'Promo', 'Kampanye iklan Hari Kemerdekaan'],
    ['2023-11-11', '2023-11-11', null, null, 1.8, 2.5, 'Terencana', 'Hari belanja 11.11'],
    ['2024-02-20', '2024-02-20', 'Langsung', 'Desktop', 6, 1, 'Lalu lintas bot', 'Kunjungan bot tanpa transaksi'],
    ['2024-06-03', '2024-06-05', 'Email', null, 0, 0, 'Data hilang', 'Pelacakan kanal email rusak; tercatat 0'],
    ['2024-09-10', '2024-09-10', null, null, 1, 0.2, 'Gangguan', 'Gerbang pembayaran gagal; kunjungan normal'],
    ['2024-12-12', '2024-12-12', null, null, 2, 2.8, 'Terencana', 'Hari belanja 12.12'],
  ];
  const ramadan = [
    ['2023-03-23', '2023-04-21'],
    ['2024-03-11', '2024-04-09'],
  ];
  const rows = [];
  for (const d of days('2023-01-01', '2024-12-31')) {
    const t = iso(d);
    const dayIndex = (d.getTime() - Date.UTC(2023, 0, 1)) / 86_400_000;
    const trend = 1 + 0.25 * (dayIndex / 365);
    const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6;
    const musim = ramadan.some(([a, b]) => between(t, a, b)) ? 1.2 : 1;
    for (const [k, base, conv] of kanal) {
      for (const [p, share] of perangkat) {
        const week = weekend ? (p === 'Seluler' ? 1.15 : 0.8) : 1;
        let fv = 1;
        let ft = 1;
        for (const [a, b, ek, ep, fk, fx] of peristiwa) {
          if (between(t, a, b) && (!ek || ek === k) && (!ep || ep === p)) {
            fv *= fk;
            ft *= fx;
          }
        }
        const noise = Math.exp(0.08 * normal(rand));
        const kunjungan = Math.round(base * share * trend * week * musim * noise * fv);
        // Lalu lintas bot tidak menambah transaksi: transaksi mengikuti kunjungan tanpa faktor bot.
        const basisTransaksi = (kunjungan / Math.max(fv, 1e-9)) * (fv === 0 ? 0 : 1);
        const transaksi = poisson(rand, basisTransaksi * conv * ft * (musim > 1 ? 1.1 : 1));
        const pendapatan = transaksi ? round(transaksi * 350_000 * Math.exp(0.15 * normal(rand)), 1000) : 0;
        rows.push([t, k, p, kunjungan, transaksi, pendapatan]);
      }
    }
  }
  const f1 = writeCsv(join(OUT, 'kunjungan-situs', 'kunjungan_harian.csv'), ['tanggal', 'kanal', 'perangkat', 'kunjungan', 'transaksi', 'pendapatan'], rows);
  const f2 = writeCsv(
    join(OUT, 'kunjungan-situs', 'peristiwa.csv'),
    ['tanggal_mulai', 'tanggal_selesai', 'kanal', 'perangkat', 'faktor_kunjungan', 'faktor_transaksi', 'jenis', 'keterangan'],
    peristiwa.map(([a, b, k, p, fk, fx, j, ket]) => [a, b, k ?? 'Semua', p ?? 'Semua', fk, fx, j, ket]),
  );
  writeMeta(
    'kunjungan-situs',
    {
      id: 'kunjungan-situs',
      judul: 'Kunjungan situs toko daring harian dengan peristiwa yang disisipkan',
      bidang: 'Analitik web dan e-commerce',
      jenis: 'sintetis',
      fase: 'Sub-fase 3A (deteksi anomali dan insight)',
      lisensi: 'CC0 1.0 (data sintetis NusaBI)',
    },
    [f1, f2],
  );
}

// -----------------------------------------------------------------------------
// 2. Keuangan: bagan akun, unit, jurnal umum, anggaran (template keuangan)
{
  const rand = mulberry32(20261121);
  const akun = [
    ['1-101', 'Kas dan Bank', 'Aset', 'Neraca', 'Debit'],
    ['1-102', 'Piutang Usaha', 'Aset', 'Neraca', 'Debit'],
    ['1-201', 'Persediaan', 'Aset', 'Neraca', 'Debit'],
    ['2-101', 'Utang Usaha', 'Liabilitas', 'Neraca', 'Kredit'],
    ['3-101', 'Modal Disetor', 'Ekuitas', 'Neraca', 'Kredit'],
    ['4-101', 'Penjualan Produk', 'Pendapatan', 'Laba Rugi', 'Kredit'],
    ['4-102', 'Pendapatan Jasa Pelatihan', 'Pendapatan', 'Laba Rugi', 'Kredit'],
    ['5-101', 'Harga Pokok Penjualan', 'Beban Pokok', 'Laba Rugi', 'Debit'],
    ['6-101', 'Beban Gaji', 'Beban Operasional', 'Laba Rugi', 'Debit'],
    ['6-102', 'Beban Sewa', 'Beban Operasional', 'Laba Rugi', 'Debit'],
    ['6-103', 'Beban Listrik dan Air', 'Beban Operasional', 'Laba Rugi', 'Debit'],
    ['6-104', 'Beban Pemasaran', 'Beban Operasional', 'Laba Rugi', 'Debit'],
    ['6-105', 'Beban Perjalanan Dinas', 'Beban Operasional', 'Laba Rugi', 'Debit'],
    ['6-106', 'Beban Pemeliharaan', 'Beban Operasional', 'Laba Rugi', 'Debit'],
  ];
  const unit = [
    ['U01', 'Kantor Pusat', 'Jakarta', 1.6],
    ['U02', 'Cabang Bandung', 'Bandung', 0.9],
    ['U03', 'Cabang Surabaya', 'Surabaya', 1.1],
    ['U04', 'Cabang Medan', 'Medan', 0.8],
    ['U05', 'Cabang Makassar', 'Makassar', 0.7],
  ];
  // Beban bulanan dasar per unit (dikalikan skala unit): [akun, rata-rata, hari pencatatan, uraian]
  const beban = [
    ['6-101', 85_000_000, 28, 'Gaji karyawan'],
    ['6-102', 30_000_000, 2, 'Sewa tempat'],
    ['6-103', 7_500_000, 10, 'Tagihan listrik dan air'],
    ['6-104', 15_000_000, 15, 'Kegiatan pemasaran'],
    ['6-105', 6_000_000, 20, 'Perjalanan dinas'],
    ['6-106', 5_000_000, 22, 'Pemeliharaan peralatan'],
  ];
  const months = [];
  for (const y of [2023, 2024]) for (let m = 1; m <= 12; m++) months.push([y, m]);
  const musimPenjualan = [0.9, 0.85, 1.0, 1.15, 1.0, 0.95, 1.0, 1.05, 0.95, 1.0, 1.1, 1.4];
  const jurnal = [];
  const anggaran = [];
  let seq = 0;
  const entry = (tanggal, kodeUnit, uraian, lines) => {
    seq++;
    const no = `JU-${tanggal.slice(0, 4)}-${String(seq).padStart(5, '0')}`;
    const debit = lines.reduce((s, l) => s + l[1], 0);
    const kredit = lines.reduce((s, l) => s + l[2], 0);
    if (debit !== kredit) throw new Error(`jurnal tidak seimbang ${no}`);
    for (const [kodeAkun, d, k] of lines) jurnal.push([no, tanggal, kodeUnit, kodeAkun, uraian, d, k]);
  };
  const date = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
  entry('2023-01-02', 'U01', 'Setoran modal awal', [
    ['1-101', 5_000_000_000, 0],
    ['3-101', 0, 5_000_000_000],
  ]);
  for (const [y, m] of months) {
    const growth = y === 2024 ? 1.12 : 1;
    for (const [kodeUnit, , , skala] of unit) {
      // Penjualan empat kali sebulan (tunai 40%, kredit 60%) dan harga pokok 58%.
      let penjualanBulan = 0;
      for (const hari of [7, 14, 21, 28]) {
        let nilai = 120_000_000 * skala * growth * musimPenjualan[m - 1] * Math.exp(0.1 * normal(rand));
        // Cabang Medan tutup dua minggu untuk renovasi pada April 2023.
        if (kodeUnit === 'U04' && y === 2023 && m === 4 && hari <= 14) nilai = 0;
        nilai = round(nilai, 1000);
        if (!nilai) continue;
        penjualanBulan += nilai;
        const tunai = round(nilai * 0.4, 1000);
        const tanggal = date(y, m, hari);
        entry(tanggal, kodeUnit, 'Penjualan produk', [
          ['1-101', tunai, 0],
          ['1-102', nilai - tunai, 0],
          ['4-101', 0, nilai],
        ]);
        const hpp = round(nilai * 0.58, 1000);
        entry(tanggal, kodeUnit, 'Harga pokok penjualan', [
          ['5-101', hpp, 0],
          ['1-201', 0, hpp],
        ]);
      }
      // Pelunasan piutang bulan berjalan, pembelian persediaan, dan pembayaran utang.
      const pelunasan = round(penjualanBulan * 0.6 * 0.95, 1000);
      if (pelunasan) entry(date(y, m, 25), kodeUnit, 'Pelunasan piutang pelanggan', [['1-101', pelunasan, 0], ['1-102', 0, pelunasan]]);
      const pembelian = round(penjualanBulan * 0.6, 1000);
      if (pembelian) {
        entry(date(y, m, 5), kodeUnit, 'Pembelian persediaan', [['1-201', pembelian, 0], ['2-101', 0, pembelian]]);
        entry(date(y, m, 26), kodeUnit, 'Pembayaran utang pemasok', [['2-101', pembelian, 0], ['1-101', 0, pembelian]]);
      }
      // Pendapatan jasa pelatihan barista (hanya pusat dan Surabaya).
      if (kodeUnit === 'U01' || kodeUnit === 'U03') {
        const jasa = round(18_000_000 * skala * Math.exp(0.2 * normal(rand)), 1000);
        entry(date(y, m, 18), kodeUnit, 'Pelatihan barista', [['1-101', jasa, 0], ['4-102', 0, jasa]]);
      }
      for (const [kodeAkun, rata, hari, uraian] of beban) {
        let nilai = rata * skala * (kodeAkun === '6-101' && y === 2024 ? 1.08 : 1) * Math.exp(0.06 * normal(rand));
        let ket = uraian;
        // Peristiwa tidak biasa (dicatat di README dataset).
        if (kodeUnit === 'U03' && y === 2024 && m === 7 && kodeAkun === '6-106') {
          nilai = 180_000_000;
          ket = 'Renovasi besar ruang produksi';
        }
        if (kodeUnit === 'U01' && y === 2024 && m === 11 && kodeAkun === '6-104') {
          nilai *= 4;
          ket = 'Kampanye pemasaran akhir tahun';
        }
        nilai = round(nilai, 1000);
        entry(date(y, m, hari), kodeUnit, ket, [[kodeAkun, nilai, 0], ['1-101', 0, nilai]]);
      }
      // Anggaran akun laba rugi: rencana tanpa peristiwa tidak biasa, dibulatkan ke juta.
      const rencanaPenjualan = 4 * 120_000_000 * skala * growth * musimPenjualan[m - 1];
      const plan = [
        ['4-101', rencanaPenjualan],
        ...(kodeUnit === 'U01' || kodeUnit === 'U03' ? [['4-102', 18_000_000 * skala]] : []),
        ['5-101', rencanaPenjualan * 0.58],
        ...beban.map(([kodeAkun, rata]) => [kodeAkun, rata * skala * (kodeAkun === '6-101' && y === 2024 ? 1.08 : 1)]),
      ];
      for (const [kodeAkun, nilai] of plan) anggaran.push([y, m, kodeUnit, kodeAkun, round(nilai * (0.97 + rand() * 0.06), 1_000_000)]);
    }
  }
  jurnal.sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dir = join(OUT, 'keuangan');
  const files = [
    writeCsv(join(dir, 'akun.csv'), ['kode_akun', 'nama_akun', 'kelompok', 'laporan', 'saldo_normal'], akun),
    writeCsv(join(dir, 'unit.csv'), ['kode_unit', 'nama_unit', 'kota'], unit.map((u) => u.slice(0, 3))),
    writeCsv(join(dir, 'jurnal.csv'), ['no_jurnal', 'tanggal', 'kode_unit', 'kode_akun', 'uraian', 'debit', 'kredit'], jurnal),
    writeCsv(join(dir, 'anggaran.csv'), ['tahun', 'bulan', 'kode_unit', 'kode_akun', 'anggaran'], anggaran),
  ];
  writeMeta(
    'keuangan',
    { id: 'keuangan', judul: 'Jurnal umum, bagan akun, dan anggaran perusahaan kopi fiktif', bidang: 'Akuntansi dan keuangan', jenis: 'sintetis', fase: 'Rencana Fase 3: template laporan keuangan', lisensi: 'CC0 1.0 (data sintetis NusaBI)' },
    files,
  );
}

// -----------------------------------------------------------------------------
// 3. Persediaan: barang, gudang, stok awal, mutasi harian (template persediaan)
{
  const rand = mulberry32(20261122);
  // [kode, nama, kategori, satuan, harga pokok, permintaan harian rata-rata per gudang]
  const barang = [
    ['B01', 'Biji Kopi Arabika Gayo', 'Bahan Baku', 'kg', 185_000, 6],
    ['B02', 'Biji Kopi Robusta Lampung', 'Bahan Baku', 'kg', 95_000, 8],
    ['B03', 'Gula Aren Cair', 'Bahan Baku', 'liter', 38_000, 10],
    ['B04', 'Susu UHT 1 L', 'Bahan Baku', 'karton', 210_000, 3],
    ['B05', 'Cokelat Bubuk', 'Bahan Baku', 'kg', 120_000, 2],
    ['K01', 'Gelas Plastik 16 oz', 'Kemasan', 'pak', 45_000, 9],
    ['K02', 'Tutup Gelas', 'Kemasan', 'pak', 25_000, 9],
    ['K03', 'Sedotan Kertas', 'Kemasan', 'pak', 18_000, 6],
    ['K04', 'Kantong Kertas', 'Kemasan', 'pak', 30_000, 4],
    ['P01', 'Kopi Bubuk Arabika 250 g', 'Produk Jadi', 'bungkus', 62_000, 12],
    ['P02', 'Kopi Bubuk Robusta 250 g', 'Produk Jadi', 'bungkus', 35_000, 15],
    ['P03', 'Kopi Susu Botol 250 ml', 'Produk Jadi', 'botol', 9_500, 40],
    ['P04', 'Kopi Dingin Kaleng', 'Produk Jadi', 'kaleng', 8_000, 25],
    ['P05', 'Drip Bag Isi 10', 'Produk Jadi', 'kotak', 48_000, 5],
    ['P06', 'Sirup Vanila', 'Bahan Baku', 'botol', 75_000, 2],
    ['P07', 'Paket Hadiah Kopi', 'Produk Jadi', 'paket', 150_000, 1],
  ];
  const gudang = [
    ['G01', 'Gudang Cakung', 'Jakarta', 'Jawa', 1.4],
    ['G02', 'Gudang Rungkut', 'Surabaya', 'Jawa', 1.0],
    ['G03', 'Gudang Belawan', 'Medan', 'Sumatera', 0.7],
    ['G04', 'Gudang Tallo', 'Makassar', 'Sulawesi', 0.6],
  ];
  const stokAwal = [];
  const mutasi = [];
  let dok = 0;
  const tanggal = days('2023-01-01', '2024-12-31').map(iso);
  for (const [kg, , , , skalaG] of gudang) {
    for (const [kb, , , , harga, rata] of barang) {
      const mean = rata * skalaG;
      const rop = Math.ceil(mean * 7); // titik pesan ulang: kebutuhan sekitar seminggu
      const qty = Math.ceil(mean * 21); // jumlah pesan: kebutuhan sekitar tiga minggu
      let stok = Math.ceil(mean * 14);
      stokAwal.push([kg, kb, '2023-01-01', stok]);
      let tiba = null; // [indeks hari tiba, jumlah]
      let mingguan = 0;
      tanggal.forEach((t, i) => {
        const record = (jenis, masuk, keluar) => {
          dok++;
          mutasi.push([t, `DOK-${String(dok).padStart(6, '0')}`, kg, kb, jenis, masuk, keluar, (masuk - keluar) * harga]);
        };
        if (tiba && tiba[0] === i) {
          stok += tiba[1];
          record('Penerimaan pembelian', tiba[1], 0);
          tiba = null;
        }
        const bulan = Number(t.slice(5, 7));
        let m = mean * (bulan === 12 ? 1.35 : 1) * (t >= '2024-01-01' ? 1.1 : 1);
        // Promo kopi botol di Medan, September 2023.
        if (kg === 'G03' && kb === 'P03' && t.startsWith('2023-09')) m *= 3;
        const permintaan = poisson(rand, m);
        const keluar = Math.min(permintaan, stok);
        stok -= keluar;
        mingguan += keluar;
        // Pengeluaran penjualan dicatat per minggu (Senin–Minggu) pada hari Minggu atau hari terakhir
        // data. Simulasi tetap harian, sehingga saldo tercatat tidak pernah di bawah stok sebenarnya.
        if ((new Date(`${t}T00:00:00Z`).getUTCDay() === 0 || i + 1 === tanggal.length) && mingguan > 0) {
          record('Pengeluaran penjualan', 0, mingguan);
          mingguan = 0;
        }
        // Retur pelanggan sesekali (produk jadi).
        if (kb.startsWith('P') && rand() < 0.01) {
          const r = 1 + Math.floor(rand() * 3);
          stok += r;
          record('Retur pelanggan', r, 0);
        }
        // Susut akhir bulan (rusak/kedaluwarsa) sekitar 0,5% stok.
        const akhirBulan = i + 1 === tanggal.length || tanggal[i + 1].slice(5, 7) !== t.slice(5, 7);
        let susut = akhirBulan ? Math.floor(stok * 0.005 * (0.5 + rand())) : 0;
        // Banjir di Gudang Tallo, 20 Mei 2024: 40% stok rusak.
        if (kg === 'G04' && t === '2024-05-20') susut = Math.floor(stok * 0.4);
        if (susut > 0) {
          stok -= susut;
          record('Penyesuaian susut', 0, susut);
        }
        if (stok <= rop && !tiba) tiba = [i + 3 + Math.floor(rand() * 5), qty];
      });
    }
  }
  const dir = join(OUT, 'persediaan');
  const files = [
    writeCsv(
      join(dir, 'barang.csv'),
      ['kode_barang', 'nama_barang', 'kategori', 'satuan', 'harga_pokok', 'titik_pesan_ulang_per_gudang'],
      barang.map(([kode, nama, kat, sat, harga, rata]) => [kode, nama, kat, sat, harga, Math.ceil(rata * 7)]),
    ),
    writeCsv(join(dir, 'gudang.csv'), ['kode_gudang', 'nama_gudang', 'kota', 'pulau'], gudang.map((g) => g.slice(0, 4))),
    writeCsv(join(dir, 'stok_awal.csv'), ['kode_gudang', 'kode_barang', 'tanggal', 'jumlah'], stokAwal),
    writeCsv(join(dir, 'mutasi.csv'), ['tanggal', 'no_dokumen', 'kode_gudang', 'kode_barang', 'jenis', 'masuk', 'keluar', 'nilai'], mutasi),
  ];
  writeMeta(
    'persediaan',
    { id: 'persediaan', judul: 'Mutasi stok empat gudang perusahaan kopi fiktif', bidang: 'Rantai pasok dan persediaan', jenis: 'sintetis', fase: 'Rencana Fase 3: template laporan persediaan', lisensi: 'CC0 1.0 (data sintetis NusaBI)' },
    files,
  );
}

// -----------------------------------------------------------------------------
// 4. Tanya-jawab atas laporan contoh NusaMart (asisten bahasa alami)
{
  const S = join(ROOT, 'samples');
  const penjualan = readCsv(join(S, 'penjualan.csv'));
  const produk = new Map(readCsv(join(S, 'produk.csv')).map((p) => [p.id_produk, p]));
  const toko = new Map(readCsv(join(S, 'toko.csv')).map((t) => [t.id_toko, t]));
  const target = readCsv(join(S, 'target.csv'));
  const year = (r) => Number(r.tanggal.slice(0, 4));
  const month = (r) => Number(r.tanggal.slice(5, 7));
  const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
  const nilai = (r) => Number(r.nilai_penjualan);
  const where = (...preds) => penjualan.filter((r) => preds.every((p) => p(r)));
  const kategori = (k) => (r) => produk.get(r.id_produk)?.kategori === k;
  const sub = (k) => (r) => produk.get(r.id_produk)?.subkategori === k;
  const pulau = (k) => (r) => toko.get(r.id_toko)?.pulau === k;
  const tahun = (y) => (r) => year(r) === y;
  const bulan = (m) => (r) => month(r) === m;
  const s23 = sum(where(tahun(2023)), nilai);
  const s24 = sum(where(tahun(2024)), nilai);
  const jawa = where(pulau('Jawa'));
  const target24 = sum(
    target.filter((r) => r.tanggal.startsWith('2024')),
    (r) => Number(r.target_penjualan),
  );
  const tanya = [
    ['Berapa total penjualan seluruh periode?', '[Total Penjualan]', sum(penjualan, nilai), 'rupiah'],
    ['Berapa total penjualan tahun 2024?', 'CALCULATE([Total Penjualan], Kalender[tahun] = 2024)', s24, 'rupiah'],
    ['Berapa jumlah transaksi pada 2023?', 'CALCULATE([Jumlah Transaksi], Kalender[tahun] = 2023)', where(tahun(2023)).length, 'transaksi'],
    ['Berapa penjualan kategori Elektronik tahun 2024?', 'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik", Kalender[tahun] = 2024)', sum(where(kategori('Elektronik'), tahun(2024)), nilai), 'rupiah'],
    ['Berapa rata-rata nilai per transaksi di Pulau Jawa?', 'CALCULATE([Rata-rata per Transaksi], Toko[pulau] = "Jawa")', sum(jawa, nilai) / jawa.length, 'rupiah'],
    ['Berapa unit kopi yang terjual?', 'CALCULATE([Unit Terjual], Produk[subkategori] = "Kopi")', sum(where(sub('Kopi')), (r) => Number(r.jumlah)), 'unit'],
    ['Berapa pertumbuhan penjualan 2024 dibanding 2023?', 'DIVIDE(CALCULATE([Total Penjualan], Kalender[tahun] = 2024) - CALCULATE([Total Penjualan], Kalender[tahun] = 2023), CALCULATE([Total Penjualan], Kalender[tahun] = 2023))', (s24 - s23) / s23, 'rasio'],
    ['Berapa penjualan bulan Desember 2024?', 'CALCULATE([Total Penjualan], Kalender[tahun] = 2024, Kalender[bulan] = 12)', sum(where(tahun(2024), bulan(12)), nilai), 'rupiah'],
    ['Berapa toko yang bertransaksi pada Maret 2024?', 'CALCULATE([Toko Aktif], Kalender[tahun] = 2024, Kalender[bulan] = 3)', new Set(where(tahun(2024), bulan(3)).map((r) => r.id_toko)).size, 'toko'],
    ['Berapa total diskon yang diberikan tahun 2024?', 'CALCULATE([Total Diskon], Kalender[tahun] = 2024)', sum(where(tahun(2024)), (r) => Number(r.jumlah) * Number(r.harga_satuan) - nilai(r)), 'rupiah'],
    ['Berapa penjualan yang dibayar dengan QRIS?', 'CALCULATE([Total Penjualan], Penjualan[metode_bayar] = "QRIS")', sum(where((r) => r.metode_bayar === 'QRIS'), nilai), 'rupiah'],
    ['Berapa capaian target penjualan tahun 2024?', 'CALCULATE([Capaian Target], Kalender[tahun] = 2024)', s24 / target24, 'rasio'],
    ['Berapa penjualan NusaMart Kemang tahun 2024?', 'CALCULATE([Total Penjualan], Toko[nama_toko] = "NusaMart Kemang", Kalender[tahun] = 2024)', sum(where((r) => toko.get(r.id_toko)?.nama_toko === 'NusaMart Kemang', tahun(2024)), nilai), 'rupiah'],
  ];
  const dir = join(OUT, 'tanya-jawab-nusamart');
  const f = writeCsv(
    join(dir, 'pertanyaan.csv'),
    ['id', 'pertanyaan', 'ekspresi_measure', 'jawaban', 'satuan'],
    tanya.map(([q, expr, ans, unitName], i) => [`Q${String(i + 1).padStart(2, '0')}`, q, expr, Number.isInteger(ans) ? ans : Number(ans.toPrecision(15)), unitName]),
  );
  writeMeta(
    'tanya-jawab-nusamart',
    {
      id: 'tanya-jawab-nusamart',
      judul: 'Pertanyaan bahasa Indonesia atas laporan contoh NusaMart beserta jawaban',
      bidang: 'Ritel (evaluasi asisten bahasa alami)',
      jenis: 'sintetis',
      fase: 'Rencana Fase 3: asisten bahasa alami',
      lisensi: 'CC0 1.0 (data sintetis NusaBI)',
    },
    [f],
  );
}

console.log('Dataset sintetis ditulis ke datasets/sintetis/.');
