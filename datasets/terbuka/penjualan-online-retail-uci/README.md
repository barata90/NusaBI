# Transaksi toko daring Online Retail II, enam negara Eropa, 2009–2011

Baris faktur sebuah peritel daring asal Inggris (barang hadiah dan dekorasi rumah) untuk pelanggan di Belanda, Spanyol, Swiss, Belgia, Portugal, dan Italia, 1 Desember 2009 sampai 9 Desember 2011. Dataset ini adalah data riil untuk template laporan **Penjualan** (Sub-fase 3B).

## Berkas

| Berkas | Baris | Kolom |
|---|---|---|
| `transaksi.csv` | 19.417 | `Invoice`, `StockCode`, `Description`, `Quantity`, `InvoiceDate`, `Price`, `Customer ID`, `Country` |

Satu baris per baris faktur: 960 faktur, 2.510 kode barang, 155 pelanggan. `Price` adalah harga per unit dalam pound sterling (GBP) dan `InvoiceDate` berisi tanggal dan jam. Data dibiarkan seperti di sumber, termasuk tiga hal yang lazim di data transaksi riil:

- 368 baris pembatalan: `Invoice` berawalan `C` dengan `Quantity` negatif, sehingga mengurangi nilai penjualan.
- 501 baris ongkos kirim (`StockCode` `POST`).
- 241 baris tanpa `Customer ID`; 222 kode barang memiliki lebih dari satu `Description` (ejaan berbeda antarfaktur).

## Sumber, lisensi, pengolahan

- Sumber: Chen, D. (2012). *Online Retail II* [Dataset]. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D
- Lisensi: CC BY 4.0. Halaman dataset UCI: "This dataset is licensed under a Creative Commons Attribution 4.0 International (CC BY 4.0) license".
- Atribusi: "Chen, D. (2012). Online Retail II. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D".
- Pengolahan: dua lembar Excel sumber (2009–2010 dan 2010–2011) digabung; hanya enam negara di atas yang diambil agar ukuran berkas kecil; nama dan urutan kolom asli dipertahankan; waktu dibulatkan ke detik.

## Contoh measure

Nama tabel bawaan saat diimpor: Transaksi.

```
Penjualan = SUMX(Transaksi, Transaksi[Quantity] * Transaksi[Price])
Faktur = DISTINCTCOUNT(Transaksi[Invoice])
Pelanggan = DISTINCTCOUNTNOBLANK(Transaksi[Customer ID])
```

Angka acuan: penjualan 887.503,83 GBP (2009: 27.380,34; 2010: 394.051,19; 2011: 466.072,30).

## Langkah demo

1. **File** → **Laporan dari template** → **Penjualan** → **Coba dengan data contoh** (atau impor `transaksi.csv` lalu pilih **Pakai data saya**).
2. Dialog pencocokan memetakan `InvoiceDate` ke Tanggal, `Invoice` ke No Transaksi, `StockCode` ke Kode Produk, `Description` ke Nama Produk, dan `Country` ke Wilayah. Nilai penjualan dibentuk dari `Quantity` × `Price`. Peringatan yang muncul berasal dari data riil: jam pada `InvoiceDate` dibuang, dan beberapa kode barang punya lebih dari satu deskripsi (nama terbesar menurut urutan abjad yang dipakai).
3. Mata uang otomatis GBP. Halaman **Ringkasan Penjualan** dan **Produk dan Pelanggan** dibuat; visual toko dan kategori dilewati karena datanya tidak ada.
