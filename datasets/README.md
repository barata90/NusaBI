# Dataset demo NusaBI

Folder ini mengumpulkan dataset untuk mendemonstrasikan NusaBI: data dari fase-fase sebelumnya, data untuk deteksi anomali dan *insight* (Sub-fase 3A), data untuk template laporan penjualan, keuangan, dan persediaan (Sub-fase 3B), data untuk asisten bahasa alami (Sub-fase 3C), deret musiman untuk peramalan (Sub-fase 3D), dan data terbuka dari berbagai bidang. Semua berkas berupa CSV UTF-8 berpemisah koma dengan titik desimal, sehingga terimpor tanpa pengaturan tambahan.

Setiap dataset di `sintetis/` dan `terbuka/` punya `README.md` (isi kolom, sumber, lisensi, dan langkah demo) serta `meta.json`. Daftar lengkap yang dapat dibaca mesin ada di [`katalog.json`](katalog.json). Test `src/test/datasets.test.ts` mengimpor setiap CSV di folder ini dengan jalur impor aplikasi (pratinjau, opsi yang terdeteksi, aturan impor terbaru) dan memastikan jumlah baris, nama kolom, dan tipe kolomnya sesuai katalog.

## Cara memakai

1. Jalankan NusaBI (`npm run dev`) atau buka *deployment*-nya.
2. Seret satu atau beberapa berkas CSV dari folder dataset ke jendela aplikasi (atau **File** → **Impor data**).
3. Buat relasi di tampilan **Model** bila dataset terdiri dari beberapa tabel (kolom kunci disebut di README dataset), lalu ikuti langkah demo di README dataset tersebut.

Di GitHub, buka berkas lalu klik **Download raw file** untuk mengunduh satu berkas.

## Ringkasan

| Dataset | Bidang | Jenis | Isi | Lisensi | Fitur yang didemokan |
|---|---|---|---|---|---|
| [NusaMart (laporan contoh)](../samples) | Ritel | riwayat | 6.211 transaksi 2023–2024, 27 produk, 12 toko, target, GeoJSON | CC0 (sintetis) | Semua fitur Fase 1 sampai 3A, asisten bahasa alami (3C), dan peramalan (3D) lewat **Buka laporan contoh** |
| [Impor tiga format](../e2e/data) | Uji impor | riwayat | Excel, JSON, Parquet kecil | CC0 (sintetis) | Impor Excel/JSON/Parquet di build produksi |
| [Uji lapangan](../e2e/uji-lapangan/data) | Kualitas data | riwayat | Format Indonesia, data kotor, ID panjang, relasi, oracle | CC0 (sintetis) | Impor angka/tanggal Indonesia, deteksi relasi, kualitas data |
| [Kunjungan situs](sintetis/kunjungan-situs) | Analitik web | sintetis | 7.310 baris harian per kanal dan perangkat, 7 peristiwa berlabel | CC0 (sintetis) | Deteksi anomali, *insight*, kunci jawaban anomali (Sub-fase 3A) |
| [Keuangan](sintetis/keuangan) | Akuntansi | sintetis | Bagan akun, 5 unit, 4.648 baris jurnal, anggaran bulanan | CC0 (sintetis) | Laba rugi, realisasi vs anggaran; template keuangan (jurnal debit/kredit dengan anggaran) |
| [Persediaan](sintetis/persediaan) | Rantai pasok | sintetis | 16 barang, 4 gudang, stok awal, 9.595 mutasi | CC0 (sintetis) | Saldo stok, perputaran, susut; template persediaan (masuk/keluar, stok awal, gudang) |
| [Tanya-jawab NusaMart](sintetis/tanya-jawab-nusamart) | Ritel | sintetis | 13 pertanyaan dengan ekspresi *measure* dan jawaban | CC0 (sintetis) | Jawaban acuan asisten bahasa alami (Sub-fase 3C) |
| [Gempa Indonesia](terbuka/gempa-indonesia-usgs) | Kebencanaan | terbuka | 9.561 gempa M ≥ 4,5, 2014–2024 | Domain publik (USGS) | Deret waktu, pencilan, transformasi teks lokasi |
| [Cuaca tujuh kota](terbuka/cuaca-kota-open-meteo) | Iklim | terbuka | 15.344 hari-kota, 2019–2024 | CC BY 4.0 (Open-Meteo) | Deteksi anomali curah hujan, perbandingan kota |
| [Indikator ASEAN](terbuka/indikator-asean-world-bank) | Ekonomi | terbuka | 9 indikator, 6 negara, 1990–2024 | CC BY 4.0 (World Bank) | Format panjang, *pivot*, pertumbuhan YoY |
| [Emisi CO2](terbuka/emisi-co2-owid) | Lingkungan | terbuka | 12 wilayah, 1965–2025 | CC BY 4.0 (OWID) | Komposisi sumber emisi, per kapita |
| [Pageviews Wikipedia](terbuka/wikipedia-pageviews) | Media | terbuka | 10 artikel, kunjungan harian 2023–2024 | CC0 (Wikimedia) | Lonjakan peristiwa nyata sebagai anomali |
| [Online Retail II](terbuka/penjualan-online-retail-uci) | Ritel | terbuka | 19.417 baris faktur, 6 negara Eropa, 2009–2011 | CC BY 4.0 (UCI) | Template penjualan: nilai dari jumlah × harga, produk dibentuk dari transaksi |
| [Realisasi APBD provinsi](terbuka/keuangan-daerah-world-bank) | Keuangan publik | terbuka | 34 provinsi, 5 jenis pendapatan, 4 jenis belanja, 2012–2020 | CC BY 4.0 (World Bank) | Template keuangan: tanggal dari tahun, pemetaan jenis akun, dicocokkan dengan total resmi |
| [Stok minyak AS](terbuka/persediaan-minyak-eia) | Energi | terbuka | Arus dan stok mingguan 5 produk, 2023–2024 | Domain publik (EIA) | Template persediaan: jumlah bertanda, stok akhir dicocokkan dengan stok resmi |
| [CO2 Mauna Loa](terbuka/co2-mauna-loa-noaa) | Iklim | terbuka | 620 bulan, Mei 1974–Des 2025 | Domain publik (NOAA) | Peramalan dengan musiman, uji balik 24 bulan, interval prediksi (Sub-fase 3D) |
| [Listrik eceran AS](terbuka/listrik-eceran-eia) | Energi | terbuka | 288 bulan × 5 sektor, 2001–2024 | Domain publik (EIA) | Peramalan dibandingkan dengan naive musiman, slicer sektor (Sub-fase 3D) |

Dataset riwayat tetap berada di tempat asalnya karena dipakai aplikasi dan test (laporan contoh dimuat dari `samples/`); folder ini hanya merujuknya. Data uji skala besar (200 ribu sampai 3 juta baris) tidak disimpan di repo; bangkitkan dengan `python3 scripts/uji-lapangan/bangkit_besar.py` (hasil di `uji-data/generated/`, lihat [docs/TEMUAN-UJI-LAPANGAN.md](../docs/TEMUAN-UJI-LAPANGAN.md)).

## Membuat ulang

```bash
npm run datasets:sintetis
```

```bash
npm run datasets:unduh
```

```bash
npm run datasets:katalog
```

`datasets:sintetis` membangkitkan data sintetis secara deterministik (hasil identik di setiap mesin). `datasets:unduh` mengunduh ulang data terbuka dengan rentang waktu tetap; hasilnya sama selama sumber tidak merevisi datanya (data reanalisis dan katalog gempa sesekali direvisi). Di balik proxy, jalankan dengan `NODE_USE_ENV_PROXY=1`. Wikimedia meminta *User-Agent* yang menyertakan kontak, jadi isi variabel `DATASET_KONTAK` dengan alamat surel atau URL Anda sebelum mengunduh. API EIA memerlukan kunci: kunci bawaan `DEMO_KEY` dibatasi jumlah permintaannya per jam (skrip memberi jeda antarpermintaan), dan kunci gratis dari situs EIA dapat dipasang di variabel `EIA_API_KEY`.

## Lisensi dan atribusi

Data sintetis NusaBI (semua dataset berjenis riwayat dan sintetis) dilepas dengan CC0 1.0: nama perusahaan, toko, dan orang bersifat fiktif. Data terbuka mengikuti lisensi sumbernya; atribusi yang diminta sumber tercantum di README dan `meta.json` setiap dataset.

| Sumber | Lisensi | Dasar |
|---|---|---|
| Open-Meteo | CC BY 4.0 | Halaman lisensi Open-Meteo: "API data are offered under Attribution 4.0 International (CC BY 4.0)" |
| World Bank WDI | CC BY 4.0 | Katalog data World Bank untuk World Development Indicators: "This dataset is licensed under Creative Commons Attribution 4.0" |
| Our World in Data | CC BY 4.0 | README repositori `owid/co2-data`; data pihak ketiga mengikuti lisensi sumbernya |
| Wikimedia Pageviews | CC0 1.0 | "All Analytics datasets are available under the Creative Commons CC0 dedication" |
| UCI Machine Learning Repository (Online Retail II) | CC BY 4.0 | Halaman dataset UCI: "This dataset is licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) license"; sitasi Chen (2012), DOI 10.24432/C5CG6D |
| World Bank INDO-DAPOER | CC BY 4.0 | Katalog data World Bank untuk Indonesia Database for Policy and Economic Research |
| U.S. EIA | Domain publik | Karya Pemerintah Federal AS (17 U.S.C. § 105); kebijakan hak cipta EIA mengizinkan pemakaian ulang dengan menyebut EIA sebagai sumber |
| NOAA GML (CO2 Mauna Loa) | Domain publik | Karya Pemerintah Federal AS (17 U.S.C. § 105); catatan "USE OF NOAA GML DATA" di berkas sumber: *"made freely available to the public and the scientific community"*, dengan permintaan sitasi. Data Scripps 1958–1974 di berkas yang sama tidak diambil. |
| USGS ComCat | Domain publik | Karya Pemerintah Federal AS (17 U.S.C. § 105); hanya kejadian dari jaringan `us` (USGS NEIC). Halaman kebijakan hak cipta USGS tidak dapat dibuka dari lingkungan pembuatan, jadi pemeriksaan ulang terhadap halaman itu dianjurkan sebelum distribusi komersial. |

Lisensi diperiksa pada 20 November 2026 (UCI, INDO-DAPOER, dan EIA pada 4 Desember 2026; NOAA GML pada 18 Desember 2026) dari halaman resmi masing-masing sumber.
