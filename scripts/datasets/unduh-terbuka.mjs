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
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    if (res.ok) return kind === 'json' ? res.json() : res.text();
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
