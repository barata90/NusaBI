# Stok dan arus mingguan minyak mentah dan empat produk BBM Amerika Serikat, 2023–2024

Neraca stok mingguan dari Weekly Petroleum Status Report EIA: stok awal, arus masuk dan keluar setiap minggu, dan stok akhir yang dilaporkan untuk minyak mentah (termasuk cadangan strategis), minyak solar (*distillate fuel oil*), avtur, minyak bakar (*residual fuel oil*), dan propana/propilena. Dataset ini adalah data riil untuk template laporan **Persediaan** (Sub-fase 3B).

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `weekly_flows.csv` | 2.542 | `week_ending`, `product_code`, `flow`, `volume_kbbl` |
| `opening_stocks.csv` | 5 | `as_of`, `product_code`, `stocks_kbbl` |
| `products.csv` | 5 | `product_code`, `product`, `stock_series` |
| `weekly_stocks.csv` | 520 | `week_ending`, `product_code`, `ending_stocks_kbbl` |

Satuan: ribu barel. `volume_kbbl` bertanda: positif untuk arus masuk (produksi, impor) dan negatif untuk arus keluar (ekspor, *product supplied*, *refiner net input*). Jenis arus di kolom `flow`: Field production, Imports, Exports, Refiner net input, Refiner and blender net production, "Refiner, blender, and gas plant net production", Product supplied, dan Balancing adjustment. Relasi: `Weekly flows[product_code]` → `Products[product_code]` dan `Opening stocks[product_code]` → `Products[product_code]`.

Stok awal + kumulatif `volume_kbbl` sampai minggu tertentu sama persis dengan `ending_stocks_kbbl` minggu itu untuk ke-520 pasangan produk-minggu; test `src/templates/templates.test.ts` memeriksa measure Stok Akhir template persediaan terhadap `weekly_stocks.csv`.

## Sumber, lisensi, pengolahan

- Sumber: U.S. Energy Information Administration (EIA), Weekly Petroleum Status Report, API v2 (rute `seriesid`).
- Lisensi: domain publik, karya Pemerintah Federal AS (17 U.S.C. § 105); kebijakan EIA mengizinkan pemakaian ulang dengan menyebut sumber.
- Atribusi: "Sumber: U.S. Energy Information Administration, Weekly Petroleum Status Report."
- Pengolahan: minggu berakhir 6 Januari 2023 sampai 27 Desember 2024. EIA melaporkan arus sebagai laju rata-rata ribu barel per hari; laju dikali 7 menjadi volume mingguan. Baris Balancing adjustment adalah perubahan stok yang dilaporkan dikurangi arus bersih (hanya bila tidak nol), sehingga neraca tertutup. Stok awal adalah stok yang dilaporkan untuk minggu berakhir 30 Desember 2022. Pengunduhan memakai kunci API di variabel `EIA_API_KEY` (bawaan `DEMO_KEY`).

## Contoh measure

Nama tabel bawaan saat diimpor: Weekly flows, Opening stocks, dan Products. Tabel tanggal Kalender dibuat dari `Weekly flows[week_ending]` (tampilan **Data** → **Tabel tanggal**) dan direlasikan ke kolom itu.

```
Stok Awal = SUM('Opening stocks'[stocks_kbbl])
Arus Bersih = SUM('Weekly flows'[volume_kbbl])
Stok Akhir = [Stok Awal] + CALCULATE([Arus Bersih], DATESBETWEEN(Kalender[Tanggal], BLANK(), MAX(Kalender[Tanggal])))
```

Angka acuan stok 27 Desember 2024 (ribu barel): minyak mentah 809.171, minyak solar 122.867, avtur 41.181, minyak bakar 24.753, propana/propilena 85.043.

## Langkah demo

1. **File** → **Laporan dari template** → **Persediaan** → **Coba dengan data contoh** (atau impor `weekly_flows.csv`, `opening_stocks.csv`, dan `products.csv`, lalu **Pakai data saya**).
2. Dialog pencocokan memetakan `week_ending` ke Tanggal, `product_code` ke Kode Barang, `flow` ke Jenis Mutasi, dan `volume_kbbl` ke Mutasi Bersih; kolom Masuk dan Keluar dibentuk dari tanda `volume_kbbl`.
3. Grafik **Stok Akhir per Bulan** menunjukkan stok pada akhir setiap bulan; bandingkan dengan `weekly_stocks.csv` untuk minggu terakhir bulan itu. Visual gudang dilewati karena data ini tidak punya kolom gudang.
