# Referensi bahasa *measure* NusaBI

Bahasa *measure* NusaBI mengikuti sintaks dan semantik inti DAX, lalu dikompilasi menjadi SQL DuckDB. Dokumen ini menjelaskan apa yang didukung, bagaimana konteks filter bekerja, dan di mana perilakunya berbeda dari DAX.

## Sintaks

| Unsur | Contoh |
|---|---|
| Kolom | `Penjualan[nilai_penjualan]`, `'Data Penjualan'[Nilai Bersih]` |
| Measure | `[Total Penjualan]` |
| Tabel (argumen fungsi) | `COUNTROWS(Penjualan)`, `ALL(Produk)` |
| Angka | `12`, `0.5`, `.5`, `1e6` |
| Teks | `"Elektronik"` (kutip ganda di dalam teks ditulis `""`) |
| Boolean | `TRUE`, `FALSE`, `TRUE()`, `FALSE()` |
| Daftar (setelah `IN`) | `Toko[kota] IN {"Medan", "Makassar"}` |
| Komentar | `// baris`, `-- baris`, `/* blok */` |

Nama tabel, kolom, measure, dan fungsi tidak peka huruf besar/kecil. Pemisah argumen boleh koma atau titik koma.

Presedensi operator (tinggi ke rendah): `^`, tanda `+`/`-`, `*` `/`, `+` `-`, `&` (gabung teks), perbandingan (`=`, `==`, `<>`, `!=`, `<`, `<=`, `>`, `>=`, `IN`), `NOT`, `&&`, `||`.

## Fungsi

### Agregasi (membentuk konteks filter)

| Fungsi | Keterangan |
|---|---|
| `SUM(T[c])`, `AVERAGE(T[c])` | Kolom angka; BLANK diabaikan. |
| `MIN(T[c])`, `MAX(T[c])` | Angka, tanggal, atau teks. Dengan dua argumen, `MIN(a, b)`/`MAX(a, b)` membandingkan dua nilai skalar. |
| `COUNT(T[c])`, `COUNTA(T[c])` | Jumlah nilai yang tidak BLANK. |
| `COUNTROWS(T)` | Jumlah baris tabel dalam konteks filter. |
| `DISTINCTCOUNT(T[c])` | Jumlah nilai unik; BLANK dihitung sebagai satu nilai (sama dengan DAX). |
| `DISTINCTCOUNTNOBLANK(T[c])` | Jumlah nilai unik tanpa BLANK. |
| `SUMX(T, ekspr)`, `AVERAGEX`, `MINX`, `MAXX`, `COUNTX` | Iterator: `ekspr` dievaluasi per baris `T`. Kolom `T` dapat ditulis `T[c]` atau `[c]`; kolom dimensi dibaca dengan `RELATED(D[c])`. |

Agregasi atas nol baris menghasilkan BLANK, termasuk COUNT dan COUNTROWS.

### CALCULATE dan pengubah filter

`CALCULATE(ekspresi, filter1, filter2, ...)` mengevaluasi ekspresi dalam konteks filter yang diubah. Argumen filter yang didukung:

| Argumen | Efek |
|---|---|
| Ekspresi boolean atas kolom satu tabel, mis. `Produk[kategori] = "Elektronik"`, `Toko[kota] IN {"Medan", "Palu"}`, `Penjualan[jumlah] >= 3 && Penjualan[diskon] > 0` | Menimpa filter yang ada pada kolom yang sama, lalu menerapkan kondisi ini. |
| `KEEPFILTERS(ekspresi boolean)` | Menambah kondisi tanpa menimpa filter yang sudah ada (irisan). |
| `ALL(T)` / `REMOVEFILTERS(T)` | Menghapus filter pada tabel `T` dan tabel yang diperluasnya (dimensi yang dapat dicapai dari `T`). |
| `ALL(T[c1], T[c2])` / `REMOVEFILTERS(T[c])` | Menghapus filter pada kolom tertentu. |
| `REMOVEFILTERS()` / `ALL()` | Menghapus semua filter. |

Dalam satu CALCULATE, penghapusan filter diterapkan lebih dulu, lalu filter boolean. CALCULATE bertingkat diterapkan dari luar ke dalam. Filter pada tabel yang tidak terhubung ke tabel agregasi diabaikan.

### Fungsi skalar

`DIVIDE(a, b, [alternatif])`, `IF(kondisi, benar, [salah])`, `SWITCH(ekspr, nilai1, hasil1, ..., [lainnya])`, `SWITCH(TRUE(), kondisi1, hasil1, ...)`, `BLANK()`, `ISBLANK(x)`, `COALESCE(a, b, ...)`, `AND(a, b)`, `OR(a, b)`, `NOT(x)`, `ABS`, `ROUND(x, [d])`, `ROUNDUP`, `ROUNDDOWN`, `INT`, `SQRT`, `POWER`, `MOD`, `YEAR`, `QUARTER`, `MONTH`, `DAY`, `DATE(y, m, d)`, `CONCATENATE(a, b)`, `UPPER`, `LOWER`, `LEN`.

Fungsi teks tambahan (Fase 2A, berguna terutama untuk kolom kalkulasi):

| Fungsi | Keterangan |
|---|---|
| `LEFT(teks, [n])`, `RIGHT(teks, [n])` | `n` karakter pertama/terakhir (default 1). |
| `MID(teks, mulai, n)` | `n` karakter mulai posisi `mulai` (berbasis 1, sama dengan DAX). |
| `TRIM(teks)` | Membuang spasi di awal/akhir dan merapatkan spasi ganda di tengah, sama dengan DAX. |
| `SUBSTITUTE(teks, lama, baru)` | Mengganti semua kemunculan `lama`. |
| `VALUE(teks)` | Mengubah teks menjadi angka; teks yang bukan angka menjadi BLANK (DAX menghasilkan galat).

## Kolom kalkulasi (langkah transformasi)

Langkah "Kolom kalkulasi" di editor transformasi memakai bahasa yang sama dalam **mode baris**: ekspresi dievaluasi untuk setiap baris hasil langkah sebelumnya, dan `[nama kolom]` merujuk kolom baris itu (bukan *measure*). Semua operator dan fungsi skalar di atas tersedia, termasuk semantik BLANK. Agregasi (SUM, COUNTROWS, SUMX, dan lainnya), CALCULATE, referensi *measure*, dan RELATED tidak tersedia di mode baris; untuk mengambil kolom tabel lain gunakan langkah *merge*.

```
Nilai Bersih       = [jumlah] * [harga_satuan] * (1 - [diskon])
Periode Kuartal    = [tahun] & " " & [kuartal]
Tanggal            = DATE([tahun], [bulan], 1)
Kode Wilayah       = LEFT([id_toko], 1)
Nama Bersih        = UPPER(TRIM([nama]))
Kelas Harga        = IF([harga_satuan] >= 1000000, "Premium", "Reguler")
```

## Konteks filter

Konteks filter sebuah nilai berasal dari:

1. kunci pengelompokan visual (mis. setiap batang pada grafik kolom),
2. slicer di halaman yang sama,
3. pilihan *cross-filter* dari visual lain di halaman yang sama,
4. jalur *drill-down* visual itu sendiri,
5. pengubah CALCULATE di dalam measure.

Filter mengalir dari tabel di sisi *one* relasi ke tabel di sisi *many* (satu arah). Contoh pada model contoh: slicer `Toko[pulau]` memfilter `Penjualan` dan `Target`, tetapi slicer pada `Penjualan[metode_bayar]` tidak memfilter `Target`. Bila kunci pengelompokan berasal dari tabel yang tidak terhubung ke tabel agregasi, nilai measure berulang pada setiap kategori (sama dengan Power BI).

## Semantik BLANK

| Ekspresi | Hasil |
|---|---|
| `BLANK() + 5`, `5 - BLANK()` | `5` |
| `BLANK() + BLANK()` | BLANK |
| `BLANK() * 5` | BLANK |
| `x = BLANK()`, `x <> BLANK()` | Diterjemahkan menjadi `IS NULL` / `IS NOT NULL` |
| `DIVIDE(1, 0)`, `DIVIDE(1, BLANK())` | BLANK (atau nilai alternatif) |
| `&` dengan BLANK | BLANK diperlakukan sebagai teks kosong |
| `NOT BLANK()`, BLANK dalam `&&`/`||` | BLANK diperlakukan sebagai FALSE |

Baris visual yang semua measure-nya BLANK disembunyikan, sama dengan Power BI. Kartu tanpa kunci selalu menampilkan satu nilai (bisa "(Kosong)").

## Perbedaan dari DAX

- Operator `/` mengembalikan BLANK saat pembaginya 0 atau BLANK (DAX menghasilkan *Infinity*/NaN). DIVIDE berperilaku sama dengan DAX.
- Perbandingan `BLANK() = 0` bernilai FALSE (di DAX bernilai TRUE). Gunakan `ISBLANK` atau `COALESCE(x, 0) = 0` bila perlu.
- `ROUND`, `ROUNDUP`, `ROUNDDOWN` membulatkan menjauhi nol setelah membersihkan galat representasi *floating point* (mis. `ROUND(2.345, 2) = 2.35`).
- Bagian tanggal (Tahun/Kuartal/Bulan) pada hierarki tanggal diperlakukan sebagai turunan kolom tanggal dasarnya: filter CALCULATE pada kolom tanggal ikut menghapus filter bagian tanggalnya.
- Belum didukung: FILTER, ALLEXCEPT, ALLSELECTED, USERELATIONSHIP, *time intelligence* (Fase 2), variabel `VAR/RETURN`, referensi measure di dalam iterator (*context transition*), dan CALCULATE di dalam ekspresi baris. Penggunaan yang tidak didukung menghasilkan galat yang jelas, bukan angka yang salah.

## Contoh

```
Total Penjualan        = SUM(Penjualan[nilai_penjualan])
Rata-rata Transaksi    = DIVIDE([Total Penjualan], COUNTROWS(Penjualan))
Pendapatan Kotor       = SUMX(Penjualan, Penjualan[jumlah] * Penjualan[harga_satuan])
Nilai Katalog          = SUMX(Penjualan, Penjualan[jumlah] * RELATED(Produk[harga_satuan]))
Porsi terhadap Total   = DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALL(Produk)))
Penjualan Elektronik   = CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik")
Status Target          = IF([Total Penjualan] >= [Target], "Tercapai", "Belum")
Kelas Toko             = SWITCH(TRUE(), [Total Penjualan] >= 500000000, "A", [Total Penjualan] >= 300000000, "B", "C")
```

## Galat

Setiap galat memiliki kode, parameter, dan rentang posisi di teks ekspresi. Editor menampilkan pesan beserta baris:kolom dan menandai bagian yang salah. Contoh pesan:

- `Kolom "jumlahh" tidak ada di tabel Penjualan.`
- `DIVIDE membutuhkan 2–3 argumen, diberikan 1.`
- `Kolom Penjualan[nilai] harus dibungkus agregasi, misalnya SUM(Penjualan[nilai]).`
- `Referensi melingkar melalui measure [Siklus A].`
- `Filter CALCULATE hanya boleh merujuk kolom dari satu tabel.`
