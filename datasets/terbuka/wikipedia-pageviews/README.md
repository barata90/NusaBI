# Kunjungan harian artikel Wikipedia bahasa Indonesia, 2023–2024

Jumlah kunjungan harian (pengguna manusia, semua jenis akses) sepuluh artikel id.wikipedia: Indonesia, Jakarta, Pemilihan umum Presiden Indonesia 2024, Prabowo Subianto, Idulfitri, Tahun Baru Imlek, Natal, Tim nasional sepak bola Indonesia, Gempa bumi, dan Banjir. Lonjakan perhatian publik pada peristiwa nyata membuat dataset ini cocok untuk demo deteksi anomali.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `kunjungan_artikel.csv` | 7.310 | `tanggal`, `artikel`, `kunjungan` |

## Sumber, lisensi, pengolahan

- Sumber: Wikimedia Pageviews REST API (`wikimedia.org/api/rest_v1/metrics/pageviews/per-article/id.wikipedia/all-access/user/...`).
- Lisensi: CC0 1.0 ("All Analytics datasets are available under the Creative Commons CC0 dedication"). Atribusi tidak wajib; sebutkan Wikimedia Foundation sebagai sumber bila memungkinkan.
- Pengolahan: satu baris per tanggal dan artikel; garis bawah pada judul diganti spasi.

## Contoh measure

Nama tabel bawaan saat diimpor: Kunjungan artikel.

```
Kunjungan = SUM('Kunjungan artikel'[kunjungan])
Rata-rata Harian = AVERAGE('Kunjungan artikel'[kunjungan])
```

## Langkah demo

1. Impor `kunjungan_artikel.csv` dan buat measure di atas.
2. Tambah slicer `artikel` dan visual **Insight otomatis**: Nilai `Kunjungan`, Waktu `tanggal` dengan satuan **Hari**. Anomali dengan skor-z terbesar sesuai peristiwa: 14 Februari 2024 untuk artikel Pemilu 2024 (hari pemungutan suara), 20 Oktober 2024 untuk Prabowo Subianto (pelantikan presiden), 10 Februari 2024 untuk Tahun Baru Imlek, dan 25 Desember 2023 untuk Natal.
3. Deret perhatian publik berekor tebal, sehingga ambang 3,5 menandai 65 sampai 140 dari 731 hari per artikel (Natal 65, Jakarta 89, Pemilu 2024 111, Prabowo Subianto 140). Kartu Insight menampilkan tiga anomali dengan skor-z terbesar, yang tetap sesuai peristiwa; untuk grafik garis harian, naikkan ambang di panel Format → Analitik.
