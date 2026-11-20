# Cuaca harian tujuh kota Indonesia, 2019–2024

Suhu, curah hujan, dan kecepatan angin harian untuk Jakarta, Surabaya, Medan, Pontianak, Makassar, Denpasar, dan Jayapura, 1 Januari 2019 sampai 31 Desember 2024, dari Open-Meteo Historical Weather API. Nilainya keluaran model reanalisis ERA5/ERA5-Land pada titik grid terdekat, bukan pengamatan stasiun, sehingga hujan ekstrem lokal dapat lebih rendah daripada catatan stasiun.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `cuaca_harian.csv` | 15.344 | `kota`, `tanggal`, `suhu_maks_c`, `suhu_min_c`, `suhu_rata_c`, `curah_hujan_mm`, `kecepatan_angin_maks_kmj` |
| `kota.csv` | 7 | `kota`, `provinsi`, `pulau`, `lintang`, `bujur`, `lintang_grid`, `bujur_grid`, `elevasi_m`, `zona_waktu` |

Relasi: `Cuaca harian[kota]` → `Kota[kota]`. Tanggal dalam zona waktu lokal setiap kota.

## Sumber, lisensi, pengolahan

- Sumber: Open-Meteo Historical Weather API (`archive-api.open-meteo.com`), data reanalisis ERA5 dari Copernicus Climate Change Service.
- Lisensi: CC BY 4.0. Halaman lisensi Open-Meteo: "API data are offered under Attribution 4.0 International (CC BY 4.0)".
- Atribusi wajib: "Weather data by Open-Meteo.com" dengan tautan ke https://open-meteo.com/, dan sebutkan reanalisis ERA5 Copernicus Climate Change Service.
- Pengolahan: satu permintaan per kota (`timezone=auto`), kolom diberi nama Indonesia, dan tabel kota ditambahkan.

## Contoh measure

Nama tabel bawaan saat diimpor: Cuaca harian dan Kota.

```
Curah Hujan = SUM('Cuaca harian'[curah_hujan_mm])
Suhu Maksimum Rata-rata = AVERAGE('Cuaca harian'[suhu_maks_c])
Hari Hujan Lebat = CALCULATE(COUNTROWS('Cuaca harian'), 'Cuaca harian'[curah_hujan_mm] >= 50)
```

## Langkah demo

1. Impor kedua berkas, buat relasi, dan buat measure di atas.
2. Tambah slicer `kota` (pilih Jakarta) dan visual **Insight otomatis**: Nilai `Curah Hujan`, Waktu `tanggal` (satuan Bulan), Dimensi `kota`. Tiga anomali teratas Jakarta: Januari 2021, Februari 2021 (banjir Februari 2021), dan Januari 2020 (banjir awal tahun), semuanya di atas rentang harapan; Juli 2021 ditandai di bawah rentang (kemarau).
3. Deret harian curah hujan berekor tebal: dengan satuan Hari dan ambang 3,5, 415 dari 2.192 hari di Jakarta ditandai. Untuk data seperti ini pakai satuan Bulan, atau naikkan ambang dan baca anomali menurut skor-z terbesar.
4. Matriks `kota` × bagian tahun dengan `Suhu Maksimum Rata-rata` dan skala gradasi.
