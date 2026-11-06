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
- 167 test unit/integrasi (kompilator measure, planner, relasi, filter, impor, format, serialisasi) yang menjalankan SQL hasil kompilasi langsung di DuckDB-WASM dan membandingkan angka dengan hitungan manual; 9 test e2e Playwright di bawah CSP produksi.
- CSP ketat tanpa CDN pihak ketiga (`public/_headers`).

### Belum dikerjakan

- **Fase 1, dibatasi atau ditunda**: *undo/redo*; filter tingkat visual/halaman di panel Filter (filter saat ini lewat slicer, *cross-filter*, dan *drill*); slicer yang disinkronkan antar halaman; relasi dua arah, *many-to-many*, dan USERELATIONSHIP; fungsi FILTER, ALLEXCEPT, ALLSELECTED, dan referensi measure di dalam iterator (*context transition*); kategori "Lainnya" pada pai; penyembunyian kolom lewat UI; Excel .xls lama.
- **Fase 2** (setara Power BI): transformasi data ala Power Query dengan riwayat langkah, *time intelligence* (YTD, MTD, periode sebelumnya, YoY), *conditional formatting*, *bookmark*, tombol navigasi halaman, visual waterfall/funnel/gauge/treemap/heatmap/peta choropleth.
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

`samples/` berisi data penjualan sintetis jaringan toko fiktif "NusaMart" (5 tabel, total < 400 KB) dan laporan `contoh-penjualan.nusabi.json`. Data dibuat deterministik oleh `npm run samples`. Tiga transaksi sengaja memakai kode produk yang tidak ada (P099) untuk memperlihatkan peringatan integritas referensial.
