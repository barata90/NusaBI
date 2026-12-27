#!/usr/bin/env node
/**
 * Membuat dataset contoh sintetis NusaBI secara deterministik (seed tetap) di folder samples/.
 * Jalankan: npm run samples
 *
 * Skema bintang: Penjualan & Target (fakta) → Kalender, Produk, Toko (dimensi).
 * Tiga transaksi sengaja memakai kode produk yang tidak ada (P099) untuk mendemonstrasikan
 * peringatan integritas referensial di tampilan Model.
 *
 * Fase 2A: laporan contoh memuat Toko dari toko_mentah.csv (data kotor) dan Target dari
 * target_bulanan.csv (format lebar), lalu membersihkannya dengan langkah transformasi sehingga
 * hasil akhirnya identik dengan toko.csv dan target.csv. Kedua file bersih tetap dibuat sebagai
 * acuan uji dan untuk laporan format versi 1 (uji migrasi).
 *
 * Sub-fase 2B: tabel Kalender ditandai sebagai tabel tanggal dan laporan memuat halaman
 * "Time Intelligence" (YTD, tahun lalu, pertumbuhan YoY, rata-rata bergerak, porsi terhadap total visual).
 *
 * Sub-fase 2C-1: format laporan versi 4. Halaman "Format & Navigasi" memperlihatkan format
 * kondisional (data bar, ikon, aturan warna, gradasi matriks dengan subtotal), tombol navigasi,
 * dan bookmark ("Elektronik 2024", "Tren kuartal 2024", "Format tanpa filter").
 *
 * Sub-fase 2C-2: format laporan versi 5. Halaman "Visual Lanjutan" memuat gauge, funnel, peta
 * choropleth, waterfall dengan subtotal per pulau, treemap bertingkat, dan heatmap. GeoJSON
 * contoh (wilayah-sederhana.geojson) digambar tangan sebagai bentuk kasar yang sangat
 * disederhanakan; bukan data peta atau batas wilayah resmi.
 *
 * Sub-fase 2D-1: format laporan versi 6. Halaman "Filter & Interaksi" memakai filter tingkat
 * halaman (tahun berjalan dengan tanggal acuan 31 Des 2024, serta filter tersembunyi dan terkunci
 * yang membuang kode produk P099), filter Top N tingkat visual, slicer kategori yang disinkronkan
 * dengan slicer di halaman Ringkasan, pai dan treemap dengan kategori "Lainnya", serta bookmark
 * "Top 3 produk" yang menyimpan filter. Kolom kunci Penjualan dan measure bantu gauge
 * disembunyikan dari panel field; kartu filter Pulau tingkat laporan disediakan tanpa pilihan.
 *
 * Sub-fase 2D-2: format laporan versi 7. Halaman "Fungsi Lanjutan" (sort by column, USERELATIONSHIP,
 * VAR, context transition, ENDOFMONTH/NEXTMONTH, CALCULATETABLE).
 *
 * Sub-fase 3A: format laporan versi 9. Halaman "Insight" memuat visual Insight otomatis (Total
 * Penjualan bulanan dengan empat dimensi; Rata-rata per Transaksi per kuartal sebagai contoh measure
 * tidak aditif), grafik garis bulanan dan harian dengan deteksi anomali, serta slicer pulau. Data
 * CSV tidak berubah.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'samples');
mkdirSync(root, { recursive: true });

// PRNG mulberry32 agar hasil identik di setiap mesin.
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20240817);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const weighted = (items) => {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rand() * total;
  for (const [v, w] of items) {
    if ((r -= w) <= 0) return v;
  }
  return items[items.length - 1][0];
};

const csv = (rows) =>
  rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null || v === undefined ? '' : String(v);
          // Spasi di awal/akhir dikutip agar tidak bergantung pada perilaku trim pembaca CSV.
          return /[",\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\n') + '\n';

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

// --- Kalender -----------------------------------------------------------------
const days = [];
for (let d = new Date(Date.UTC(2023, 0, 1)); d <= new Date(Date.UTC(2024, 11, 31)); d = new Date(d.getTime() + 86400000)) days.push(d);
const kalender = [['tanggal', 'tahun', 'kuartal', 'bulan', 'nama_bulan', 'akhir_pekan']];
for (const d of days) {
  const m = d.getUTCMonth();
  const dow = d.getUTCDay();
  kalender.push([iso(d), d.getUTCFullYear(), `K${Math.floor(m / 3) + 1}`, m + 1, BULAN[m], dow === 0 || dow === 6]);
}

// --- Produk -------------------------------------------------------------------
const katalog = [
  ['Elektronik', 'Ponsel', [['Ponsel Nusa A5', 2_499_000], ['Ponsel Nusa X9', 5_299_000], ['Ponsel Lite 3', 1_599_000]]],
  ['Elektronik', 'Laptop', [['Laptop Rinjani 14', 8_999_000], ['Laptop Bromo 15', 11_499_000]]],
  ['Elektronik', 'Aksesori', [['Earbud Nirkabel', 399_000], ['Pengisi Daya 33W', 189_000], ['Powerbank 10.000 mAh', 249_000]]],
  ['Pakaian', 'Batik', [['Kemeja Batik Parang', 289_000], ['Kemeja Batik Kawung', 319_000], ['Kain Batik Tulis', 750_000]]],
  ['Pakaian', 'Kaos', [['Kaos Polos', 79_000], ['Kaos Grafis', 99_000]]],
  ['Pakaian', 'Jaket', [['Jaket Hujan', 259_000], ['Jaket Denim', 349_000]]],
  ['Makanan & Minuman', 'Kopi', [['Kopi Gayo 250 g', 95_000], ['Kopi Toraja 250 g', 105_000], ['Kopi Kintamani 250 g', 99_000]]],
  ['Makanan & Minuman', 'Teh', [['Teh Melati 100 g', 28_000], ['Teh Hijau 100 g', 32_000]]],
  ['Makanan & Minuman', 'Camilan', [['Keripik Singkong', 18_000], ['Kacang Mete 200 g', 65_000], ['Rengginang', 22_000]]],
  ['Rumah Tangga', 'Dapur', [['Wajan Antilengket', 219_000], ['Set Pisau', 159_000]]],
  ['Rumah Tangga', 'Kebersihan', [['Sabun Cuci 1 L', 24_000], ['Sapu Ijuk', 35_000]]],
];
const produk = [['id_produk', 'nama_produk', 'kategori', 'subkategori', 'harga_satuan']];
const produkList = [];
let pid = 1;
for (const [kategori, sub, items] of katalog) {
  for (const [nama, harga] of items) {
    const id = `P${String(pid++).padStart(3, '0')}`;
    produk.push([id, nama, kategori, sub, harga]);
    produkList.push({ id, kategori, harga });
  }
}

// --- Toko ---------------------------------------------------------------------
const tokoList = [
  ['T01', 'NusaMart Kemang', 'Jakarta Selatan', 'DKI Jakarta', 'Jawa', '2019-03-01', 1.6],
  ['T02', 'NusaMart Dago', 'Bandung', 'Jawa Barat', 'Jawa', '2019-08-15', 1.1],
  ['T03', 'NusaMart Tunjungan', 'Surabaya', 'Jawa Timur', 'Jawa', '2020-01-10', 1.3],
  ['T04', 'NusaMart Simpang Lima', 'Semarang', 'Jawa Tengah', 'Jawa', '2020-06-01', 0.9],
  ['T05', 'NusaMart Malioboro', 'Yogyakarta', 'DI Yogyakarta', 'Jawa', '2021-02-20', 0.8],
  ['T06', 'NusaMart Kesawan', 'Medan', 'Sumatera Utara', 'Sumatera', '2020-11-11', 1.0],
  ['T07', 'NusaMart Ampera', 'Palembang', 'Sumatera Selatan', 'Sumatera', '2021-09-01', 0.7],
  ['T08', 'NusaMart Peunayong', 'Banda Aceh', 'Aceh', 'Sumatera', '2022-04-04', 0.5],
  ['T09', 'NusaMart Losari', 'Makassar', 'Sulawesi Selatan', 'Sulawesi', '2021-05-05', 0.8],
  ['T10', 'NusaMart Boulevard', 'Manado', 'Sulawesi Utara', 'Sulawesi', '2022-08-17', 0.5],
  ['T11', 'NusaMart Kuta', 'Badung', 'Bali', 'Bali & Nusa Tenggara', '2020-03-03', 0.9],
  ['T12', 'NusaMart Klandasan', 'Balikpapan', 'Kalimantan Timur', 'Kalimantan', '2021-12-12', 0.6],
];
const toko = [['id_toko', 'nama_toko', 'kota', 'provinsi', 'pulau', 'tanggal_buka'], ...tokoList.map((t) => t.slice(0, 6))];

// Versi "ekspor sistem lama": kota dan provinsi digabung, tanggal ditulis dd/mm/yyyy, spasi
// berlebih pada nama, satu baris kosong, dan satu baris ganda yang hanya berbeda spasi.
const tglTeks = (isoDate) => isoDate.split('-').reverse().join('/');
const tokoMentah = [['Kode Toko', 'Nama Toko', 'Lokasi', 'Pulau', 'Tgl Buka']];
tokoList.forEach((t, i) => {
  const row = [t[0], i % 4 === 1 ? `  ${t[1]} ` : t[1], `${t[2]}, ${t[3]}`, t[4], tglTeks(t[5])];
  tokoMentah.push(row);
  if (i === 5) tokoMentah.push(['', '', '', '', '']);
  if (i === 7) tokoMentah.push([t[0], `${t[1]}   `, row[2], row[3], row[4]]);
});

// --- Penjualan ----------------------------------------------------------------
// Musiman: Desember dan bulan Ramadan/Lebaran (Mar–Apr 2023, Mar–Apr 2024) lebih ramai; 2024 tumbuh ±12%.
const monthWeight = (y, m) => {
  const base = [0.9, 0.85, 1.05, 1.2, 1.0, 0.95, 1.0, 1.05, 0.95, 1.0, 1.1, 1.45][m];
  return base * (y === 2024 ? 1.12 : 1.0);
};
const catWeight = [['Elektronik', 2], ['Pakaian', 3], ['Makanan & Minuman', 5], ['Rumah Tangga', 2]];
const metode = [['QRIS', 4], ['Tunai', 3], ['Kartu', 2], ['Transfer', 1]];
const penjualan = [['id_transaksi', 'tanggal', 'id_produk', 'id_toko', 'jumlah', 'harga_satuan', 'diskon', 'nilai_penjualan', 'metode_bayar']];
let trx = 1;
const dayWeights = days.map((d) => monthWeight(d.getUTCFullYear(), d.getUTCMonth()) * ([0, 6].includes(d.getUTCDay()) ? 1.25 : 1));
const totalWeight = dayWeights.reduce((a, b) => a + b, 0);
const TARGET_ROWS = 6200;
days.forEach((d, i) => {
  const expected = (dayWeights[i] / totalWeight) * TARGET_ROWS;
  const n = Math.floor(expected) + (rand() < expected % 1 ? 1 : 0);
  for (let k = 0; k < n; k++) {
    const store = weighted(tokoList.map((t) => [t, t[6]]));
    const kategori = weighted(catWeight);
    const p = pick(produkList.filter((x) => x.kategori === kategori));
    const qty = kategori === 'Elektronik' ? 1 + (rand() < 0.15 ? 1 : 0) : 1 + Math.floor(rand() * (kategori === 'Makanan & Minuman' ? 6 : 3));
    const diskon = weighted([[0, 6], [0.05, 2], [0.1, 1.5], [0.15, 0.5]]);
    const nilai = Math.round(qty * p.harga * (1 - diskon));
    penjualan.push([`TRX-${String(trx++).padStart(6, '0')}`, iso(d), p.id, store[0], qty, p.harga, diskon, nilai, weighted(metode)]);
  }
});
// Kunci yatim untuk demonstrasi kualitas data.
for (const [dd, st] of [['2024-02-14', 'T01'], ['2024-06-01', 'T03'], ['2024-10-10', 'T06']]) {
  penjualan.push([`TRX-${String(trx++).padStart(6, '0')}`, dd, 'P099', st, 1, 150000, 0, 150000, 'Tunai']);
}

// --- Target -------------------------------------------------------------------
// Target bulanan per toko = rata-rata historis × faktor musiman × pertumbuhan, dibulatkan ke juta.
const actual = new Map();
for (const r of penjualan.slice(1)) {
  const key = `${r[3]}|${r[1].slice(0, 7)}`;
  actual.set(key, (actual.get(key) ?? 0) + r[7]);
}
const target = [['id_toko', 'tanggal', 'target_penjualan']];
// Format lebar (satu kolom per bulan) seperti lembar kerja perencanaan; di-unpivot di laporan.
const targetBulanan = [['id_toko', 'tahun', ...BULAN.map((_, m) => `bulan_${pad(m + 1)}`)]];
for (const t of tokoList) {
  for (const y of [2023, 2024]) {
    const wide = [t[0], y];
    for (let m = 0; m < 12; m++) {
      const a = actual.get(`${t[0]}|${y}-${pad(m + 1)}`) ?? 0;
      const goal = Math.max(1, Math.round((a * (0.92 + rand() * 0.2)) / 1_000_000)) * 1_000_000;
      target.push([t[0], `${y}-${pad(m + 1)}-01`, goal]);
      wide.push(goal);
    }
    targetBulanan.push(wide);
  }
}

const files = {
  'kalender.csv': kalender,
  'produk.csv': produk,
  'toko.csv': toko,
  'toko_mentah.csv': tokoMentah,
  'penjualan.csv': penjualan,
  'target.csv': target,
  'target_bulanan.csv': targetBulanan,
};
let total = 0;
for (const [name, rows] of Object.entries(files)) {
  const text = csv(rows);
  total += Buffer.byteLength(text);
  writeFileSync(join(root, name), text);
  console.log(`${name.padEnd(16)} ${String(rows.length - 1).padStart(6)} baris  ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
}


// --- GeoJSON contoh (Sub-fase 2C-2) ----------------------------------------------
// Poligon kasar buatan sendiri (beberapa titik per pulau) untuk ilustrasi peta choropleth.
// Bukan data peta resmi dan tidak menggambarkan batas administratif. Huruf besar/kecil nama
// sengaja dibuat beragam ("JAWA", "kalimantan") untuk memperlihatkan pencocokan yang tidak peka
// huruf besar/kecil. Maluku dan Papua tidak punya toko, sehingga tampil sebagai wilayah tanpa data.
const ring = (pts) => [[...pts, pts[0]]];
const wilayah = [
  ['SM', 'Sumatera', [ring([[95.3, 5.6], [97.6, 5.2], [98.9, 3.6], [100.4, 2.2], [102.0, 1.3], [103.8, 0.2], [104.6, -1.4], [106.0, -3.0], [105.9, -5.8], [104.6, -5.9], [103.3, -4.9], [102.0, -3.8], [100.9, -2.3], [100.0, -0.9], [98.8, 1.0], [97.5, 2.3], [95.9, 3.6]])]],
  ['JW', 'JAWA', [ring([[105.2, -6.8], [106.0, -5.9], [107.6, -6.0], [108.6, -6.6], [110.4, -6.9], [111.5, -6.6], [112.6, -6.9], [114.4, -7.7], [114.5, -8.6], [113.0, -8.3], [111.0, -8.2], [109.0, -7.8], [107.2, -7.6], [105.9, -7.0]])]],
  ['KL', 'kalimantan', [ring([[109.0, 1.8], [109.6, 2.0], [110.4, 1.2], [111.8, 1.0], [113.0, 1.4], [114.6, 1.5], [115.6, 2.8], [116.6, 4.2], [117.9, 4.1], [118.0, 2.0], [117.6, 0.8], [117.4, -0.6], [116.6, -1.5], [116.4, -3.0], [115.9, -3.8], [114.6, -3.7], [113.3, -3.2], [112.0, -3.4], [110.6, -2.9], [110.1, -1.7], [109.2, -0.6], [108.9, 0.6]])]],
  ['SL', 'Sulawesi', [ring([[119.4, -5.6], [119.8, -4.5], [119.5, -3.5], [118.9, -2.7], [119.4, -1.0], [119.8, 0.5], [120.6, 0.8], [121.8, 0.9], [123.5, 0.9], [124.8, 1.6], [125.2, 1.4], [124.3, 0.4], [122.9, 0.5], [121.3, 0.4], [120.4, -0.3], [120.7, -1.3], [121.6, -0.9], [123.3, -0.9], [122.8, -1.7], [121.4, -1.9], [122.2, -3.0], [122.7, -4.4], [121.6, -4.8], [121.0, -2.8], [120.5, -3.0], [120.4, -5.5]])]],
  [
    'BN',
    'Bali & Nusa Tenggara',
    [
      ring([[114.4, -8.1], [115.2, -8.1], [115.7, -8.4], [115.2, -8.8], [114.6, -8.5]]),
      ring([[115.9, -8.4], [116.6, -8.2], [116.7, -8.9], [116.0, -8.9]]),
      ring([[116.8, -8.5], [118.3, -8.1], [119.1, -8.3], [118.8, -8.8], [117.3, -9.0]]),
      ring([[119.8, -8.5], [121.5, -8.4], [123.0, -8.3], [122.8, -8.7], [121.0, -8.9], [119.9, -8.8]]),
      ring([[119.0, -9.6], [120.4, -9.5], [120.9, -10.2], [119.7, -10.2]]),
      ring([[123.5, -10.2], [124.4, -9.4], [125.1, -9.2], [124.9, -9.6], [123.9, -10.3]]),
    ],
  ],
  [
    'ML',
    'Maluku',
    [
      ring([[127.6, 1.9], [128.1, 2.1], [128.0, 0.9], [128.7, 1.1], [128.2, 0.4], [128.7, -0.3], [127.9, -0.7], [127.4, 0.4]]),
      ring([[127.9, -2.9], [129.5, -2.8], [130.8, -3.4], [130.3, -3.7], [128.4, -3.5]]),
      ring([[125.9, -3.2], [126.7, -3.1], [127.2, -3.6], [126.4, -3.9], [125.9, -3.5]]),
    ],
  ],
  ['PP', 'Papua', [ring([[131.0, -1.0], [132.5, -0.4], [134.1, -0.9], [134.3, -2.5], [135.4, -3.3], [137.0, -1.6], [138.8, -1.8], [140.7, -2.5], [141.0, -2.6], [141.0, -9.1], [139.9, -8.1], [138.6, -8.4], [137.6, -7.5], [138.4, -6.6], [137.8, -5.3], [136.0, -4.5], [134.2, -3.9], [133.6, -3.7], [132.9, -4.1], [132.0, -2.9], [133.0, -2.4], [131.9, -1.6]])]],
];
const geoCollection = {
  type: 'FeatureCollection',
  features: wilayah.map(([kode, nama, polygons]) => ({
    type: 'Feature',
    properties: { kode, nama },
    geometry: polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons },
  })),
};
const geoText = JSON.stringify(
  { type: 'FeatureCollection', keterangan: 'Bentuk wilayah kasar buatan sendiri untuk contoh NusaBI, bukan data peta atau batas wilayah resmi. Bebas dipakai (CC0).', features: geoCollection.features },
  null,
  1,
) + '\n';
writeFileSync(join(root, 'wilayah-sederhana.geojson'), geoText);
total += Buffer.byteLength(geoText);
console.log(`wilayah-sederhana.geojson   ${geoCollection.features.length} wilayah  ${(Buffer.byteLength(geoText) / 1024).toFixed(1)} KB`);

// --- Laporan contoh -----------------------------------------------------------
const col = (tableId, column, extra = {}) => ({ kind: 'column', tableId, column, ...extra });
const mea = (measureId) => ({ kind: 'measure', measureId });
const dateHierarchy = (tableId, column) => ['year', 'quarter', 'month'].map((datePart) => col(tableId, column, { datePart }));
const v = (id, type, x, y, w, h, fields, options = {}, extra = {}) => ({ id, type, layout: { x, y, w, h }, fields, options, ...extra });
const columnsOf = (columns) => columns.map(([n, sqlType, dataType]) => ({ name: n, sqlType, dataType }));
const tableMeta = (id, name, fileName, columns) => ({
  id,
  name,
  sqlName: `tbl_${id}`,
  rowCount: 0,
  source: { format: 'csv', fileName, csv: { delimiter: ',', header: true, decimalSeparator: '.' } },
  columns: columnsOf(columns),
});
/** Tabel dengan langkah transformasi: data mentah disimpan terpisah dari tabel hasil. */
const transformed = (meta, rawColumns, steps) => ({
  ...meta,
  rawSqlName: `${meta.sqlName}__sumber`,
  rawColumns: columnsOf(rawColumns),
  steps: steps.map((st, i) => ({ id: `${meta.id}_${i + 1}`, enabled: true, ...st })),
});
const derived = (id, name, baseTableId, columns, steps) => ({
  id,
  name,
  sqlName: `tbl_${id}`,
  rowCount: 0,
  source: { format: 'derived', fileName: '', baseTableId },
  columns: columnsOf(columns),
  steps: steps.map((st, i) => ({ id: `${id}_${i + 1}`, enabled: true, ...st })),
});
/** Sub-fase 2D-2: urutkan kolom menurut kolom lain (nama bulan menurut nomor bulan). */
const sortColumns = (meta, sortBy) => ({ ...meta, sortBy });
/** Penanda tabel tanggal (Sub-fase 2B). */
const markDateTable = (meta, column) => ({ ...meta, dateTable: { column } });
const measure = (id, name, tableId, expression, format, description) => ({ id, name, tableId, expression, format, ...(description ? { description } : {}) });
const rupiah = { kind: 'currency', currency: 'IDR', compact: true };
// Sub-fase 2C-1: format kondisional dan tombol.
const auto = { kind: 'auto' };
const capaianIcons = (id, scope) => ({
  id,
  target: mea('m_capaian'),
  kind: 'icons',
  thresholds: 'number',
  ...(scope ? { scope } : {}),
  rules: [
    { op: 'gte', value: 1, color: 'green', icon: 'check', label: 'Mencapai target' },
    { op: 'gte', value: 0.98, color: 'yellow', icon: 'warning', label: 'Hampir tercapai (≥ 98%)' },
    { op: 'notBlank', color: 'red', icon: 'cross', label: 'Di bawah 98% target' },
  ],
});
const button = (label, icon, style, action, tooltip) => ({ button: { label, icon, style, action, ...(tooltip ? { tooltip } : {}) } });
const allSlicers = {
  s_tahun: { field: { tableId: 'kalender', column: 'tahun' }, label: 'tahun' },
  s_kat: { field: { tableId: 'produk', column: 'kategori' }, label: 'kategori' },
  s_tanggal: { field: { tableId: 'kalender', column: 'tanggal' }, label: 'tanggal' },
  s_jumlah: { field: { tableId: 'penjualan', column: 'jumlah' }, label: 'jumlah' },
  s_ti_tahun: { field: { tableId: 'kalender', column: 'tahun' }, label: 'tahun' },
  s_fmt_pulau: { field: { tableId: 'toko', column: 'pulau' }, label: 'pulau' },
  s_flt_kat: { field: { tableId: 'produk', column: 'kategori' }, label: 'kategori' },
};
/** Bookmark: semua slicer tercatat; yang tidak disebut tanpa pilihan. */
const bookmark = (id, name, pageId, selections = {}, extra = {}) => ({
  id,
  name,
  pageId,
  slicers: Object.fromEntries(Object.entries(allSlicers).map(([k, s]) => [k, { ...s, selection: selections[k] ?? null }])),
  crossFilters: {},
  drill: {},
  ...extra,
});

/** Sub-fase 2D-1: kolom yang disembunyikan dari panel field laporan. */
const hideColumns = (meta, columns) => ({ ...meta, hiddenColumns: columns });
const reportPulau = { id: 'rf_pulau', field: { tableId: 'toko', column: 'pulau' }, filter: { kind: 'basic', mode: 'include', values: [] } };
/** Filter halaman "Filter & Interaksi": tahun berjalan per 31 Des 2024 dan pembersihan kode P099 (tersembunyi, terkunci). */
const filterPageCards = [
  { id: 'pf_tahun', field: { tableId: 'kalender', column: 'tanggal' }, filter: { kind: 'relativeDate', period: 'this', n: 1, unit: 'year', anchor: '2024-12-31' } },
  { id: 'pf_p099', field: { tableId: 'penjualan', column: 'id_produk' }, filter: { kind: 'advanced', join: 'and', conditions: [{ op: 'neq', value: 'P099' }] }, locked: true, hidden: true },
];
const topProduk = (id, n) => ({ id, field: { tableId: 'produk', column: 'nama_produk' }, filter: { kind: 'topN', direction: 'top', n, by: { kind: 'measure', measureId: 'm_total' } } });

const report = {
  format: 'nusabi-report',
  version: 16,
  app: 'NusaBI 0.1.0',
  savedAt: '2026-11-20T00:00:00.000Z',
  name: 'Contoh Penjualan NusaMart',
  model: {
    tables: [
      // Sub-fase 2D-2: kolom kalkulasi tanggal lunas (sintetis) untuk contoh USERELATIONSHIP.
      hideColumns(
        transformed(
          tableMeta('penjualan', 'Penjualan', 'penjualan.csv', [
            ['id_transaksi', 'VARCHAR', 'text'],
            ['tanggal', 'DATE', 'date'],
            ['id_produk', 'VARCHAR', 'text'],
            ['id_toko', 'VARCHAR', 'text'],
            ['jumlah', 'BIGINT', 'integer'],
            ['harga_satuan', 'BIGINT', 'integer'],
            ['diskon', 'DOUBLE', 'decimal'],
            ['nilai_penjualan', 'BIGINT', 'integer'],
            ['metode_bayar', 'VARCHAR', 'text'],
            ['tanggal_lunas', 'DATE', 'date'],
          ]),
          [
            ['id_transaksi', 'VARCHAR', 'text'],
            ['tanggal', 'DATE', 'date'],
            ['id_produk', 'VARCHAR', 'text'],
            ['id_toko', 'VARCHAR', 'text'],
            ['jumlah', 'BIGINT', 'integer'],
            ['harga_satuan', 'BIGINT', 'integer'],
            ['diskon', 'DOUBLE', 'decimal'],
            ['nilai_penjualan', 'BIGINT', 'integer'],
            ['metode_bayar', 'VARCHAR', 'text'],
          ],
          [
            {
              kind: 'addColumn',
              name: 'tanggal_lunas',
              expression: '[tanggal] + SWITCH([metode_bayar], "QRIS", 1, "Kartu", 2, "Transfer", 3, 0)',
              label: 'Tanggal dana diterima: tunai 0, QRIS 1, kartu 2, transfer 3 hari',
            },
          ],
        ),
        ['id_transaksi', 'id_produk', 'id_toko'],
      ),
      transformed(
        tableMeta('target', 'Target', 'target_bulanan.csv', [
          ['id_toko', 'VARCHAR', 'text'],
          ['tanggal', 'DATE', 'date'],
          ['target_penjualan', 'BIGINT', 'integer'],
        ]),
        [['id_toko', 'VARCHAR', 'text'], ['tahun', 'BIGINT', 'integer'], ...BULAN.map((_, m) => [`bulan_${pad(m + 1)}`, 'BIGINT', 'integer'])],
        [
          { kind: 'unpivot', mode: 'others', columns: ['id_toko', 'tahun'], attributeName: 'bulan', valueName: 'target_penjualan', includeNulls: false },
          { kind: 'replaceValues', columns: ['bulan'], find: 'bulan_', replace: '', matchWhole: false },
          { kind: 'changeType', changes: [{ column: 'bulan', to: 'integer' }] },
          { kind: 'addColumn', name: 'tanggal', expression: 'DATE([tahun], [bulan], 1)' },
          { kind: 'selectColumns', columns: ['id_toko', 'tanggal', 'target_penjualan'] },
        ],
      ),
      sortColumns(markDateTable(transformed(
        tableMeta('kalender', 'Kalender', 'kalender.csv', [
          ['tanggal', 'DATE', 'date'],
          ['tahun', 'BIGINT', 'integer'],
          ['kuartal', 'VARCHAR', 'text'],
          ['bulan', 'BIGINT', 'integer'],
          ['nama_bulan', 'VARCHAR', 'text'],
          ['akhir_pekan', 'BOOLEAN', 'boolean'],
          ['periode_kuartal', 'VARCHAR', 'text'],
          ['tahun_bulan', 'VARCHAR', 'text'],
        ]),
        [
          ['tanggal', 'DATE', 'date'],
          ['tahun', 'BIGINT', 'integer'],
          ['kuartal', 'VARCHAR', 'text'],
          ['bulan', 'BIGINT', 'integer'],
          ['nama_bulan', 'VARCHAR', 'text'],
          ['akhir_pekan', 'BOOLEAN', 'boolean'],
        ],
        [
          { kind: 'addColumn', name: 'periode_kuartal', expression: '[tahun] & " " & [kuartal]', label: 'Periode kuartal (urut kronologis)' },
          { kind: 'addColumn', name: 'tahun_bulan', expression: '[tahun] & "-" & IF([bulan] < 10, "0", "") & [bulan]', label: 'Tahun-bulan (urut kronologis)' },
        ],
      ), 'tanggal'), { nama_bulan: 'bulan' }),
      tableMeta('produk', 'Produk', 'produk.csv', [
        ['id_produk', 'VARCHAR', 'text'],
        ['nama_produk', 'VARCHAR', 'text'],
        ['kategori', 'VARCHAR', 'text'],
        ['subkategori', 'VARCHAR', 'text'],
        ['harga_satuan', 'BIGINT', 'integer'],
      ]),
      transformed(
        tableMeta('toko', 'Toko', 'toko_mentah.csv', [
          ['id_toko', 'VARCHAR', 'text'],
          ['nama_toko', 'VARCHAR', 'text'],
          ['kota', 'VARCHAR', 'text'],
          ['provinsi', 'VARCHAR', 'text'],
          ['pulau', 'VARCHAR', 'text'],
          ['tanggal_buka', 'DATE', 'date'],
        ]),
        [
          ['Kode Toko', 'VARCHAR', 'text'],
          ['Nama Toko', 'VARCHAR', 'text'],
          ['Lokasi', 'VARCHAR', 'text'],
          ['Pulau', 'VARCHAR', 'text'],
          // Teks dd/mm/yyyy sudah dikenali sebagai DATE oleh sniffer CSV DuckDB saat impor.
          ['Tgl Buka', 'DATE', 'date'],
        ],
        [
          { kind: 'removeRows', mode: 'blank' },
          { kind: 'formatText', columns: ['Nama Toko'], op: 'trim' },
          { kind: 'removeDuplicates', columns: [] },
          { kind: 'splitColumn', column: 'Lokasi', mode: 'delimiter', delimiter: ', ', at: 'each' },
          {
            kind: 'renameColumns',
            renames: [
              { from: 'Kode Toko', to: 'id_toko' },
              { from: 'Nama Toko', to: 'nama_toko' },
              { from: 'Lokasi.1', to: 'kota' },
              { from: 'Lokasi.2', to: 'provinsi' },
              { from: 'Pulau', to: 'pulau' },
              { from: 'Tgl Buka', to: 'tanggal_buka' },
            ],
          },
        ],
      ),
      // Tabel turunan: dibangun dari hasil akhir Penjualan, digabung (merge) dengan Produk.
      derived(
        'ringkasan',
        'Ringkasan Produk',
        'penjualan',
        [
          ['id_produk', 'VARCHAR', 'text'],
          ['total_penjualan', 'HUGEINT', 'integer'],
          ['unit_terjual', 'HUGEINT', 'integer'],
          ['jumlah_transaksi', 'BIGINT', 'integer'],
          ['nama_produk', 'VARCHAR', 'text'],
          ['kategori', 'VARCHAR', 'text'],
        ],
        [
          {
            kind: 'groupBy',
            keys: ['id_produk'],
            aggregations: [
              { name: 'total_penjualan', op: 'sum', column: 'nilai_penjualan' },
              { name: 'unit_terjual', op: 'sum', column: 'jumlah' },
              { name: 'jumlah_transaksi', op: 'countRows' },
            ],
          },
          { kind: 'merge', tableId: 'produk', joinKind: 'left', leftKeys: ['id_produk'], rightKeys: ['id_produk'], columns: ['nama_produk', 'kategori'], prefix: '' },
          { kind: 'sortRows', keys: [{ column: 'total_penjualan', dir: 'desc' }] },
        ],
      ),
    ],
    relationships: [
      { id: 'r_pj_kal', fromTableId: 'penjualan', fromColumn: 'tanggal', toTableId: 'kalender', toColumn: 'tanggal', active: true },
      { id: 'r_pj_prd', fromTableId: 'penjualan', fromColumn: 'id_produk', toTableId: 'produk', toColumn: 'id_produk', active: true },
      { id: 'r_pj_tko', fromTableId: 'penjualan', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
      { id: 'r_tg_kal', fromTableId: 'target', fromColumn: 'tanggal', toTableId: 'kalender', toColumn: 'tanggal', active: true },
      { id: 'r_tg_tko', fromTableId: 'target', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
      // Sub-fase 2D-2: relasi nonaktif (tanggal ganda), diaktifkan oleh USERELATIONSHIP.
      { id: 'r_pj_kal_lunas', fromTableId: 'penjualan', fromColumn: 'tanggal_lunas', toTableId: 'kalender', toColumn: 'tanggal', active: false },
    ],
    measures: [
      measure('m_total', 'Total Penjualan', 'penjualan', 'SUM(Penjualan[nilai_penjualan])', rupiah, 'Nilai penjualan setelah diskon.'),
      measure('m_trx', 'Jumlah Transaksi', 'penjualan', 'COUNTROWS(Penjualan)', { kind: 'number', decimals: 0 }),
      measure('m_unit', 'Unit Terjual', 'penjualan', 'SUM(Penjualan[jumlah])', { kind: 'number', decimals: 0 }),
      measure('m_avg', 'Rata-rata per Transaksi', 'penjualan', 'DIVIDE([Total Penjualan], [Jumlah Transaksi])', { kind: 'currency', currency: 'IDR' }),
      measure('m_gross', 'Pendapatan Kotor', 'penjualan', 'SUMX(Penjualan, Penjualan[jumlah] * Penjualan[harga_satuan])', rupiah),
      measure('m_disc', 'Total Diskon', 'penjualan', '[Pendapatan Kotor] - [Total Penjualan]', rupiah),
      measure('m_target', 'Target', 'target', 'SUM(Target[target_penjualan])', rupiah),
      measure('m_capaian', 'Capaian Target', 'target', 'DIVIDE([Total Penjualan], [Target])', { kind: 'percent', decimals: 1 }),
      measure('m_porsi', 'Porsi Penjualan', 'penjualan', 'DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALL(Produk)))', { kind: 'percent', decimals: 1 }),
      measure('m_elek', 'Penjualan Elektronik', 'penjualan', 'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik")', rupiah),
      measure('m_toko', 'Toko Aktif', 'penjualan', 'DISTINCTCOUNT(Penjualan[id_toko])', { kind: 'number', decimals: 0 }),
      measure('m_ring_total', 'Penjualan (Ringkasan)', 'ringkasan', "SUM('Ringkasan Produk'[total_penjualan])", rupiah, 'Dari tabel turunan Ringkasan Produk; totalnya harus sama dengan Total Penjualan.'),
      measure('m_ring_trx', 'Transaksi (Ringkasan)', 'ringkasan', "SUM('Ringkasan Produk'[jumlah_transaksi])", { kind: 'number', decimals: 0 }),
      // Sub-fase 2B: time intelligence atas tabel tanggal Kalender.
      measure('m_ytd', 'Penjualan YTD', 'penjualan', 'TOTALYTD([Total Penjualan], Kalender[tanggal])', rupiah, 'Akumulasi sejak awal tahun.'),
      measure('m_ly', 'Penjualan Tahun Lalu', 'penjualan', 'CALCULATE([Total Penjualan], SAMEPERIODLASTYEAR(Kalender[tanggal]))', rupiah),
      measure(
        'm_yoy',
        'Pertumbuhan YoY',
        'penjualan',
        'IF(ISBLANK([Total Penjualan]), BLANK(), DIVIDE([Total Penjualan] - [Penjualan Tahun Lalu], [Penjualan Tahun Lalu]))',
        { kind: 'percent', decimals: 1 },
      ),
      measure(
        'm_yoy_ytd',
        'Pertumbuhan YTD',
        'penjualan',
        'DIVIDE([Penjualan YTD] - [Penjualan YTD Tahun Lalu], [Penjualan YTD Tahun Lalu])',
        { kind: 'percent', decimals: 1 },
        'YTD dibanding YTD periode yang sama tahun lalu.',
      ),
      measure('m_ytd_ly', 'Penjualan YTD Tahun Lalu', 'penjualan', 'CALCULATE([Penjualan YTD], SAMEPERIODLASTYEAR(Kalender[tanggal]))', rupiah),
      measure(
        'm_ma3',
        'Rata-rata 3 Bulan',
        'penjualan',
        'DIVIDE(CALCULATE([Total Penjualan], DATESBETWEEN(Kalender[tanggal], EOMONTH(MAX(Kalender[tanggal]), -3) + 1, EOMONTH(MAX(Kalender[tanggal]), 0))), CALCULATE(DATEDIFF(MIN(Kalender[tanggal]), MAX(Kalender[tanggal]), MONTH) + 1, DATESBETWEEN(Kalender[tanggal], EOMONTH(MAX(Kalender[tanggal]), -3) + 1, EOMONTH(MAX(Kalender[tanggal]), 0))))',
        rupiah,
        'Rata-rata bulanan tiga bulan terakhir sampai bulan berjalan.',
      ),
      measure('m_porsi_visual', 'Porsi dari Total Visual', 'penjualan', 'DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALLSELECTED()))', { kind: 'percent', decimals: 1 }),
      measure('m_bulan_terpilih', 'Bulan Terpilih', 'kalender', 'SELECTEDVALUE(Kalender[nama_bulan], "Beberapa bulan")', { kind: 'text' }),
      // Sub-fase 2C-2: selisih terhadap target (waterfall) dan batas atas gauge.
      measure('m_selisih', 'Selisih Target', 'penjualan', '[Total Penjualan] - [Target]', rupiah, 'Positif bila penjualan melampaui target.'),
      { ...measure('m_target_atas', 'Batas Atas Target', 'target', '[Target] * 1.25', rupiah, 'Maksimum gauge: 125% target.'), hidden: true },
      // Sub-fase 2D-2: fungsi measure lanjutan.
      measure('m_lunas', 'Penjualan per Tanggal Lunas', 'penjualan', 'CALCULATE([Total Penjualan], USERELATIONSHIP(Penjualan[tanggal_lunas], Kalender[tanggal]))', rupiah, 'Penjualan menurut tanggal dana diterima (relasi nonaktif).'),
      measure('m_rata_bulan', 'Rata-rata Bulanan', 'penjualan', 'AVERAGEX(VALUES(Kalender[tahun_bulan]), [Total Penjualan])', rupiah, 'Rata-rata penjualan per bulan (context transition).'),
      measure(
        'm_bulan_atas',
        'Bulan di Atas Rata-rata',
        'penjualan',
        'VAR Rata = [Rata-rata Bulanan]\nRETURN COUNTROWS(FILTER(VALUES(Kalender[tahun_bulan]), [Total Penjualan] > Rata))',
        { kind: 'number', decimals: 0 },
        'Jumlah bulan yang penjualannya melebihi rata-rata bulanan.',
      ),
      measure('m_akhir_bulan', 'Penjualan Hari Terakhir Bulan', 'penjualan', 'CALCULATE([Total Penjualan], ENDOFMONTH(Kalender[tanggal]))', rupiah),
      measure('m_bulan_depan', 'Penjualan Bulan Berikutnya', 'penjualan', 'CALCULATE([Total Penjualan], NEXTMONTH(Kalender[tanggal]))', rupiah),
      measure(
        'm_porsi_tahun',
        'Porsi dalam Tahun',
        'penjualan',
        'VAR Bulan = [Total Penjualan]\nVAR Tahun = CALCULATE([Total Penjualan], ALL(Kalender), VALUES(Kalender[tahun]))\nRETURN DIVIDE(Bulan, Tahun)',
        { kind: 'percent', decimals: 1 },
      ),
      // Sub-fase 4A: kejadian untuk uji beda dan faktor yang membedakan, serta penggeser skenario.
      measure('m_trx_juta', 'Transaksi di Atas 1 Juta', 'penjualan', 'CALCULATE([Jumlah Transaksi], Penjualan[nilai_penjualan] > 1000000)', { kind: 'number', decimals: 0 }),
      { ...measure('m_x_harga', 'Perubahan Harga', 'penjualan', '0', { kind: 'percent', decimals: 0 }), parameter: { min: -0.2, max: 0.2, step: 0.01 } },
      { ...measure('m_x_unit', 'Perubahan Unit Terjual', 'penjualan', '0', { kind: 'percent', decimals: 0 }), parameter: { min: -0.3, max: 0.3, step: 0.01 } },
      measure('m_skenario', 'Penjualan dalam Skenario', 'penjualan', '[Total Penjualan] * (1 + [Perubahan Harga]) * (1 + [Perubahan Unit Terjual])', rupiah, 'Total Penjualan bila harga dan unit terjual berubah menurut penggeser.'),
      measure('m_trx_besar', 'Transaksi Elektronik ≥ 2 Unit', 'penjualan', 'COUNTROWS(CALCULATETABLE(FILTER(Penjualan, Penjualan[jumlah] >= 2), Produk[kategori] = "Elektronik"))', { kind: 'number', decimals: 0 }),
    ],
    // Sub-fase 4B: aturan kualitas, kamus, dan peran.
    govern: {
      rules: [
        { id: 'q_id', tableId: 'penjualan', column: 'id_transaksi', kind: 'unique', level: 'stop' },
        { id: 'q_produk', tableId: 'penjualan', column: 'id_produk', kind: 'inTable', other: { tableId: 'produk', column: 'id_produk' }, level: 'note' },
        { id: 'q_jumlah', tableId: 'penjualan', column: 'jumlah', kind: 'range', min: 1, level: 'stop' },
        { id: 'q_metode', tableId: 'penjualan', column: 'metode_bayar', kind: 'oneOf', values: ['Kartu', 'QRIS', 'Transfer', 'Tunai'], level: 'note' },
        { id: 'q_tanggal', tableId: 'penjualan', column: 'tanggal', kind: 'notFuture', level: 'stop' },
      ],
      entries: {
        'table:penjualan': { description: 'Satu baris setiap transaksi.', status: 'checked', sensitivity: 'internal' },
        'table:toko': { description: 'Toko beserta kota dan pulaunya, dibersihkan dari berkas mentah.', status: 'checked' },
        'measure:m_total': { owner: 'Bagian Penjualan', status: 'certified' },
      },
      roles: [{ id: 'peran_jawa', name: 'Kepala wilayah Jawa', rules: [{ tableId: 'toko', column: 'pulau', values: ['Jawa'] }] }],
    },
  },
  report: {
    theme: { mode: 'light', paletteId: 'standar' },
    pages: [
      {
        id: 'pg_ringkasan',
        name: 'Ringkasan',
        visuals: [
          v('s_tahun', 'slicer', 0, 0, 4, 4, { field: [col('kalender', 'tahun')] }, { slicerMode: 'dropdown' }),
          v('c_total', 'card', 4, 0, 5, 4, { values: [mea('m_total')] }),
          v('c_trx', 'card', 9, 0, 5, 4, { values: [mea('m_trx')] }),
          v('c_avg', 'card', 14, 0, 5, 4, { values: [mea('m_avg')] }),
          v('k_capaian', 'kpi', 19, 0, 5, 4, { values: [mea('m_total')], target: [mea('m_target')] }),
          v('col_tren', 'column', 0, 4, 14, 10, { axis: dateHierarchy('kalender', 'tanggal'), values: [mea('m_total')] }, { stacking: 'clustered', showLegend: true, sort: 'axisAsc', maxCategories: 50 }),
          v('pie_pulau', 'pie', 14, 4, 10, 10, { category: [col('toko', 'pulau'), col('toko', 'kota')], values: [mea('m_total')] }, { donut: true, showLegend: true, sort: 'valueDesc', maxCategories: 8 }),
          v('bar_kat', 'bar', 0, 14, 10, 10, { axis: [col('produk', 'kategori'), col('produk', 'subkategori')], values: [mea('m_total')], tooltips: [mea('m_porsi'), mea('m_unit')] }, { stacking: 'clustered', showLegend: true, sort: 'valueDesc', maxCategories: 50, dataLabels: true }),
          v('s_kat', 'slicer', 10, 14, 4, 10, { field: [col('produk', 'kategori')] }, { slicerMode: 'list', syncGroup: 'Kategori' }),
          v('line_target', 'line', 14, 14, 10, 10, { axis: [col('kalender', 'tanggal', { datePart: 'month' })], values: [mea('m_total'), mea('m_target')] }, { showLegend: true, sort: 'axisAsc', maxCategories: 500 }),
        ],
      },
      {
        id: 'pg_produk',
        name: 'Produk',
        visuals: [
          v('mx_produk', 'matrix', 0, 0, 14, 12, { rows: [col('produk', 'kategori'), col('produk', 'subkategori')], columns: [col('kalender', 'tahun')], values: [mea('m_total'), mea('m_unit')] }, { totals: true }),
          v('sc_produk', 'scatter', 14, 0, 10, 12, { details: [col('produk', 'nama_produk')], legend: [col('produk', 'kategori')], x: [mea('m_unit')], y: [mea('m_total')], size: [mea('m_trx')] }, { showLegend: true, maxCategories: 2000 }),
          v('tb_produk', 'table', 0, 12, 14, 10, { columns: [col('produk', 'nama_produk'), col('produk', 'kategori')], values: [mea('m_total'), mea('m_porsi'), mea('m_disc')] }, { totals: true }),
          v('pie_bayar', 'pie', 14, 12, 10, 10, { category: [col('penjualan', 'metode_bayar')], values: [mea('m_total')] }, { donut: false, showLegend: true, sort: 'valueDesc', maxCategories: 8 }),
        ],
      },
      {
        id: 'pg_toko',
        name: 'Toko & Target',
        visuals: [
          v('s_tanggal', 'slicer', 0, 0, 7, 5, { field: [col('kalender', 'tanggal')] }, { slicerMode: 'dateRange' }),
          v('s_jumlah', 'slicer', 7, 0, 7, 5, { field: [col('penjualan', 'jumlah')] }, { slicerMode: 'numberRange' }),
          v('k_tren', 'kpi', 14, 0, 10, 5, { values: [mea('m_total')], target: [mea('m_target')], trend: [col('kalender', 'tanggal')] }),
          v('col_toko', 'column', 0, 5, 15, 10, { axis: [col('toko', 'nama_toko')], values: [mea('m_total'), mea('m_target')] }, { stacking: 'clustered', showLegend: true, sort: 'valueDesc', maxCategories: 50 }),
          v('tb_toko', 'table', 15, 5, 9, 10, { columns: [col('toko', 'kota'), col('toko', 'pulau')], values: [mea('m_total'), mea('m_capaian')] }, { totals: true }),
          v('area_pulau', 'area', 0, 15, 24, 9, { axis: dateHierarchy('kalender', 'tanggal'), legend: [col('toko', 'pulau')], values: [mea('m_total')] }, { stacking: 'stacked', showLegend: true, sort: 'axisAsc', maxCategories: 500 }),
        ],
      },
      {
        id: 'pg_transformasi',
        name: 'Hasil Transformasi',
        visuals: [
          v('c_ring_total', 'card', 0, 0, 7, 4, { values: [mea('m_ring_total')] }),
          v('c_ring_trx', 'card', 7, 0, 7, 4, { values: [mea('m_ring_trx')] }),
          v('tb_ringkasan', 'table', 0, 4, 14, 18, { columns: [col('ringkasan', 'nama_produk'), col('ringkasan', 'kategori')], values: [mea('m_ring_total'), mea('m_ring_trx')] }, { totals: true }),
          v('col_kuartal', 'column', 14, 0, 10, 11, { axis: [col('kalender', 'periode_kuartal')], values: [mea('m_total'), mea('m_target')] }, { stacking: 'clustered', showLegend: true, sort: 'axisAsc', maxCategories: 50 }),
          v('tb_toko_bersih', 'table', 14, 11, 10, 11, { columns: [col('toko', 'nama_toko'), col('toko', 'provinsi'), col('toko', 'tanggal_buka')], values: [mea('m_target')] }, { totals: true }),
        ],
      },
      {
        id: 'pg_ti',
        name: 'Time Intelligence',
        visuals: [
          v('s_ti_tahun', 'slicer', 0, 0, 4, 4, { field: [col('kalender', 'tahun')] }, { slicerMode: 'dropdown' }),
          v('c_ytd', 'card', 4, 0, 5, 4, { values: [mea('m_ytd')] }),
          v('c_ly', 'card', 9, 0, 5, 4, { values: [mea('m_ytd_ly')] }),
          v('c_yoy', 'card', 14, 0, 5, 4, { values: [mea('m_yoy_ytd')] }),
          v('c_bulan', 'card', 19, 0, 5, 4, { values: [mea('m_bulan_terpilih')] }),
          v('line_ytd', 'line', 0, 4, 14, 10, { axis: [col('kalender', 'tahun_bulan')], values: [mea('m_ytd'), mea('m_ytd_ly')] }, { showLegend: true, sort: 'axisAsc', maxCategories: 500 }),
          v('col_ma', 'column', 14, 4, 10, 10, { axis: [col('kalender', 'tahun_bulan')], values: [mea('m_total'), mea('m_ma3')] }, { stacking: 'clustered', showLegend: true, sort: 'axisAsc', maxCategories: 50 }),
          v('mx_yoy', 'matrix', 0, 14, 14, 10, { rows: [col('kalender', 'tahun'), col('kalender', 'bulan')], values: [mea('m_total'), mea('m_ly'), mea('m_yoy'), mea('m_ytd')] }, { totals: true }),
          v('tb_porsi', 'table', 14, 14, 10, 10, { columns: [col('produk', 'kategori')], values: [mea('m_total'), mea('m_porsi_visual')] }, { totals: true }),
        ],
      },
      {
        id: 'pg_format',
        name: 'Format & Navigasi',
        visuals: [
          v('b_ringkasan', 'button', 0, 0, 4, 3, {}, button('Ringkasan', 'home', 'primary', { kind: 'page', pageId: 'pg_ringkasan' })),
          v('b_elek', 'button', 4, 0, 5, 3, {}, button('Elektronik 2024', 'bookmark', 'outline', { kind: 'bookmark', bookmarkId: 'bm_elek_2024' })),
          v('b_kuartal', 'button', 9, 0, 5, 3, {}, button('Tren kuartal 2024', 'bookmark', 'outline', { kind: 'bookmark', bookmarkId: 'bm_kuartal_2024' })),
          v('b_kembali', 'button', 14, 0, 3, 3, {}, button('', 'arrowLeft', 'secondary', { kind: 'back' })),
          v('b_hapus', 'button', 17, 0, 3, 3, {}, button('Hapus filter', 'filterOff', 'ghost', { kind: 'clearFilters' })),
          v('s_fmt_pulau', 'slicer', 20, 0, 4, 3, { field: [col('toko', 'pulau')] }, { slicerMode: 'dropdown' }),
          v('c_fmt_capaian', 'card', 0, 3, 6, 5, { values: [mea('m_capaian')] }, {}, { conditionalFormats: [capaianIcons('cf_c_capaian')] }),
          v(
            'k_fmt_total',
            'kpi',
            6,
            3,
            6,
            5,
            { values: [mea('m_total')], target: [mea('m_target')] },
            {},
            {
              conditionalFormats: [
                {
                  id: 'cf_k_total',
                  target: mea('m_total'),
                  basis: mea('m_capaian'),
                  kind: 'rules',
                  apply: 'background',
                  thresholds: 'number',
                  rules: [
                    { op: 'gte', value: 1, color: 'teal', icon: 'circle', label: 'Target tercapai' },
                    { op: 'lt', value: 1, color: 'orange', icon: 'diamond', label: 'Belum mencapai target' },
                  ],
                },
              ],
            },
          ),
          v(
            'tb_fmt_toko',
            'table',
            12,
            3,
            12,
            13,
            { columns: [col('toko', 'nama_toko'), col('toko', 'pulau')], values: [mea('m_total'), mea('m_capaian'), mea('m_trx')] },
            { totals: true },
            {
              conditionalFormats: [
                { id: 'cf_tb_bar', target: mea('m_total'), kind: 'dataBar', bar: { min: auto, max: auto, positive: 'blue', negative: 'orange' } },
                capaianIcons('cf_tb_capaian', { values: true, subtotals: false, totals: true }),
                {
                  id: 'cf_tb_pulau',
                  target: col('toko', 'pulau'),
                  kind: 'rules',
                  apply: 'background',
                  rules: [{ op: 'contains', value: 'jawa', color: 'purple', icon: 'star', label: 'Pulau Jawa' }],
                },
                {
                  id: 'cf_tb_trx',
                  target: mea('m_trx'),
                  kind: 'gradient',
                  apply: 'font',
                  gradient: { min: auto, max: auto, colors: ['neutral', 'blue'], blank: 'none' },
                },
              ],
            },
          ),
          v(
            'mx_fmt',
            'matrix',
            0,
            8,
            12,
            14,
            { rows: [col('produk', 'kategori'), col('produk', 'subkategori')], columns: [col('kalender', 'tahun')], values: [mea('m_total')] },
            { totals: true },
            {
              conditionalFormats: [
                {
                  id: 'cf_mx_gradasi',
                  target: mea('m_total'),
                  kind: 'gradient',
                  apply: 'background',
                  scope: { values: true, subtotals: true, totals: false },
                  gradient: { min: auto, max: auto, colors: ['neutral', 'blue'], blank: 'none' },
                },
              ],
            },
          ),
        ],
      },
      {
        id: 'pg_lanjutan',
        name: 'Visual Lanjutan',
        visuals: [
          v('g_capaian', 'gauge', 0, 0, 6, 10, { values: [mea('m_total')], max: [mea('m_target_atas')], target: [mea('m_target')] }),
          v('fn_bayar', 'funnel', 6, 0, 7, 10, { category: [col('penjualan', 'metode_bayar')], values: [mea('m_trx')] }, { sort: 'valueDesc', maxCategories: 20, dataLabels: true, funnelPercent: 'first' }),
          v('map_pulau', 'map', 13, 0, 11, 10, { location: [col('toko', 'pulau')], values: [mea('m_total')] }, { colorScale: 'blue', dataLabels: true, map: { geoId: 'geo_wilayah', property: 'nama' } }),
          v(
            'wf_selisih',
            'waterfall',
            0,
            10,
            24,
            11,
            { category: [col('toko', 'nama_toko')], group: [col('toko', 'pulau')], values: [mea('m_selisih')] },
            { sort: 'axisAsc', maxCategories: 50, dataLabels: true, showTotal: true, subtotals: true },
          ),
          v('tm_produk', 'treemap', 0, 21, 10, 10, { category: [col('produk', 'kategori'), col('produk', 'subkategori'), col('produk', 'nama_produk')], values: [mea('m_total')] }, { maxCategories: 100, dataLabels: true }),
          v(
            'hm_bulan',
            'heatmap',
            10,
            21,
            14,
            10,
            { rows: [col('kalender', 'tanggal', { datePart: 'month' })], columns: [col('produk', 'kategori')], values: [mea('m_total')] },
            { colorScale: 'blue', dataLabels: true },
          ),
        ],
      },
      {
        id: 'pg_filter',
        name: 'Filter & Interaksi',
        filters: filterPageCards,
        visuals: [
          v('b_flt_top3', 'button', 0, 0, 4, 3, {}, button('Top 3 produk', 'bookmark', 'outline', { kind: 'bookmark', bookmarkId: 'bm_flt_top3' })),
          v('s_flt_kat', 'slicer', 0, 3, 4, 10, { field: [col('produk', 'kategori')] }, { slicerMode: 'list', syncGroup: 'Kategori' }),
          v('c_flt_total', 'card', 4, 0, 5, 4, { values: [mea('m_total')] }),
          v('c_flt_trx', 'card', 9, 0, 5, 4, { values: [mea('m_trx')] }),
          v('pie_flt_sub', 'pie', 4, 4, 10, 9, { category: [col('produk', 'subkategori')], values: [mea('m_total')] }, { donut: true, showLegend: true, sort: 'valueDesc', others: { mode: 'topN', n: 5 } }),
          v('tb_flt_top', 'table', 14, 0, 10, 13, { columns: [col('produk', 'nama_produk')], values: [mea('m_total')] }, { totals: true }, { title: 'Produk teratas', filters: [topProduk('tf_top', 5)] }),
          v('tm_flt_produk', 'treemap', 0, 13, 24, 10, { category: [col('produk', 'nama_produk')], values: [mea('m_total')] }, { maxCategories: 100, dataLabels: true, others: { mode: 'percent', percent: 4 } }),
        ],
      },
      {
        // Sub-fase 2D-2: sort by column, USERELATIONSHIP, VAR, context transition, STARTOF/ENDOF/NEXT, CALCULATETABLE.
        id: 'pg_fungsi',
        name: 'Fungsi Lanjutan',
        filters: [{ id: 'pf_fl_tahun', field: { tableId: 'kalender', column: 'tahun' }, filter: { kind: 'basic', mode: 'include', values: [2024] } }],
        visuals: [
          v('c_fl_rata', 'card', 0, 0, 6, 4, { values: [mea('m_rata_bulan')] }),
          v('c_fl_atas', 'card', 6, 0, 6, 4, { values: [mea('m_bulan_atas')] }),
          v('c_fl_lunas', 'card', 12, 0, 6, 4, { values: [mea('m_lunas')] }),
          v('c_fl_besar', 'card', 18, 0, 6, 4, { values: [mea('m_trx_besar')] }),
          v(
            'col_fl_bulan',
            'column',
            0,
            4,
            24,
            10,
            { axis: [col('kalender', 'nama_bulan')], values: [mea('m_total'), mea('m_lunas')] },
            { stacking: 'clustered', showLegend: true, sort: 'axisAsc', maxCategories: 50 },
            {
              title: 'Penjualan per bulan: tanggal transaksi dan tanggal lunas',
              // Format kondisional grafik: batang tanggal transaksi diwarnai menurut posisinya dalam rentang.
              conditionalFormats: [
                {
                  id: 'cf_fl_bulan',
                  target: mea('m_total'),
                  kind: 'rules',
                  apply: 'background',
                  thresholds: 'percent',
                  rules: [
                    // Warna dipilih berbeda dari warna seri (biru, oranye) agar tidak tertukar dengan seri lain.
                    { op: 'gte', value: 50, color: 'teal', icon: 'circle', label: 'Bulan kuat (≥ 50% rentang)' },
                    { op: 'notBlank', color: 'gray', icon: 'triangle', label: 'Bulan lemah' },
                  ],
                },
              ],
            },
          ),
          v(
            'tb_fl_bulan',
            'table',
            0,
            14,
            24,
            10,
            { columns: [col('kalender', 'nama_bulan')], values: [mea('m_total'), mea('m_porsi_tahun'), mea('m_akhir_bulan'), mea('m_bulan_depan')] },
            { totals: true },
          ),
        ],
      },
      {
        // Sub-fase 3A: insight otomatis dan deteksi anomali.
        id: 'pg_insight',
        name: 'Insight',
        visuals: [
          v(
            'ins_total',
            'insight',
            0,
            0,
            12,
            22,
            {
              values: [mea('m_total')],
              axis: [col('kalender', 'tanggal')],
              category: [col('produk', 'kategori'), col('toko', 'pulau'), col('penjualan', 'metode_bayar'), col('produk', 'nama_produk')],
            },
            { insight: { grain: 'month' } },
            { title: 'Insight Total Penjualan per bulan' },
          ),
          v('s_ins_pulau', 'slicer', 12, 0, 6, 4, { field: [col('toko', 'pulau')] }, { slicerMode: 'dropdown' }),
          v(
            'line_ins_bulan',
            'line',
            12,
            4,
            12,
            9,
            { axis: [col('kalender', 'tahun_bulan')], values: [mea('m_total')] },
            { showLegend: true, sort: 'axisAsc', maxCategories: 500, anomaly: { enabled: true } },
            { title: 'Penjualan bulanan dengan deteksi anomali' },
          ),
          v(
            'line_ins_harian',
            'line',
            12,
            13,
            12,
            9,
            { axis: [col('kalender', 'tanggal')], values: [mea('m_trx')] },
            { showLegend: true, sort: 'axisAsc', maxCategories: 800, anomaly: { enabled: true, threshold: 3.5, window: 7 } },
            { title: 'Transaksi harian dengan deteksi anomali (jendela 7 hari)' },
          ),
          v(
            'ins_rata',
            'insight',
            0,
            22,
            24,
            12,
            { values: [mea('m_avg')], axis: [col('kalender', 'tanggal')], category: [col('produk', 'kategori')] },
            { insight: { grain: 'quarter' } },
            { title: 'Insight Rata-rata per Transaksi per kuartal (measure tidak aditif)' },
          ),
        ],
      },
      {
        // Sub-fase 3D: peramalan dengan musiman, validasi silang, interval prediksi, dan uji balik.
        id: 'pg_peramalan',
        name: 'Peramalan',
        visuals: [
          v(
            'fc_bulan',
            'line',
            0,
            0,
            12,
            11,
            { axis: [col('kalender', 'tahun_bulan')], values: [mea('m_total')] },
            { showLegend: true, sort: 'axisAsc', maxCategories: 500, forecast: { enabled: true, horizon: 6, ignoreLast: 3 } },
            { title: 'Penjualan bulanan: ramalan 6 bulan, uji balik 3 bulan terakhir' },
          ),
          v(
            'fc_kuartal',
            'area',
            12,
            0,
            12,
            11,
            { axis: [col('kalender', 'periode_kuartal')], values: [mea('m_trx')] },
            { showLegend: true, sort: 'axisAsc', maxCategories: 500, forecast: { enabled: true, level: 80 } },
            { title: 'Transaksi per kuartal: ramalan otomatis, interval 80%' },
          ),
          v(
            'fc_harian',
            'line',
            0,
            11,
            24,
            12,
            { axis: [col('kalender', 'tanggal')], values: [mea('m_trx')] },
            { showLegend: true, sort: 'axisAsc', maxCategories: 800, forecast: { enabled: true, horizon: 28 } },
            { title: 'Transaksi harian: ramalan 28 hari (musim mingguan otomatis)' },
          ),
        ],
      },
      {
        // Fase 4: analisis yang menjawab "mengapa", penggeser skenario, dan angka hidup di dalam teks.
        id: 'pg_analisis',
        name: 'Analisis',
        visuals: [
          v('an_teks', 'text', 0, 0, 24, 4, {}, { text: { heading: '{Total Penjualan} dari {Jumlah Transaksi} transaksi', body: 'Klik sebuah batang di halaman ini: angka di kalimat ini ikut berubah.' } }),
          v('an_faktor', 'drivers', 0, 4, 24, 16, { values: [mea('m_trx_juta')], size: [mea('m_trx')], category: [col('produk', 'kategori'), col('toko', 'pulau'), col('penjualan', 'metode_bayar'), col('kalender', 'nama_bulan')] }, {}, { title: 'Transaksi di atas 1 juta: apa yang membedakannya' }),
          v('an_beda', 'compare', 0, 20, 12, 12, { group: [col('penjualan', 'metode_bayar')], values: [mea('m_trx_juta')], size: [mea('m_trx')] }, { level: 95 }, { title: 'Apakah metode bayar berpengaruh pada transaksi di atas 1 juta?' }),
          v('an_urai', 'breakdown', 12, 20, 12, 12, { values: [mea('m_total')], category: [col('toko', 'pulau'), col('toko', 'kota'), col('produk', 'kategori'), col('penjualan', 'metode_bayar')] }, {}, { title: 'Uraikan penjualan langkah demi langkah' }),
          v('an_kelompok', 'groups', 0, 32, 12, 14, { details: [col('toko', 'nama_toko')], values: [mea('m_total'), mea('m_trx'), mea('m_avg')] }, {}, { title: 'Toko yang mirip' }),
          v('an_kecil', 'multiples', 12, 32, 12, 14, { group: [col('toko', 'nama_toko')], axis: [col('kalender', 'tahun_bulan')], values: [mea('m_total')] }, { maxCategories: 12 }, { title: 'Penjualan bulanan setiap toko' }),
          v('an_x_harga', 'parameter', 0, 46, 8, 4, { values: [mea('m_x_harga')] }, {}),
          v('an_x_unit', 'parameter', 0, 50, 8, 4, { values: [mea('m_x_unit')] }, {}),
          v('an_skenario', 'card', 0, 54, 8, 4, { values: [mea('m_skenario')] }, {}),
          v('an_peka', 'sensitivity', 8, 46, 16, 12, { values: [mea('m_skenario')], tooltips: [mea('m_x_harga'), mea('m_x_unit')] }, {}, { title: 'Penggeser mana yang paling berpengaruh' }),
        ],
      },
    ],
    filters: [
      // Kartu siap pakai tanpa pilihan: tidak mengubah angka halaman mana pun sampai pulau dipilih.
      { id: 'rf_pulau', field: { tableId: 'toko', column: 'pulau' }, filter: { kind: 'basic', mode: 'include', values: [] } },
    ],
    geo: [
      {
        id: 'geo_wilayah',
        name: 'Wilayah sederhana',
        fileName: 'wilayah-sederhana.geojson',
        bytes: Buffer.byteLength(JSON.stringify(geoCollection)),
        featureCount: geoCollection.features.length,
        properties: ['kode', 'nama'],
        data: geoCollection,
      },
    ],
    bookmarks: [
      bookmark('bm_elek_2024', 'Elektronik 2024', 'pg_ringkasan', {
        s_tahun: { kind: 'in', values: [2024] },
        s_kat: { kind: 'in', values: ['Elektronik'] },
        // Slicer kategori di halaman Filter & Interaksi disinkronkan dengan s_kat.
        s_flt_kat: { kind: 'in', values: ['Elektronik'] },
      }),
      bookmark('bm_kuartal_2024', 'Tren kuartal 2024', 'pg_ringkasan', {}, { drill: { col_tren: { level: 1, path: [{ value: 2024 }] } } }),
      bookmark('bm_format', 'Format tanpa filter', 'pg_format'),
      // Sub-fase 2D-1: bookmark yang menyimpan filter panel Filter (Top 3 menggantikan Top 5).
      bookmark('bm_flt_top3', 'Top 3 produk', 'pg_filter', {}, {
        filters: { report: [reportPulau], pages: { pg_filter: filterPageCards }, visuals: { tb_flt_top: [topProduk('tf_top', 3)] } },
      }),
    ],
  },
};
const reportText = JSON.stringify(report, null, 2) + '\n';
writeFileSync(join(root, 'contoh-penjualan.nusabi.json'), reportText);
total += Buffer.byteLength(reportText);
console.log(`contoh-penjualan.nusabi.json  ${(Buffer.byteLength(reportText) / 1024).toFixed(1)} KB`);
console.log(`Total: ${(total / 1024).toFixed(1)} KB`);
if (total > 1024 * 1024) {
  console.error('Dataset contoh melebihi 1 MB.');
  process.exit(1);
}
