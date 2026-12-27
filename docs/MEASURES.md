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

## Variabel (`VAR … RETURN`)

```
Porsi Kategori =
VAR Penjualan_Kini = [Total Penjualan]
VAR Semua_Produk = CALCULATE([Total Penjualan], ALL(Produk))
RETURN DIVIDE(Penjualan_Kini, Semua_Produk)
```

Blok `VAR nama = ekspresi … RETURN ekspresi` boleh muncul di posisi ekspresi mana pun, termasuk di dalam argumen fungsi dan ekspresi baris iterator. Setiap variabel dapat merujuk variabel sebelumnya di blok yang sama dan variabel blok luar. Nama variabel tidak peka huruf besar/kecil, tidak boleh sama dengan nama tabel, kata kunci (`VAR`, `RETURN`, `TRUE`, `FALSE`, `IN`, `NOT`, `BLANK`), atau interval (`DAY`, `MONTH`, `QUARTER`, `YEAR`), dan tidak boleh didefinisikan dua kali di blok yang sama.

Semantik mengikuti DAX: variabel dievaluasi **sekali di konteks tempat ia didefinisikan**, sehingga `VAR s = [Total Penjualan] RETURN CALCULATE(s, ALL(Produk))` tetap menghasilkan penjualan kategori di baris itu, bukan total semua produk. Variabel yang tidak dipakai tidak dihitung (tidak menambah baris atau query). Measure yang dirujuk tidak melihat variabel pemanggilnya.

| Jenis variabel | Dapat dipakai |
|---|---|
| Konstanta (`VAR batas = 2`, `VAR k = "Elektronik"`) | Di mana pun, termasuk kondisi `FILTER`, filter boolean CALCULATE, ekspresi baris iterator, jumlah interval `DATEADD`/`PARALLELPERIOD`/`DATESINPERIOD`, dan akhir tahun fiskal. |
| Nilai yang bergantung konteks filter (`VAR s = [Total Penjualan]`, `VAR akhir = MAX(Kalender[tanggal])`) | Di ekspresi measure, argumen CALCULATE, dan batas `DATESBETWEEN`/`DATESINPERIOD` (bila berupa MIN/MAX kolom tanggal yang sama). Di dalam ekspresi baris (iterator, `FILTER`, filter boolean CALCULATE) menghasilkan galat `varInRowContext`. |
| Kolom baris (`SUMX(T, VAR q = T[qty] RETURN q * 2)`) | Di ekspresi baris tempat ia didefinisikan. |
| Tabel (`VAR t = FILTER(Penjualan, …)`, `VALUES(…)`, fungsi tabel tanggal) | Sebagai argumen tabel (COUNTROWS, iterator, filter CALCULATE, argumen `dates`) di konteks filter yang sama dengan definisinya. Di dalam CALCULATE lain (konteks berbeda) menghasilkan galat `varTableContext`. |
| `FIRSTDATE`/`LASTDATE` | Sebagai nilai tanggal maupun sebagai filter. |

Contoh total berjalan:

```
Penjualan Kumulatif =
VAR Akhir = MAX(Kalender[tanggal])
RETURN CALCULATE([Total Penjualan], DATESBETWEEN(Kalender[tanggal], BLANK(), Akhir))
```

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
| `MEDIAN(T[c])` | Nilai tengah; BLANK diabaikan. |
| `PERCENTILE.INC(T[c], k)` | Persentil dengan interpolasi linear, sama dengan Excel dan DAX. `k` berupa angka tetap dari 0 sampai 1, mis. `0.9`. |
| `STDEV.S(T[c])`, `STDEV.P(T[c])` | Simpangan baku sampel dan populasi. Sampel dengan satu nilai menghasilkan BLANK. |
| `VAR.S(T[c])`, `VAR.P(T[c])` | Ragam sampel dan populasi. |
| `MEDIANX(T, ekspr)`, `PERCENTILEX.INC(T, ekspr, k)`, `STDEVX.S`, `STDEVX.P`, `VARX.S`, `VARX.P` | Fungsi statistik yang sama atas ekspresi per baris atau per nilai kolom. |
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
| `ALLEXCEPT(T, T[c1], …)` | Menghapus filter pada tabel diperluas `T` kecuali filter pada kolom yang disebut. Bila kolom itu tidak sedang difilter, hasilnya sama dengan `ALL(T)` (perilaku DAX). |
| `ALLSELECTED()`, `ALLSELECTED(T)`, `ALLSELECTED(T[c])` | Melepas pengelompokan visual (baris, kolom, sumbu) dan filter CALCULATE di dalam cakupan, lalu memulihkan filter tingkat laporan: slicer, kartu panel Filter (laporan, halaman, visual), *cross-filter*, dan *drill*. Dipakai untuk "porsi terhadap total visual". |
| `FILTER(T, kondisi)` | Baris `T` yang terlihat di konteks luar dan memenuhi kondisi (konteks baris `T`, boleh memakai `RELATED`). Konteks luar atas tabel diperluas `T` dipertahankan walaupun lapisan yang sama memuat `ALL`. |
| `FILTER(ALL(T), kondisi)`, `FILTER(ALL(T[c]), kondisi)` | Menghapus filter pada `T` (atau kolom `c`), lalu menerapkan kondisi. |
| `FILTER(VALUES(T[c]), kondisi)` | Nilai `c` yang terlihat di konteks luar dan memenuhi kondisi. |
| `VALUES(T[c])`, `DISTINCT(T[c])` | Kolom `c` dibatasi pada nilai yang terlihat di konteks luar. Bersama `ALL(T)` di lapisan yang sama, hasilnya mempertahankan nilai `c` yang terlihat, termasuk pengaruh filter kolom lain di `T`. |
| `T` (nama tabel) | Baris `T` yang terlihat di konteks luar (filter tabel diperluas dipertahankan). |
| Fungsi tabel tanggal (`DATESYTD`, `SAMEPERIODLASTYEAR`, …) | Lihat bagian *Time intelligence*. |
| `USERELATIONSHIP(T1[c1], T2[c2])` | Mengaktifkan relasi (aktif atau nonaktif) antara dua kolom itu untuk ekspresi di dalam CALCULATE; relasi aktif lain antara dua tabel yang sama dinonaktifkan. Urutan argumen bebas. Lihat bagian *Relasi nonaktif*. |

Dalam satu CALCULATE, semua argumen filter dievaluasi di konteks di luar CALCULATE itu. Penghapusan filter (`ALL`, `REMOVEFILTERS`, `ALLEXCEPT`, `ALLSELECTED`) diterapkan lebih dulu, lalu filter yang ditimpa oleh argumen boolean dilepas, lalu semua argumen filter ditambahkan dan saling diiriskan. Contohnya `CALCULATE([Total], T[x] >= 2, T[x] <= 3)` menghasilkan baris dengan `x` antara 2 dan 3. CALCULATE bertingkat diterapkan dari luar ke dalam. Filter pada tabel yang tidak terhubung ke tabel agregasi diabaikan.

### Fungsi konteks filter skalar

| Fungsi | Keterangan |
|---|---|
| `SELECTEDVALUE(T[c], [alternatif])` | Nilai `c` bila tepat satu nilai yang terlihat di konteks (BLANK dihitung sebagai satu nilai); selain itu `alternatif` (bawaan BLANK). |
| `HASONEVALUE(T[c])` | TRUE bila tepat satu nilai `c` yang terlihat. |
| `VALUES(T[c])`, `DISTINCT(T[c])` sebagai nilai | Nilai tunggal `c`. Bila terlihat lebih dari satu nilai, query menghasilkan galat "VALUES menghasilkan lebih dari satu nilai…", sama dengan DAX. |
| `COUNTROWS(VALUES(T[c]))` | Jumlah nilai unik `c` yang terlihat (BLANK dihitung). |
| `COUNTROWS(FILTER(T, kondisi))`, `COUNTROWS(ALL(T))` | Jumlah baris yang lolos kondisi / tanpa filter pada `T`. |
| `ISBLANK(x)` | TRUE bila `x` BLANK, termasuk hasil measure. |

Iterator (`SUMX`, `AVERAGEX`, `MINX`, `MAXX`, `COUNTX`) menerima `T`, `ALL(T)`, `FILTER(T, kondisi)`, `FILTER` bertingkat, dan `CALCULATETABLE(…)` sebagai argumen tabel.

### CALCULATETABLE

`CALCULATETABLE(tabel, filter1, filter2, …)` mengevaluasi tabel di konteks yang diubah filternya; argumen filter sama dengan CALCULATE dan dievaluasi di konteks luar.

| Pemakaian | Contoh | Hasil |
|---|---|---|
| Argumen COUNTROWS atau iterator | `COUNTROWS(CALCULATETABLE(Penjualan, Produk[kategori] = "Elektronik"))`, `SUMX(CALCULATETABLE(FILTER(Penjualan, Penjualan[jumlah] >= 2), ALL(Produk)), Penjualan[nilai])` | Sama dengan CALCULATE di luar agregasinya. |
| `COUNTROWS(CALCULATETABLE(VALUES(T[c]), …))` | `COUNTROWS(CALCULATETABLE(VALUES(Penjualan[id_produk]), Toko[kota] = "Medan"))` | Jumlah nilai unik di konteks yang diubah. |
| Filter CALCULATE berupa `VALUES`/`DISTINCT` atau fungsi tabel tanggal | `CALCULATE([Total], ALL(Produk), CALCULATETABLE(VALUES(Produk[kategori]), Produk[kategori] <> "Fashion"))`, `CALCULATE([Total], CALCULATETABLE(DATESYTD(Kalender[tanggal]), Kalender[bulan] = 6))` | Nilai kolom (atau himpunan tanggal) dihitung di konteks luar yang diubah filter CALCULATETABLE, lalu menjadi filter. |
| Variabel | `VAR t = CALCULATETABLE(Penjualan, …) RETURN COUNTROWS(t)` | Lihat bagian Variabel. |

CALCULATETABLE atas tabel utuh sebagai filter CALCULATE (mis. `CALCULATE([Total], CALCULATETABLE(Penjualan, …))`) belum didukung dan menghasilkan galat `calculateTableFilterUnsupported`; tulis filternya langsung di CALCULATE. Sebagai nilai, CALCULATETABLE menghasilkan galat `tableExpressionAsValue`.

## Context transition: iterasi atas nilai kolom

Iterator (`SUMX`, `AVERAGEX`, `MINX`, `MAXX`, `COUNTX`) dan `COUNTROWS(FILTER(…))` atas **satu kolom** dapat memakai *measure* dan agregasi di dalam ekspresinya. Untuk setiap nilai kolom, kolom itu difilter pada nilai tersebut (*context transition*, filter lain pada kolom itu ditimpa), ekspresi dievaluasi, lalu hasilnya diagregasi.

```
Rata-rata Bulanan       = AVERAGEX(VALUES(Kalender[bulan]), [Total Penjualan])
Penjualan Bulan Terbaik = MAXX(VALUES(Kalender[tahun_bulan]), [Total Penjualan])
Kategori di Atas 100 jt = COUNTROWS(FILTER(VALUES(Produk[kategori]), [Total Penjualan] > 100000000))
Total Semua Kategori    = SUMX(ALL(Produk[kategori]), [Total Penjualan])
```

| Sumber iterasi | Domain |
|---|---|
| `VALUES(T[c])`, `DISTINCT(T[c])` | Nilai `c` yang terlihat di konteks (slicer, baris visual, CALCULATE luar). |
| `ALL(T[c])` | Semua nilai `c`, tanpa memandang filter. |
| `FILTER(sumber, kondisi)` | Nilai sumber yang memenuhi kondisi; kondisi boleh memakai *measure* dan kolom `c`. |

Domain sama persis dengan DAX: semua nilai ikut dihitung walaupun *measure*-nya BLANK (penting untuk rumus seperti `[M] + 0`), dan baris BLANK virtual (dibuat DAX bila tabel fakta memiliki kunci yatim atau BLANK) ikut diiterasi bila lolos filter. Seperti DAX, `AVERAGEX`, `MINX`, `MAXX`, dan `COUNTX` melewati hasil BLANK. Di dalam ekspresi, kolom yang diiterasi dapat dibaca langsung (`SUMX(VALUES(Toko[id_toko]), Toko[id_toko] * [Jumlah Transaksi])`); kolom lain harus dibungkus agregasi. CALCULATE di dalam ekspresi (mis. `CALCULATE([M], ALL(Produk))`) dapat menimpa *context transition*.

Visual yang memakai iterasi ini membentuk baris dari semua kombinasi nilai kunci (bukan hanya dari baris data), lalu membuang baris yang semua *measure*-nya BLANK, sama dengan SUMMARIZECOLUMNS.

## Relasi nonaktif dan USERELATIONSHIP

Relasi nonaktif (dibuat nonaktif di tampilan Model, atau otomatis karena menimbulkan jalur filter ganda) tidak memfilter apa pun, kecuali diaktifkan oleh `USERELATIONSHIP` di dalam CALCULATE (termasuk argumen filter `TOTALYTD`/`TOTALQTD`/`TOTALMTD`). Contoh tanggal ganda (*role-playing date*):

```
Penjualan per Tanggal Kirim = CALCULATE([Total Penjualan], USERELATIONSHIP(Penjualan[tanggal_kirim], Kalender[tanggal]))
Toko Dibuka                 = CALCULATE(COUNTROWS(Toko), USERELATIONSHIP(Toko[tanggal_buka], Kalender[tanggal]))
```

Selama ekspresi itu dievaluasi, filter dari tabel sisi *one* (mis. slicer bulan) mengalir lewat relasi yang diaktifkan, dan relasi aktif lain antara dua tabel yang sama tidak berlaku. Pada CALCULATE bertingkat, USERELATIONSHIP paling dalam yang berlaku. Baris fakta yang kolom relasinya BLANK atau tidak cocok masuk baris BLANK, sama dengan relasi aktif.

Bila relasi yang diaktifkan membuat lebih dari satu jalur filter dari tabel agregasi ke tabel lain (mis. `Penjualan → Kalender` langsung dan `Penjualan → Toko → Kalender` lewat tanggal buka), measure ditolak dengan galat `useRelationshipAmbiguous`; agregasi pada tabel yang jalurnya tetap unik (mis. `COUNTROWS(Toko)`) tetap berjalan.

## Time intelligence

Fungsi *time intelligence* bekerja atas kolom bertipe tanggal. Hasil paling tepat diperoleh dengan tabel tanggal (lihat bagian berikut) yang terhubung ke tabel fakta, lalu kolom tabel tanggal itu dipakai di visual.

### Fungsi tabel tanggal (argumen filter CALCULATE)

Setiap fungsi menghasilkan himpunan tanggal yang dihitung dari tanggal yang terlihat di konteks luar, per baris visual, dan selalu dibatasi pada tanggal yang ada di kolom. Argumen `dates` boleh berupa kolom tanggal atau fungsi tabel tanggal lain (bertingkat), mis. `DATESYTD(SAMEPERIODLASTYEAR(Kalender[tanggal]))`.

| Fungsi | Himpunan tanggal |
|---|---|
| `DATESYTD(dates, ["MM-DD"])` | Awal tahun (atau awal tahun fiskal bila akhir tahun diberikan) sampai tanggal terakhir yang terlihat. |
| `DATESQTD(dates)`, `DATESMTD(dates)` | Awal kuartal/bulan sampai tanggal terakhir yang terlihat. |
| `SAMEPERIODLASTYEAR(dates)` | Sama dengan `DATEADD(dates, -1, YEAR)`. |
| `DATEADD(dates, n, DAY \| MONTH \| QUARTER \| YEAR)` | Setiap tanggal digeser `n` interval. Tanggal yang tidak ada di bulan tujuan dijepit ke akhir bulan (31 Mar − 1 bulan = 29 Feb 2024). Bila dua hari terakhir sebuah bulan ikut terpilih, hasil diperluas sampai akhir bulan tujuan (Februari penuh + 1 bulan = Maret penuh), sesuai contoh dokumentasi DAX. |
| `PARALLELPERIOD(dates, n, MONTH \| QUARTER \| YEAR)` | Tanggal pertama dan terakhir digeser `n` interval, lalu diperluas menjadi periode penuh. |
| `PREVIOUSDAY(dates)`, `PREVIOUSMONTH(dates)`, `PREVIOUSQUARTER(dates)`, `PREVIOUSYEAR(dates, ["MM-DD"])` | Hari/bulan/kuartal/tahun penuh sebelum periode tanggal **pertama** yang terlihat. |
| `DATESBETWEEN(dates, awal, akhir)` | Tanggal dari `awal` sampai `akhir` (inklusif). BLANK sebagai `awal`/`akhir` berarti tanggal paling awal/akhir di kolom. |
| `DATESINPERIOD(dates, awal, n, interval)` | `n > 0`: `[awal, awal + n interval)`; `n < 0`: `(awal + n interval, awal]`. |
| `FIRSTDATE(dates)`, `LASTDATE(dates)` | Tanggal pertama/terakhir yang terlihat (mis. saldo akhir: `CALCULATE([Saldo], LASTDATE(Kalender[tanggal]))`). |
| `STARTOFMONTH(dates)`, `STARTOFQUARTER(dates)`, `STARTOFYEAR(dates, ["MM-DD"])` | Tanggal pertama di kolom pada bulan/kuartal/tahun (fiskal) yang memuat tanggal **pertama** yang terlihat. Per tahun 2024: 1 Januari 2024. |
| `ENDOFMONTH(dates)`, `ENDOFQUARTER(dates)`, `ENDOFYEAR(dates, ["MM-DD"])` | Tanggal terakhir di kolom pada periode yang memuat tanggal **terakhir** yang terlihat (saldo akhir bulan: `CALCULATE([Saldo], ENDOFMONTH(Kalender[tanggal]))`). |
| `NEXTDAY(dates)`, `NEXTMONTH(dates)`, `NEXTQUARTER(dates)`, `NEXTYEAR(dates, ["MM-DD"])` | Hari/bulan/kuartal/tahun (fiskal) penuh sesudah periode tanggal **terakhir** yang terlihat, mengikuti dokumentasi Microsoft terbaru (dokumentasi lama menyebut tanggal pertama). |

Jumlah interval (`n`) harus bilangan bulat tetap. Batas `awal`/`akhir` pada `DATESBETWEEN` dan `DATESINPERIOD` boleh berupa konstanta atau `MIN`/`MAX`/`FIRSTDATE`/`LASTDATE` kolom tanggal yang sama (dievaluasi di konteks luar per baris visual), dan boleh diolah dengan `EOMONTH`, `EDATE`, `DATE`, `YEAR`, serta `± hari`. Akhir tahun fiskal ditulis sebagai teks `"06-30"`, `"6/30"` (bulan/hari seperti DAX), atau `"2024-06-30"` (tahun diabaikan).

### Fungsi measure

| Fungsi | Setara dengan |
|---|---|
| `TOTALYTD(ekspr, dates, [filter], ["MM-DD"])` | `CALCULATE(ekspr, DATESYTD(dates, ["MM-DD"]), [filter])`. Argumen ketiga berupa teks dianggap akhir tahun. |
| `TOTALQTD(ekspr, dates, [filter])`, `TOTALMTD(ekspr, dates, [filter])` | `CALCULATE(ekspr, DATESQTD/DATESMTD(dates), [filter])`. |
| `FIRSTDATE(dates)`, `LASTDATE(dates)` sebagai nilai | Tanggal pertama/terakhir yang terlihat (atau batas himpunan bila argumennya fungsi tabel tanggal). |
| `STARTOF…(dates)`, `ENDOF…(dates)` sebagai nilai | Tanggal tunggal hasil fungsi itu, mis. `ENDOFMONTH(Kalender[tanggal])` = 29 Februari 2024 pada baris Februari 2024. |
| `COUNTROWS(fungsi tabel tanggal)` | Jumlah tanggal dalam himpunan, mis. jumlah hari YTD. |

### Fungsi tanggal skalar

`EOMONTH(tanggal, bulan)` (akhir bulan setelah digeser), `EDATE(tanggal, bulan)` (dijepit ke akhir bulan), `DATEDIFF(t1, t2, DAY | MONTH | QUARTER | YEAR)` (jumlah batas interval yang dilewati, sama dengan DAX), `tanggal ± angka` (hari), dan `tanggal − tanggal` (selisih hari).

### Total, subtotal, dan tabel tanggal yang difilter sebagian

- Total dan subtotal dihitung ulang oleh engine dengan konteksnya sendiri. Pada baris total tanpa filter, `TOTALYTD` memakai tanggal terakhir yang terlihat (akhir data) sehingga hasilnya YTD tahun terakhir, dan `SAMEPERIODLASTYEAR` menggeser seluruh rentang satu tahun. Perilaku ini sama dengan DAX.
- Bila slicer membatasi tabel tanggal, mis. 1 Januari s.d. 28 Februari 2024, YTD baris Februari dan total berhenti di 28 Februari, dan tahun lalu memakai 1 Januari s.d. 28 Februari 2023.
- Di awal data, periode pembanding yang berada di luar tabel tanggal menghasilkan BLANK (mis. tahun lalu untuk 2023 bila tabel tanggal dimulai 2023).

### Tabel tanggal

Tabel tanggal ditandai lewat **Data → Tabel tanggal…** (kolom harus unik, tanpa BLANK, kontinu, dan tanpa jam) atau dibuat otomatis lewat **Data → Tabel tanggal** (langsung ditandai). Seperti DAX, filter pada kolom tanggal tabel tanggal, baik dari fungsi tabel tanggal maupun filter boolean CALCULATE, menghapus filter lain pada tabel tanggal (mis. tahun dan bulan di baris visual). Aturan yang sama berlaku untuk kolom bertipe tanggal yang menjadi kunci sisi *one* sebuah relasi aktif walaupun tabelnya belum ditandai. Pada kolom tanggal lain (mis. kolom tanggal tabel fakta), hanya filter kolom itu dan bagian tanggalnya (tahun/kuartal/bulan) yang dihapus.

Fungsi *time intelligence* juga dapat dipakai atas kolom tanggal tabel fakta, mis. `TOTALYTD([Total], Penjualan[tanggal])` dengan hierarki tanggal otomatis kolom itu. Tanggal terakhir yang terlihat lalu adalah transaksi terakhir di konteks (termasuk filter toko atau produk), sama dengan DAX.

## Galeri measure siap pakai

Panel **Model → Galeri** membuat measure biasa dari pola berikut (`[M]` = measure dasar, atau `SUM(Tabel[kolom])` bila dasar berupa kolom angka; `D` = kolom tanggal). Setelah dibuat, measure dibuka di editor dan dapat diubah.

| Pola | Ekspresi |
|---|---|
| YTD / MTD | `TOTALYTD([M], D)`, `TOTALMTD([M], D)` |
| Periode sebelumnya | `CALCULATE([M], DATEADD(D, -1, MONTH))`, `… QUARTER`, atau `CALCULATE([M], SAMEPERIODLASTYEAR(D))` |
| Pertumbuhan YoY (%) | `IF(ISBLANK([M]), BLANK(), DIVIDE([M] - LY, LY))` dengan `LY = CALCULATE([M], SAMEPERIODLASTYEAR(D))` |
| Pertumbuhan MoM (%) | Sama, dengan `DATEADD(D, -1, MONTH)` |
| Rata-rata bergerak N bulan | `DIVIDE(CALCULATE([M], jendela), CALCULATE(DATEDIFF(MIN(D), MAX(D), MONTH) + 1, jendela))`, `jendela = DATESBETWEEN(D, EOMONTH(MAX(D), -N) + 1, EOMONTH(MAX(D), 0))` |
| Kontribusi terhadap total | `DIVIDE([M], CALCULATE([M], ALLSELECTED()))` (total visual) atau `ALL()` (total keseluruhan) |

Pertumbuhan dibuat BLANK bila periode berjalan tidak bernilai agar baris tanpa data (mis. bulan mendatang di tabel tanggal) tidak tampil sebagai −100%. Rata-rata bergerak memakai N bulan kalender penuh yang berakhir di bulan tanggal terakhir yang terlihat, dibagi jumlah bulan dalam jendela yang ada di kolom tanggal; di awal data pembaginya lebih kecil dari N.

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
- **PREVIOUSYEAR** memakai tanggal *pertama* yang terlihat, mengikuti dokumentasi Microsoft terbaru (dokumentasi lama menyebut tanggal terakhir). Hasilnya hanya berbeda bila pilihan mencakup lebih dari satu tahun, mis. baris total.
- **DATEADD/SAMEPERIODLASTYEAR atas pilihan yang tidak kontinu** (mis. Januari dan Maret) menggeser setiap tanggal; sebagian versi DAX menolak pilihan seperti ini dengan galat.
- Perluasan akhir bulan pada DATEADD diterapkan bila hari terakhir bulan dan hari sebelumnya sama-sama terpilih (contoh dokumentasi DAX: 27–28 Feb 2013 + 1 bulan = 27–31 Mar 2013). Satu hari 28 Februari saja tidak diperluas. Parameter tambahan DATEADD versi terbaru (*Extension*, *Truncation*) belum didukung.
- Batas `DATESBETWEEN`/`DATESINPERIOD` hanya boleh konstanta atau MIN/MAX/FIRSTDATE/LASTDATE kolom tanggal yang sama; measure lain sebagai batas (mis. tanggal transaksi terakhir dari tabel fakta) menghasilkan galat. `DATESINPERIOD` dengan awal BLANK menghasilkan himpunan kosong.
- Jumlah interval `DATEADD`/`PARALLELPERIOD`/`DATESINPERIOD` harus bilangan bulat tetap.
- Kolom TIMESTAMP dibandingkan per hari (jam diabaikan) oleh fungsi *time intelligence*.
- Aritmetika tanggal dengan BLANK menghasilkan BLANK (DAX memperlakukan BLANK sebagai 30 Desember 1899).
- `FILTER(TabelFakta, …)` sebagai filter CALCULATE tidak memfilter agregasi pada tabel dimensi (DAX memfilternya lewat tabel yang diperluas); kombinasi ini ditolak dengan galat "FILTER atas tabel … belum dapat memfilter agregasi pada tabel …".
- `VALUES`/`COUNTROWS(VALUES(…))` sebagai filter atau hitungan tidak menyertakan baris BLANK virtual yang dibuat DAX untuk baris fakta yatim (iterasi dengan *context transition* menyertakannya, lihat bagian *Context transition*). Pada baris visual BLANK dari kunci yatim, `SELECTEDVALUE(Dimensi[kolom], alt)` menghasilkan `alt` (DAX menghasilkan BLANK).
- `ALLSELECTED` memakai filter tingkat laporan (slicer, *cross-filter*, *drill*) sebagai konteks yang dipulihkan; filter dari CALCULATE luar di dalam cakupan ikut dilepas.
- `KEEPFILTERS` atas fungsi tabel tanggal belum didukung.
- ***Context transition* hanya didukung pada iterasi atas satu kolom** (`VALUES`, `DISTINCT`, `ALL(T[c])`, atau `FILTER` atasnya). Measure di dalam iterasi atas tabel (mis. `SUMX(Penjualan, [M])`, yang di DAX mentransisikan seluruh kolom baris fakta), di dalam `FILTER(…)` sebagai filter CALCULATE, iterasi atas fungsi tabel tanggal atau `ALLSELECTED`, dan iterasi bertingkat menghasilkan galat yang jelas.
- Variabel yang nilainya bergantung pada konteks filter (mis. `VAR m = MAX(Produk[harga])`) belum dapat dibaca di dalam ekspresi baris (kondisi FILTER, filter boolean CALCULATE, iterator); DAX mengizinkannya. Penggunaan ini menghasilkan galat `varInRowContext`. Untuk "tanggal sampai batas", gunakan `DATESBETWEEN(Kalender[tanggal], BLANK(), Akhir)`.
- Variabel tabel hanya dapat dipakai di konteks filter yang sama dengan definisinya; DAX tetap memakai isi tabel dari konteks definisi walaupun dipakai di dalam CALCULATE lain. Penggunaan di konteks berbeda menghasilkan galat `varTableContext`, bukan angka yang berbeda.
- USERELATIONSHIP yang menimbulkan jalur filter ganda dari tabel agregasi ditolak dengan galat; DAX menyelesaikan sebagian kasus ini dengan aturan prioritas jalur. CROSSFILTER belum didukung.
- CALCULATETABLE atas tabel utuh (bukan `VALUES`/`DISTINCT` atau fungsi tabel tanggal) belum dapat dipakai sebagai filter CALCULATE.
- Belum didukung: CALCULATE di dalam ekspresi baris. Penggunaan yang tidak didukung menghasilkan galat yang jelas, bukan angka yang salah.

## Contoh

```
Total Penjualan        = SUM(Penjualan[nilai_penjualan])
Rata-rata Transaksi    = DIVIDE([Total Penjualan], COUNTROWS(Penjualan))
Pendapatan Kotor       = SUMX(Penjualan, Penjualan[jumlah] * Penjualan[harga_satuan])
Nilai Katalog          = SUMX(Penjualan, Penjualan[jumlah] * RELATED(Produk[harga_satuan]))
Porsi terhadap Total   = DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALL(Produk)))
Porsi Total Visual     = DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALLSELECTED()))
Penjualan YTD          = TOTALYTD([Total Penjualan], Kalender[tanggal])
Penjualan Tahun Lalu   = CALCULATE([Total Penjualan], SAMEPERIODLASTYEAR(Kalender[tanggal]))
YTD Tahun Lalu         = CALCULATE([Penjualan YTD], SAMEPERIODLASTYEAR(Kalender[tanggal]))
YTD Fiskal (Jul–Jun)   = TOTALYTD([Total Penjualan], Kalender[tanggal], "06-30")
Saldo Akhir Bulan      = CALCULATE([Total Penjualan], LASTDATE(Kalender[tanggal]))
Transaksi Besar        = COUNTROWS(FILTER(Penjualan, Penjualan[jumlah] >= 3))
Total per Kategori     = CALCULATE([Total Penjualan], ALLEXCEPT(Produk, Produk[kategori]))
Bulan Terpilih         = SELECTEDVALUE(Kalender[nama_bulan], "Beberapa bulan")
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
- `Jumlah interval pada DATEADD harus berupa bilangan bulat tetap, misalnya -1.`
- `Measure [Total Penjualan] tidak dapat dipakai di dalam ekspresi baris tabel ini (…). Context transition hanya didukung pada iterasi atas satu kolom: VALUES(Tabel[Kolom]), DISTINCT(…), ALL(Tabel[Kolom]), atau FILTER atas salah satunya.`
