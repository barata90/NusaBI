# Keuangan: jurnal umum, bagan akun, dan anggaran

Data sintetis pembukuan perusahaan kopi fiktif dengan lima unit (Kantor Pusat Jakarta dan cabang Bandung, Surabaya, Medan, Makassar), 2023–2024. Jurnal memakai pembukuan berpasangan: setiap nomor jurnal seimbang (jumlah debit = jumlah kredit). Dataset ini disiapkan untuk template laporan keuangan (rencana Fase 3) dan sudah dapat dipakai sekarang untuk laba rugi serta realisasi terhadap anggaran.

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `akun.csv` | 14 | `kode_akun`, `nama_akun`, `kelompok` (Aset, Liabilitas, Ekuitas, Pendapatan, Beban Pokok, Beban Operasional), `laporan` (Neraca, Laba Rugi), `saldo_normal` |
| `unit.csv` | 5 | `kode_unit`, `nama_unit`, `kota` |
| `jurnal.csv` | 4.648 | `no_jurnal`, `tanggal`, `kode_unit`, `kode_akun`, `uraian`, `debit`, `kredit` (rupiah) |
| `anggaran.csv` | 1.008 | `tahun`, `bulan`, `kode_unit`, `kode_akun`, `anggaran` (rupiah, akun laba rugi saja) |

Nama tabel bawaan saat diimpor mengikuti nama berkas: Akun, Unit, Jurnal, Anggaran. Relasi: `Jurnal[kode_akun]` → `Akun[kode_akun]`, `Jurnal[kode_unit]` → `Unit[kode_unit]`, `Anggaran[kode_akun]` → `Akun[kode_akun]`, `Anggaran[kode_unit]` → `Unit[kode_unit]`. Untuk membandingkan realisasi dengan anggaran per bulan, buat tabel tanggal dari `Jurnal[tanggal]` (**Data** → **Tabel tanggal**) dan kolom kalkulasi tanggal awal bulan pada anggaran, atau bandingkan per `kode_akun` dan `kode_unit`.

## Peristiwa yang disisipkan

- Cabang Medan tutup dua minggu pada April 2023 (penjualan dua minggu pertama nol).
- Renovasi besar ruang produksi Cabang Surabaya, Juli 2024: beban pemeliharaan Rp 180 juta (biasanya sekitar Rp 5,5 juta).
- Kampanye pemasaran akhir tahun Kantor Pusat, November 2024: beban pemasaran sekitar empat kali biasanya.

## Contoh measure

Contoh di bawah diuji oleh `src/test/datasets.test.ts` terhadap SQL langsung.

```
Pendapatan = CALCULATE(SUM(Jurnal[kredit]) - SUM(Jurnal[debit]), Akun[kelompok] = "Pendapatan")
Beban = CALCULATE(SUM(Jurnal[debit]) - SUM(Jurnal[kredit]), Akun[laporan] = "Laba Rugi", Akun[saldo_normal] = "Debit")
Laba Bersih = [Pendapatan] - [Beban]
Realisasi Beban Operasional = CALCULATE([Beban], Akun[kelompok] = "Beban Operasional")
Beban Pemeliharaan = CALCULATE([Beban], Akun[nama_akun] = "Beban Pemeliharaan")
```

`[Beban]` sengaja memfilter `Akun[saldo_normal]`, bukan `Akun[kelompok]`: filter CALCULATE pada kolom yang sama menimpa filter luar (semantik DAX), sehingga `CALCULATE([Beban], Akun[kelompok] = "Beban Operasional")` akan kembali menghitung semua beban bila `[Beban]` memfilter `Akun[kelompok]`.

## Langkah demo

1. Impor keempat berkas dan buat relasinya di tampilan **Model**.
2. Buat measure di atas, lalu matriks dengan baris `Akun[kelompok]` → `Akun[nama_akun]` dan kolom bagian tahun dari `Jurnal[tanggal]`.
3. Tambah visual **Insight otomatis** dengan Nilai `Realisasi Beban Operasional`, Waktu `Jurnal[tanggal]` (satuan Bulan), Dimensi `Unit[nama_unit]` dan `Akun[nama_akun]`: renovasi Surabaya Juli 2024 muncul sebagai anomali; klik **Jelaskan** untuk melihat Cabang Surabaya dan Beban Pemeliharaan sebagai penyumbang.

Lisensi: CC0 1.0 (data sintetis NusaBI, dibangkitkan `npm run datasets:sintetis`).
