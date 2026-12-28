<p><a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/tab/english-off-dark.svg"><img src="docs/tab/english-off.svg" alt="English" height="42"></picture></a><a href="README.id.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/tab/indonesia-on-dark.svg"><img src="docs/tab/indonesia-on.svg" alt="Bahasa Indonesia (halaman ini)" height="42"></picture></a></p>

# NusaBI

**NusaBI adalah versi Power BI yang saya bangun sendiri, dari mesin hitungnya sampai layarnya, dan masih terus dikembangkan.** Laporan disusun dan dibaca di browser. Setiap klik pada grafik atau tabel dijawab dengan penjelasan yang ditulis saat itu juga dari angkanya.

Anda membuka sebuah berkas atau tabel *database* (basis data), membersihkannya langkah demi langkah, menulis rumus dengan bahasa Power BI, lalu mendapat halaman berisi grafik. NusaBI juga memeriksa data dengan aturan, menguji apakah sebuah beda itu nyata, meramal periode berikutnya, dan menulis berkas PowerPoint, Excel, serta proyek Power BI dan dbt. Aplikasinya berbahasa Indonesia dan Inggris.

## Tempat membukanya

NusaBI dibuka di browser dan dapat dipakai sebagai pengganti Power BI.

| Buka | Isinya | Yang diperlukan |
| --- | --- | --- |
| [NusaBI tanpa akun](https://everyone-accounted-for.vercel.app/report?new) | Alatnya sendiri, masih kosong dan siap diisi berkas Anda. Berkasnya tetap di perangkat Anda. Yang tidak ada hanya asisten AI | Tidak ada. Klik, pilih **ID** di bagian atas untuk bahasa Indonesia, lalu mulai |
| [nusabi.vercel.app](https://nusabi.vercel.app) | Alatnya beserta asisten AI | Akun Vercel yang gratis dan persetujuan saya, karena asistennya memakai kunci milik saya. Buat akunnya, masuk, lalu tekan tombol untuk meminta akses. Paket Vercel saya hanya dapat menerima satu orang luar pada satu waktu |
| [NusaBI untuk tim](docs/SERVER.md) | Server yang dijalankan sendiri oleh sebuah kantor, dengan akun, hak baca, dan *database* | Docker atau Node.js |

## Yang memakainya

Tujuh proyek saya memakai NusaBI untuk *dashboard* (dasbor) masing-masing. Semua *dashboard* di bawah ini berbahasa Inggris dan terbuka tanpa akun.

| Proyek | Pertanyaan yang dijawab | *Dashboard* | Lainnya |
| --- | --- | --- | --- |
| Everyone Accounted For | Ke mana perginya semua orang di daftar pegawai? 184 berkas bulanan tentang dua juta pegawai sungguhan | [Buka](https://everyone-accounted-for.vercel.app/report) | [Situs](https://everyone-accounted-for.vercel.app), [kode](https://github.com/barata90/everyone-accounted-for) |
| Every Line Checked | Pembayaran mana yang perlu ditanyakan? 3.258.830 baris tagihan sungguhan, diuji satu per satu | [Buka](https://every-line-checked.vercel.app/report) | [Situs](https://every-line-checked.vercel.app), [kode](https://github.com/barata90/every-line-checked) |
| First to Notice | Apa yang diubah sebelas dompet digital dan bank digital di Malaysia, dan siapa yang diuntungkan? | [Buka](https://first-to-notice.vercel.app/report) | [Situs](https://first-to-notice.vercel.app), [kode](https://github.com/barata90/first-to-notice) |
| Cause for Alarm | Angka mana yang perlu ditanyakan pagi ini? 25 juta baris dari jaringan kereta Kuala Lumpur | [Buka](https://cause-for-alarm.vercel.app/report) | [Situs](https://cause-for-alarm.vercel.app), [kode](https://github.com/barata90/cause-for-alarm) |
| Straight Answers | Apakah survei ini dapat dipercaya? 35.512 wawancara daring dari tiga negara | [Buka](https://straight-answers.vercel.app/report) | [Situs](https://straight-answers.vercel.app), [kode](https://github.com/barata90/straight-answers) |
| Wellhead to Boardroom | Berapa kerugian dari satu pesanan yang terlambat? Diikuti dari tabel SAP sampai laporan direksi, dengan data sintetis | [Buka](https://wellhead-to-boardroom.vercel.app/report) | [Situs](https://wellhead-to-boardroom.vercel.app), [kode](https://github.com/barata90/wellhead-to-boardroom) |
| Sunday to Thursday | Lima tim, lima pertanyaan, satu minggu kerja, dengan data terbuka Qatar | [Buka](https://sunday-to-thursday.vercel.app/report) | [Situs](https://sunday-to-thursday.vercel.app), [kode](https://github.com/barata90/sunday-to-thursday) |

Setiap proyek juga menambah kemampuan alatnya. First to Notice membawa mode baca dan linimasa, Cause for Alarm peta jalur dan kalender, Every Line Checked tiga jenis grafik lagi, dan Everyone Accounted For dua belas jenis grafik, server untuk tim, serta tampilan untuk ponsel. Perbandingannya dengan Power BI dan Tableau ada di [halaman ini](https://everyone-accounted-for.vercel.app/nusabi#compared), dalam bahasa Inggris.

## Dua cara memakainya

- **Di browser saja.** Semua pengolahan data dilakukan DuckDB-WASM di perangkat pengguna, dan baris data tidak pernah dikirim ke mana pun. Aplikasinya statis, jadi cukup diletakkan di layanan seperti Cloudflare Pages atau Vercel.
- **Untuk tim**, dengan server kecil yang dijalankan kantornya sendiri: sambungan ke *database*, akun dan hak baca setiap orang, data baru setiap pagi, email, dan data yang sangat besar. Lihat [docs/SERVER.md](docs/SERVER.md).

Asistennya opsional. Asisten ini memakai satu fungsi server sebagai perantara ke penyedia yang dipilih, yaitu Anthropic API, DeepSeek API, atau model gratis di OpenRouter, dan menjalankan alatnya di browser untuk menyusun dan mengubah laporan. Yang dikirim hanya pesan pengguna, ringkasan model (tabel, kolom, dan *measure*), serta hasil alat; hasil agregat ikut dikirim hanya bila pengguna mengizinkannya.

## Status

Fase 1 (versi pertama yang dapat dipakai) dan Fase 2 (transformasi data, *time intelligence*, format kondisional dan navigasi, visual lanjutan, pengalaman mengedit dan memfilter, serta kedalaman mesin dan mutu) selesai, disusul Sub-fase 2E yang memperbaiki temuan uji lapangan (31 dari 32 temuan diperbaiki; lihat [docs/TEMUAN-UJI-LAPANGAN.md](docs/TEMUAN-UJI-LAPANGAN.md)). Fase 3 berjalan dengan Sub-fase 3A (deteksi anomali dan *insight* otomatis), 3B (template laporan), 3C (asisten bahasa alami), 3D (peramalan dengan musiman), dan 3E (asisten agentik yang menggantikan dialog tanya-jawab 3C), kelimanya selesai; sisa rencananya ada di bagian [Fase 3 (rencana)](#fase-3-rencana). Fase 4 (analisis lanjutan, tata kelola data, SQL dan Python, panduan halaman, serta keluaran PowerPoint, Excel, dan Power BI) selesai; lihat [Fase 4](#fase-4-analisis-lanjutan-tata-kelola-sql-dan-keluaran-selesai). Fase 5 (server untuk tim) selesai; lihat [Fase 5](#fase-5-nusabi-untuk-tim-selesai).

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

Untuk mencoba format kondisional dan navigasi: buka laporan contoh, pilih halaman **Format & Navigasi**. Klik tombol **Elektronik 2024** atau **Tren kuartal 2024** (menerapkan *bookmark*), lalu tombol panah untuk kembali. Pilih tabel atau matriks, lalu di panel **Visualisasi** → **Format kondisional** tambah atau ubah aturan; kanvas langsung mengikuti. Buka panel **Bookmark** di bilah bawah untuk menyimpan keadaan halaman, *slicer*, *cross-filter*, dan *drill*.

Untuk mencoba visual lanjutan: buka laporan contoh, pilih halaman **Visual Lanjutan**. Klik tahap funnel untuk memfilter visual lain, aktifkan **Mode telusur** pada treemap lalu klik sebuah kategori, dan pakai tombol tabel di sudut visual untuk melihat angka di balik waterfall, peta, atau heatmap. Untuk membuat peta sendiri: tambah visual **Peta choropleth**, isi sumur **Lokasi** dan **Nilai**, lalu di panel **Format** klik **Impor GeoJSON…** dan pilih `samples/wilayah-sederhana.geojson` (atau seret berkas `.geojson` ke jendela). Lokasi yang tidak cocok dan wilayah tanpa data dilaporkan di bawah peta.

Untuk mencoba filter, undo/redo, dan *slicer* sinkron: buka laporan contoh, pilih halaman **Filter & Interaksi**, lalu buka panel **Filter** di bilah bawah. Halaman ini difilter "tahun berjalan" dengan tanggal acuan 31 Desember 2024; ubah tanggal acuannya atau jenis filternya dan angka langsung mengikuti. Pilih tabel **Produk teratas** untuk melihat filter Top 5 tingkat visual. Pilih kategori di *slicer*, lalu buka halaman **Ringkasan**: *slicer* kategori di sana ikut terpilih. Klik **Baca** di *header* untuk mode baca (tombol **Top 3 produk** langsung bekerja, kartu filter tersembunyi tidak tampil), lalu **Edit** untuk kembali menyusun. Setiap perubahan susunan dapat diurungkan dengan Ctrl/Cmd+Z atau tombol panah di *header*.

Untuk mencoba *time intelligence*: buka laporan contoh, pilih halaman **Time Intelligence**, lalu ubah *slicer* tahun. Di **Data** → **Tabel tanggal**, buat tabel tanggal baru dari `Penjualan[tanggal]` (relasi dibuat otomatis), atau buka tabel **Kalender** → **Tabel tanggal…** untuk melihat hasil pemeriksaan penanda tabel tanggal. Di **Model** → **Galeri**, pilih pola (YTD, MTD, periode sebelumnya, pertumbuhan YoY/MoM, rata-rata bergerak, kontribusi terhadap total), *measure* dasar, dan kolom tanggal; *measure* yang dibuat langsung terbuka di editor.

Untuk mencoba fungsi *measure* lanjutan: buka laporan contoh, pilih halaman **Fungsi Lanjutan** (difilter tahun 2024). Grafik kolom membandingkan penjualan menurut tanggal transaksi dan tanggal lunas (relasi nonaktif yang diaktifkan dengan USERELATIONSHIP), nama bulan urut Januari s.d. Desember berkat *sort by column*, dan batangnya diberi format kondisional (warna dan pola bentuk) beserta keterangannya. Kartu memakai VAR, iterasi dengan *context transition* (`AVERAGEX(VALUES(…), [Total Penjualan])`), dan CALCULATETABLE; tabel memakai ENDOFMONTH dan NEXTMONTH. Di **Data** → **Kalender** → **Urutkan menurut kolom**, ubah atau hapus urutan nama bulan (kolom yang tidak bernilai tunggal ditolak beserta contohnya). Di **Model**, relasi `Penjualan[tanggal_lunas]` yang nonaktif menampilkan cara memakainya. Pilih grafik batang, kolom, garis, area, atau sebar, lalu di **Format kondisional** tambahkan aturan atau skala gradasi (boleh dari *measure* lain).

Untuk mencoba deteksi anomali dan *insight* otomatis: buka laporan contoh, pilih halaman **Insight**. Visual **Insight otomatis** menampilkan kartu periode terakhir, penyumbang perubahan per dimensi, anomali, dan pencilan, masing-masing dengan angka, metode, dan ambangnya. Klik **Jelaskan** pada kartu anomali Desember 2023 untuk melihat penyumbang perubahan November → Desember 2023, lalu pilih pulau di *slicer* dan lihat semua kartu dihitung ulang. Kedua grafik garis menampilkan pita rentang harapan dan penanda segitiga untuk titik anomali; tombol tabel di sudut grafik menampilkan nilai harapan, rentang, dan skor-z setiap titik. Pilih grafik garis atau area mana pun, lalu di panel **Format** → **Analitik** aktifkan **Deteksi anomali** dan ubah ambang atau lebar jendelanya. Visual Insight baru ditambahkan dari panel **Visualisasi**: isi sumur **Nilai** (*measure*), **Waktu** (kolom tanggal), dan **Dimensi**.

Untuk mencoba analisis lanjutan: buka laporan contoh, pilih halaman **Analisis**. Klik **Elektronik** di grafik pertama: judul halaman, uji beda, dan grafik lain ikut berubah. Geser **Perubahan Harga** dan lihat penjualan dalam skenario. Klik **Pandu saya** di *header* untuk penjelasan halaman satu per satu dengan panah kanan dan kiri.

Untuk mencoba tata kelola dan SQL: buka laporan contoh, pilih **Kelola**. Satu dari lima aturan dilanggar: tiga transaksi memakai kode produk yang tidak dikenal; klik jumlahnya untuk melihat barisnya. Di **Siapa melihat apa**, klik **Lihat sebagai peran ini** dan semua angka menyusut ke Pulau Jawa. Pilih **SQL** untuk bertanya langsung ke data, lalu **Bawa ke Python (.zip)**. Menu **File** berisi unduhan PowerPoint, Excel, dan proyek Power BI, serta **Bandingkan dengan versi lain**.

Untuk mencoba asisten agentik: buat kunci API di Anthropic Console (https://console.anthropic.com/settings/keys), di DeepSeek Platform (https://platform.deepseek.com/api_keys, berbayar dengan saldo prabayar, tetapi tarifnya jauh lebih rendah), atau di OpenRouter (https://openrouter.ai/settings/keys, gratis untuk model `:free` dengan batas 50 permintaan per hari, dan setiap langkah agen memakai satu permintaan), lalu jalankan server pengembangan dengan kunci itu di variabel lingkungan `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, atau `OPENROUTER_API_KEY`. Bila lebih dari satu kunci dipasang, panel menampilkan pilihan penyedia. Buka laporan contoh, klik **Tanya asisten**, lalu tulis permintaan di panel kanan, misalnya "Buat halaman ringkasan penjualan 2024: total penjualan, penjualan per bulan, dan per kategori". Agen membuat halaman, *measure*, dan visual, lalu menata letaknya; setiap tindakan tampil di log aksi. Lanjutkan percakapan, misalnya "Tampilkan hanya 5 kategori teratas di grafik kategori" atau "Tambahkan filter pulau Jawa di halaman ini". Pertanyaan angka seperti "Berapa penjualan kategori Elektronik tahun 2024?" (jawaban acuan 2.276.773.950 rupiah) dan pertanyaan lain dari [set tanya-jawab NusaMart](datasets/sintetis/tanya-jawab-nusamart) dijawab dengan *measure* yang nilainya dihitung di browser dan tampil di log aksi; centang **Izinkan agen membaca hasil agregat** sebelum percakapan dimulai bila angka itu boleh dikirim ke penyedia dan disebut dalam jawaban. **Urungkan giliran terakhir** (atau Ctrl/Cmd+Z) membatalkan semua perubahan satu giliran sekaligus. Tanpa kunci, panel menyatakan asisten belum dikonfigurasi dan fitur lain tetap berjalan.

```bash
ANTHROPIC_API_KEY=isi-kunci-anda npm run dev
```

```bash
DEEPSEEK_API_KEY=isi-kunci-anda npm run dev
```

```bash
OPENROUTER_API_KEY=isi-kunci-anda npm run dev
```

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

```bash
npm run perf
```

Hasil *build* ada di `dist/`. `npm run perf` mengukur fitur Fase 2 dan Sub-fase 3A atas 1 juta baris sintetis (hasilnya dicatat di [docs/DECISIONS.md](docs/DECISIONS.md) butir 55 dan 67). Panduan *deploy* dengan akses terbatas (undangan berbasis email) dan pengaktifan asisten (*secret* kunci API di Cloudflare Pages) ada di [docs/DEPLOY.md](docs/DEPLOY.md); *deploy* ke Vercel, beserta ketentuan paket Hobby yang perlu dipertimbangkan, ada di [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md).

## Fitur

### Fase 1: versi pertama yang dapat dipakai (selesai)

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
- Semantik BLANK mengikuti DAX (mis. `BLANK + 5 = 5`, agregasi atas nol baris menghasilkan BLANK). Total dan subtotal selalu dihitung ulang oleh mesin, sehingga *measure* non-aditif tetap akurat.

**Visual dan interaktivitas**
- Kartu, KPI (dengan target dan tren), batang dan kolom (berkelompok, bertumpuk, 100%), garis, area, pai/donat, sebar (dengan ukuran), tabel (urut lewat *header*, total), matriks/pivot (baris bertingkat dengan subtotal, kolom, total).
- Panel field dengan *drag-and-drop* ke sumur (sumbu, legenda, nilai, *tooltip*, dll.), termasuk alternatif keyboard lewat menu "+". Kolom numerik otomatis menjadi *measure* implisit (dapat diganti Jumlah/Rata-rata/Min/Maks/Hitung/Hitung unik); kolom tanggal otomatis menjadi hierarki Tahun → Kuartal → Bulan.
- Slicer: daftar, *dropdown*, rentang tanggal, slider angka (pilihan tunggal atau ganda).
- *Cross-filtering* antar visual (klik; Ctrl/Cmd+klik untuk pilihan ganda), *drill-down* dan *drill-up* hierarki, "tampilkan level berikutnya", *tooltip* berformat lokal.
- Tampilan tabel alternatif untuk setiap grafik (aksesibilitas dan verifikasi angka).

**Laporan**
- Kanvas grid dengan *drag & resize*, banyak halaman (tambah, ganti nama, duplikat, hapus), panel samping dapat disembunyikan.
- Tema terang/gelap (mengikuti sistem secara default) dan empat palet kategoris yang diuji pemisahan warna untuk buta warna.
- Simpan/muat laporan `.nusabi.json` (model, *measure*, tata letak, pilihan *slicer*), opsional dengan data tertanam (Arrow IPC + gzip). Laporan tanpa data meminta file sumber dan mencocokkan nama file otomatis; opsi impor dan penggantian tipe diterapkan ulang.
- Ekspor halaman ke PNG dan PDF.
- Antarmuka bahasa Indonesia dan Inggris.

**Mutu**
- Test unit/integrasi (kompilator *measure*, planner, relasi, filter, impor, format, serialisasi) yang menjalankan SQL hasil kompilasi langsung di DuckDB-WASM dan membandingkan angka dengan hitungan manual; test e2e Playwright di bawah CSP produksi (setiap pelanggaran CSP menggagalkan test).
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

### Sub-fase 2C-1: format kondisional dan navigasi laporan (selesai)

**Format kondisional** (tabel per kolom/nilai, matriks per nilai, kartu, dan KPI)
- Warna latar atau warna teks berdasarkan aturan: lebih besar/kecil dari (dengan atau tanpa batas), antara (batas inklusif/eksklusif per sisi), sama/tidak sama dengan, teks berisi/tidak berisi, kosong (BLANK), dan tidak kosong. Ambang berupa angka atau persen dari rentang min–maks; aturan dievaluasi berurutan.
- Skala gradasi dua atau tiga warna dengan min/tengah/maks otomatis atau manual, data bar (nilai negatif tumbuh ke kiri dari sumbu nol, opsi batang saja), dan set ikon (panah, bentuk, tanda) atau ikon per aturan.
- Dasar nilai dapat berupa field itu sendiri atau *measure* lain (dihitung terpisah sehingga baris visual tidak berubah).
- Matriks: penerapan pada sel nilai, subtotal (baris induk dan kolom Total), dan baris Total dapat diatur masing-masing; rentang otomatis dihitung per kelompok sel.
- Palet bernama dengan varian terang/gelap yang diuji kontrasnya; setiap aturan warna disertai penanda bentuk dan teks pendamping (*tooltip*, pembaca layar, dan teks terlihat di kartu/KPI), sehingga makna tidak hanya lewat warna.
- Panel pengaturan di **Format** dengan pratinjau langsung (kanvas ikut berubah), format yang rusak ditandai beserta alasannya, dan semua aturan tersimpan di laporan.

**Bookmark**
- Menyimpan halaman aktif, pilihan *slicer*, *cross-filter*, dan keadaan *drill*. Daftar *bookmark* dapat diterapkan, diganti nama, diurutkan ulang, diperbarui dengan keadaan saat ini, dan dihapus.
- Bookmark yang merujuk halaman, *slicer*, visual, atau kolom yang sudah tidak ada ditandai di daftar; saat diterapkan, bagian yang hilang dilewati dan dilaporkan tanpa merusak laporan.

**Tombol navigasi**
- Elemen kanvas **Tombol** dengan teks dan/atau ikon, empat gaya (utama, sekunder, garis tepi, tanpa latar), dan aksi pindah ke halaman, terapkan *bookmark*, kembali, atau hapus semua filter halaman. Dapat dioperasikan dengan keyboard, punya *tooltip*, mengikuti tema terang/gelap, dan menandai tujuan yang sudah dihapus.
- Riwayat halaman untuk aksi kembali, juga lewat tombol panah di bilah halaman.

**Penyimpanan**: format laporan versi 4; laporan versi 1–3 tetap dapat dibuka dengan tampilan dan angka yang sama.

**Mutu**: test e2e yang mengklik grafik kini menunggu sinyal selesai *render* (`data-chart-ready`), sehingga stabil saat mesin sibuk.

### Sub-fase 2C-2: visual lanjutan (selesai)

**Visual baru** (semuanya punya sumur field di panel, *cross-filter*, *tooltip* berformat lokal, tampilan tabel alternatif, tema terang/gelap, palet aman buta warna, dan ekspor PNG/PDF)
- **Waterfall**: kenaikan dan penurunan dari total berjalan, batang total dari mesin, subtotal per grup (opsional), garis penghubung, label bertanda +/− dan pola garis untuk penurunan. Selisih karena *measure* tidak aditif dilaporkan; kategori di luar batas digabung menjadi "Lainnya".
- **Funnel**: batang terpusat yang lebarnya tepat sebanding dengan nilai, persentase terhadap tahap pertama atau tahap sebelumnya.
- **Gauge**: nilai, minimum, maksimum, dan target dari *measure* atau angka tetap (otomatis seperti Power BI), capaian target, catatan bila nilai di luar rentang.
- **Treemap**: hierarki dengan *drill* dan tampilan bertingkat ("level berikutnya"); nilai nol, negatif, dan kosong dilaporkan.
- **Heatmap**: matriks baris × kolom dengan skala gradasi (berurutan atau divergen), *drill* pada baris, sel tanpa nilai berpola garis, legenda skala.
- **Peta choropleth**: GeoJSON diimpor pengguna, properti fitur dipilih otomatis atau manual dengan jumlah kecocokan, pencocokan nama/kode tidak peka huruf besar/kecil, laporan lokasi data yang tidak cocok, wilayah tanpa data, dan lokasi ganda. GeoJSON dapat disimpan di laporan (batas 5 MB, dengan peringatan) atau diimpor ulang saat laporan dibuka.
- Drill tersedia pada waterfall, funnel, treemap, dan heatmap.

**Perbaikan**: label kartu dan KPI yang panjang (mis. "Penjualan YTD Tahun Lalu") dibungkus dua baris dan memiliki *tooltip* teks penuh; nilai teks pada kartu tidak lagi terpotong.

**Penyimpanan**: format laporan versi 5; laporan versi 1–4 tetap dapat dibuka dengan tampilan dan angka yang sama.

### Sub-fase 2D-1: pengalaman mengedit dan memfilter (selesai)

**Undo/redo**
- Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z (atau Ctrl+Y), dan tombol di *header* dengan nama perubahan di *tooltip*. Mencakup tata letak, konfigurasi dan format visual, halaman, kartu filter, *bookmark*, grup sinkronisasi, relasi, *measure*, langkah transformasi (tabel dibangun ulang dari data mentah), nama tabel, penanda tabel tanggal, dan penyembunyian field.
- Riwayat 100 langkah; perubahan beruntun (mengetik judul, menggeser dengan panah) digabung. Riwayat dikosongkan saat laporan baru/dibuka dan saat tabel ditambah atau dihapus; data (impor, ganti file sumber), pilihan *slicer*, *cross-filter*, dan *drill* tidak ikut di-*undo*.

**Panel Filter** (tingkat visual, halaman, dan seluruh laporan)
- Filter dasar (sertakan/kecualikan nilai), lanjutan (sampai empat kondisi dengan DAN/ATAU, termasuk kosong/tidak kosong), rentang angka/tanggal dengan batas inklusif atau eksklusif, tanggal relatif (N hari/minggu/bulan/kuartal/tahun terakhir, periode berjalan, N periode kalender sebelumnya, opsional dengan tanggal acuan tetap), dan Top N menurut *measure* di tingkat visual (nilai seri ikut, seperti TOPN).
- Setiap kartu dapat dikunci dan disembunyikan untuk mode baca. Semua tingkat diiriskan dengan *slicer*, *cross-filter*, dan *drill*; ALLSELECTED memulihkannya seperti *slicer*. Bookmark kini menyimpan kartu filter; *bookmark* lama tetap diterapkan tanpa mengubah filter.

**Slicer yang disinkronkan**: grup sinkronisasi per *slicer* dan daftar halaman untuk menambahkan salinan *slicer* yang disinkronkan; pilihan sama di semua halaman, juga saat *bookmark* diterapkan.

**Field tersembunyi**: tabel, kolom, dan *measure* dapat disembunyikan dari panel field laporan (tetap dapat dipakai di model, *measure*, filter, dan visual yang sudah memakainya), dengan opsi "Tampilkan item tersembunyi".

**Mode edit dan mode baca**: pengalih di *header*. Di mode edit klik tombol navigasi memilihnya (Ctrl/Cmd+klik menjalankan aksi); di mode baca tombol langsung bekerja, tata letak dan panel penyusunan dikunci.

**Kategori "Lainnya"** pada pai/donat dan treemap: N kategori terbesar atau ambang persen; nilai "Lainnya" dihitung mesin atas kategori yang digabung sehingga total tetap benar, juga untuk *measure* tidak aditif.

**Penyimpanan**: format laporan versi 6; laporan versi 1–5 tetap dapat dibuka dengan tampilan dan angka yang sama.

### Sub-fase 2D-2: kedalaman mesin dan mutu (selesai)

**Bahasa *measure*** (semantik DAX; perbedaan yang disengaja dicatat di [docs/MEASURES.md](docs/MEASURES.md))
- Variabel `VAR … RETURN` di posisi ekspresi mana pun, dievaluasi sekali di konteks definisinya (tidak dievaluasi ulang di dalam CALCULATE), termasuk variabel tabel dan konstanta untuk jumlah interval fungsi tanggal.
- USERELATIONSHIP untuk relasi nonaktif (tanggal ganda), juga sebagai argumen filter TOTALYTD/QTD/MTD; jalur filter yang menjadi ganda ditolak dengan galat yang jelas.
- STARTOFMONTH/QUARTER/YEAR, ENDOFMONTH/QUARTER/YEAR (sebagai nilai maupun filter, termasuk tahun fiskal), serta NEXTDAY/NEXTMONTH/NEXTQUARTER/NEXTYEAR.
- CALCULATETABLE sebagai tabel COUNTROWS dan iterator, sebagai variabel, dan sebagai filter CALCULATE berupa VALUES/DISTINCT atau fungsi tabel tanggal.
- *Context transition* pada iterasi atas satu kolom: `SUMX`/`AVERAGEX`/`MINX`/`MAXX`/`COUNTX` dan `COUNTROWS(FILTER(…))` atas `VALUES`, `DISTINCT`, atau `ALL(Tabel[Kolom])` menerima *measure*, dengan domain iterasi persis seperti DAX (termasuk baris BLANK untuk kunci yatim).

**Model dan visual**
- Urutkan kolom menurut kolom lain (*sort by column*, mis. nama bulan menurut nomor bulan) dengan pemeriksaan satu nilai pengurut per nilai, berlaku di grafik, legenda, tabel, matriks, heatmap, *slicer*, dan panel Filter; dapat di-*undo*.
- Format kondisional pada grafik batang, kolom, garis, area, dan sebar: warna isi dari aturan atau gradasi (boleh dari *measure* lain), dengan pola/simbol berbentuk penanda aturan, keterangan di bawah grafik, dan baris *tooltip*.

**Mutu dan performa**
- Visual grafik dimuat malas: bundel utama turun dari 1,88 MB (568 kB gzip) menjadi 1,16 MB (324 kB gzip).
- Uji performa fitur Fase 2 atas 1 juta baris (`npm run perf`, versi ringan ikut di suite); YTD harian dipercepat ±26 kali dengan agregasi awal sebelum *join* himpunan tanggal.
- GitHub Actions v7 (Node 24), peninjauan `npm audit` dengan pembaruan patch/minor yang aman, dan pembersihan berkas sisa di root.

**Penyimpanan**: format laporan versi 7; laporan versi 1–6 tetap dapat dibuka dengan tampilan dan angka yang sama.

### Sub-fase 2E: perbaikan temuan uji lapangan (selesai)

**Impor di *build* produksi**
- Excel, JSON, dan Parquet kini terimpor di bawah CSP produksi (tanpa `'unsafe-eval'`). Build gagal bila kode yang membutuhkan `eval`/`new Function` masuk ke hasil *build*, dan semua e2e gagal bila terjadi pelanggaran CSP.
- Berkas yang tidak didukung (termasuk `.xls` lama) lewat pemilih berkas ditolak dengan notifikasi, sama dengan seret-lepas.

**Angka dan tanggal tanpa salah tafsir diam-diam**
- Angka seperti `12.500` yang dapat berarti 12.500 atau 12,5 ditandai di dialog impor dengan pilihan eksplisit. Bawaan: pemisah ribuan untuk berkas berpemisah titik koma tanpa angka desimal bertitik lain; tafsir yang dipakai diumumkan sesudah impor.
- **Ubah tipe** teks ke angka memiliki format angka (otomatis, titik desimal, Indonesia `1.234,5`, internasional `1,234.5`) yang membaca mata uang, persen, dan, bila dipilih, kurung sebagai negatif. Nilai bertafsir ganda seperti `2.300` disebut di laporan konversi; bilangan bulat tidak lagi membulatkan pecahan diam-diam.
- **Ubah tipe** ke tanggal mengenal nama bulan Indonesia/Inggris dan serial tanggal Excel; Otomatis memilih format yang membaca semua nilai. Tanggal ISO tanpa jam diimpor sebagai Tanggal, dan waktu dari Excel tidak lagi meleset satu milidetik.
- ID di atas 2^53 (NIK, nomor rekening) tampil, difilter, dan dicocokkan dengan digit yang tepat; bilangan bulat di luar rentang BIGINT (nomor resi 20 digit) diimpor sebagai teks dengan peringatan.
- Encoding CSV ditebak otomatis (termasuk Windows-1252 dari Excel Windows); baris judul di atas *header* dan baris total yang terverifikasi pada ekspor laporan dapat dilewati saat impor.

**Ketahanan dan kejelasan**
- *Error boundary* di akar aplikasi, setiap tampilan, dialog, dan visual: galat *render* menampilkan pilihan coba lagi, urungkan, atau simpan laporan, tanpa layar putih. Menggeser visual dengan panah beruntun tidak lagi membuat aplikasi macet.
- Galat mesin dan berkas rusak tampil sebagai kalimat berbahasa antarmuka tanpa potongan SQL; ekspresi *measure* yang gagal saat dihitung ditolak di editor.
- Deteksi relasi otomatis memeriksa kecocokan nilai dan menyebut baris tanpa pasangan; mengganti nama kolom kunci lewat transformasi ikut memperbarui relasi, *measure*, dan visual; perubahan tipe kolom pada berkas sumber yang dihubungkan ulang diberitahukan.
- Grid data menjangkau baris terakhir pada jutaan baris dan selalu menampilkan nilai terbaru; impor yang berjalan dapat dibatalkan; menyimpan jutaan baris dengan data tertanam tidak lagi membekukan antarmuka (pengodean di Web Worker).
- PDF halaman dikompresi (sekitar ukuran PNG) dan memuat lapisan teks yang dapat dicari; angka tabel tidak terpotong elipsis.

**Penyimpanan**: format laporan versi 8; laporan versi 1 sampai 7 tetap terbuka dengan tampilan dan angka yang sama. Perilaku impor baru hanya berlaku untuk impor baru (`importRules`), sehingga laporan lama yang membuka berkas sumbernya dengan opsi tersimpan memberi angka yang sama.

### Sub-fase 3A: deteksi anomali dan *insight* otomatis (selesai)

**Metode yang dapat diverifikasi** (rinci di [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) bagian Sub-fase 3A dan [docs/DECISIONS.md](docs/DECISIONS.md) butir 64 sampai 66)
- Nilai harapan = median bergerak terpusat (bawaan 5 titik) ditambah median residual; skor-z termodifikasi (Iglewicz dan Hoaglin) dengan skala MAD ÷ 0,6745, atau MeanAD × 1,2533 bila MAD = 0. Titik ditandai bila |skor-z| melebihi ambang (bawaan 3,5); anomali setara dengan nilai di luar rentang harapan.
- Perubahan besar: skor-z termodifikasi selisih antarperiode terhadap seluruh selisih deret. Pencilan dimensi: skor-z termodifikasi nilai setiap anggota dimensi terhadap median semua nilai.
- Semua nilai *measure* berasal dari *planner* dengan filter visual yang sama (*slicer*, *cross-filter*, panel Filter, Top N), dan statistiknya dihitung di DuckDB atas hasil itu, sehingga *measure* non-aditif dan *time intelligence* tetap benar. Deret dan dimensi yang terlalu pendek, kunci periode BLANK, periode tanpa nilai, dan batas baris dilaporkan di catatan, tidak dibuang diam-diam.

**Visual "Insight otomatis"** (sumur Nilai, Waktu, dan sampai enam Dimensi)
- Kartu periode terakhir (dibanding periode sebelumnya dan periode yang sama tahun lalu), penyumbang perubahan per dimensi (selisih setiap nilai, porsi terhadap selisih total, peringatan bila *measure* tidak aditif), anomali, perubahan besar, dan pencilan dimensi. Setiap kartu menyebut angka, metode, ambang, skala, dan jumlah titik.
- Tombol **Jelaskan** pada kartu anomali dan perubahan besar menghitung penyumbang perubahan untuk periode itu; **Kembali ke periode terakhir** memulihkannya.
- Satuan periode hari, bulan, kuartal, atau tahun (otomatis dari bagian tanggal terdalam di sumur Waktu); kolom bukan tanggal membentuk deret menurut nilai kolom. Ambang dan lebar jendela dapat diatur dan dapat di-*undo*.

**Deteksi anomali pada grafik garis dan area** (panel **Format** → **Analitik**)
- Pita rentang harapan, penanda segitiga ke atas atau ke bawah untuk anomali (bentuk dan warna), baris *tooltip* (nilai harapan, rentang, skor-z), keterangan dan catatan metode di bawah grafik, serta kolom tambahan di tampilan tabel.
- Menilai *measure* pertama menurut urutan sumbu sampai 5.000 titik; tidak tersedia bila sumur Legenda terisi atau area 100%, dan alasannya ditampilkan.

**Sumbu tanggal harian**: setiap kolom tanggal di sumur visual punya pemilih bagian tanggal (Tahun, Kuartal, Bulan, Hari, atau **Tanggal lengkap**). Kolom tanggal yang diseret ke sumbu tetap menjadi hierarki Tahun → Kuartal → Bulan; pilih **Tanggal lengkap** dan hapus butir lainnya untuk grafik garis harian dengan deteksi anomali.

**Mesin**: kolom urutan `__nusabi_ord` pada query *planner* (`PlanRequest.ordinal`) agar statistik deret mengikuti urutan sumbu, termasuk *sort by column*.

**Penyimpanan**: format laporan versi 9; laporan versi 1 sampai 8 tetap terbuka dengan SQL dan angka yang sama.

### Sub-fase 3B: template laporan (selesai)

Menu **File** → **Laporan dari template…** (atau tombol **Laporan dari template** di layar awal) membuka galeri tiga template: **Penjualan**, **Keuangan**, dan **Persediaan**. Setiap template adalah model bintang (tabel fakta, tabel dimensi, tabel tanggal) beserta relasi, *measure*, dan halaman laporan. Nama tabel, kolom, *measure*, dan halaman mengikuti bahasa antarmuka saat template diterapkan. Rincian aturan ada di [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) asumsi 180 sampai 193 dan [docs/DECISIONS.md](docs/DECISIONS.md) butir 69 sampai 71.

**Mencoba**
- **Coba dengan data contoh** membuka laporan baru berisi data riil: Online Retail II (UCI) untuk Penjualan, realisasi APBD 34 provinsi 2012 sampai 2020 (World Bank INDO-DAPOER) untuk Keuangan, dan neraca stok minyak mingguan AS 2023 sampai 2024 (EIA) untuk Persediaan. Dialog pencocokan langsung terbuka dengan pasangan kolom yang disarankan; tekan **Terapkan template**.
- **Pakai data saya** memakai tabel yang sudah diimpor. Pilih tabel sumber untuk setiap tabel template, periksa pasangan kolom dan statusnya (cocok, diubah tipenya, dibentuk dari kolom lain, tidak tersedia), lalu terapkan.

**Pencocokan kolom**
- Tabel dan kolom disarankan menurut sinonim nama (bahasa Indonesia dan Inggris) dan kecocokan tipe; setiap saran dapat diganti.
- Tabel dimensi bersumber dari tabel pengguna atau dibentuk dari nilai unik kolom kunci di tabel fakta. Kolom yang tidak ada dapat dibentuk dari kolom lain: nilai penjualan = jumlah × harga satuan, tanggal dari tahun dan bulan, nilai jurnal = debit − kredit, mutasi bersih = masuk − keluar, atau masuk dan keluar dari jumlah bertanda.
- Kolom tanggal dan angka bertipe teks dikonversi dengan format yang dapat dipilih per kolom; kolom kategori (jenis akun Pendapatan/Beban) dipetakan per nilai.

**Validasi sebelum penerapan** (di DuckDB, tanpa mengubah data)
- Galat yang menghalangi penerapan: tabel fakta wajib tanpa sumber, kolom wajib yang tidak ada dan tidak dapat dibentuk, tipe yang tidak kompatibel, satu kolom untuk dua kolom template, satu tabel untuk dua tabel template, kunci dimensi yang tidak unik, dan kolom kategori tanpa nilai terpetakan.
- Peringatan dengan contoh nilai: nilai yang gagal dikonversi, jam yang dibuang, baris fakta tanpa pasangan di dimensi, kunci kosong, atribut ganda per kunci pada dimensi yang dibentuk dari fakta, dan nilai tanpa kategori. Kolom pengguna yang tidak dipakai template disebut per tabel.
- Pratinjau menyebut jumlah halaman, visual, *measure*, dan relasi yang akan dibuat, serta bagian template yang dilewati karena datanya tidak ada (mis. visual per toko tanpa tabel toko, halaman anggaran tanpa tabel anggaran).

**Penerapan**
- Tabel pengguna mendapat langkah transformasi berlabel (ganti nama kolom, ubah tipe, kolom kategori, kolom turunan) yang dapat diperiksa dan diubah di editor transformasi. Tabel dimensi dari fakta, tabel tanggal, relasi, *measure*, dan halaman dibuat baru; relasi diperiksa dengan aturan dialog relasi dan *measure* dikompilasi terhadap model akhir.
- Halaman template menggantikan laporan kosong atau ditambahkan sesudah halaman yang ada. Bila visual dilewati, visual lain di barisnya dilebarkan menutup celah.
- Bila penerapan gagal di tengah jalan, tabel baru dibuang dan tabel pengguna dikembalikan ke data semula. Ringkasan hasil menyebut halaman, tabel, relasi, dan *measure* yang dibuat beserta bagian yang dilewati.

**Pengujian**: setiap template diterapkan di test pada data sintetis dan data riil dengan jalur impor aplikasi. Angka *measure* sama dengan SQL langsung pada data mentah; total pendapatan dan belanja per provinsi per tahun sama dengan total yang dilaporkan World Bank (608 nilai); stok akhir setiap produk setiap minggu sama dengan stok mingguan yang dilaporkan EIA (520 nilai); dan setiap visual halaman hasil dapat dihitung tanpa galat.

**Penyimpanan**: format laporan tetap versi 9, karena hasil template hanya memakai bagian laporan yang sudah ada.

### Sub-fase 3C: asisten bahasa alami (selesai, digantikan Sub-fase 3E)

Bagian ini mencatat keadaan saat Sub-fase 3C selesai. Dialog tanya-jawabnya digantikan panel agen Sub-fase 3E; penyedia, kunci API, fungsi server, ringkasan model, contoh nilai, dan pemeriksaan nilai teks tetap dipakai.

Tombol **Tanya asisten** di *header* membuka dialog untuk bertanya dengan bahasa sehari-hari, dalam bahasa Indonesia atau Inggris mengikuti bahasa antarmuka. Penyedia model bahasa yang dipilih, yaitu Anthropic API (model di `src/assistant/server/anthropic.ts`), DeepSeek API (model `deepseek-flash`), atau model gratis di OpenRouter (router `openrouter/free`), mengusulkan *measure* dalam bahasa *measure* NusaBI dan satu visual, lalu NusaBI memeriksa usulan itu dan menghitung nilainya di browser sebelum pengguna menambahkannya ke laporan. Rincian aturan ada di [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) asumsi 194 sampai 217 dan [docs/DECISIONS.md](docs/DECISIONS.md) butir 72 sampai 78.

**Yang dikirim**
- Pertanyaan dan ringkasan model: nama tabel dan kolom beserta tipenya, jumlah baris, relasi, dan *measure*. Ringkasan dapat dibuka di dialog sebelum bertanya. Baris data tidak dikirim.
- Contoh nilai kolom teks hanya bila pengguna mencentangnya (paling banyak 20 nilai per kolom, hanya kolom dengan paling banyak 50 nilai unik). Pada putaran perbaikan, NusaBI dapat menyebut ejaan satu nilai yang sama (tanpa membedakan huruf besar-kecil) dengan nilai tulisan asisten beserta kolomnya; hal ini disebut di dialog.
- Permintaan menuju `/api/asisten` di origin yang sama, yaitu Cloudflare Pages Function atau Vercel Function yang memegang kunci API sebagai *secret*. CSP tidak berubah dan kunci tidak pernah ada di browser.
- Tujuan pengiriman mengikuti penyedia yang dipilih di dialog dan disebut di teks privasinya. Saat DeepSeek dipilih, dialog juga menyebut bahwa menurut kebijakan privasi DeepSeek data diproses dan disimpan di Republik Rakyat Tiongkok dan dapat dipakai untuk melatih model. Saat varian gratis OpenRouter dipilih, dialog menyebut bahwa model dipilih OpenRouter, kebijakan data mengikuti penyedia model, dan batas pemakaiannya. Permintaan tidak pernah dialihkan sendiri ke penyedia lain.

**Pemeriksaan sebelum dipakai**
- Setiap ekspresi dikompilasi dengan kompilator *measure* yang sama dengan editor. Nama yang bentrok, rujukan kolom atau *measure* yang tidak ada, sumur visual wajib yang kosong, dan bagian tanggal pada kolom bukan tanggal dilaporkan sebagai masalah.
- Nilai teks pada filter (mis. `Produk[kategori] = "kopi"`) dicari di data. Bila tidak ada, NusaBI mencari ejaan yang sama tanpa membedakan huruf besar-kecil di kolom itu dan di kolom teks lain, lalu menyebut kolom dan ejaan yang ditemukan.
- Masalah dikirim kembali ke asisten satu kali untuk diperbaiki. Usulan yang tetap bermasalah ditampilkan beserta masalahnya dan tidak dapat ditambahkan.
- Nilai *measure* baru dan *measure* jawaban dihitung DuckDB di browser, sebagai total tanpa filter laporan.

**Penerapan**: **Tambahkan ke laporan** memasang *measure* baru dan visual usulan (kartu, batang, kolom, garis, area, pai, tabel, atau matriks) di halaman aktif sebagai satu langkah *undo*.

**Pemakaian**: dialog menampilkan token masukan (termasuk yang dibaca dari *cache*), token keluaran, jumlah permintaan, dan nama model untuk setiap pertanyaan. Satu pertanyaan memakai satu permintaan, atau dua bila usulan pertama perlu diperbaiki.

**Mengaktifkan**: lokal dengan `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`, dan/atau `OPENROUTER_API_KEY` saat `npm run dev` (bagian [Menjalankan](#menjalankan)); produksi dengan *secret* bernama sama di Cloudflare Pages ([docs/DEPLOY.md](docs/DEPLOY.md) bagian 5) atau di Vercel ([docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md) bagian 2). Variabel opsional `ASSISTANT_PROVIDER` menentukan penyedia utama, `DEEPSEEK_MODEL` mengganti model DeepSeek, dan `OPENROUTER_MODEL` menyematkan satu model gratis OpenRouter. Hosting statis tanpa Functions tetap menjalankan semua fitur lain, dan dialog menyatakan asisten tidak tersedia.

**Pengujian**
- Handler server diuji dengan klien tiruan: parameter permintaan (model, *structured outputs*, *prompt caching*, *fallback*), validasi permintaan, penolakan model, jawaban terpotong, keluaran yang tidak sesuai skema, dan pemetaan galat API.
- Penyedia DeepSeek diuji dengan `fetch` tiruan: isi permintaan (mode JSON, *thinking*, urutan pesan untuk *context caching*), pembacaan jawaban dan pemakaian token, properti yang dilengkapi, pemetaan kode galat HTTP dan `finish_reason`, serta pemilihan penyedia. Panggilan dengan kunci DeepSeek sungguhan belum dijalankan.
- Penyedia OpenRouter diuji dengan `fetch` tiruan: skema usulan dan `require_parameters`, penolakan model berbayar, model pilihan router dan token *cache*, galat di badan jawaban berstatus 200, serta pemetaan kode galat. Panggilan dengan kunci OpenRouter sungguhan belum dijalankan.
- Ke-13 pertanyaan set evaluasi NusaMart dijalankan melalui alur asisten dengan usulan tiruan berisi ekspresi acuan, dan setiap nilai sama dengan jawaban yang dihitung langsung dari CSV. Putaran perbaikan diuji dengan usulan yang memfilter "kopi" di kolom yang salah.
- E2E Playwright di bawah CSP produksi dengan `/api/asisten` tiruan: isi permintaan (tanpa baris data), perbaikan, galat server, status *hosting*, penerapan, *undo*, serta pilihan penyedia, catatan privasi DeepSeek, dan catatan batas harian varian gratis.
- Function disusun dan dijalankan di workerd dengan Wrangler (tanpa `nodejs_compat`); permintaan ke DeepSeek API dan OpenRouter dengan kunci palsu ditolak dan dipetakan menjadi galat kunci.
- Vercel Function dibangun dengan `vercel build` lokal lalu dijalankan di Node dengan kunci OpenRouter palsu, dengan hasil yang sama. `src/hosting.test.ts` memastikan *header* `vercel.json` sama dengan `public/_headers` dan impor di rantai fungsi Vercel memakai ekstensi `.js`.
- Mutu jawaban model sungguhan belum dievaluasi otomatis, karena evaluasi itu membutuhkan kunci API dan berbiaya.

**Penyimpanan**: format laporan tetap versi 9.

### Sub-fase 3D: peramalan dengan musiman (selesai)

Grafik garis dan area dapat meramal *measure* pertama sesudah titik terakhir (panel **Format** → **Analitik** → **Peramalan**). Ramalan tampil sebagai garis putus-putus dengan pita interval prediksi, dan catatan di bawah grafik menyebut model yang dipakai, cara memilihnya, akurasinya terhadap pembanding sederhana, parameter, dan hasil uji balik. Rincian aturan ada di [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) asumsi 218 sampai 232 dan [docs/DECISIONS.md](docs/DECISIONS.md) butir 79 sampai 82.

**Metode yang dapat diverifikasi**
- Enam keluarga ETS dengan galat aditif (Hyndman dkk., 2008): *simple exponential smoothing*, Holt, Holt teredam, musiman tanpa tren, Holt-Winters, dan Holt-Winters teredam, masing-masing pada skala asli dan skala log (mendekati musiman dan tren multiplikatif), ditambah naive dan naive musiman sebagai pembanding: 14 kandidat.
- Model dipilih dengan validasi silang *rolling origin* di luar sampel (sampai lima lipatan, horizon uji mengikuti horizon ramalan), dengan MASE pada skala asli. Pada mode otomatis, model ETS hanya terpilih bila MASE-nya lebih kecil dari pembanding naive yang ikut dinilai pada lipatan yang sama.
- Interval prediksi 80, 90, 95, atau 99% dengan rumus tertutup (varians ramalan kelas 1 Hyndman dkk.), atau tanpa interval.
- **Uji balik**: "abaikan N titik terakhir" melatih model tanpa N titik itu, lalu membandingkan ramalan dengan nilai aktualnya (MAE, MAPE, dan berapa nilai aktual yang berada di dalam interval).
- Rekursi, keadaan awal, ramalan, dan faktor varians sama dengan statsmodels 0.15.0 sampai 10⁻⁸ pada 15 kasus uji, dan SSE hasil optimasi tidak lebih buruk dari optimasi statsmodels dengan batas yang sama.

**Pengaturan**: periode ke depan, panjang musim (otomatis dari sumbu: harian 7, mingguan 52, per jam 24, bulanan 12, kuartalan 4), model (otomatis atau satu keluarga), skala (otomatis, asli, log), interval, dan uji balik. Semua dapat di-*undo*.

**Sumbu**: tanggal, tanggal-waktu, teks tahun-bulan (`2024-01`), teks tahun-kuartal (`2024 K1`), teks tahun, atau angka, berjarak tetap dan urut naik. Periode yang terlewati, kategori kosong, periode ganda, deret yang terpotong batas kategori, dan nilai BLANK dilaporkan sebagai alasan; NusaBI tidak mengisi celah sendiri. Kunci periode masa depan dibentuk dalam format yang sama dengan data.

**Tampilan tabel**: kolom ramalan dan batas interval untuk periode uji balik dan masa depan, serta tabel perbandingan semua kandidat (status, MASE, MAE, RMSE, MAPE, parameter) dengan penanda model yang dipakai.

**Mesin**: dihitung di Web Worker dari hasil query utama visual, sehingga filter, *slicer*, *cross-filter*, dan *time intelligence* berlaku sama dengan grafik. Deret harian 1.096 titik dengan 14 kandidat selesai dalam 164 ms (Node).

**Dibandingkan dengan dokumentasi Tableau dan Power BI** (diperiksa 18 Desember 2026 dari halaman resmi *How Forecasting Works*, *Describe a Forecast*, dan *Forecast Options* di help.tableau.com, serta *Use the Analytics pane in Power BI Desktop* di learn.microsoft.com):

| Aspek | NusaBI | Tableau | Power BI |
|---|---|---|---|
| Metode | ETS aditif, skala asli dan log, plus naive dan naive musiman | *Exponential smoothing*, termasuk model multiplikatif | Tidak disebut di halaman dokumentasi ("Predicts future values based on historical trends") |
| Pemilihan model | Validasi silang di luar sampel (MASE), pembanding naive ikut dinilai | "The best of up to eight models"; AIC model musiman dan nonmusiman dibandingkan; parameter dioptimasi dengan galat satu langkah di dalam sampel | Tidak disebut |
| Ukuran mutu yang ditampilkan | MASE, MAE, RMSE, MAPE per kandidat dari validasi silang; uji balik dengan cakupan interval | RMSE, MAE, MASE, MAPE, AIC di *Describe Forecast* (sampel perhitungannya tidak disebut) | Tidak disebut |
| Interval | 80, 90, 95, 99%, atau tanpa | 90, 95, 99%, atau nilai sendiri | *Confidence interval* (dapat diatur) |
| Abaikan titik terakhir | Ya, dengan perbandingan terhadap nilai aktual | Ya ("Ignore last", bawaan 1 periode) | Tidak disebut di halaman itu |
| Sumbu waktu | Tanggal (termasuk harian), tanggal-waktu, teks periode, atau angka berjarak tetap | Dimensi tanggal atau bilangan bulat; "Exact dates are invalid for forecasting" | "If you have time data in your data source" |
| Jenis visual | Garis dan area | Tidak dibandingkan | "The forecasting feature is only available for line chart visuals" |

Klaim di kolom Tableau dan Power BI dibatasi pada yang tertulis di halaman tersebut; perilaku yang tidak didokumentasikan tidak dibandingkan. Halaman Power BI juga tidak menyebut algoritmanya, jadi tabel ini tidak menilai mutu ramalan Power BI.

**Laporan contoh**: halaman **Peramalan** berisi penjualan bulanan dengan uji balik 3 bulan terakhir, transaksi per kuartal dengan interval 80%, dan transaksi harian dengan musim mingguan. **Dataset terbuka baru**: CO2 Mauna Loa (NOAA) dan penjualan listrik eceran AS (EIA), dengan hasil peramalan yang dikunci test (lihat [Dataset demo](#dataset-demo)).

**Penyimpanan**: format laporan versi 10; laporan versi 1 sampai 9 tetap terbuka dengan SQL dan angka yang sama.

### Sub-fase 3E: asisten agentik (selesai)

**Tanya asisten** kini membuka panel percakapan di sisi kanan kanvas, dan asisten bekerja sebagai agen: model memanggil alat yang dijalankan NusaBI di browser, membaca hasilnya, lalu melanjutkan sampai permintaan selesai. Dalam satu giliran agen dapat membaca struktur laporan, membuat dan mengubah *measure*, menambah halaman, menambah, mengubah, dan menghapus visual, memasang dan menghapus filter, serta menata letak halaman. Pesan berikutnya melanjutkan percakapan yang sama, sehingga permintaan seperti "urutkan grafik itu dari nilai terbesar" merujuk visual yang sudah dibuat. Rincian aturan ada di [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) asumsi 233 sampai 245 dan [docs/DECISIONS.md](docs/DECISIONS.md) butir 83 sampai 87.

**Alat agen** (15)
- Membaca: `get_report` (halaman, visual beserta id, posisi, dan field, serta kartu filter), `get_model` (ringkasan model terbaru), `check_measure` (kompilasi ekspresi dan tipe hasilnya), `find_values` (apakah nilai teks yang ditanyakan ada di sebuah kolom, dan ejaannya di data bila berbeda), dan `query` (hasil agregat, hanya dengan izin).
- Mengubah: `create_measure`, `update_measure`, `delete_measure`, `add_page`, `add_visual` (17 jenis: kartu, KPI, batang, kolom, garis, area, pai, sebar, tabel, matriks, *slicer*, waterfall, funnel, gauge, treemap, heatmap, dan Insight), `update_visual` (judul, field, legenda, label data, urutan, tumpukan, peramalan, dan pita anomali), `delete_visual`, `add_filter` (sertakan, kecualikan, rentang, dan Top/Bottom N, pada tingkat laporan, halaman, atau visual), `remove_filter`, dan `arrange_page` (visual disusun per baris dengan lebar dibagi rata).

**Pemeriksaan dan kendali**
- Argumen setiap alat diperiksa di browser terhadap skemanya sebelum alat dijalankan. Ekspresi *measure* dikompilasi kompilator yang sama dengan editor, nilai teks dicari di data, dan field visual diperiksa terhadap sumur jenis visualnya. Masalah dikembalikan ke model sebagai hasil alat beserta alasannya, lalu model memperbaikinya pada langkah berikutnya. Tidak ada SQL dari model yang dijalankan.
- Mengubah atau menghapus *measure* yang sudah ada sebelum percakapan, serta menghapus visual atau filter yang sudah ada, menunggu **Izinkan** atau **Tolak**. Penolakan dikirim ke model sebagai hasil alat, dan tindakan itu tidak dijalankan. Mengubah visual yang sudah ada tidak meminta persetujuan karena perubahannya langsung terlihat di kanvas dan dapat diurungkan.
- Semua perubahan satu giliran menjadi satu langkah *undo*. **Hentikan** menghentikan giliran di tengah jalan; perubahan yang sudah dibuat tetap ada dan dapat diurungkan.
- Satu giliran paling banyak 24 langkah model. Panel menampilkan token masukan (termasuk yang dibaca dari *cache*), token keluaran, jumlah permintaan, dan nama model untuk seluruh percakapan.

**Yang dikirim**: pesan pengguna, ringkasan model yang ditetapkan saat percakapan dimulai, struktur laporan bila agen memanggil `get_report`, dan hasil setiap alat. Baris data tidak dikirim. Contoh nilai kolom teks hanya dikirim bila dicentang (aturan Sub-fase 3C). Tanpa izin hasil agregat, alat `query` tidak ditawarkan, dan nilai total *measure* hanya tampil kepada pengguna; model menerima keterangan bahwa nilai itu tidak dikirim. Percakapan hanya ada di memori halaman dan tidak disimpan di laporan, browser, maupun server aplikasi.

**Penyedia**: Anthropic API memakai *strict tool use* (argumen dijamin sesuai skema), *adaptive thinking* dengan catatan kemajuan di antara pemanggilan alat, `effort` `medium`, dan *prompt caching* atas instruksi, daftar alat, ringkasan model, dan percakapan. DeepSeek API dan model gratis OpenRouter memakai *function calling* format Chat Completions dengan skema alat yang sama; argumennya tidak dijamin sesuai skema, sehingga pemeriksaan di browser menjadi satu-satunya penjaga. Isi pesan model dikirim kembali apa adanya pada langkah berikutnya, termasuk blok *thinking* Anthropic dan `reasoning_content` DeepSeek.

**Dibandingkan dengan dokumentasi Tableau Agent dan Copilot Power BI** (diperiksa 18 Desember 2026 dari *Explore Your Data with Tableau Agent* di dokumentasi Tableau Cloud dan *Create and Edit Power BI Reports with Copilot* di learn.microsoft.com):

| Aspek | NusaBI 3E | Tableau Agent | Copilot Power BI (halaman laporan) |
|---|---|---|---|
| Cakupan perubahan | Halaman baru, visual (17 jenis), *measure*, filter tiga tingkat, dan tata letak, di halaman mana pun dalam satu giliran | Satu lembar kerja: membuat viz, *calculated field*, filter dan urutan; membangun *dashboard* tercantum sebagai belum didukung, dan agen tidak mengenal lembar kerja lain | Membuat halaman laporan, menambah visual, mengubah jenis atau field visual, dan menghapus visual |
| Membuat dan memakai *measure* dalam satu permintaan | Ya: *measure* dikompilasi dulu, lalu dipakai visual pada langkah yang sama | Membuat kalkulasi lalu memakainya dalam langkah yang sama tercantum sebagai belum didukung | Tidak disebut di halaman itu |
| Format dan interaktivitas | Legenda, label data, urutan, tumpukan, peramalan, pita anomali, filter, dan *slicer* | Format viz, garis acuan, kontrol filter, parameter, dan *action* tercantum sebagai belum didukung | "Copilot doesn't support styling or formatting changes" |
| Persetujuan sebelum mengubah isi yang sudah ada | Ya, untuk mengubah atau menghapus *measure* dan menghapus visual atau filter yang ada sebelum percakapan | Tidak disebut | Tidak disebut |
| *Undo* | Satu giliran agen menjadi satu langkah *undo* | Halaman menyebut *Retry* dan *Recreate* untuk viz | "Use undo and redo to reverse recent Copilot actions" |
| Data yang dikirim ke model | Skema dan *measure*; contoh nilai dan hasil agregat hanya dengan izin | Metadata field dan sampai 1.000 nilai teks unik saat pengindeksan; Tableau Cloud memakai Einstein Trust Layer | Tidak dibahas di halaman itu |
| Penyedia model | Anthropic API, DeepSeek API, atau model gratis OpenRouter, dengan kunci pengelola aplikasi | Tableau Cloud tidak menyebut modelnya; Tableau Server memakai penyedia LLM milik pelanggan | Tidak dibahas di halaman itu |

Klaim di kolom Tableau dan Copilot dibatasi pada yang tertulis di kedua halaman tersebut. Tabel ini membandingkan cakupan alat dan kendali yang terdokumentasi; ketepatan hasil belum dibandingkan, karena mutu jawaban model sungguhan di NusaBI belum dievaluasi.

**Pengujian**
- `src/assistant/assistant.test.ts` (28 test) menjalankan alat atas laporan contoh di DuckDB: ke-13 pertanyaan set tanya-jawab NusaMart lewat `create_measure` dengan nilai yang sama dengan jawaban dari CSV, izin hasil agregat dan `query`, pemeriksaan nilai teks ("kopi" di `Produk[kategori]` ditemukan sebagai "Kopi" di `Produk[subkategori]`), *measure* yang dirujuk *measure* lain, sumur visual yang salah, tata letak, filter (sertakan, kecualikan, rentang, bagian tanggal, Top N tingkat visual), persetujuan, pemotongan hasil alat, dan skema strict. Loop agen diuji dengan langkah model tiruan: satu halaman utuh dalam lima langkah, galat alat yang diperbaiki model, penolakan, penghentian saat menunggu persetujuan, batas langkah, dan galat server serta jaringan; setiap permintaan harus memuat permintaan sebelumnya tanpa perubahan.
- `src/assistant/server/handler.test.ts` (25 test) menguji parameter Anthropic API (beta, *thinking*, `effort`, alat strict, titik *cache*, isi asisten yang dikirim kembali, penggabungan pesan pengguna berurutan), pembacaan langkah model, isi permintaan dan galat DeepSeek serta OpenRouter, dan validasi permintaan.
- `src/app/history.test.ts` menguji grup riwayat: satu giliran menjadi satu langkah *undo* dan *redo*.
- E2E Playwright (5 test) di bawah CSP produksi dengan `/api/asisten` tiruan: halaman utuh dari enam tindakan dengan nilai Rp 3,2 M dan baris pemakaian, tab halaman baru terpilih, permintaan tanpa nilai agregat bila izin tidak diberikan, *undo* dan *redo* satu giliran, persetujuan yang ditolak lalu diizinkan, hasil `query` dengan izin, percakapan yang dimulai ulang saat laporan baru dibuat, status *hosting*, serta tiga penyedia dan galat saldo dan batas permintaan.
- Panggilan dengan kunci API sungguhan belum dijalankan untuk ketiga penyedia, sehingga mutu keputusan agen dan kecocokan format alat dengan model gratis OpenRouter belum terverifikasi.

**Penyimpanan**: format laporan tetap versi 10; agen hanya menghasilkan *measure*, halaman, visual, dan filter biasa.

### Fase 4: analisis lanjutan, tata kelola, SQL, dan keluaran (selesai)

Isinya dipilih dari yang paling sering diminta lowongan kerja di bidang data: uji statistik, kualitas data, tata kelola, SQL, Python, dan presentasi.

**Analisis**
- **Faktor yang membedakan**: mencari kelompok yang hasilnya paling berbeda dari yang lain, dengan koreksi untuk banyak perbandingan, beserta kombinasi yang menonjol.
- **Uji beda (A/B)**: proporsi atau rata-rata dengan selang kepercayaan. Bila bedanya belum jelas, visual mengatakannya dan menyebut banyaknya data yang diperlukan.
- **Uraian bertahap**: angka diuraikan langkah demi langkah; faktor berikutnya dipilih pembaca atau dari data.
- **Kelompok yang mirip**, **Kohor**, dan **Grafik kecil berjajar**.
- **Penggeser skenario** serta **Kepekaan dan target**: pembaca menggeser asumsi, dan NusaBI menghitung penggeser mana yang paling berpengaruh serta nilai yang diperlukan untuk mencapai target.
- Garis acuan pada grafik batang, kolom, garis, dan area; garis tren pada grafik sebar.
- Fungsi *measure* MEDIAN, PERCENTILE.INC, STDEV, dan VAR beserta versi barisnya.

**Penjelasan otomatis**
- Setiap jenis grafik mendapat satu kesimpulan yang dihitung dari angka yang tampil, tanpa model bahasa.
- **Panduan halaman**: visual ditunjuk satu per satu beserta artinya, dapat dipakai untuk presentasi layar penuh.
- **Angka hidup**: `{Nama measure}` di judul dan teks mengikuti filter, klik, peran, dan penggeser.
- Penanda klik di papan baca menunjukkan apa yang dapat diklik dan bahwa penjelasannya ditulis saat itu juga.
- Penjelasannya mengikuti jenis angkanya: jumlah disebut sebagai bagian dari semuanya, rata-rata dan rasio dibandingkan dengan angka keseluruhan, dan waktu dibandingkan dengan titik sebelumnya. Kalimat terakhirnya menyebut berapa grafik lain yang ikut berubah.
- Saat dibaca, seluruh bidang gambar menerima klik: batang yang pendek, nama di sumbunya, dan bulan mana pun pada sebuah garis. Bulan yang dipilih ditandai di garisnya.
- **Pilihan di grafik lain yang mengubah grafik ini** diatur untuk setiap visual (di Power BI: *Edit interactions*) dan ikut tertulis di proyek Power BI. Grafik yang selalu menampilkan bulan yang sama tidak lagi menjadi kosong karena klik di grafik lain.
- **Tampilkan semuanya dan tandai pilihannya**: grafik batang dan kolom dapat tetap memperlihatkan semua datanya saat grafik lain diklik, dengan bagian pilihannya sebagai batang gelap di dalamnya dan kedua angkanya tertulis.
- Setiap *measure* dapat punya tulisan sendiri bila angkanya tidak ada, misalnya "tidak diumumkan".

**Dibaca di ponsel dan tablet**
- Halamannya menjadi satu kolom, dan setiap visual setinggi isinya. Tidak perlu menyusun tata letak kedua untuk ponsel.
- Setiap nama dan angka tetap terbaca: nama panjang dibagi menjadi beberapa baris, kolom dengan nama panjang digambar mendatar, bulan disingkat, dan angka kartu mengecil sampai muat.
- Kolom teks sebuah tabel berbagi satu kolom, sehingga angkanya terlihat tanpa digulir. Bila masih ada kolom di sebelah kanan, tepinya memudar dan nama barisnya tetap di tempatnya.
- Judul laporannya ikut tergulir, dan hanya tab halamannya yang tetap di atas. Batang atau baris yang diketuk tidak pernah tertutup penjelasannya.
- `e2e/ponsel.spec.ts` membuka setiap halaman laporan contoh di ponsel dan di tablet, dan gagal bila ada nama, angka, atau gambar yang terpotong, atau bila halamannya naik turun selama dimuat.

**Di jaringan yang tidak lancar**
- Berkas yang tidak sampai diminta lagi dengan sendirinya. Bila tetap gagal, halamannya mengatakan sebabnya dan memberi tombol untuk mencoba lagi; tidak ada halaman kosong tanpa penjelasan.
- Begitu halaman pertama sebuah laporan tampil, kode untuk halaman lain dan untuk penjelasannya sudah diambil. Sesudah itu semua tab dan semua klik pada grafiknya bekerja walau sambungannya terputus.
- Laporan terbitan beserta semua halamannya membutuhkan 15 berkas (sebelumnya 53), dan bila versi baru terbit, browser hanya mengambil yang berubah.
- `e2e/jaringan.spec.ts` menolak atau memutus berkas satu per satu dan memeriksa apa yang dilihat pembacanya.

**Tata kelola**
- Sepuluh jenis aturan kualitas dengan contoh baris yang melanggar, dan usulan aturan dari isi data.
- Kamus data (arti, penanggung jawab, status, kerahasiaan), asal-usul angka dari berkas sampai halaman, dan dokumentasi yang dapat diunduh.
- Peran: melihat laporan seperti yang dilihat sebuah peran, dan berkas tersendiri yang tidak memuat baris orang lain.
- Bandingkan dua versi laporan: yang ditambah, dihapus, dan diubah, termasuk rumusnya.

**SQL, Python, dan keluaran**
- SQL langsung ke semua tabel, hanya membaca; hasilnya dibaca otomatis dan dapat dijadikan tabel model. SQL setiap visual dapat dilihat.
- PowerPoint dengan grafik asli yang dapat disunting, Excel dengan satu lembar per visual, dan ringkasan halaman sebagai teks.
- Proyek Power BI (`.pbip`): model, relasi, rumus, peran, dan halaman.
- Proyek dbt untuk pembaruan harian: data mentah, langkah transformasi sebagai SQL, setiap aturan kualitas sebagai pemeriksaan, nilai setiap *measure*, halaman dokumentasi, dan jadwal GitHub Actions yang gagal bila sebuah aturan berat dilanggar.

**Uji**: `src/stats/stats.test.ts` mencocokkan statistik dengan SciPy; `src/test/sampleReport4.test.ts` mencocokkan halaman Analisis dengan angka yang dihitung terpisah memakai pandas; `src/govern/govern.test.ts`, `src/output/*.test.ts`, `src/lab/sql.test.ts`, dan `src/report/compare.test.ts` menguji sisanya; `e2e/fase4.spec.ts` menjalankan semuanya di browser di bawah CSP produksi. Keputusannya ada di [docs/DECISIONS.md](docs/DECISIONS.md) butir 92 sampai 98 dan 108 sampai 111.

**Format laporan versi 16**; laporan versi 1 sampai 15 tetap dapat dibuka.

### Fase 5: NusaBI untuk tim (selesai)

Server kecil di folder [`server/`](server) menambahkan yang biasanya hanya ada di aplikasi berbayar. Cara memasang, pengaturan, dan hasil pengukurannya ada di [docs/SERVER.md](docs/SERVER.md).

**Sumber data**
- Sambungan langsung ke PostgreSQL, MySQL, SQL Server, Oracle, SQLite, DuckDB, Snowflake, BigQuery, dan Databricks, serta folder berisi Excel, CSV, Parquet, atau JSON dan berkas di internet.
- **Impor dari *database*** di penyunting: memilih tabel atau menulis `SELECT`, melihat isinya, lalu memakainya di laporan.

**Orang dan hak baca**
- Akun dengan kata sandi, atau akun perusahaan (Microsoft, Google, Okta, dan lainnya) lewat *OpenID Connect*, dengan hak menurut kelompoknya.
- Setiap peran punya berkas data sendiri di server, sehingga baris orang lain tidak dapat ditemukan dengan cara apa pun.

**Data baru setiap pagi**
- Jadwal per laporan. Data baru baru dipakai bila semua aturan pentingnya terpenuhi; selain itu pembaca tetap melihat data terakhir yang benar.
- **Mengikuti sumbernya**: selama ada yang membaca, datanya dibaca lagi paling cepat setiap menit, dan angka di halaman yang terbuka berganti sendiri tanpa klik.
- Riwayat pembaruan, 20 versi terakhir laporan, dan banyaknya pembaca.
- Pesan ke Teams, Slack, atau email bila ada masalah.

**Komentar**
- Setiap pembaca dapat menulis di samping sebuah grafik. Komentarnya mencatat umur data dan pilihan yang dilihat penulisnya, dan bawaannya hanya terlihat oleh orang yang melihat baris yang sama.

**Email**
- Ringkasan harian menurut hak baca penerimanya, dengan PowerPoint atau Excel bila diminta, dan peringatan bila sebuah angka melewati batas.

**Data besar**
- Hitungan berjalan di server. Dengan 100 juta baris di komputer 2 prosesor, pembaruan memerlukan 11,7 detik, dan halaman yang sudah dihitung terbuka seketika.
- Untuk tabel yang sangat besar, pembaruan dapat membaca hanya hari-hari terakhir. Dengan 20 juta baris di PostgreSQL, lamanya turun dari 55,9 menjadi sekitar 7,5 detik.

**Uji**: `server/tests/` menjalankan semuanya terhadap *database* sungguhan di GitHub Actions, `e2e/server/` dari sudut pandang pembaca, penyusun, dan pengelola, dan contoh Docker dijalankan sampai emailnya diterima. Keputusannya ada di [docs/DECISIONS.md](docs/DECISIONS.md) butir 99 sampai 104.

**Format laporan versi 17** (sumber `database`); laporan versi 1 sampai 16 tetap dapat dibuka.

### Batasan yang diketahui

- Proyek Power BI sudah diperiksa dengan pustaka dan skema Microsoft, tetapi belum dibuka di Power BI Desktop. SQL proyek dbt memakai dialek DuckDB, sehingga sebagian fungsinya perlu disesuaikan untuk gudang data lain.
- Tanpa server, NusaBI hanya membaca berkas. Dengan server, data disalin dari *database* menurut jadwal (paling sering setiap lima menit); grafik yang bertanya langsung ke *database* pada setiap klik belum ada. Batas lainnya ada di [docs/SERVER.md](docs/SERVER.md#yang-belum-ada).
- Diuji di Chromium dan WebKit (*build* Playwright untuk Linux). Safari macOS asli dan Firefox belum diuji.
- Nama kolom otomatis CSV (`column14`, `Nilai_1`) masih berbeda polanya dari Excel (`Kolom 4`, `Nama (2)`) (T16, ditunda).
- Pratinjau impor CSV besar lebih lambat daripada sebelum Sub-fase 2E (sekitar 5 detik untuk 3 juta baris, sebelumnya kurang dari 1 detik), karena pemeriksaan tafsir `12.500` memindai kolom bilangan bulat sampai akhir berkas agar tidak ada nilai di akhir berkas yang bergeser tanpa peringatan.
- Membatalkan impor CSV besar baru berlaku sesudah DuckDB selesai membaca berkas (sekitar 5 detik untuk 3 juta baris); tidak ada tabel yang dibuat.
- Hasil agregasi angka di atas 2^53 ditampilkan sebagai angka pendekatan (15 sampai 17 digit penting), seperti Excel; Excel sendiri hanya menyimpan 15 digit penting untuk sel angka, jadi ID panjang di Excel harus berupa teks.
- Berkas CSV Windows-1252 didekode di thread utama (memori sekitar tiga kali ukuran berkas); membuka laporan dengan data tertanam sangat besar masih mendekode base64 di thread utama.
- Lapisan teks PDF hanya memuat teks yang tampil sebagai teks di kanvas (judul, kartu, tabel, matriks, *slicer*); label di dalam grafik tetap berupa gambar.
- Peramalan memakai ETS dengan galat aditif pada skala asli atau log; model multiplikatif murni, ARIMA, regresi dengan variabel lain (mis. cuaca, hari libur), dan musiman ganda (mis. harian dan tahunan sekaligus) belum ada. Interval mengasumsikan galat normal dan tidak memuat ketidakpastian parameter.
- Peramalan hanya untuk grafik garis dan area tanpa Legenda (satu deret), dengan sumbu berjarak tetap; deret dengan celah harus dilengkapi lebih dulu (mis. lewat tabel tanggal). Pada deret pendek, validasi silang dapat hanya memakai satu lipatan, dan catatan menyebutnya.
- Deteksi anomali dan *insight* tidak memodelkan musiman: bulan yang selalu tinggi (mis. Desember) dapat ditandai bila jauh dari median bergerak di sekitarnya. Penandaan berarti skor-z melewati ambang, bukan uji signifikansi statistik.
- Pada deret harian berekor tebal (curah hujan, kunjungan halaman), ambang 3,5 menandai banyak titik (mis. 415 dari 2.192 hari hujan di Jakarta pada dataset demo). Untuk data seperti ini pakai satuan bulan atau ambang yang lebih tinggi; kartu Insight tetap mengurutkan anomali menurut skor-z terbesar.
- Penerapan template tidak dapat di-*undo* (riwayat dikosongkan seperti saat membuka laporan). Langkah template dapat dinonaktifkan di editor transformasi, dan *measure*, relasi, serta halaman dapat dihapus satu per satu; simpan laporan sebelum menerapkan bila perlu kembali.
- Satu tabel data hanya dapat menjadi sumber satu tabel template, karena tabel diubah di tempat. Angka teks dibaca dengan format lokal otomatis hanya bila semua nilainya terbaca; bila ada nilai seperti "n/a", pilih format angka di dialog pencocokan.
- Template persediaan menghitung stok akhir dari stok awal ditambah kumulatif mutasi; mutasi bertanggal sebelum tanggal stok awal tidak dikoreksi.
- Asisten bahasa alami membutuhkan Cloudflare Pages Functions, Vercel Functions, atau server pengembangan, ditambah kunci Anthropic API, DeepSeek API, atau OpenRouter; tanpa kunci panel hanya menampilkan status. Anthropic dan DeepSeek berbayar (DeepSeek tidak menyediakan kuota gratis menurut halaman harganya); varian OpenRouter gratis tetapi dibatasi 50 permintaan per hari per akun (1.000 bila akun pernah membeli kredit minimal 10 dolar AS), dan setiap langkah agen memakai satu permintaan, sehingga satu halaman utuh dapat memakai lima permintaan atau lebih.
- Model gratis OpenRouter dipilih acak oleh router untuk setiap langkah, sehingga satu giliran dapat dikerjakan beberapa model berbeda dan mutunya dapat berbeda antarlangkah; argumen alat yang keliru tetap ditolak pemeriksaan di browser. Mutunya belum dievaluasi dengan kunci sungguhan.
- DeepSeek dan model OpenRouter tidak menegakkan skema alat, sehingga argumen yang tidak sesuai lebih sering dikembalikan sebagai galat dan menambah langkah dibanding Anthropic API; mutunya belum dievaluasi dengan kunci sungguhan.
- Agen belum mengubah jenis visual di tempat (untuk itu agen menghapus visual dan membuat yang baru, dengan persetujuan bila visualnya sudah ada), belum mengubah format kondisional, *bookmark*, tombol navigasi, *slicer* sinkron, warna, tabel, transformasi, atau relasi, dan belum membuat peta choropleth. Pilihan *slicer* dan *cross-filter* tidak dibaca agen.
- Nilai total dan hasil `query` dihitung atas seluruh data tanpa filter laporan, sedangkan visual mengikuti filter halaman dan *slicer*, sehingga angkanya dapat berbeda.
- Pemeriksaan agen menjamin *measure* dan visual dapat dihitung, tetapi tidak menjamin hasilnya sesuai maksud permintaan. Periksa log aksi dan ekspresi *measure*; satu giliran dapat diurungkan sekaligus.
- Percakapan dimulai ulang saat halaman dimuat ulang atau laporan diganti, dan ringkasan model tidak diperbarui di tengah percakapan (agen membaca perubahan lewat `get_model`). Percakapan yang sangat panjang (lebih dari 3 MiB atau 600 pesan) harus dimulai baru.
- Deteksi anomali belum tersedia untuk grafik batang dan kolom, grafik dengan legenda, dan area 100%. Penyumbang perubahan hanya membandingkan dua periode bernilai berurutan (atau periode pilihan "Jelaskan" dengan periode sebelumnya), dan pilihan "Jelaskan" tidak disimpan di laporan atau *bookmark*.

### Fase 3 (rencana)

- **Asisten bahasa alami**: selesai di Sub-fase 3C, lalu menjadi asisten agentik di Sub-fase 3E (lihat bagian di atas); lanjutannya dicatat di kandidat *backlog* Sub-fase 3E.
- **Deteksi anomali dan *insight* otomatis**: selesai di Sub-fase 3A (lihat bagian di atas); lanjutannya dicatat di kandidat *backlog* Sub-fase 3A.
- **Kolaborasi hanya-lihat lewat tautan**: laporan (opsional dengan data tertanam) dibuka dari tautan dalam mode baca, tetap statis dan di belakang Cloudflare Access; penyimpanan dan masa berlaku tautan dirancang bersama fase autentikasi.
- **Template laporan**: selesai di Sub-fase 3B (lihat bagian di atas); lanjutannya dicatat di kandidat *backlog* Sub-fase 3B.
- **Peramalan**: selesai di Sub-fase 3D (lihat bagian di atas); lanjutannya dicatat di kandidat *backlog* Sub-fase 3D.
- Autentikasi sungguhan tetap dirancang sebagai fase terpisah; saat ini akses dibatasi oleh Cloudflare Access.

#### Kandidat *backlog* dari Fase 2

Fitur berikut sengaja belum dibangun di Fase 2 dan belum dijadwalkan; daftar ini bukan temuan uji lapangan dan tidak termasuk cakupan Sub-fase 2E.

- **Model**: relasi dua arah, *many-to-many*, dan CROSSFILTER; USERELATIONSHIP yang menimbulkan jalur filter ganda (ditolak dengan galat); Excel .xls lama (ditolak dengan pesan yang meminta menyimpan ulang sebagai .xlsx).
- **Bahasa *measure***: *context transition* atas baris tabel fakta (mis. `SUMX(Penjualan, [M])`), FILTER dengan *measure* sebagai filter CALCULATE, iterasi atas fungsi tabel tanggal atau ALLSELECTED, dan iterasi bertingkat; variabel yang bergantung pada konteks di dalam ekspresi baris dan variabel tabel di konteks lain; CALCULATETABLE atas tabel utuh sebagai filter; parameter *Extension*/*Truncation* DATEADD terbaru; kalender fiskal berbasis minggu. Semua bentuk ini menghasilkan galat yang jelas, bukan angka yang berbeda.
- **Transformasi**: *merge* dengan pencocokan kabur (*fuzzy*) dan ekspansi kolom bersarang; pisah kolom menjadi baris; kolom kondisional berbasis formulir (sudah dapat ditulis dengan IF); *undo* di dalam editor transformasi.
- **Format kondisional**: warna dari nilai field dan aturan berbasis persentil; format pada kolom/baris kunci matriks; format pada pai, waterfall, funnel, treemap, heatmap, peta, dan bidang area (kini titik area yang diformat).
- **Navigasi dan filter**: *bookmark* per visual atau sebagian, dan grup *bookmark*; aksi tombol tautan web dan *drill-through*; filter menurut nilai *measure* per baris visual; Top N tingkat halaman/laporan; tanggal relatif "N periode berikutnya" dan minggu yang dimulai hari Minggu; menyeret field ke panel Filter; *slicer* sinkron tanpa tampil; "Lainnya" sebagai sumber *cross-filter*.
- **Visual**: peta dengan TopoJSON, proyeksi ulang, geser/perbesar, peta titik/gelembung, dan *drill* antarlevel wilayah (peta dasar daring sengaja tidak, karena CSP dan tanpa pihak ketiga); sumur *Breakdown* waterfall; pita warna gauge; urutan baris/kolom heatmap menurut nilai.
- ***Undo***: impor atau penggantian data, pilihan *slicer*, dan aset GeoJSON.
- **Dependensi**: temuan *moderate* `minimatch` pada alat lint (`eslint`, `typescript-eslint`) menunggu rilis yang memakai `minimatch` 11 (alasan di [docs/DECISIONS.md](docs/DECISIONS.md) butir 54).

#### Kandidat *backlog* dari Sub-fase 3A

- Komponen musiman (mis. STL) pada nilai harapan, sehingga musim yang berulang tidak ditandai sebagai anomali.
- Deteksi anomali untuk grafik batang dan kolom, dan per seri bila sumur Legenda terisi.
- Penjelasan anomali terhadap nilai harapan (saat ini terhadap periode bernilai sebelumnya).
- Kartu *insight* sebagai sumber *cross-filter*, dan pilihan "Jelaskan" yang ikut tersimpan di *bookmark*.

#### Kandidat *backlog* dari Sub-fase 3B

- Template buatan pengguna: menyimpan model dan halaman laporan sendiri sebagai template yang dapat dipakai ulang dengan dialog pencocokan yang sama.
- Satu tabel pengguna sebagai sumber beberapa tabel template (mis. satu berkas datar berisi transaksi dan atribut produk tanpa membentuk dimensi dari fakta).
- *Undo* penerapan template, yang membutuhkan cuplikan tabel fisik DuckDB.
- Template tambahan (mis. SDM, proyek, layanan pelanggan) dan stok awal per tanggal pada template persediaan.

#### Kandidat *backlog* dari Sub-fase 3C

- Evaluasi otomatis dengan panggilan Anthropic API, DeepSeek API, dan model gratis OpenRouter sungguhan atas set tanya-jawab NusaMart, dijalankan atas persetujuan karena berbiaya (kecuali OpenRouter, yang dibatasi kuota harian), ditambah pertanyaan yang sengaja ambigu atau di luar kemampuan bahasa *measure*. Untuk DeepSeek, uji pertama juga memastikan kombinasi *thinking mode* dan mode JSON diterima API; untuk OpenRouter, bahwa router memilih model yang mendukung `json_schema` dan menerima `max_tokens` 16.000.
- Percakapan lanjutan dan perubahan visual, field, dan filter yang ada: selesai di Sub-fase 3E.
- Batas pemakaian per pengguna di Function (mis. berdasarkan identitas Cloudflare Access) dan penyedia lain di balik kontrak yang sama (lapisan penyedia sudah ada sejak penyedia DeepSeek, lihat [docs/DECISIONS.md](docs/DECISIONS.md) butir 75).

#### Kandidat *backlog* dari Sub-fase 3D

- Peramalan per seri bila sumur Legenda terisi, dan untuk grafik kolom.
- Komponen musiman dari model peramalan untuk nilai harapan deteksi anomali (*backlog* 3A), sehingga bulan yang selalu tinggi tidak ditandai.
- Model ETS multiplikatif penuh dan kriteria informasi (AICc) sebagai pilihan pemilihan model kedua; musiman ganda untuk data per jam dan harian.
- Interval dengan *bootstrap* residual sebagai pembanding rumus tertutup, dan ramalan hierarkis yang jumlahnya konsisten antarlevel.

#### Kandidat *backlog* dari Sub-fase 3E

- Evaluasi agen dengan kunci sungguhan atas tugas yang dapat diperiksa otomatis: ke-13 pertanyaan NusaMart, penyusunan halaman (jenis visual, field, dan filter yang diharapkan), serta permintaan yang sengaja ambigu atau di luar kemampuan alat. Untuk DeepSeek, uji pertama juga memastikan *thinking mode* dengan pemanggilan alat dan `reasoning_content` yang dikirim kembali diterima API; untuk OpenRouter, bahwa router memilih model yang mendukung pemanggilan alat.
- Alat tambahan: mengganti jenis visual dengan pemetaan sumur, format kondisional, *bookmark*, *slicer* sinkron, tabel tanggal, dan langkah transformasi, masing-masing dengan pemeriksaan dan persetujuan yang sama.
- Nilai yang mengikuti filter halaman, *slicer*, dan *cross-filter* aktif pada `query` dan nilai total, dan pemeriksaan visual hasil agen dengan tangkapan kanvas.
- Percakapan yang tersimpan bersama laporan (opsional), dan pemadatan percakapan panjang (*compaction*) agar tidak perlu dimulai baru.
- Batas pemakaian per pengguna di fungsi server (mis. berdasarkan identitas Cloudflare Access).

## Tangkapan layar

Halaman **Analisis** (Fase 4) menunjukkan kelompok yang paling membedakan transaksi di atas 1 juta. Kesimpulan di atas grafik dihitung dari angkanya, dan judul halaman mengikuti setiap klik. Di bawahnya ada uji beda antarmetode bayar, uraian bertahap, dan penggeser skenario.

![Halaman Analisis](docs/screenshots/analisis.jpg)

| Kelola: aturan kualitas dengan baris yang melanggar | Panduan halaman, dapat dipakai untuk presentasi |
|---|---|
| ![Aturan kualitas data](docs/screenshots/kelola.jpg) | ![Panduan halaman](docs/screenshots/panduan.jpg) |

NusaBI untuk tim (Fase 5):

| Daftar laporan, umur datanya, dan hasil pemeriksaannya | Impor langsung dari *database* |
|---|---|
| ![Daftar laporan di server](docs/screenshots/server-daftar.jpg) | ![Impor dari database](docs/screenshots/server-database.jpg) |

| Orang dan laporan yang boleh dibacanya | Riwayat pembaruan dengan alasan bila ada masalah |
|---|---|
| ![Orang dan hak baca](docs/screenshots/server-orang.jpg) | ![Riwayat pembaruan](docs/screenshots/server-pembaruan.jpg) |

| Komentar di samping grafik | Terbitkan, dan ikuti sumbernya selama ada yang membaca |
|---|---|
| ![Komentar pembaca](docs/screenshots/server-komentar.jpg) | ![Terbitkan ke server](docs/screenshots/server-terbitkan.jpg) |

| Matriks dan grafik sebar (mode gelap) | Model dan editor *measure* |
|---|---|
| ![Halaman produk mode gelap](docs/screenshots/produk-gelap.jpg) | ![Tampilan model](docs/screenshots/model.jpg) |

Halaman **Visual Lanjutan**: gauge, funnel, peta choropleth, waterfall dengan subtotal per pulau, treemap, dan heatmap.

![Halaman Visual Lanjutan](docs/screenshots/visual-lanjutan.jpg)

Halaman **Fungsi Lanjutan**: kartu dengan *context transition*, VAR, USERELATIONSHIP, dan CALCULATETABLE; grafik nama bulan yang diurutkan menurut nomor bulan dengan format kondisional (warna dan pola bentuk, keterangan di bawah grafik); tabel ENDOFMONTH dan NEXTMONTH.

![Halaman Fungsi Lanjutan](docs/screenshots/fungsi-lanjutan.jpg)

Halaman **Insight**: visual Insight otomatis dengan kartu periode terakhir, penyumbang perubahan, anomali beserta metodenya, dan pencilan; grafik garis bulanan dan harian dengan pita rentang harapan dan penanda anomali.

![Halaman Insight](docs/screenshots/insight.jpg)

Halaman **Peramalan**: penjualan bulanan dengan uji balik 3 bulan terakhir (garis aktual berlanjut di dalam pita), transaksi per kuartal dengan interval 80%, dan transaksi harian dengan musim mingguan; catatan di bawah grafik menyebut model terpilih, jumlah lipatan validasi silang, MASE terhadap naive musiman, parameter, dan model musiman yang belum ikut dinilai karena deret terlalu pendek. Panel **Format** → **Analitik** memuat pengaturan peramalan.

![Halaman Peramalan](docs/screenshots/peramalan.jpg)

Template **Penjualan** dengan data contoh Online Retail II: kartu, tren bulanan dengan penjualan tahun lalu, produk teratas, dan penjualan per wilayah dan per tahun (visual per toko dilewati karena data toko tidak ada, dan visual di sebelahnya dilebarkan). Dialog pencocokan template **Keuangan**: tabel akun bersumber dari tabel indikator, nilai kolom kategori dipetakan ke Pendapatan dan Beban, dan tabel unit dibentuk dari tabel transaksi.

| Halaman hasil template Penjualan | Dialog pencocokan template Keuangan |
|---|---|
| ![Halaman hasil template Penjualan](docs/screenshots/template-penjualan.jpg) | ![Dialog pencocokan kolom template Keuangan](docs/screenshots/template-pencocokan.jpg) |

Panel asisten agentik atas laporan contoh: permintaan "Buat halaman ringkasan penjualan 2024", log aksi dengan catatan kemajuan agen (halaman baru, tiga *measure* baru beserta nilai yang dihitung di browser, lima visual, dan penataan halaman), jawaban agen, dan tombol **Urungkan giliran terakhir**. Halaman **Penjualan 2024** di kanvas berisi kartu Rp 3,2 M, Rp 2,3 M, dan 3.282 transaksi, grafik kolom per bulan, dan grafik batang per kategori; kategori (Kosong) berasal dari tiga transaksi berkode produk P099 yang sengaja tidak ada di tabel Produk. Panel Visualisasi dan Data disembunyikan selama panel asisten terbuka dan dapat dibuka dari bilah bawah. Langkah model pada gambar ini adalah langkah tiruan (tanpa kunci API); alat, pemeriksaan, nilai, dan perubahan laporan dijalankan NusaBI.

![Panel asisten agentik](docs/screenshots/asisten.jpg)

## Dokumentasi

- [docs/PANDUAN-PENGEMBANGAN.md](docs/PANDUAN-PENGEMBANGAN.md): ringkasan proyek, perintah, struktur folder, konvensi kode.
- [docs/MEASURES.md](docs/MEASURES.md): referensi bahasa *measure*.
- [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md): asumsi yang diambil.
- [docs/DECISIONS.md](docs/DECISIONS.md): keputusan teknis dan alasannya.
- [docs/SERVER.md](docs/SERVER.md): NusaBI untuk tim, dari mencoba sampai memasangnya di kantor ([English](docs/SERVER.en.md)).
- [docs/DEPLOY.md](docs/DEPLOY.md): *deploy* ke Cloudflare Pages dengan Cloudflare Access.
- [docs/DEPLOY-VERCEL.md](docs/DEPLOY-VERCEL.md): *deploy* ke Vercel dan ketentuan paket Hobby.
- [docs/TEMUAN-UJI-LAPANGAN.md](docs/TEMUAN-UJI-LAPANGAN.md): hasil uji lapangan otomatis (impor, model, *measure*, *dashboard*, simpan dan ekspor, skala, lintas browser, ketahanan), dijalankan ulang dengan `npm run uji:lapangan`.

## Dataset demo

Folder [`datasets/`](datasets/README.md) mengumpulkan dataset untuk demonstrasi: data dari fase sebelumnya (laporan contoh, uji impor, uji lapangan), data sintetis untuk deteksi anomali dengan kunci jawabannya, data keuangan dan persediaan untuk template laporan, data riil untuk tombol **Coba dengan data contoh** di galeri template (Online Retail II, realisasi APBD INDO-DAPOER, dan stok minyak EIA), tanya-jawab untuk asisten bahasa alami, serta data terbuka berbagai bidang: gempa bumi (USGS), cuaca tujuh kota (Open-Meteo), indikator pembangunan ASEAN (World Bank), emisi CO2 (Our World in Data), kunjungan artikel Wikipedia, CO2 atmosfer bulanan Mauna Loa (NOAA), dan penjualan listrik eceran AS per sektor (EIA). Setiap dataset menyebut sumber, lisensi, dan langkah demo; test mengimpor setiap CSV dengan jalur impor aplikasi dan memeriksa contoh *measure*, temuan anomali, dan hasil peramalan yang ditulis di README-nya. Contoh: ramalan CO2 dengan uji balik Januari 2024 sampai Desember 2025 memilih Holt-Winters skala log (MASE validasi silang 0,28, naive musiman 3,35) dengan MAPE 0,17% dan 24 dari 24 nilai aktual di dalam interval 95%; pada listrik eceran, model terpilih hanya sedikit lebih baik dari naive musiman (MASE 1,02 berbanding 1,03), dan catatan grafik menyebutnya apa adanya.

## Dataset contoh

`samples/` berisi data penjualan sintetis jaringan toko fiktif "NusaMart" (total < 500 KB), laporan `contoh-penjualan.nusabi.json`, dan GeoJSON contoh `wilayah-sederhana.geojson`. Data dibuat deterministik oleh `npm run samples`. Tiga transaksi sengaja memakai kode produk yang tidak ada (P099) untuk memperlihatkan peringatan integritas referensial.

| File | Isi | Dipakai laporan contoh |
|---|---|---|
| `penjualan.csv` | 6.211 transaksi 2023–2024 | ya, ditambah kolom kalkulasi `tanggal_lunas` (tunai 0, QRIS 1, kartu 2, transfer 3 hari) dengan relasi nonaktif ke Kalender |
| `produk.csv` | 27 produk | ya |
| `kalender.csv` | tabel tanggal 2023–2024 (731 hari) | ya, ditandai sebagai tabel tanggal, ditambah kolom kalkulasi `periode_kuartal` dan `tahun_bulan`, dan `nama_bulan` diurutkan menurut `bulan` |
| `toko_mentah.csv` | 12 toko versi "kotor": baris kosong, baris ganda, spasi berlebih, kota dan provinsi digabung | ya, dibersihkan dengan 5 langkah menjadi tabel Toko |
| `target_bulanan.csv` | target per toko format lebar (satu kolom per bulan) | ya, di-*unpivot* menjadi tabel Target |
| `toko.csv`, `target.csv` | versi bersih kedua tabel di atas | acuan test dan laporan format versi 1 |
| `wilayah-sederhana.geojson` | 7 poligon kasar pulau-pulau besar, digambar tangan (bukan data peta resmi, CC0) | ya, tertanam di laporan untuk peta per pulau |

Laporan contoh juga memuat tabel turunan **Ringkasan Produk** (dari Penjualan: *group by* per produk lalu *merge* dengan Produk). Test memastikan Toko dan Target hasil transformasi identik baris demi baris dengan `toko.csv` dan `target.csv`, dan total Ringkasan Produk sama dengan total Penjualan.

Halaman **Format & Navigasi** memperlihatkan format kondisional (data bar, ikon capaian target, aturan teks, gradasi warna teks, gradasi matriks dengan subtotal), tombol navigasi, dan tiga *bookmark*. Test memastikan ikon capaian setiap toko sama dengan rasio penjualan/target yang dihitung langsung, dan *bookmark* "Elektronik 2024" memberi angka yang sama dengan agregasi langsung.

Halaman **Time Intelligence** memakai *measure* YTD, YTD tahun lalu, pertumbuhan YTD dan YoY, rata-rata 3 bulan, porsi dari total visual, dan bulan terpilih. Test mencocokkan setiap angka bulanan, subtotal tahun, dan total halaman ini dengan agregasi langsung dari `penjualan.csv`.

Halaman **Filter & Interaksi** memuat filter halaman "tahun berjalan" (tanggal acuan 31 Desember 2024) dan filter tersembunyi serta terkunci yang membuang kode produk P099, tabel dengan filter Top 5 produk, *slicer* kategori yang disinkronkan dengan *slicer* kategori di halaman Ringkasan, pai subkategori dengan "Lainnya", treemap produk dengan ambang "Lainnya" 4%, serta tombol dan *bookmark* "Top 3 produk" yang menyimpan filter. Kolom kunci Penjualan dan *measure* bantu gauge disembunyikan dari panel field. Test mencocokkan kartu, Top N (termasuk seri), irisan dan nilai "Lainnya", serta efek *slicer* sinkron dan *bookmark* dengan agregasi langsung dari CSV.

Halaman **Visual Lanjutan** memuat gauge penjualan terhadap target, funnel jumlah transaksi per metode bayar, peta penjualan per pulau, waterfall selisih penjualan terhadap target per toko dengan subtotal per pulau, treemap kategori → subkategori → produk, dan heatmap bulan × kategori. Test mencocokkan setiap langkah dan total berjalan waterfall, urutan dan persentase funnel, gauge, nilai treemap (datar, bertingkat, dan setelah *drill*), setiap sel heatmap, dan pencocokan peta dengan agregasi langsung dari CSV. Nama "JAWA" dan "kalimantan" di GeoJSON sengaja berbeda huruf besar/kecilnya dari data; Maluku dan Papua tampil sebagai wilayah tanpa data.

Halaman **Fungsi Lanjutan** (filter halaman tahun 2024) memuat kartu rata-rata bulanan (*context transition*), jumlah bulan di atas rata-rata (VAR dengan iterasi), penjualan menurut tanggal lunas (USERELATIONSHIP), dan transaksi Elektronik ≥ 2 unit (CALCULATETABLE); grafik kolom per nama bulan (urut menurut nomor bulan) dengan format kondisional bulan kuat/lemah; dan tabel porsi bulan dalam tahun, penjualan hari terakhir bulan (ENDOFMONTH), dan bulan berikutnya (NEXTMONTH). Test mencocokkan setiap angka, urutan bulan, dan format kondisional dengan agregasi langsung dari CSV; Desember 2024 tidak punya bulan berikutnya karena Januari 2025 di luar tabel tanggal.

Halaman **Insight** memuat visual Insight otomatis Total Penjualan per bulan dengan dimensi kategori, pulau, metode bayar, dan produk; visual Insight Rata-rata per Transaksi per kuartal (*measure* tidak aditif, deret 8 periode); grafik garis penjualan bulanan dan transaksi harian (jendela 7 hari) dengan deteksi anomali; dan *slicer* pulau. Test mencocokkan setiap titik deret, nilai harapan, rentang, skor-z, anomali, perubahan besar, penyumbang perubahan (termasuk "Jelaskan" Desember 2023 dan *slicer* Jawa), pencilan dimensi, serta catatan deret pendek dan selisih tidak aditif dengan agregasi langsung dari CSV dan implementasi acuan terpisah. Pada data contoh, Desember 2023 ditandai sebagai anomali penjualan bulanan (skor-z 5,72) dan 22 Desember 2024 sebagai anomali transaksi harian.

Halaman **Peramalan** memuat penjualan bulanan dengan ramalan 6 bulan dan uji balik 3 bulan terakhir, transaksi per kuartal (sumbu teks `2023 K1`) dengan interval 80%, dan transaksi harian dengan ramalan 28 hari. Test mencocokkan setiap deret dengan agregasi langsung dari CSV, menghitung ulang MASE validasi silang model naive dengan implementasi terpisah, dan menghitung ulang MAE serta cakupan interval uji balik dari nilai aktual. Pada data contoh, transaksi harian diramal dengan Holt-Winters skala log (MASE 0,89, naive musiman 1,48); deret bulanan 21 titik latih terlalu pendek untuk model ETS musiman (butuh 24), dan catatan grafik menyebutnya.

