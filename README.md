# NusaBI

NusaBI adalah aplikasi *Business Intelligence* yang berjalan penuh di browser, sebagai alternatif Power BI untuk analis data. Semua pengolahan data dilakukan oleh DuckDB-WASM di perangkat pengguna; data tidak pernah dikirim ke server. Aplikasi bersifat statis, sehingga cukup di-deploy ke hosting statis seperti Cloudflare Pages dan dibatasi aksesnya dengan Cloudflare Access.

![Laporan contoh NusaBI](docs/screenshots/laporan.jpg)

## Menjalankan

Prasyarat: Node.js 20 atau lebih baru.

```bash
npm install
```

```bash
npm run dev
```

Buka http://localhost:5173, lalu klik **Buka laporan contoh** atau seret file CSV/Excel/Parquet/JSON ke jendela.

Untuk mencoba transformasi data: buka laporan contoh, pilih **Data** → tabel **Toko** → **Transformasi**. Klik setiap langkah untuk melihat pratinjau dan jumlah baris yang dibuang, ubah parameternya, lalu **Terapkan ke model**. Halaman laporan **Hasil Transformasi** memakai tabel hasil tersebut beserta tabel turunan **Ringkasan Produk**.

Untuk mencoba *time intelligence*: buka laporan contoh, pilih halaman **Time Intelligence**, lalu ubah slicer tahun. Di **Data** → **Tabel tanggal**, buat tabel tanggal baru dari `Penjualan[tanggal]` (relasi dibuat otomatis), atau buka tabel **Kalender** → **Tabel tanggal…** untuk melihat hasil pemeriksaan penanda tabel tanggal. Di **Model** → **Galeri**, pilih pola (YTD, MTD, periode sebelumnya, pertumbuhan YoY/MoM, rata-rata bergerak, kontribusi terhadap total), measure dasar, dan kolom tanggal; measure yang dibuat langsung terbuka di editor.

Perintah lain:

```bash
npm test
```

```bash
npm run test:e2e
```

```bash
npm run build
```

Hasil build ada di `dist/`. Panduan deploy dengan akses terbatas (undangan berbasis email) ada di [docs/DEPLOY.md](docs/DEPLOY.md).

## Fitur

### Fase 1 — MVP (selesai)

**Impor dan kualitas data**
- Seret-lepas file CSV/TSV, Excel (.xlsx), Parquet, dan JSON (array, NDJSON, berorientasi kolom, objek bersarang diratakan satu tingkat).
- Deteksi tipe kolom otomatis. Untuk CSV, DuckDB memindai seluruh file sehingga nilai janggal di baris akhir tidak menggagalkan impor; bila tetap gagal, semua kolom diimpor sebagai teks disertai peringatan (tidak ada baris yang hilang diam-diam).
- Format lokal Indonesia: pemisah titik koma, desimal koma (`1.234,56`), dan tanggal `dd/mm/yyyy` dideteksi; opsi pemisah, desimal, format tanggal, *encoding*, dan *header* dapat diubah dengan pratinjau langsung.
- Pratinjau tabel dengan *virtual scrolling* baris dan kolom, diuji dengan 1 juta baris.
- Profil kolom (min, maks, perkiraan nilai unik, rata-rata, % kosong) dan penggantian tipe kolom dengan laporan jumlah nilai yang gagal dikonversi beserta contohnya, sebelum perubahan diterapkan.

**Model data**
- Banyak tabel, relasi *one-to-many* lewat formulir sederhana, dan deteksi otomatis relasi dari nama kolom yang sama.
- Pemeriksaan relasi: kunci duplikat di sisi *one* ditolak, tipe yang tidak cocok ditolak, baris yatim (*orphan*) dilaporkan dengan contoh nilainya, relasi yang menimbulkan jalur filter ganda dibuat nonaktif.
- Filter mengalir dari sisi *one* ke sisi *many* (*single-direction cross-filter*), termasuk model multi-fakta dan *snowflake*.
- Diagram model.

**Measure (bahasa mirip DAX)**
- SUM, AVERAGE, COUNT, COUNTA, COUNTROWS, DISTINCTCOUNT, MIN, MAX, iterator SUMX/AVERAGEX/MINX/MAXX/COUNTX dengan RELATED, DIVIDE, IF, SWITCH, CALCULATE dengan filter boolean, ALL, REMOVEFILTERS, KEEPFILTERS, serta fungsi skalar umum. Referensi lengkap: [docs/MEASURES.md](docs/MEASURES.md).
- Dikompilasi menjadi SQL DuckDB; galat memakai pesan yang jelas dan menandai posisi bagian ekspresi yang salah. Editor menampilkan nilai total secara langsung.
- Semantik BLANK mengikuti DAX (mis. `BLANK + 5 = 5`, agregasi atas nol baris menghasilkan BLANK). Total dan subtotal selalu dihitung ulang oleh engine, sehingga measure non-aditif tetap akurat.

**Visual dan interaktivitas**
- Kartu, KPI (dengan target dan tren), batang dan kolom (berkelompok, bertumpuk, 100%), garis, area, pai/donat, sebar (dengan ukuran), tabel (urut lewat header, total), matriks/pivot (baris bertingkat dengan subtotal, kolom, total).
- Panel field dengan *drag-and-drop* ke sumur (sumbu, legenda, nilai, tooltip, dll.), termasuk alternatif keyboard lewat menu "+". Kolom numerik otomatis menjadi measure implisit (dapat diganti Jumlah/Rata-rata/Min/Maks/Hitung/Hitung unik); kolom tanggal otomatis menjadi hierarki Tahun → Kuartal → Bulan.
- Slicer: daftar, dropdown, rentang tanggal, slider angka (pilihan tunggal atau ganda).
- *Cross-filtering* antar visual (klik; Ctrl/Cmd+klik untuk pilihan ganda), *drill-down* dan *drill-up* hierarki, "tampilkan level berikutnya", tooltip berformat lokal.
- Tampilan tabel alternatif untuk setiap grafik (aksesibilitas dan verifikasi angka).

**Laporan**
- Kanvas grid dengan *drag & resize*, banyak halaman (tambah, ganti nama, duplikat, hapus), panel samping dapat disembunyikan.
- Tema terang/gelap (mengikuti sistem secara default) dan empat palet kategoris yang diuji pemisahan warna untuk buta warna.
- Simpan/muat laporan `.nusabi.json` (model, measure, tata letak, pilihan slicer), opsional dengan data tertanam (Arrow IPC + gzip). Laporan tanpa data meminta file sumber dan mencocokkan nama file otomatis; opsi impor dan penggantian tipe diterapkan ulang.
- Ekspor halaman ke PNG dan PDF.
- Antarmuka bahasa Indonesia dan Inggris.

**Mutu**
- Test unit/integrasi (kompilator measure, planner, relasi, filter, impor, format, serialisasi) yang menjalankan SQL hasil kompilasi langsung di DuckDB-WASM dan membandingkan angka dengan hitungan manual; test e2e Playwright di bawah CSP produksi.
- CSP ketat tanpa CDN pihak ketiga (`public/_headers`).

### Fase 2A: transformasi data ala Power Query (selesai)

**Editor transformasi**
- Editor per tabel (tombol **Transformasi** di tampilan Data) dengan daftar langkah yang diterapkan: tambah, ubah parameter, hapus, urutkan ulang, dan nonaktifkan langkah. Setiap langkah dapat dipratinjau (100 baris pertama, jumlah baris dihitung penuh) beserta laporan jumlah baris yang dibuang/bertambah, nilai yang gagal dikonversi, baris *merge* tanpa pasangan, pemisah yang tidak ditemukan, dan sel BLANK yang dilewati *unpivot*.
- Langkah yang galat ditandai dengan pesan yang jelas; langkah sesudahnya tidak diterapkan dan tabel memakai hasil langkah valid terakhir, sehingga aplikasi tetap berjalan.
- Perubahan disimpan sebagai draf sampai **Terapkan ke model** diklik.

**Operasi** (semantik mengikuti Power Query, detail di [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md))
- Kolom: pilih, hapus, ganti nama, ubah tipe (termasuk format tanggal teks), pisah kolom (pemisah: setiap/pertama/terakhir, atau posisi), gabung kolom, format teks (*trim*, huruf besar/kecil), ganti nilai, isi ke bawah/atas, kolom kalkulasi dengan bahasa ekspresi yang sama dengan *measure*.
- Baris: filter (teks, angka, tanggal, BLANK; kombinasi DAN/ATAU), urutkan, hapus duplikat, hapus baris kosong/bernilai tertentu/teratas/terbawah, pertahankan N baris teratas.
- Tabel: *group by* dengan agregasi (jumlah, rata-rata, median, min, maks, hitung, hitung baris, hitung unik), *merge queries* (inner, left, right, full, left anti, right anti), *append queries*, *pivot*, *unpivot*, *transpose*.

**Model dan penyimpanan**
- Setiap langkah dikompilasi menjadi SQL DuckDB (rantai CTE) dan hasil akhirnya menjadi tabel model biasa yang dapat dipakai di relasi, *measure*, dan visual.
- Tabel turunan (*reference*) dibangun dari hasil akhir tabel lain; tabel yang bergantung (lewat *merge*, *append*, atau tabel turunan) dibangun ulang otomatis.
- Riwayat langkah tersimpan di `.nusabi.json` (format versi 2) bersama data mentah, dan diterapkan ulang saat laporan dibuka atau file sumber diganti (**Ganti file sumber**). Kolom yang hilang dilaporkan dan langkah terkait ditandai.
- Laporan Fase 1 (versi 1) tetap dapat dibuka lewat migrasi otomatis; penggantian tipe kolom lama menjadi langkah "Ubah tipe".
- Fungsi teks baru untuk ekspresi: LEFT, RIGHT, MID, TRIM, SUBSTITUTE, VALUE.

### Sub-fase 2B: *time intelligence* dan fungsi *measure* lanjutan (selesai)

**Tabel tanggal**
- Tabel tanggal dibuat otomatis dari rentang sebuah kolom tanggal (opsional diperluas ke tahun penuh): tanggal, tahun, kuartal, bulan, nama bulan, minggu (ISO), hari dalam minggu, nama hari, dan tahun-bulan terurut. Nama kolom, bulan, dan hari mengikuti bahasa antarmuka saat tabel dibuat. Relasi dari kolom sumber dapat dibuat sekaligus, dan tabel dibangun ulang otomatis saat data sumber berubah.
- Penanda tabel tanggal untuk tabel apa pun, dengan pemeriksaan BLANK, duplikat, tanggal terlewat, dan nilai berjam beserta jumlah dan contohnya. Lencana di tampilan Data menunjukkan bila penanda menjadi bermasalah setelah data berubah. Hierarki tanggal otomatis tetap berfungsi pada kolom tabel tanggal.

**Bahasa *measure***
- *Time intelligence*: TOTALYTD, TOTALQTD, TOTALMTD, DATESYTD, DATESQTD, DATESMTD, SAMEPERIODLASTYEAR, DATEADD, PARALLELPERIOD, PREVIOUSDAY, PREVIOUSMONTH, PREVIOUSQUARTER, PREVIOUSYEAR, DATESBETWEEN, DATESINPERIOD, FIRSTDATE, LASTDATE, termasuk tahun fiskal, fungsi bertingkat (mis. YTD tahun lalu), total/subtotal, tabel tanggal yang difilter sebagian, dan awal/akhir data. Semantik mengikuti DAX; perbedaan yang disengaja dicatat di [docs/MEASURES.md](docs/MEASURES.md).
- Konteks filter: FILTER, ALLEXCEPT, ALLSELECTED, VALUES, DISTINCT, SELECTEDVALUE, HASONEVALUE, ISBLANK, serta EOMONTH, EDATE, DATEDIFF, dan aritmetika tanggal.
- Beberapa filter pada kolom yang sama dalam satu CALCULATE kini diiriskan seperti DAX, dan baris visual dengan beberapa kolom dari satu tabel hanya memuat kombinasi yang ada (*auto-exist*).

**Galeri *measure* siap pakai**: YTD, MTD, periode sebelumnya (bulan/kuartal/tahun), pertumbuhan YoY (%), pertumbuhan MoM (%), rata-rata bergerak N bulan, dan kontribusi terhadap total (total visual atau keseluruhan). Satu klik membuat *measure* biasa yang dapat diedit.

**Transformasi**: operasi "Gunakan baris pertama sebagai *header*" dengan deteksi tipe kolom opsional.

**Penyimpanan**: format laporan versi 3; laporan versi 1 dan 2 tetap dapat dibuka lewat migrasi otomatis.

### Belum dikerjakan

- **Fase 1, dibatasi atau ditunda**: *undo/redo*; filter tingkat visual/halaman di panel Filter (filter saat ini lewat slicer, *cross-filter*, dan *drill*); slicer yang disinkronkan antar halaman; relasi dua arah, *many-to-many*, dan USERELATIONSHIP; kategori "Lainnya" pada pai; penyembunyian kolom lewat UI; Excel .xls lama.
- **Fase 2A, ditunda**: *merge* dengan pencocokan kabur (*fuzzy*) dan ekspansi kolom bersarang (kolom kanan langsung diekspansi); pisah kolom menjadi baris; kolom kondisional berbasis formulir (sudah dapat ditulis dengan IF di kolom kalkulasi); *undo* di dalam editor (draf dapat dibuang dengan **Tutup**).
- **Sub-fase 2B, ditunda**: referensi *measure* di dalam iterator atau FILTER (*context transition*), termasuk iterasi atas VALUES dan fungsi tabel tanggal; CALCULATETABLE, STARTOFMONTH/ENDOFMONTH, keluarga NEXT…, dan parameter *Extension*/*Truncation* DATEADD terbaru; variabel `VAR/RETURN`; urutan kolom berdasarkan kolom lain (*sort by column*, mis. nama bulan menurut nomor bulan); kalender fiskal berbasis minggu; agregasi awal per tanggal untuk mempercepat YTD harian atas data sangat besar.
- **Fase 2, sub-fase berikutnya**: *conditional formatting*, *bookmark*, tombol navigasi halaman, visual waterfall/funnel/gauge/treemap/heatmap/peta choropleth.
- **Fase 3**: asisten bahasa alami (lapisan penyedia LLM), deteksi anomali dan *insight* otomatis, kolaborasi hanya-lihat lewat tautan, template laporan.
- Autentikasi sungguhan (dirancang sebagai fase terpisah; saat ini akses dibatasi oleh Cloudflare Access).

## Tangkapan layar

| Matriks dan grafik sebar (mode gelap) | Model dan editor measure |
|---|---|
| ![Halaman produk mode gelap](docs/screenshots/produk-gelap.jpg) | ![Tampilan model](docs/screenshots/model.jpg) |

## Dokumentasi

- [docs/PANDUAN-PENGEMBANGAN.md](docs/PANDUAN-PENGEMBANGAN.md): ringkasan proyek, perintah, struktur folder, konvensi kode.
- [docs/MEASURES.md](docs/MEASURES.md): referensi bahasa measure.
- [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md): asumsi yang diambil.
- [docs/DECISIONS.md](docs/DECISIONS.md): keputusan teknis dan alasannya.
- [docs/DEPLOY.md](docs/DEPLOY.md): deploy ke Cloudflare Pages dengan Cloudflare Access.

## Dataset contoh

`samples/` berisi data penjualan sintetis jaringan toko fiktif "NusaMart" (total < 450 KB) dan laporan `contoh-penjualan.nusabi.json`. Data dibuat deterministik oleh `npm run samples`. Tiga transaksi sengaja memakai kode produk yang tidak ada (P099) untuk memperlihatkan peringatan integritas referensial.

| File | Isi | Dipakai laporan contoh |
|---|---|---|
| `penjualan.csv` | 6.211 transaksi 2023–2024 | ya |
| `produk.csv` | 27 produk | ya |
| `kalender.csv` | tabel tanggal 2023–2024 (731 hari) | ya, ditandai sebagai tabel tanggal dan ditambah kolom kalkulasi `periode_kuartal` dan `tahun_bulan` |
| `toko_mentah.csv` | 12 toko versi "kotor": baris kosong, baris ganda, spasi berlebih, kota dan provinsi digabung | ya, dibersihkan dengan 5 langkah menjadi tabel Toko |
| `target_bulanan.csv` | target per toko format lebar (satu kolom per bulan) | ya, di-*unpivot* menjadi tabel Target |
| `toko.csv`, `target.csv` | versi bersih kedua tabel di atas | acuan test dan laporan format versi 1 |

Laporan contoh juga memuat tabel turunan **Ringkasan Produk** (dari Penjualan: *group by* per produk lalu *merge* dengan Produk). Test memastikan Toko dan Target hasil transformasi identik baris demi baris dengan `toko.csv` dan `target.csv`, dan total Ringkasan Produk sama dengan total Penjualan.

Halaman **Time Intelligence** memakai *measure* YTD, YTD tahun lalu, pertumbuhan YTD dan YoY, rata-rata 3 bulan, porsi dari total visual, dan bulan terpilih. Test mencocokkan setiap angka bulanan, subtotal tahun, dan total halaman ini dengan agregasi langsung dari `penjualan.csv`.
