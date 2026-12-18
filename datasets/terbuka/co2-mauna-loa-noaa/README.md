# Konsentrasi CO2 atmosfer bulanan di Mauna Loa, Mei 1974–Desember 2025

Rata-rata bulanan fraksi mol CO2 di udara kering yang diukur NOAA di Observatorium Mauna Loa, Hawaii: deret yang dikenal sebagai kurva Keeling. Deret ini punya tren naik yang hampir mulus dan pola musiman tahunan yang jelas (puncak sekitar Mei, lembah sekitar September), sehingga cocok untuk mendemonstrasikan peramalan dengan musiman (Sub-fase 3D).

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `co2_bulanan.csv` | 620 | `tahun_bulan`, `tanggal`, `tahun`, `bulan`, `co2_ppm`, `co2_tanpa_musim_ppm`, `hari_ukur`, `simpangan_baku_ppm`, `ketidakpastian_ppm`, `diinterpolasi`, `stasiun` |

Satuan: ppm (*parts per million*, bagian per sejuta). `tahun_bulan` berupa teks `1974-05` sampai `2025-12` tanpa bulan terlewati; `tanggal` adalah tanggal 1 setiap bulan. `co2_tanpa_musim_ppm` adalah nilai yang sudah disesuaikan musim oleh NOAA (*deseasonalized*), berguna sebagai pembanding komponen tren. Dua bulan tanpa pengukuran (Desember 1975 dan April 1984) diinterpolasi NOAA dan ditandai `diinterpolasi = true`. Desember 2022 sampai Juni 2023 diukur di Maunakea karena erupsi gunung Mauna Loa (kolom `stasiun`).

## Sumber, lisensi, pengolahan

- Sumber: NOAA Global Monitoring Laboratory (GML), *Trends in Atmospheric Carbon Dioxide*, berkas `co2_mm_mlo.csv` (gml.noaa.gov/webdata/ccgg/trends/co2/).
- Lisensi: domain publik, karya Pemerintah Federal AS (17 U.S.C. § 105). Catatan "USE OF NOAA GML DATA" di berkas sumber menyatakan data *"made freely available to the public and the scientific community"* dan meminta sitasi.
- Atribusi (dari halaman data NOAA, bagian *How to reference*): "Dr. Xin Lan, NOAA/GML (gml.noaa.gov/ccgg/trends/) and Dr. Ralph Keeling, Scripps Institution of Oceanography (scrippsco2.ucsd.edu/)."
- Pengolahan: baris komentar dibuang; hanya Mei 1974 sampai Desember 2025 yang diambil. Berkas NOAA juga memuat data Maret 1958 sampai April 1974 dari Scripps Institution of Oceanography; bagian itu tidak disertakan karena Scripps bukan lembaga federal dan syarat pemakaian ulangnya tidak tercantum di berkas NOAA. Nilai negatif (penanda "tidak ada informasi") pada `hari_ukur`, `simpangan_baku_ppm`, dan `ketidakpastian_ppm` dikosongkan.

## Contoh measure

Nama tabel bawaan saat diimpor: Co2 bulanan.

```
CO2 (ppm) = AVERAGE('Co2 bulanan'[co2_ppm])
CO2 tanpa musim (ppm) = AVERAGE('Co2 bulanan'[co2_tanpa_musim_ppm])
```

Angka acuan: rata-rata tahunan 331,13 ppm (1975) dan 427,35 ppm (2025); nilai bulanan tertinggi 430,51 ppm.

## Langkah demo: peramalan dengan musiman dan uji balik

1. Impor `co2_bulanan.csv`, lalu buat *measure* CO2 (ppm) di atas.
2. Tambahkan grafik garis: **Sumbu** = `tahun_bulan`, **Nilai** = CO2 (ppm). Di panel Format, isi **Kategori maksimal** 1000 (bawaan 100 memotong deret, dan peramalan menolak deret yang terpotong).
3. Di bagian **Analitik**, centang **Peramalan**, isi **Periode ke depan** 24 dan **Uji balik: abaikan titik terakhir** 24. Panjang musim 12 terdeteksi dari sumbu bulanan.
4. Hasil yang diperiksa test `src/test/datasets.test.ts`: model terpilih Holt-Winters aditif pada skala log, dipilih dari 14 model lewat validasi silang 5 lipatan × 48 bulan dengan MASE 0,28 (naive musiman 3,35). Uji balik Januari 2024 sampai Desember 2025: MAE 0,71 ppm, MAPE 0,17%, dan 24 dari 24 nilai aktual berada di dalam interval prediksi 95%.
5. Klik **Lihat sebagai tabel** untuk melihat ramalan dan batas interval per bulan serta tabel perbandingan 14 model. Model tanpa musiman (Holt, *simple exponential smoothing*) tertinggal jauh karena pola tahunan tidak dimodelkan.
