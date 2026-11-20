# Kunjungan situs toko daring harian

Data sintetis kunjungan, transaksi, dan pendapatan harian sebuah toko daring fiktif, 1 Januari 2023 sampai 31 Desember 2024, per kanal (Organik, Iklan berbayar, Media sosial, Langsung, Email) dan perangkat (Seluler, Desktop). Pola dasarnya: tren naik sekitar 25% per tahun, akhir pekan lebih ramai di seluler, bulan Ramadan lebih ramai, dan *noise* (gangguan acak) multiplikatif. Tujuh peristiwa disisipkan dan dicatat di `peristiwa.csv`, sehingga hasil deteksi anomali NusaBI (Sub-fase 3A) dapat dicocokkan dengan kunci jawabannya.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `kunjungan_harian.csv` | 7.310 | `tanggal`, `kanal`, `perangkat`, `kunjungan`, `transaksi`, `pendapatan` (rupiah) |
| `peristiwa.csv` | 7 | `tanggal_mulai`, `tanggal_selesai`, `kanal`, `perangkat`, `faktor_kunjungan`, `faktor_transaksi`, `jenis`, `keterangan` |

## Peristiwa yang disisipkan

| Tanggal | Lingkup | Kunjungan | Transaksi | Jenis |
|---|---|---|---|---|
| 14 Mar 2023 | semua kanal | × 0,25 | × 0,1 | gangguan server |
| 17 Agu 2023 | Iklan berbayar | × 3 | × 3 | promo |
| 11 Nov 2023 | semua kanal | × 1,8 | × 2,5 | hari belanja (terencana) |
| 20 Feb 2024 | Langsung, Desktop | × 6 | tetap | lalu lintas bot |
| 3–5 Jun 2024 | Email | 0 | 0 | data hilang |
| 10 Sep 2024 | semua kanal | tetap | × 0,2 | gerbang pembayaran gagal |
| 12 Des 2024 | semua kanal | × 2 | × 2,8 | hari belanja (terencana) |

## Kunci jawaban deteksi anomali

Grafik garis harian (sumbu `tanggal` dengan bagian tanggal "Tanggal lengkap"), deteksi anomali dengan ambang bawaan 3,5 dan jendela median 7 titik. Hasil ini diperiksa oleh `src/test/datasets.test.ts`.

| Measure | Peristiwa terdeteksi | Terlewat | Positif palsu |
|---|---|---|---|
| Jumlah `kunjungan` | 14 Mar 2023 (bawah), 17 Agu 2023, 11 Nov 2023, 20 Feb 2024, 12 Des 2024: 5 dari 6 | data email hilang (sekitar 6% kunjungan, tenggelam dalam total) | 16 Sep 2023, 31 Mar 2024, 9 Nov 2024 |
| Jumlah `transaksi` | 14 Mar 2023 (bawah), 17 Agu 2023, 11 Nov 2023, 10 Sep 2024 (bawah), 12 Des 2024: 5 dari 6 | data email hilang | 26 Mar 2023, 28 Okt 2023, 8 Okt 2024, 20 Okt 2024 |

Peristiwa bot hanya memengaruhi kunjungan, dan gangguan gerbang pembayaran hanya memengaruhi transaksi, sehingga masing-masing hanya dihitung pada measure yang terdampak. Bila deret difilter ke kanal Email (slicer atau panel Filter), 3 sampai 5 Juni 2024 ditandai di bawah rentang. Contoh ini memperlihatkan bahwa anomali kecil pada satu segmen dapat hilang di total, dan bahwa skor-z termodifikasi bukan uji signifikansi: positif palsu tetap muncul pada data dengan *noise*.

## Langkah demo

1. Impor `kunjungan_harian.csv` (nama tabel bawaan: Kunjungan harian).
2. Tambah visual **Garis**, isi sumbu dengan `tanggal`, ubah butir pertama menjadi **Tanggal lengkap** lalu hapus butir Kuartal dan Bulan, isi nilai dengan `kunjungan`, dan naikkan **Batas kategori** menjadi 800.
3. Di panel **Format** → **Analitik**, aktifkan **Deteksi anomali**; ubah jendela menjadi 7.
4. Tambah visual **Insight otomatis**: Nilai `transaksi`, Waktu `tanggal`, Dimensi `kanal` dan `perangkat`. Pada satuan **Bulan**, klik **Jelaskan** pada kartu anomali untuk melihat kanal penyumbangnya.
5. Bandingkan temuan dengan `peristiwa.csv` (impor juga, atau buka di GitHub).

Lisensi: CC0 1.0 (data sintetis NusaBI, dibangkitkan `npm run datasets:sintetis`).
