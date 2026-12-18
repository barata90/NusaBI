#!/usr/bin/env node
/**
 * Mengunduh dataset terbuka dari berbagai bidang ke datasets/terbuka/ dan merapikannya menjadi CSV
 * yang siap diimpor NusaBI. Setiap dataset menulis meta.json (sumber, lisensi, tanggal ambil, URL).
 * Jalankan: npm run datasets:unduh   (di balik proxy: NODE_USE_ENV_PROXY=1 npm run datasets:unduh)
 *
 * Wikimedia meminta User-Agent yang deskriptif dengan informasi kontak; isi DATASET_KONTAK (mis.
 * alamat surel atau URL) agar ikut dikirim. Rentang waktu tetap (bukan "sampai hari ini") sehingga
 * hasil unduhan ulang sama selama sumbernya tidak merevisi data.
 *
 * Sumber dan lisensi (diperiksa dari halaman resminya, lihat datasets/README.md):
 * - USGS Earthquake Catalog (FDSN): kejadian yang disusun USGS sendiri (jaringan `us`), karya
 *   Pemerintah Federal AS (17 U.S.C. § 105).
 * - Open-Meteo Historical Weather API (reanalisis ERA5): CC BY 4.0.
 * - World Bank World Development Indicators: CC BY 4.0.
 * - Our World in Data, CO2 and Greenhouse Gas Emissions: CC BY 4.0.
 * - Wikimedia Pageviews: CC0 1.0.
 * - UCI Machine Learning Repository, Online Retail II: CC BY 4.0.
 * - World Bank, Indonesia Database for Policy and Economic Research (INDO-DAPOER): CC BY 4.0.
 * - U.S. Energy Information Administration (EIA), Weekly Petroleum Supply dan Electric Power Monthly
 *   (penjualan listrik eceran): domain publik (karya Pemerintah Federal AS). API EIA memakai kunci di
 *   EIA_API_KEY (bawaan DEMO_KEY, dibatasi jumlah permintaan per jam).
 * - NOAA Global Monitoring Laboratory, CO2 bulanan Mauna Loa: karya Pemerintah Federal AS, disediakan
 *   bebas untuk publik (catatan "USE OF NOAA GML DATA" di berkas sumber); hanya pengukuran NOAA sejak
 *   Mei 1974 yang diambil.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { readSheet } from 'read-excel-file/node';
import { DATASETS, parseCsv, summary, writeCsv } from './bersama.mjs';

const OUT = join(DATASETS, 'terbuka');
const UA = `dataset-demo-unduh/1.0 (skrip unduh data terbuka${process.env.DATASET_KONTAK ? `; ${process.env.DATASET_KONTAK}` : ''})`;
const TODAY = new Date().toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, kind = 'text', tries = 5) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': UA, Accept: kind === 'json' ? 'application/json' : '*/*' } });
    } catch (e) {
      // Galat jaringan sesaat (koneksi putus, batas waktu): tunggu bertahap lalu coba lagi.
      if (attempt < tries) {
        await sleep(2000 * 2 ** attempt);
        continue;
      }
      throw e;
    }
    if (res.ok) return kind === 'json' ? res.json() : kind === 'buffer' ? new Uint8Array(await res.arrayBuffer()) : res.text();
    // 429/503: tunggu bertahap lalu coba lagi.
    if ((res.status === 429 || res.status >= 500) && attempt < tries) {
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    throw new Error(`${res.status} ${res.statusText}: ${url}`);
  }
}

const writeMeta = (dir, meta, files) => writeFileSync(join(OUT, dir, 'meta.json'), JSON.stringify({ ...meta, diambil: TODAY, berkas: files.map(summary) }, null, 2) + '\n');
const only = process.argv.slice(2);
const want = (id) => only.length === 0 || only.includes(id);

// -----------------------------------------------------------------------------
// 1. Gempa bumi di wilayah Indonesia, M ≥ 4,5, 2014–2024 (USGS)
if (want('gempa-indonesia-usgs')) {
  const url =
    'https://earthquake.usgs.gov/fdsnws/event/1/query?format=csv&eventtype=earthquake&orderby=time-asc&minmagnitude=4.5' +
    '&starttime=2014-01-01&endtime=2025-01-01&minlatitude=-11&maxlatitude=6&minlongitude=95&maxlongitude=141';
  const rows = parseCsv(await get(url)).filter((r) => r.net === 'us' && r.type === 'earthquake');
  const wilayah = (place) => {
    const i = place.lastIndexOf(',');
    return (i >= 0 ? place.slice(i + 1) : place).trim();
  };
  const out = rows.map((r) => {
    const waktu = r.time.replace('T', ' ').replace(/\.\d+Z$|Z$/, '');
    return [r.id, waktu, waktu.slice(0, 10), Number(r.latitude), Number(r.longitude), r.depth === '' ? '' : Number(r.depth), Number(r.mag), r.magType, r.place, wilayah(r.place), r.status];
  });
  const dir = 'gempa-indonesia-usgs';
  const f = writeCsv(
    join(OUT, dir, 'gempa.csv'),
    ['id_usgs', 'waktu_utc', 'tanggal_utc', 'lintang', 'bujur', 'kedalaman_km', 'magnitudo', 'jenis_magnitudo', 'lokasi', 'wilayah', 'status'],
    out,
  );
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Gempa bumi M ≥ 4,5 di wilayah Indonesia, 2014–2024',
      bidang: 'Kebencanaan dan geofisika',
      jenis: 'terbuka',
      sumber: 'U.S. Geological Survey, ANSS Comprehensive Earthquake Catalog (ComCat), layanan FDSN event',
      url_sumber: url,
      lisensi: 'Domain publik: karya Pemerintah Federal AS (17 U.S.C. § 105); hanya kejadian jaringan `us` (USGS NEIC)',
      atribusi: 'Sumber: U.S. Geological Survey (USGS), Earthquake Hazards Program.',
      pengolahan: 'Hanya jaringan `us` dan jenis earthquake; kolom dipilih dan diberi nama Indonesia; waktu UTC tanpa milidetik; kolom `wilayah` = teks sesudah koma terakhir pada `lokasi`.',
    },
    [f],
  );
  console.log(`gempa: ${out.length} kejadian`);
}

// -----------------------------------------------------------------------------
// 2. Cuaca harian tujuh kota, 2019–2024 (Open-Meteo, reanalisis ERA5)
if (want('cuaca-kota-open-meteo')) {
  const kota = [
    ['Jakarta', 'DKI Jakarta', 'Jawa', -6.2088, 106.8456],
    ['Surabaya', 'Jawa Timur', 'Jawa', -7.2575, 112.7521],
    ['Medan', 'Sumatera Utara', 'Sumatera', 3.5952, 98.6722],
    ['Pontianak', 'Kalimantan Barat', 'Kalimantan', -0.0263, 109.3425],
    ['Makassar', 'Sulawesi Selatan', 'Sulawesi', -5.1477, 119.4327],
    ['Denpasar', 'Bali', 'Bali & Nusa Tenggara', -8.6705, 115.2126],
    ['Jayapura', 'Papua', 'Papua', -2.5337, 140.7181],
  ];
  const vars = ['temperature_2m_max', 'temperature_2m_min', 'temperature_2m_mean', 'precipitation_sum', 'wind_speed_10m_max'];
  const rows = [];
  const kotaRows = [];
  const urls = [];
  for (const [nama, prov, pulau, lat, lon] of kota) {
    const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=2019-01-01&end_date=2024-12-31&daily=${vars.join(',')}&timezone=auto`;
    urls.push(url);
    const d = await get(url, 'json');
    kotaRows.push([nama, prov, pulau, lat, lon, d.latitude, d.longitude, d.elevation, d.timezone]);
    d.daily.time.forEach((t, i) => rows.push([nama, t, ...vars.map((v) => d.daily[v][i] ?? '')]));
    await sleep(500);
  }
  const dir = 'cuaca-kota-open-meteo';
  const files = [
    writeCsv(join(OUT, dir, 'cuaca_harian.csv'), ['kota', 'tanggal', 'suhu_maks_c', 'suhu_min_c', 'suhu_rata_c', 'curah_hujan_mm', 'kecepatan_angin_maks_kmj'], rows),
    writeCsv(join(OUT, dir, 'kota.csv'), ['kota', 'provinsi', 'pulau', 'lintang', 'bujur', 'lintang_grid', 'bujur_grid', 'elevasi_m', 'zona_waktu'], kotaRows),
  ];
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Cuaca harian tujuh kota Indonesia, 2019–2024',
      bidang: 'Iklim dan cuaca',
      jenis: 'terbuka',
      sumber: 'Open-Meteo Historical Weather API (reanalisis ERA5/ERA5-Land, Copernicus Climate Change Service)',
      url_sumber: urls[0],
      lisensi: 'CC BY 4.0 (Open-Meteo: "API data are offered under Attribution 4.0 International (CC BY 4.0)")',
      atribusi: 'Weather data by Open-Meteo.com (https://open-meteo.com/), berbasis reanalisis ERA5 Copernicus Climate Change Service.',
      pengolahan: 'Satu permintaan per kota dengan zona waktu lokal; kolom diberi nama Indonesia. Nilai adalah keluaran model reanalisis pada titik grid terdekat, bukan pengamatan stasiun.',
    },
    files,
  );
  console.log(`cuaca: ${rows.length} baris`);
}

// -----------------------------------------------------------------------------
// 3. Indikator pembangunan Indonesia dan lima negara ASEAN, 1990–2024 (World Bank)
if (want('indikator-asean-world-bank')) {
  const negara = { IDN: 'Indonesia', MYS: 'Malaysia', THA: 'Thailand', PHL: 'Filipina', VNM: 'Vietnam', SGP: 'Singapura' };
  const indikator = [
    ['NY.GDP.MKTP.CD', 'PDB (US$ berlaku)'],
    ['NY.GDP.MKTP.KD.ZG', 'Pertumbuhan PDB (% per tahun)'],
    ['NY.GDP.PCAP.CD', 'PDB per kapita (US$ berlaku)'],
    ['FP.CPI.TOTL.ZG', 'Inflasi harga konsumen (% per tahun)'],
    ['SP.POP.TOTL', 'Jumlah penduduk'],
    ['SP.DYN.LE00.IN', 'Angka harapan hidup saat lahir (tahun)'],
    ['SL.UEM.TOTL.ZS', 'Pengangguran (% angkatan kerja, estimasi ILO)'],
    ['EG.ELC.ACCS.ZS', 'Akses listrik (% penduduk)'],
    ['AG.LND.FRST.ZS', 'Luas hutan (% luas daratan)'],
  ];
  const nilai = [];
  const meta = [];
  for (const [kode, namaId] of indikator) {
    const url = `https://api.worldbank.org/v2/country/${Object.keys(negara).join(';')}/indicator/${kode}?format=json&date=1990:2024&per_page=1000`;
    const [info, data] = await get(url, 'json');
    if (info.pages > 1) throw new Error(`${kode}: lebih dari satu halaman`);
    for (const r of data ?? []) {
      if (r.value === null) continue;
      nilai.push([r.countryiso3code, negara[r.countryiso3code], kode, Number(r.date), r.value]);
    }
    const [, ind] = await get(`https://api.worldbank.org/v2/indicator/${kode}?format=json`, 'json');
    // Teks sumber dari API dapat memuat baris baru; dirapikan menjadi satu baris.
    meta.push([kode, namaId, ind[0].name, String(ind[0].sourceOrganization ?? '').replace(/\s+/g, ' ').trim()]);
    await sleep(300);
  }
  nilai.sort((a, b) => (a[0] + a[2] + a[3] < b[0] + b[2] + b[3] ? -1 : 1));
  const dir = 'indikator-asean-world-bank';
  const files = [
    writeCsv(join(OUT, dir, 'nilai_indikator.csv'), ['kode_negara', 'negara', 'kode_indikator', 'tahun', 'nilai'], nilai),
    writeCsv(join(OUT, dir, 'indikator.csv'), ['kode_indikator', 'nama_indikator', 'nama_asli', 'sumber_organisasi'], meta),
  ];
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Indikator pembangunan Indonesia dan lima negara ASEAN, 1990–2024',
      bidang: 'Ekonomi dan pembangunan',
      jenis: 'terbuka',
      sumber: 'World Bank, World Development Indicators (API v2)',
      url_sumber: 'https://api.worldbank.org/v2/country/IDN;MYS;THA;PHL;VNM;SGP/indicator/{kode}?format=json&date=1990:2024',
      lisensi: 'CC BY 4.0 (World Development Indicators: "This dataset is licensed under Creative Commons Attribution 4.0")',
      atribusi: 'Sumber: World Bank, World Development Indicators. Sumber asli setiap indikator ada di kolom sumber_organisasi.',
      pengolahan: 'Format panjang (satu baris per negara, indikator, tahun); tahun tanpa nilai tidak disertakan; nama negara dan nama indikator berbahasa Indonesia ditambahkan, nama asli tetap disimpan.',
    },
    files,
  );
  console.log(`world bank: ${nilai.length} nilai`);
}

// -----------------------------------------------------------------------------
// 4. Emisi CO2 ASEAN, Asia, dan dunia, sejak 1965 (Our World in Data)
if (want('emisi-co2-owid')) {
  const url = 'https://raw.githubusercontent.com/owid/co2-data/master/owid-co2-data.csv';
  const rows = parseCsv(await get(url));
  const countries = ['Indonesia', 'Malaysia', 'Thailand', 'Philippines', 'Vietnam', 'Singapore', 'Myanmar', 'Cambodia', 'Laos', 'Brunei', 'Asia', 'World'];
  const cols = ['country', 'year', 'iso_code', 'population', 'gdp', 'co2', 'co2_per_capita', 'co2_growth_prct', 'coal_co2', 'oil_co2', 'gas_co2', 'cement_co2', 'flaring_co2', 'share_global_co2'];
  for (const c of cols) if (!(c in rows[0])) throw new Error(`kolom ${c} tidak ada di data OWID`);
  const out = rows.filter((r) => countries.includes(r.country) && Number(r.year) >= 1965).map((r) => cols.map((c) => r[c]));
  const dir = 'emisi-co2-owid';
  const f = writeCsv(join(OUT, dir, 'co2.csv'), cols, out);
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Emisi CO2 negara ASEAN, Asia, dan dunia, 1965–2025',
      bidang: 'Lingkungan dan energi',
      jenis: 'terbuka',
      sumber: 'Our World in Data, CO2 and Greenhouse Gas Emissions (github.com/owid/co2-data); data emisi dari Global Carbon Project',
      url_sumber: url,
      lisensi: 'CC BY 4.0 untuk materi OWID; data pihak ketiga mengikuti lisensi sumbernya (Global Carbon Project: CC BY 4.0)',
      atribusi: 'Our World in Data (2024), CO2 and Greenhouse Gas Emissions, berbasis Global Carbon Project, Global Carbon Budget.',
      pengolahan: 'Dipilih 10 negara ASEAN, Asia, dan dunia sejak 1965 serta 14 kolom; nama kolom asli dipertahankan agar sesuai buku kode OWID. Repositori sumber tidak lagi diperbarui oleh OWID.',
    },
    [f],
  );
  console.log(`owid: ${out.length} baris`);
}

// -----------------------------------------------------------------------------
// 5. Kunjungan harian artikel Wikipedia bahasa Indonesia, 2023–2024 (Wikimedia)
if (want('wikipedia-pageviews')) {
  const artikel = ['Indonesia', 'Jakarta', 'Pemilihan_umum_Presiden_Indonesia_2024', 'Prabowo_Subianto', 'Idulfitri', 'Tahun_Baru_Imlek', 'Natal', 'Tim_nasional_sepak_bola_Indonesia', 'Gempa_bumi', 'Banjir'];
  const rows = [];
  for (const a of artikel) {
    const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/id.wikipedia/all-access/user/${encodeURIComponent(a)}/daily/20230101/20241231`;
    const d = await get(url, 'json');
    for (const it of d.items) rows.push([`${it.timestamp.slice(0, 4)}-${it.timestamp.slice(4, 6)}-${it.timestamp.slice(6, 8)}`, a.replace(/_/g, ' '), it.views]);
    await sleep(1500);
  }
  const dir = 'wikipedia-pageviews';
  const f = writeCsv(join(OUT, dir, 'kunjungan_artikel.csv'), ['tanggal', 'artikel', 'kunjungan'], rows);
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Kunjungan harian sepuluh artikel Wikipedia bahasa Indonesia, 2023–2024',
      bidang: 'Media dan informasi publik',
      jenis: 'terbuka',
      sumber: 'Wikimedia Pageviews REST API (proyek id.wikipedia, semua akses, agen pengguna manusia)',
      url_sumber: 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/id.wikipedia/all-access/user/{artikel}/daily/20230101/20241231',
      lisensi: 'CC0 1.0 ("All Analytics datasets are available under the Creative Commons CC0 dedication")',
      atribusi: 'Sumber: Wikimedia Foundation, Pageviews API (tidak wajib, CC0).',
      pengolahan: 'Satu baris per tanggal dan artikel; garis bawah pada judul diganti spasi. Hari tanpa kunjungan tidak dikirim API sehingga tidak ada barisnya.',
    },
    [f],
  );
  console.log(`wikipedia: ${rows.length} baris`);
}

// -----------------------------------------------------------------------------
// 6. Transaksi toko daring Online Retail II, enam negara Eropa, Des 2009–Des 2011 (UCI)
//    Dataset riil untuk template penjualan: nama kolom asli (bahasa Inggris) dipertahankan agar dialog
//    pencocokan kolom template diuji dengan data yang strukturnya tidak dibuat untuk NusaBI.
if (want('penjualan-online-retail-uci')) {
  const url = 'https://archive.ics.uci.edu/static/public/502/online+retail+ii.zip';
  const zip = unzipSync(await get(url, 'buffer'));
  const xlsx = zip['online_retail_II.xlsx'];
  if (!xlsx) throw new Error('online_retail_II.xlsx tidak ada di arsip UCI');
  const negara = ['Netherlands', 'Spain', 'Switzerland', 'Belgium', 'Portugal', 'Italy'];
  const header = ['Invoice', 'StockCode', 'Description', 'Quantity', 'InvoiceDate', 'Price', 'Customer ID', 'Country'];
  const pad2 = (n) => String(n).padStart(2, '0');
  // Waktu Excel disimpan sebagai pecahan hari; dibulatkan ke detik terdekat (07:44:59.999 → 07:45:00).
  const waktu = (d) => {
    const t = new Date(Math.round(d.getTime() / 1000) * 1000);
    return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())} ${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}:${pad2(t.getUTCSeconds())}`;
  };
  const rows = [];
  for (const sheet of ['Year 2009-2010', 'Year 2010-2011']) {
    const data = await readSheet(Buffer.from(xlsx), sheet);
    if (JSON.stringify(data[0]) !== JSON.stringify(header)) throw new Error(`header lembar ${sheet} berubah: ${JSON.stringify(data[0])}`);
    for (const r of data.slice(1)) {
      if (!negara.includes(r[7])) continue;
      rows.push([r[0], r[1], r[2] ?? '', r[3], waktu(r[4]), r[5], r[6] ?? '', r[7]]);
    }
  }
  const dir = 'penjualan-online-retail-uci';
  const f = writeCsv(join(OUT, dir, 'transaksi.csv'), header, rows);
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Transaksi toko daring Online Retail II, enam negara Eropa, Desember 2009–Desember 2011',
      bidang: 'Ritel dan e-commerce',
      jenis: 'terbuka',
      sumber: 'Chen, D. (2012). Online Retail II [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D',
      url_sumber: url,
      lisensi: 'CC BY 4.0 (halaman dataset UCI: "This dataset is licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) license")',
      atribusi: 'Chen, D. (2012). Online Retail II. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D',
      pengolahan: `Gabungan dua lembar (2009–2010 dan 2010–2011), hanya baris dengan Country ${negara.join(', ')}; nama dan urutan kolom asli dipertahankan; waktu dibulatkan ke detik. Faktur pembatalan (awalan C, Quantity negatif), ongkos kirim (StockCode POST), dan baris tanpa Customer ID tetap ada seperti di sumber.`,
    },
    [f],
  );
  console.log(`online retail: ${rows.length} baris`);
}

// -----------------------------------------------------------------------------
// 7. Realisasi APBD provinsi menurut jenis pendapatan dan belanja, 2012–2020 (World Bank INDO-DAPOER)
if (want('keuangan-daerah-world-bank')) {
  const pendapatan = ['REV.OSRV.CR', 'REV.DAU.CR', 'REV.DAK.CR', 'REV.RV.SHR.CR', 'REV.OTHR.CR'];
  const belanja = ['EC.XPD.STAF.CR', 'EC.XPD.GSR.CR', 'EC.XPD.CAP.CR', 'EC.XPD.OTHR.CR'];
  const total = { 'REV.TOTL.CR': 'total_revenue_idr', 'EC.XPD.TOTL.CR': 'total_expenditure_idr' };
  const urlOf = (kode) => `https://api.worldbank.org/v2/country/all/indicator/${kode}?source=45&format=json&per_page=20000&date=2012:2020`;
  const nilai = [];
  const akun = [];
  const totals = new Map();
  for (const kode of [...pendapatan, ...belanja, ...Object.keys(total)]) {
    const [info, data] = await get(urlOf(kode), 'json');
    if (info.pages > 1) throw new Error(`${kode}: lebih dari satu halaman`);
    // Provinsi ditandai akhiran ", Prop." pada nama wilayah INDO-DAPOER; kabupaten/kota tidak diambil.
    const prov = (data ?? []).filter((r) => r.value !== null && r.country.value.endsWith(', Prop.'));
    if (kode in total) {
      for (const r of prov) {
        const key = `${r.country.value}|${r.date}`;
        totals.set(key, { ...(totals.get(key) ?? {}), [total[kode]]: r.value });
      }
    } else {
      for (const r of prov) nilai.push([r.country.value, Number(r.date), kode, r.value]);
      const [, ind] = await get(`https://api.worldbank.org/v2/indicator/${kode}?source=45&format=json`, 'json');
      akun.push([kode, ind[0].name, pendapatan.includes(kode) ? 'Revenue' : 'Expenditure']);
    }
    await sleep(300);
  }
  nilai.sort((a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] - b[1] || (a[2] < b[2] ? -1 : 1)));
  const totalRows = [...totals]
    .map(([k, v]) => [...k.split('|').map((x, i) => (i === 1 ? Number(x) : x)), v.total_revenue_idr ?? '', v.total_expenditure_idr ?? ''])
    .sort((a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] - b[1]));
  const dir = 'keuangan-daerah-world-bank';
  const files = [
    writeCsv(join(OUT, dir, 'realisasi_apbd.csv'), ['region', 'year', 'indicator_code', 'value_idr'], nilai),
    writeCsv(join(OUT, dir, 'indicators.csv'), ['indicator_code', 'indicator_name', 'category'], akun),
    writeCsv(join(OUT, dir, 'reported_totals.csv'), ['region', 'year', 'total_revenue_idr', 'total_expenditure_idr'], totalRows),
  ];
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Realisasi APBD 34 provinsi menurut jenis pendapatan dan belanja, 2012–2020',
      bidang: 'Keuangan publik',
      jenis: 'terbuka',
      sumber: 'World Bank, Indonesia Database for Policy and Economic Research (INDO-DAPOER), API v2 sumber 45; data asli dari Kementerian Keuangan (DJPK)',
      url_sumber: 'https://api.worldbank.org/v2/country/all/indicator/{kode}?source=45&format=json&date=2012:2020',
      lisensi: 'CC BY 4.0 (katalog data World Bank untuk INDO-DAPOER: Creative Commons Attribution 4.0)',
      atribusi: 'Sumber: World Bank, Indonesia Database for Policy and Economic Research (INDO-DAPOER).',
      pengolahan: 'Hanya wilayah provinsi (nama berakhiran ", Prop."), tahun 2012–2020, lima jenis pendapatan dan empat jenis belanja menurut klasifikasi ekonomi; nilai dalam rupiah apa adanya. Total pendapatan dan total belanja yang dilaporkan disimpan terpisah untuk pemeriksaan.',
    },
    files,
  );
  console.log(`indo-dapoer: ${nilai.length} nilai`);
}

// -----------------------------------------------------------------------------
// 8. Stok dan arus mingguan minyak mentah dan empat produk BBM Amerika Serikat, 2023–2024 (EIA)
//    Arus disajikan sebagai mutasi bertanda (masuk positif, keluar negatif) agar stok akhir dapat
//    dihitung dari stok awal; selisih terhadap stok yang dilaporkan dicatat sebagai baris penyesuaian.
if (want('persediaan-minyak-eia')) {
  const key = process.env.EIA_API_KEY ?? 'DEMO_KEY';
  const produk = [
    ['CRUDE', 'Crude oil (including SPR)', 'WCRSTUS1', [['Field production', 'WCRFPUS2'], ['Imports', 'WCRIMUS2']], [['Exports', 'WCREXUS2'], ['Refiner net input', 'WCRRIUS2']]],
    ['DIST', 'Distillate fuel oil', 'WDISTUS1', [['Refiner and blender net production', 'WDIRPUS2'], ['Imports', 'WDIIMUS2']], [['Exports', 'WDIEXUS2'], ['Product supplied', 'WDIUPUS2']]],
    ['JET', 'Kerosene-type jet fuel', 'WKJSTUS1', [['Refiner and blender net production', 'WKJRPUS2'], ['Imports', 'WKJIMUS2']], [['Exports', 'WKJEXUS2'], ['Product supplied', 'WKJUPUS2']]],
    ['RESID', 'Residual fuel oil', 'WRESTUS1', [['Refiner and blender net production', 'WRERPUS2'], ['Imports', 'WREIMUS2']], [['Exports', 'WREEXUS2'], ['Product supplied', 'WREUPUS2']]],
    ['PROPANE', 'Propane/propylene', 'WPRSTUS1', [['Refiner, blender, and gas plant net production', 'WPRTP_NUS_2'], ['Imports', 'WPRIM_NUS-Z00_2']], [['Exports', 'W_EPLLPZ_EEX_NUS-Z00_MBBLD'], ['Product supplied', 'WPRUP_NUS_2']]],
  ];
  const seri = new Map();
  for (const [, , stok, masuk, keluar] of produk) {
    for (const id of [stok, ...masuk.map((x) => x[1]), ...keluar.map((x) => x[1])]) {
      const d = await get(`https://api.eia.gov/v2/seriesid/PET.${id}.W?api_key=${key}`, 'json');
      if (!d.response) throw new Error(`EIA ${id}: ${JSON.stringify(d).slice(0, 200)}`);
      seri.set(id, new Map(d.response.data.filter((r) => r.value !== null).map((r) => [r.period, Number(r.value)])));
      await sleep(key === 'DEMO_KEY' ? 4000 : 300);
    }
  }
  const awal = '2022-12-30';
  const minggu = [...seri.get('WCRSTUS1').keys()].filter((w) => w > awal && w <= '2024-12-27').sort();
  const arus = [];
  const stokMingguan = [];
  const stokAwal = [];
  for (const [kode, , stok, masuk, keluar] of produk) {
    const s = seri.get(stok);
    if (!s.has(awal)) throw new Error(`${stok}: stok ${awal} tidak ada`);
    stokAwal.push([awal, kode, s.get(awal)]);
    let prev = s.get(awal);
    for (const w of minggu) {
      // Arus mingguan EIA berupa laju rata-rata ribu barel per hari; volume seminggu = laju × 7.
      const baris = [
        ...masuk.map(([nama, id]) => [w, kode, nama, 7 * seri.get(id).get(w)]),
        ...keluar.map(([nama, id]) => [w, kode, nama, -7 * seri.get(id).get(w)]),
      ];
      if (baris.some((b) => Number.isNaN(b[3]))) throw new Error(`${kode} ${w}: arus tidak lengkap`);
      const net = baris.reduce((t, b) => t + b[3], 0);
      const selisih = s.get(w) - prev - net;
      if (selisih !== 0) baris.push([w, kode, 'Balancing adjustment', selisih]);
      arus.push(...baris);
      stokMingguan.push([w, kode, s.get(w)]);
      prev = s.get(w);
    }
  }
  const dir = 'persediaan-minyak-eia';
  const files = [
    writeCsv(join(OUT, dir, 'weekly_flows.csv'), ['week_ending', 'product_code', 'flow', 'volume_kbbl'], arus),
    writeCsv(join(OUT, dir, 'products.csv'), ['product_code', 'product', 'stock_series'], produk.map(([kode, nama, stok]) => [kode, nama, stok])),
    writeCsv(join(OUT, dir, 'opening_stocks.csv'), ['as_of', 'product_code', 'stocks_kbbl'], stokAwal),
    writeCsv(join(OUT, dir, 'weekly_stocks.csv'), ['week_ending', 'product_code', 'ending_stocks_kbbl'], stokMingguan),
  ];
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Stok dan arus mingguan minyak mentah dan empat produk BBM Amerika Serikat, 2023–2024',
      bidang: 'Energi dan rantai pasok',
      jenis: 'terbuka',
      sumber: 'U.S. Energy Information Administration (EIA), Weekly Petroleum Status Report (API v2, rute seriesid)',
      url_sumber: 'https://api.eia.gov/v2/seriesid/PET.{seri}.W?api_key={kunci}',
      lisensi: 'Domain publik: karya Pemerintah Federal AS (17 U.S.C. § 105); kebijakan EIA mengizinkan pemakaian ulang dengan menyebut sumber',
      atribusi: 'Sumber: U.S. Energy Information Administration, Weekly Petroleum Status Report.',
      pengolahan: 'Minggu berakhir 6 Januari 2023 sampai 27 Desember 2024; arus (laju ribu barel per hari) dikali 7 menjadi volume mingguan dalam ribu barel, bertanda positif untuk masuk dan negatif untuk keluar. Baris "Balancing adjustment" = perubahan stok yang dilaporkan dikurangi arus bersih (hanya bila tidak nol). Stok awal = stok yang dilaporkan untuk minggu berakhir 30 Desember 2022.',
    },
    files,
  );
  console.log(`eia: ${arus.length} baris arus`);
}

// -----------------------------------------------------------------------------
// 9. CO2 atmosfer bulanan Mauna Loa, Mei 1974–Des 2025 (NOAA GML)
if (want('co2-mauna-loa-noaa')) {
  const url = 'https://gml.noaa.gov/webdata/ccgg/trends/co2/co2_mm_mlo.csv';
  const text = (await get(url))
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n');
  const pad = (n) => String(n).padStart(2, '0');
  // Pengukuran NOAA dimulai Mei 1974; data sebelumnya milik Scripps Institution of Oceanography.
  const rows = parseCsv(text).filter((r) => {
    const ym = `${r.year}-${pad(r.month)}`;
    return ym >= '1974-05' && ym <= '2025-12';
  });
  const out = rows.map((r) => {
    const ym = `${r.year}-${pad(r.month)}`;
    const neg = (v) => (Number(v) < 0 ? '' : Number(v));
    // Bulan tanpa pengukuran diinterpolasi NOAA dan ditandai simpangan baku negatif.
    const interpolasi = Number(r.sdev) < 0;
    // Erupsi Mauna Loa: Des 2022 sampai 4 Juli 2023 diukur di Maunakea (sekitar 21 mil di utara).
    const stasiun = ym >= '2022-12' && ym <= '2023-06' ? 'Maunakea' : ym === '2023-07' ? 'Maunakea dan Mauna Loa' : 'Mauna Loa';
    return [ym, `${ym}-01`, Number(r.year), Number(r.month), Number(r.average), Number(r.deseasonalized), Number(r.ndays) < 0 ? '' : Number(r.ndays), neg(r.sdev), neg(r.unc), interpolasi, stasiun];
  });
  for (let i = 1; i < out.length; i++) {
    const [y0, m0] = [out[i - 1][2], out[i - 1][3]];
    if (out[i][2] * 12 + out[i][3] !== y0 * 12 + m0 + 1) throw new Error(`co2: bulan terlewati sesudah ${out[i - 1][0]}`);
  }
  const dir = 'co2-mauna-loa-noaa';
  const f = writeCsv(
    join(OUT, dir, 'co2_bulanan.csv'),
    ['tahun_bulan', 'tanggal', 'tahun', 'bulan', 'co2_ppm', 'co2_tanpa_musim_ppm', 'hari_ukur', 'simpangan_baku_ppm', 'ketidakpastian_ppm', 'diinterpolasi', 'stasiun'],
    out,
  );
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Konsentrasi CO2 atmosfer bulanan di Mauna Loa, Mei 1974–Desember 2025',
      bidang: 'Iklim dan atmosfer',
      jenis: 'terbuka',
      sumber: 'NOAA Global Monitoring Laboratory (GML), Trends in Atmospheric Carbon Dioxide, rata-rata bulanan Mauna Loa',
      url_sumber: url,
      lisensi: 'Domain publik: karya Pemerintah Federal AS (17 U.S.C. § 105); berkas sumber menyatakan data "made freely available to the public and the scientific community" dan meminta sitasi',
      atribusi: 'Dr. Xin Lan, NOAA/GML (gml.noaa.gov/ccgg/trends/) dan Dr. Ralph Keeling, Scripps Institution of Oceanography (scrippsco2.ucsd.edu/).',
      pengolahan:
        'Baris komentar (#) dibuang; hanya Mei 1974–Desember 2025 (pengukuran NOAA) yang diambil. Nilai negatif penanda "tidak ada informasi" pada hari_ukur, simpangan_baku_ppm, dan ketidakpastian_ppm dikosongkan; bulan yang diinterpolasi NOAA (simpangan baku negatif) ditandai di kolom diinterpolasi. Desember 2022–Juni 2023 diukur di Maunakea karena erupsi Mauna Loa (kolom stasiun).',
    },
    [f],
  );
  console.log(`co2 mauna loa: ${out.length} bulan`);
}

// -----------------------------------------------------------------------------
// 10. Penjualan listrik eceran Amerika Serikat per sektor, bulanan 2001–2024 (EIA)
if (want('listrik-eceran-eia')) {
  const key = process.env.EIA_API_KEY ?? 'DEMO_KEY';
  const sektor = [
    ['RES', 'Residential', 'Rumah tangga'],
    ['COM', 'Commercial', 'Komersial'],
    ['IND', 'Industrial', 'Industri'],
    ['TRA', 'Transportation', 'Transportasi'],
    ['OTH', 'Other', 'Lainnya'],
  ];
  const seri = new Map();
  for (const kode of ['ALL', ...sektor.map((x) => x[0])]) {
    const d = await get(`https://api.eia.gov/v2/seriesid/ELEC.SALES.US-${kode}.M?api_key=${key}`, 'json');
    if (!d.response) throw new Error(`EIA ${kode}: ${JSON.stringify(d).slice(0, 200)}`);
    seri.set(kode, new Map(d.response.data.filter((r) => r.sales !== null).map((r) => [r.period, Number(r.sales)])));
    await sleep(key === 'DEMO_KEY' ? 4000 : 300);
  }
  const bulan = [...seri.get('ALL').keys()].filter((p) => p >= '2001-01' && p <= '2024-12').sort();
  if (bulan.length !== 288) throw new Error(`listrik: ${bulan.length} bulan, harus 288`);
  const out = [];
  for (const p of bulan) {
    let jumlah = 0;
    for (const [kode] of sektor) {
      const v = seri.get(kode).get(p);
      if (v === undefined) throw new Error(`listrik ${kode} ${p}: kosong`);
      jumlah += v;
      // Juta kWh = GWh; lima desimal seperti sumber.
      out.push([p, `${p}-01`, kode, Math.round(v * 1e5) / 1e5]);
    }
    // Total semua sektor dari EIA harus sama dengan jumlah per sektor (selisih pembulatan saja).
    if (Math.abs(jumlah - seri.get('ALL').get(p)) > 1e-3) throw new Error(`listrik ${p}: jumlah sektor ${jumlah} ≠ total ${seri.get('ALL').get(p)}`);
  }
  const dir = 'listrik-eceran-eia';
  const files = [
    writeCsv(join(OUT, dir, 'penjualan_listrik.csv'), ['tahun_bulan', 'tanggal', 'kode_sektor', 'penjualan_gwh'], out),
    writeCsv(join(OUT, dir, 'sektor.csv'), ['kode_sektor', 'sector', 'sektor'], sektor),
  ];
  writeMeta(
    dir,
    {
      id: dir,
      judul: 'Penjualan listrik eceran Amerika Serikat per sektor, bulanan 2001–2024',
      bidang: 'Energi',
      jenis: 'terbuka',
      sumber: 'U.S. Energy Information Administration (EIA), Electric Power Monthly: Retail sales of electricity (API v2, rute seriesid ELEC.SALES.US-{sektor}.M)',
      url_sumber: 'https://api.eia.gov/v2/seriesid/ELEC.SALES.US-{sektor}.M?api_key={kunci}',
      lisensi: 'Domain publik: karya Pemerintah Federal AS (17 U.S.C. § 105); kebijakan EIA mengizinkan pemakaian ulang dengan menyebut sumber',
      atribusi: 'Sumber: U.S. Energy Information Administration, Electric Power Monthly.',
      pengolahan:
        'Januari 2001 sampai Desember 2024, lima sektor (rumah tangga, komersial, industri, transportasi, lainnya); satuan juta kWh (= GWh), dibulatkan ke lima desimal. Jumlah kelima sektor diperiksa sama dengan seri total EIA (ELEC.SALES.US-ALL.M) untuk setiap bulan.',
    },
    files,
  );
  console.log(`listrik eia: ${out.length} baris`);
}
