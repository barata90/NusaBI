# Gempa bumi di wilayah Indonesia, 2014–2024

Gempa bumi bermagnitudo 4,5 atau lebih di kotak wilayah 11° LS–6° LU, 95°–141° BT (mencakup Indonesia, Timor-Leste, serta sebagian Filipina, Malaysia, Palau, dan Papua Nugini), 1 Januari 2014 sampai 31 Desember 2024, dari katalog ANSS ComCat yang disusun U.S. Geological Survey.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `gempa.csv` | 9.561 | `id_usgs`, `waktu_utc`, `tanggal_utc`, `lintang`, `bujur`, `kedalaman_km`, `magnitudo`, `jenis_magnitudo`, `lokasi`, `wilayah`, `status` |

`lokasi` adalah teks lokasi USGS (mis. "72 km N of Palu, Indonesia"); `wilayah` adalah bagian sesudah koma terakhirnya (negara atau nama laut). Waktu dalam UTC.

## Sumber, lisensi, pengolahan

- Sumber: U.S. Geological Survey, Earthquake Hazards Program, layanan FDSN event (`earthquake.usgs.gov/fdsnws/event/1/query`, parameter di `meta.json`).
- Lisensi: domain publik sebagai karya Pemerintah Federal AS (17 U.S.C. § 105). Hanya kejadian dari jaringan `us` (USGS National Earthquake Information Center) yang disertakan, agar tidak ada data jaringan lain yang syaratnya berbeda.
- Atribusi yang dianjurkan: "Sumber: U.S. Geological Survey (USGS), Earthquake Hazards Program."
- Pengolahan: kolom dipilih dan diberi nama Indonesia, milidetik dibuang, kolom `wilayah` ditambahkan.

## Contoh measure

Nama tabel bawaan saat diimpor: Gempa.

```
Jumlah Gempa = COUNTROWS(Gempa)
Gempa M6 ke Atas = CALCULATE(COUNTROWS(Gempa), Gempa[magnitudo] >= 6)
Magnitudo Maksimum = MAX(Gempa[magnitudo])
Kedalaman Rata-rata = AVERAGE(Gempa[kedalaman_km])
```

## Langkah demo

1. Impor `gempa.csv`, buat measure di atas.
2. Tambah visual **Insight otomatis**: Nilai `Jumlah Gempa`, Waktu `tanggal_utc` (satuan Bulan), Dimensi `wilayah` dan `jenis_magnitudo`. Tiga anomali teratas: Januari 2023 (164 gempa, gempa Kepulauan Tanimbar M 7,6), November 2019, dan Juli 2019.
3. Grafik batang `Magnitudo Maksimum` per bagian tahun, atau tabel 10 gempa terbesar dengan filter Top N menurut `Magnitudo Maksimum` di panel Filter.
4. Transformasi: pisah kolom `lokasi` dengan pemisah " of " untuk mengambil nama kota terdekat.
