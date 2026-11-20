# Persediaan: barang, gudang, stok awal, dan mutasi

Data sintetis persediaan perusahaan kopi fiktif: 16 barang (bahan baku, kemasan, produk jadi) di empat gudang (Jakarta, Surabaya, Medan, Makassar), 2023–2024. Stok disimulasikan per hari: permintaan acak, pesanan ulang saat stok mencapai titik pesan ulang (tiba 3 sampai 7 hari kemudian), retur pelanggan sesekali, dan susut akhir bulan. Pengeluaran penjualan dicatat per minggu (hari Minggu), penerimaan dan susut per hari. Stok tidak pernah negatif (diperiksa test). Disiapkan untuk template laporan persediaan (rencana Fase 3).

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `barang.csv` | 16 | `kode_barang`, `nama_barang`, `kategori`, `satuan`, `harga_pokok`, `titik_pesan_ulang_per_gudang` |
| `gudang.csv` | 4 | `kode_gudang`, `nama_gudang`, `kota`, `pulau` |
| `stok_awal.csv` | 64 | `kode_gudang`, `kode_barang`, `tanggal` (1 Jan 2023), `jumlah` |
| `mutasi.csv` | 9.595 | `tanggal`, `no_dokumen`, `kode_gudang`, `kode_barang`, `jenis`, `masuk`, `keluar`, `nilai` (rupiah, negatif untuk keluar) |

Jenis mutasi: Penerimaan pembelian, Pengeluaran penjualan, Retur pelanggan, Penyesuaian susut. Nama tabel bawaan saat diimpor: Barang, Gudang, Stok awal, Mutasi. Relasi: `Mutasi[kode_barang]` → `Barang[kode_barang]`, `Mutasi[kode_gudang]` → `Gudang[kode_gudang]`, dan hal yang sama untuk `Stok awal`.

## Peristiwa yang disisipkan

- Promo kopi botol (P03) di Gudang Belawan, Medan, September 2023: permintaan tiga kali lipat.
- Banjir di Gudang Tallo, Makassar, 20 Mei 2024: 40% stok setiap barang rusak (16 baris penyesuaian susut pada hari itu).

## Contoh measure

Contoh di bawah diuji oleh `src/test/datasets.test.ts` terhadap SQL langsung.

```
Masuk = SUM(Mutasi[masuk])
Keluar = SUM(Mutasi[keluar])
Stok Awal = SUM('Stok awal'[jumlah])
Stok Akhir = [Stok Awal] + [Masuk] - [Keluar]
Susut = CALCULATE([Keluar], Mutasi[jenis] = "Penyesuaian susut")
Nilai Susut = CALCULATE(-SUM(Mutasi[nilai]), Mutasi[jenis] = "Penyesuaian susut")
```

## Langkah demo

1. Impor keempat berkas dan buat relasinya.
2. Matriks gudang × kategori dengan `Stok Akhir`, lalu tabel per barang dan gudang dengan format kondisional pada `Stok Akhir`.
3. Visual **Insight otomatis** dengan Nilai `Nilai Susut`, Waktu `Mutasi[tanggal]` (satuan Bulan), Dimensi `Gudang[nama_gudang]` dan `Barang[kategori]`: banjir Mei 2024 tampil sebagai anomali; klik **Jelaskan** untuk melihat Gudang Tallo sebagai penyumbang.

Lisensi: CC0 1.0 (data sintetis NusaBI, dibangkitkan `npm run datasets:sintetis`).
