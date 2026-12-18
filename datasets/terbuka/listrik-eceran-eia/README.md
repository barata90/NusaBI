# Penjualan listrik eceran Amerika Serikat per sektor, bulanan 2001–2024

Penjualan listrik eceran bulanan seluruh Amerika Serikat dari *Electric Power Monthly* EIA, dirinci per sektor pelanggan. Deret totalnya punya dua puncak musiman setiap tahun (musim panas karena pendingin ruangan, musim dingin karena pemanas) dan variasi antartahun yang mengikuti cuaca, sehingga cocok untuk menunjukkan peramalan yang melaporkan akurasinya apa adanya (Sub-fase 3D).

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `penjualan_listrik.csv` | 1.440 | `tahun_bulan`, `tanggal`, `kode_sektor`, `penjualan_gwh` |
| `sektor.csv` | 5 | `kode_sektor`, `sector`, `sektor` |

Satuan: GWh (juta kWh), lima desimal seperti sumber. 288 bulan × 5 sektor: rumah tangga (RES), komersial (COM), industri (IND), transportasi (TRA), dan lainnya (OTH). EIA mencatat penjualan sektor "lainnya" hanya sampai Desember 2002 dan sektor transportasi mulai Januari 2003 (perubahan klasifikasi sumber), sehingga nilai nol pada kedua sektor di luar rentang itu memang berasal dari sumber. Relasi: `Penjualan listrik[kode_sektor]` → `Sektor[kode_sektor]`.

## Sumber, lisensi, pengolahan

- Sumber: U.S. Energy Information Administration (EIA), *Electric Power Monthly*, *Retail sales of electricity*, API v2 rute `seriesid` (`ELEC.SALES.US-{sektor}.M`).
- Lisensi: domain publik, karya Pemerintah Federal AS (17 U.S.C. § 105); kebijakan EIA mengizinkan pemakaian ulang dengan menyebut sumber.
- Atribusi: "Sumber: U.S. Energy Information Administration, Electric Power Monthly."
- Pengolahan: Januari 2001 sampai Desember 2024. Jumlah kelima sektor diperiksa sama dengan seri total EIA (`ELEC.SALES.US-ALL.M`) untuk setiap bulan (selisih terbesar 0,00002 GWh, pembulatan sumber). Pengunduhan memakai kunci API di variabel `EIA_API_KEY` (bawaan `DEMO_KEY`).

## Contoh measure

Nama tabel bawaan saat diimpor: Penjualan listrik dan Sektor.

```
Penjualan Listrik (GWh) = SUM('Penjualan listrik'[penjualan_gwh])
Porsi Rumah Tangga = DIVIDE(CALCULATE([Penjualan Listrik (GWh)], Sektor[kode_sektor] = "RES"), [Penjualan Listrik (GWh)])
```

Angka acuan: total 3.394.458 GWh (2001) dan 3.975.382 GWh (2024); porsi rumah tangga 2024 sebesar 37,3%.

## Langkah demo: peramalan yang jujur terhadap pembanding

1. Impor `penjualan_listrik.csv` dan `sektor.csv`, buat relasi `kode_sektor`, lalu buat *measure* di atas.
2. Tambahkan grafik garis: **Sumbu** = `tahun_bulan`, **Nilai** = Penjualan Listrik (GWh), **Kategori maksimal** 300.
3. Di bagian **Analitik**, centang **Peramalan**, isi **Periode ke depan** 12 dan **Uji balik: abaikan titik terakhir** 12.
4. Hasil yang diperiksa test `src/test/datasets.test.ts`: model terpilih Holt-Winters teredam (skala asli), validasi silang 5 lipatan × 24 bulan dengan MASE 1,02, hampir sama dengan naive musiman (1,03). Selisih sekecil ini berarti pola musiman rata-rata sudah menjelaskan hampir semua yang dapat diramal dari deret ini; sisa variasinya mengikuti cuaca, yang tidak ada di data. Uji balik 2024: MAPE 2,83%, dan 12 dari 12 nilai aktual berada di dalam interval prediksi 95%.
5. Tambahkan slicer `Sektor[sektor]` dan pilih Rumah tangga: deret dan ramalannya dihitung ulang untuk sektor itu saja.
