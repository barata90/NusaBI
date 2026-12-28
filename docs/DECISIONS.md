# Keputusan teknis

Catatan keputusan arsitektur Fase 1, Sub-fase 2A, Sub-fase 2B, Sub-fase 2C-1, Sub-fase 2C-2, Sub-fase 2D-1, Sub-fase 2D-2, Sub-fase 2E (perbaikan temuan uji lapangan), dan Sub-fase 3A (deteksi anomali dan *insight* otomatis, termasuk folder dataset demo) beserta alasannya. Stack mengikuti permintaan; tidak ada komponen stack yang diganti. Bagian "Penyimpangan dan tambahan" menjelaskan pustaka pelengkap.

## 1. Versi stack

| Komponen | Versi | Catatan |
|---|---|---|
| Vite | 8 | Build berbasis Rolldown. |
| React | 19 | |
| TypeScript | 6.0 (`strict`) | TypeScript 7 belum didukung `typescript-eslint` (rentang peer `< 6.1`). |
| Tailwind CSS | 4 | Token warna lewat CSS *custom properties*, mode gelap berbasis kelas `.dark`. |
| Zustand | 5 | Tiga store: model, laporan, UI. |
| DuckDB-WASM | 1.33.1-dev57.0 (DuckDB 1.5.4) | Dipin persis karena rilis berupa *pre-release*. |
| Apache ECharts | 6 | Impor modular (*tree-shaking*). |
| Vitest | 5 | |
| Playwright | 1.63.0 | Dipin sama dengan browser Chromium yang terpasang di lingkungan CI/pengembangan. |

## 2. DuckDB-WASM di-*host* sendiri, dipecah untuk Cloudflare Pages

Hanya bundel `eh` (*exception handling*) yang dipakai; semua browser modern mendukungnya. Berkas `duckdb-eh.wasm` berukuran ±36 MB, sedangkan Cloudflare Pages membatasi 25 MiB per file. Plugin Vite (`vite.config.ts`) memecah wasm menjadi potongan ≤ 20 MiB saat build; `src/engine/duckdb.ts` mengunduh potongan dari origin yang sama, menyatukannya menjadi Blob URL bertipe `application/wasm`, lalu menginstansiasi DuckDB. Alternatif memuat wasm dari CDN (jsDelivr) ditolak: menambah ketergantungan pihak ketiga, melonggarkan CSP, dan tidak melewati Cloudflare Access.

## 3. Tanpa ekstensi DuckDB dari internet

DuckDB-WASM versi ini tidak menyertakan ekstensi `parquet` dan `json`; keduanya biasanya diunduh otomatis dari `extensions.duckdb.org`. Autoload dan autoinstall ekstensi dimatikan agar aplikasi tidak melakukan permintaan jaringan ke luar, tetap berfungsi luring, dan lolos CSP `connect-src 'self'`. Akibatnya:

- **CSV** dibaca DuckDB (`read_csv`, sudah bawaan).
- **Parquet** dibaca dengan `hyparquet` + `hyparquet-compressors` (JavaScript murni), lalu dimasukkan ke DuckDB sebagai Arrow.
- **JSON** diparse di JavaScript (mendukung NDJSON, objek berorientasi kolom, dan perataan objek bersarang), lalu dimasukkan sebagai Arrow.
- **Excel** dibaca dengan `read-excel-file`.
- Data tertanam di laporan memakai **Arrow IPC** (bukan Parquet) karena tidak membutuhkan ekstensi.

Bila kelak dibutuhkan performa Parquet berukuran sangat besar, ekstensi `parquet` dapat di-*host* sendiri di origin yang sama dan diaktifkan lewat `custom_extension_repository`.

## 4. Kompilator measure: atom + lapisan konteks

Ekspresi mirip DAX di-*parse* menjadi AST (`src/engine/measure`). Setiap agregasi (SUM, COUNTROWS, SUMX, …) menjadi *atom* yang membawa tabel rumah, ekspresi baris, dan tumpukan lapisan CALCULATE. Ekspresi measure menjadi ekspresi skalar SQL yang merujuk kolom atom. Pendekatan ini dipilih agar:

- measure dari tabel fakta berbeda (mis. Penjualan dan Target) dihitung masing-masing di tabel rumahnya lalu digabung per baris kunci, tanpa *fan-out* join yang menggandakan angka;
- semantik CALCULATE (menimpa filter kolom, ALL/REMOVEFILTERS pada tabel yang diperluas, KEEPFILTERS) diterapkan secara eksplisit per atom;
- galat dapat dilaporkan dengan kode dan posisi yang tepat.

## 5. Query planner

`QueryPlanner` menyusun satu query per kebutuhan visual: CTE per kelompok atom (tabel rumah + konteks efektif sama), CTE domain untuk kunci yang tidak relevan bagi suatu kelompok, gabungan kunci dengan `UNION`, lalu `LEFT JOIN ... IS NOT DISTINCT FROM` agar kunci BLANK tetap cocok. Join selalu `LEFT JOIN` dari fakta ke dimensi mengikuti jalur relasi unik, sehingga baris yatim tidak hilang. Total dan subtotal (tabel, matriks, pengurutan legenda) adalah query terpisah dengan kunci lebih sedikit, bukan penjumlahan di klien.

## 6. Strategi test

Unit test murni (parser, kompilator, filter, format, serialisasi, interaksi, langkah transformasi) ditambah test integrasi yang menjalankan SQL hasil kompilasi di **DuckDB-WASM varian Node** (`@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs`) atas fixture dengan angka yang dihitung manual, termasuk kasus tepi (kunci yatim, NULL, fakta kedua). Dengan cara ini engine yang diuji sama dengan yang berjalan di browser. Test laporan contoh menjalankan setiap visual dan mencocokkan angka utama dengan agregasi SQL langsung. E2E Playwright berjalan atas hasil build yang disajikan dengan header produksi (`scripts/serve-dist.mjs`), termasuk impor 1 juta baris.

## 7. Pratinjau 1 juta+ baris

Grid pratinjau memakai `@tanstack/react-virtual` untuk baris dan kolom. Data diambil per halaman 200 baris dengan `WHERE rowid >= a AND rowid < b ORDER BY rowid`, yang stabil dan cepat karena tabel dibuat ulang (bukan dihapus sebagian) setiap kali isi berubah. Hanya halaman yang terlihat yang di-*query*.

## 8. Performa

- Query visual dikunci oleh SQL yang dihasilkan; hasil disimpan di cache LRU (`QueryCache`) yang dikunci `dataVersion`, dan query identik yang sedang berjalan dideduplikasi.
- Eksekusi query visual di-*debounce* 60 ms; slider angka di-*debounce* 200 ms; validasi editor measure 250 ms.
- Selector Zustand untuk konteks filter mengembalikan JSON (string) agar visual hanya dirender ulang bila filternya benar-benar berubah. Bingkai visual dibungkus `React.memo`.
- Pustaka berat yang jarang dipakai (Excel, Parquet, html-to-image, jsPDF) dimuat malas (*dynamic import*).

## 9. Kanvas dan drag-and-drop

`react-grid-layout` v2 (API baru dengan `useContainerWidth`) untuk kanvas, dengan pegangan geser pada judul visual. Visual juga dapat dipindah/diubah ukurannya dengan keyboard. `@dnd-kit/core` untuk menyeret field ke sumur karena mendukung sensor keyboard dan atribut ARIA; setiap field juga memiliki menu "+" sebagai alternatif.

## 10. i18n

Implementasi ringan bertipe (`src/i18n`): kunci diturunkan dari kamus Indonesia, kamus bahasa lain bertipe `Record<MessageKey, string>` sehingga TypeScript menolak terjemahan yang belum lengkap. Galat domain (measure, planner, impor) membawa kode + parameter dan diterjemahkan saat ditampilkan.

## 11. Palet warna

Empat palet kategoris (Standar, Laut, Senja, Hutan) dengan varian terang dan gelap. Urutan slot dipilih dengan validator palet (pita kecerahan OKLCH, batas kroma, jarak warna antar-slot bertetangga untuk tiga jenis buta warna, jarak untuk penglihatan normal, kontras terhadap permukaan) terhadap permukaan `#ffffff` dan `#1c1d21`:

| Palet | Terang | Gelap |
|---|---|---|
| Standar | lulus; CVD terburuk ΔE 9,1; 3 slot di bawah 3:1 kontras → diimbangi label data/tampilan tabel | lulus; CVD terburuk ΔE 8,4 |
| Laut | lulus | lulus; CVD terburuk ΔE 10,3 |
| Senja | lulus | lulus dengan catatan: CVD ΔE 6,5 (pita 6–8, sah dengan pengenal sekunder) |
| Hutan | lulus | lulus dengan catatan: CVD ΔE 6,8 (pita 6–8) |

Pengenal sekunder selalu tersedia: legenda untuk ≥ 2 seri, *tooltip*, celah 2 px antar segmen, dan tampilan tabel alternatif. Teks tidak pernah memakai warna seri.

## 12. Keamanan dan akses

- `public/_headers` menetapkan CSP ketat: `script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self' blob: data:`, `frame-ancestors 'none'`, dan header keamanan lain. `'unsafe-inline'` hanya untuk `style-src` (dibutuhkan *tooltip* ECharts dan ekspor gambar).
- File laporan divalidasi struktural sebelum dimuat; nama tabel fisik dibatasi pola identifier aman. Semua identifier dan literal SQL di-*escape*.
- Teks dari data pengguna di *tooltip* HTML ECharts di-*escape*.
- Tidak ada "password di sisi klien". Akses terbatas memakai Cloudflare Access (lihat DEPLOY.md); autentikasi aplikasi sungguhan akan dirancang sebagai fase terpisah.

## 13. Ekspor

PNG memakai `html-to-image` atas elemen kanvas (rasio piksel 2); PDF memakai `jsPDF` dengan ukuran halaman mengikuti kanvas. Tombol kontrol visual dikecualikan dari ekspor.

## 14. Transformasi data: langkah dikompilasi menjadi rantai CTE DuckDB (Fase 2A)

Setiap langkah transformasi (`src/engine/transform/types.ts`) dikompilasi menjadi satu `SELECT` yang membaca CTE langkah sebelumnya (`compile.ts`). Pipeline (`pipeline.ts`) menyusunnya menjadi `WITH __s0 AS (...), __s1 AS (...), ...` dan menjalankannya di engine yang sama dengan visual. Alternatif menulis ulang data dengan JavaScript atau membuat tabel antara per langkah ditolak: lebih lambat, memboroskan memori, dan menghasilkan dua implementasi semantik yang bisa berbeda.

- **Kolom urutan tersembunyi.** `__s0` menambahkan `rowid AS "__nusabi_rn"` dan setiap langkah wajib membawa kolom ini (atau menomori ulang dengan `row_number()`). Urutan hasil, isi ke bawah/atas, hapus duplikat (kemunculan pertama), dan urutan grup menjadi deterministik walaupun DuckDB mengeksekusi secara paralel. Kolom ini dibuang saat materialisasi.
- **Skema per langkah.** Setelah langkah dikompilasi, pipeline menjalankan `DESCRIBE` atas rantai sampai langkah itu. Galat SQL dan galat validasi (kolom hilang, nama ganda, tipe tidak cocok) ditempelkan ke langkah penyebab; langkah sesudahnya berstatus *skipped* dan hasil akhir memakai CTE valid terakhir. Dengan cara ini editor dapat menandai langkah yang salah tanpa menjatuhkan seluruh tabel.
- **Diagnostik dalam satu query.** Jumlah baris sebelum/sesudah tiap langkah, nilai yang gagal dikonversi, baris tanpa pasangan pada *merge*, pemisah yang tidak ditemukan, dan sel BLANK yang dilewati *unpivot* dihitung sebagai subquery skalar dalam satu `SELECT`, sehingga biaya pratinjau tetap satu kali jalan.
- **Kolom kalkulasi** memakai kompilator *measure* yang sama dalam mode baris (`compileRowExpression`), sehingga sintaks, semantik BLANK, dan pesan galatnya identik dengan editor *measure*.
- **Langkah yang perlu membaca data** (jumlah kolom hasil pisah "setiap pemisah", nilai unik untuk *pivot*, jumlah baris untuk *transpose*) menjalankan query kecil saat kompilasi. Konsekuensinya, skema hasil langkah tersebut mengikuti data saat langkah dijalankan; batas 50/200/200 kolom atau baris mencegah tabel yang meledak.

## 15. Materialisasi tabel hasil dan data mentah terpisah

Tabel model tetap tabel DuckDB biasa (`CREATE OR REPLACE TABLE hasil AS WITH ... SELECT * EXCLUDE (rn) ... ORDER BY rn`), sehingga *query planner*, relasi, profil kolom, dan pratinjau 1 juta baris dari Fase 1 tidak berubah. Begitu tabel mendapat langkah pertama, data asli dipindahkan ke tabel mentah (`rawSqlName`). Materialisasi dipilih dibanding *view* agar setiap query visual tidak mengulang seluruh rantai transformasi.

- **Tabel turunan** (`source.format = 'derived'`) memakai hasil akhir tabel dasar sebagai sumber. *Merge*, *append*, dan tabel turunan menimbulkan ketergantungan antartabel; `deps.ts` mengurutkan materialisasi secara topologis, mendeteksi siklus, dan membangun ulang tabel dependen setiap kali sumbernya berubah.
- **Sumber gagal** (mis. tabel dasar dihapus) mengosongkan tabel hasil dengan skema terakhir dan mencatat masalah, sehingga visual tidak memakai data usang dan aplikasi tetap berjalan.

## 16. Format laporan versi 2 dan migrasi

Field `version` sudah ada sejak Fase 1; Fase 2A menaikkannya menjadi 2 dan menambah `steps`, `rawSqlName`, `rawColumns`, serta tabel turunan. `src/report/migrate.ts` menjalankan migrasi bertahap (v1 → v2) sebelum validasi struktural, sehingga migrasi berikutnya cukup menambah satu fungsi. `typeOverrides` Fase 1 diubah menjadi langkah "Ubah tipe" agar perilakunya sama dengan sebelumnya. Test migrasi memakai salinan persis laporan contoh Fase 1 (`src/test/fixtures/laporan-fase1.nusabi.json`) dan memastikan angka visualnya tidak berubah. Status galat langkah tidak disimpan; status dihitung ulang saat laporan dibuka.

## 17. Menghindari bug DuckDB 1.5.4 pada `QUALIFY` + `row_number()`

Pada DuckDB-WASM 1.33.1-dev57.0 (DuckDB 1.5.4), pola `QUALIFY row_number() OVER (ORDER BY rn) <= N` yang dibungkus query luar ber-`ORDER BY` memicu galat *INTERNAL* ("ExpressionExecutor ... does not match expression type BIGINT") yang membuat instans database tidak dapat dipakai lagi. Langkah "pertahankan/hapus N baris teratas" memakai `ORDER BY rn LIMIT/OFFSET`. Test "ketahanan engine" menjalankan setiap pasangan jenis langkah (pratinjau, diagnostik, materialisasi) untuk menangkap regresi serupa saat versi DuckDB diperbarui.

## 18. Time intelligence sebagai filter dinamis dengan relasi jangkar (Sub-fase 2B)

Fungsi tabel tanggal (DATESYTD, SAMEPERIODLASTYEAR, DATEADD, …) dan `VALUES` sebagai filter tidak dapat dinyatakan sebagai predikat tetap, karena himpunan tanggalnya bergantung pada konteks setiap baris visual. Kompilator menambahkan *filter dinamis* ke lapisan CALCULATE: kolom yang difilter, rumus himpunan (`SetExpr`), dan penghapusan filter yang menyertainya. *Planner* menerjemahkannya menjadi relasi `(k…, v)`:

1. **Relasi terlihat**: nilai kolom tanggal yang terlihat di konteks luar lapisan, per kombinasi kunci visual yang memengaruhi tabel kolom itu (kunci jangkar), dihitung dari tabel kolom itu sendiri beserta filter yang mencapainya.
2. **Tahap himpunan** (`src/model/dateSets.ts`): setiap fungsi menurunkan himpunan baru dari himpunan masukannya (mis. YTD = `MAX(v)` per kunci → rentang awal tahun s.d. tanggal itu), lalu digabung dengan seluruh nilai kolom agar hasil hanya memuat tanggal yang ada. Fungsi bertingkat dan CALCULATE bertingkat (mis. YTD tahun lalu) menjadi rantai tahap, karena relasi terlihat lapisan dalam dibangun dari konteks yang sudah memuat himpunan lapisan luar.
3. **Agregasi**: CTE grup atom melakukan `JOIN` relasi himpunan pada kolom tanggal; kunci jangkar yang dilepas oleh filter dibawa dari relasi himpunan, kunci lain tetap dikelompokkan dari tabel fakta.

Alternatif yang ditolak: *window function* (jumlah berjalan) hanya benar untuk agregasi aditif dan tidak menangani tabel tanggal yang difilter sebagian, PARALLELPERIOD, atau himpunan tidak kontinu; menghitung di JavaScript melanggar prinsip total dihitung engine. Pendekatan relasi jangkar memakai *planner* yang sama untuk semua agregasi (termasuk DISTINCTCOUNT dan rata-rata) dan untuk total/subtotal.

Konsekuensi performa: setiap baris fakta ikut dihitung sekali untuk setiap baris visual yang himpunannya memuat tanggal baris itu (YTD bulanan: paling banyak 12 kali; YTD harian: sampai 366 kali). Sejak Sub-fase 2D-2, tabel rumah diagregasi lebih dulu sebelum *join* bila agregasinya dapat diuraikan (butir 55).

## 19. Urutan penerapan lapisan CALCULATE

Dalam satu CALCULATE, semua argumen dievaluasi di konteks luar lapisan: penghapusan (ALL, REMOVEFILTERS, ALLEXCEPT, ALLSELECTED, penghapusan tabel tanggal implisit) diterapkan dulu, lalu filter yang ditimpa argumen boolean dilepas, lalu konteks yang dipertahankan `FILTER(T, …)` dipulihkan, lalu semua filter lapisan ditambahkan. Implementasi Fase 1 menerapkan argumen satu per satu sehingga `CALCULATE(x, T[a] >= 2, T[a] <= 3)` hanya menyisakan argumen terakhir; urutan baru memperbaikinya (DAX mengiriskan keduanya) dan diuji.

`FILTER(T, kondisi)` sebagai argumen CALCULATE diterapkan sebagai kondisi yang mempertahankan konteks luar atas tabel diperluas `T`. Ini persis sama dengan DAX selama agregasi berada di `T` atau tabel yang mencapai `T`; untuk agregasi pada dimensi `T` (yang di DAX ikut terfilter lewat tabel diperluas), kompilator menolak dengan galat yang jelas.

## 20. Domain kunci per tabel (auto-exist)

Bila sebuah grup atom tidak membawa sebagian kunci visual, domain kunci yang hilang diambil dari tabel asal kolomnya. Kini, bila grup sudah membawa kunci lain dari tabel yang sama, domain disusun dari kombinasi yang ada di tabel itu dan dicocokkan pada kunci tersebut (`LEFT JOIN`), sehingga tidak muncul kombinasi fiktif (mis. Elektronik × Kemeja). Kunci dari tabel berbeda tetap dikombinasikan penuh, sama dengan Power BI.

## 21. Tabel tanggal: sumber pipeline `calendar` dan penanda sebagai metadata

Tabel tanggal yang dibangkitkan memakai `source.format = 'calendar'`, diperlakukan seperti tabel turunan: sumber pipeline-nya adalah deret tanggal (`generate_series`) yang dihitung dari rentang kolom sumber setiap kali tabel dimaterialisasi, tidak memiliki data mentah, tidak disimpan sebagai data tertanam, dan dibangun ulang lewat `deps.ts` saat tabel sumber berubah. Langkah transformasi tetap dapat ditambahkan. Penanda tabel tanggal (`TableMeta.dateTable`) adalah metadata biasa yang dibaca kompilator; pemeriksaan syarat (BLANK, duplikat, tanggal terlewat, jam) dijalankan dengan satu query agregat ditambah query contoh nilai.

## 22. Context transition ditunda (sebagian diselesaikan di butir 53)

Measure di dalam iterator atau FILTER membutuhkan evaluasi measure per baris iterasi. Cara yang benar adalah merencanakan ulang measure dengan kunci tambahan, lalu mengagregasi hasilnya atas domain iterasi yang persis (semua nilai yang terlihat, termasuk yang measure-nya BLANK, karena rumus seperti `[M] + 0` atau `COUNTROWS(FILTER(VALUES(…), ISBLANK([M])))` bergantung padanya), dan konteksnya dapat memuat filter dinamis. Karena *planner* saat ini membentuk kunci dari data, domain itu belum dapat dijamin persis, sehingga fitur ini ditunda dan pemakaiannya menghasilkan galat `measureInRowContext` atau `iteratorTableUnsupported`. Rata-rata bergerak di galeri memakai rumus tanpa *context transition*.

## 23. VALUES sebagai nilai tunggal: galat saat dijalankan

Seperti DAX, `VALUES(T[c])` sebagai nilai tunggal menghasilkan galat bila terlihat lebih dari satu nilai. Kompilator memakai `CASE … ELSE error('NUSABI_MULTIPLE_VALUES') END`; DuckDB 1.5.4 hanya mengevaluasi `error()` pada baris yang mencapai cabang itu (diuji), dan pesan DuckDB tersebut diterjemahkan oleh `describeError`.

## 24. Format laporan versi 3

Versi 3 menambah `source.format = 'calendar'` (`source.calendar`), `TableMeta.dateTable`, dan langkah `promoteHeaders`. Struktur lama tidak berubah sehingga migrasi v2 → v3 hanya menaikkan versi; test memakai salinan persis laporan contoh Sub-fase 2A (`src/test/fixtures/laporan-fase2a.nusabi.json`) dan memastikan model, halaman, dan angkanya tidak berubah. Validasi struktural memeriksa bagian baru (mis. `locale` tabel tanggal).

## 25. Header dari baris pertama dan deteksi tipe

Langkah `promoteHeaders` membaca baris pertama saat kompilasi (seperti *pivot*) dan membuang baris itu dengan `ORDER BY rn OFFSET 1`, pola yang aman di DuckDB 1.5.4 (butir 17). Deteksi tipe memakai pola teks eksplisit, karena `TRY_CAST('1.5' AS BIGINT)` di DuckDB membulatkan menjadi 2 dan tidak gagal.

## 26. Format kondisional dievaluasi di klien atas hasil engine

Aturan, gradasi, data bar, dan ikon dievaluasi di JavaScript atas nilai yang sudah dihitung DuckDB (`src/visuals/conditionalFormat.ts`, murni dan diuji dengan angka manual). Angka itu sendiri, termasuk subtotal dan total, tetap dihitung engine (butir 5). Alternatif menyusun ekspresi `CASE` di SQL ditolak: rentang otomatis bergantung pada seluruh sel yang ditampilkan per kelompok, warna bergantung pada tema, dan logikanya akan terpecah antara SQL dan renderer.

Measure dasar yang tidak ada di visual dihitung lewat query terpisah berawalan `cf:` dengan kunci dan filter yang sama, lalu dicocokkan per kunci (`src/visuals/cfData.ts`). Menambahkannya ke query utama ditolak karena *planner* membentuk baris dari data setiap grup atom: measure dari tabel fakta lain dapat menambah baris (kunci yang hanya ada di fakta itu) dan mengubah tampilan visual.

## 27. Rentang otomatis per kelompok sel

Pada matriks, subtotal dan total jauh lebih besar daripada sel nilai. Satu rentang untuk semua sel membuat sel nilai berwarna hampir seragam begitu subtotal diaktifkan. Karena itu rentang dihitung per kelompok yang setara (sel nilai, subtotal per level, kolom Total per level, baris Total, total keseluruhan), dan sel yang diciutkan tetap dihitung agar warna stabil. Hasil query matriks disusun oleh `buildMatrixData` (`src/visuals/matrixData.ts`) yang dipakai bersama oleh renderer dan format kondisional, sehingga test integrasi memeriksa struktur yang sama dengan yang dirender.

## 28. Warna format kondisional bernama, berbasis tema, dan diuji kontrasnya

Laporan menyimpan nama warna (`blue`, `orange`, …), bukan hex, sehingga satu aturan tampil benar di tema terang dan gelap. Setiap warna punya varian `ink` (teks/ikon), `soft` (latar aturan), `bar` (data bar), dan `scale` (ujung gradasi); test memeriksa kontras ≥ 4,5:1 untuk semua kombinasi teks. Gradasi diinterpolasi di OKLab agar perubahan kecerahan merata. Teks di atas latar gradasi memilih hitam murni atau putih dengan ambang luminans 0,179; hitam yang dilunakkan (#0b0b0b) ditolak karena di ambang itu kontrasnya turun ke 4,44:1. Makna aturan tidak hanya lewat warna: setiap aturan membawa penanda bentuk SVG yang berbeda dan teks pendamping.

## 29. Bookmark sebagai cuplikan keadaan interaksi, divalidasi saat diterapkan

Bookmark (`src/report/bookmarks.ts`) menyimpan cuplikan keadaan interaksi (slicer, cross-filter, drill, halaman), termasuk field slicer saat bookmark dibuat. Rujukan tidak dibersihkan ketika halaman atau visual dihapus; pemeriksaan dilakukan setiap kali daftar bookmark ditampilkan dan saat bookmark diterapkan, sehingga pengguna tahu persis bagian mana yang hilang dan bagian lain tetap berfungsi. Mencocokkan field slicer mencegah pilihan lama (mis. nilai kategori) dipasang ke slicer yang kini memfilter kolom lain.

## 30. Tombol sebagai jenis visual tanpa data

Tombol memakai `VisualType = 'button'` agar ikut kanvas grid, duplikasi, penghapusan, keyboard, ekspor, dan penyimpanan tanpa jalur baru. Bingkainya (`ButtonFrame` di `VisualFrame.tsx`) tidak menjalankan query. Aksi dijalankan oleh `src/app/navigation.ts` yang juga memberi pesan bila tujuan tidak ada. Riwayat halaman untuk "Kembali" disimpan di store laporan (tidak di berkas).

## 31. Sinyal selesai render untuk e2e

Dua e2e lama mengklik posisi pada kanvas grafik dan kadang gagal ketika mesin sibuk karena klik terjadi sebelum ECharts selesai menggambar. Pembungkus `EChart` kini menyetel `data-chart-ready="true"` pada peristiwa `finished` ECharts dan mengembalikannya ke `false` setiap kali opsi atau ukuran berubah; bingkai visual menyetel `data-status` (`loading`/`ready`). Test menunggu kedua sinyal itu, tanpa waktu tunggu tetap. Selain itu, pembuka laporan contoh di e2e menunggu overlay proses (`data-testid="busy-overlay"`) hilang: kartu total sudah benar sebelum semua tabel contoh selesai dimuat, dan klik pada saat itu dapat tertahan overlay atau mengenai tombol tetangga karena tata letak masih bergeser. Diuji dengan 6 kali pengulangan × 4 worker paralel.

## 32. Format laporan versi 4

Versi 4 menambah `conditionalFormats`, `options.button`, jenis visual `button`, dan `report.bookmarks`. Semua bagian baru opsional; migrasi v3 → v4 hanya menambah daftar bookmark kosong. Validasi struktural memeriksa bentuk bagian baru (operator, warna, ikon, batas skala, aksi tombol, isi bookmark) dan menunjuk jalur properti yang salah; kecocokan rujukan (field, halaman, visual) diperiksa saat dirender atau diterapkan. Test memakai salinan persis laporan contoh Sub-fase 2B (`src/test/fixtures/laporan-fase2b.nusabi.json`) dan memastikan model, halaman, dan angkanya tidak berubah.

## 33. Visual Sub-fase 2C-2: jenis visual biasa dengan pembentukan data murni

Waterfall, funnel, gauge, treemap, heatmap, dan peta adalah `VisualType` biasa: sumur di registry, query di `VisualQueryBuilder`, dan bingkai yang sama (drill, cross-filter, tampilan tabel, ekspor, bookmark). Pembentukan data ada di modul murni (`waterfallData.ts`, `funnelData.ts`, `gaugeData.ts`, `treemapData.ts`, `heatmapData.ts`, `geo.ts`) dan dihubungkan ke hasil query oleh `models2c2.ts`. Renderer ECharts, tampilan tabel alternatif (`dataTables2c2.ts`), dan test integrasi laporan contoh memakai fungsi penghubung yang sama, sehingga angka yang diuji persis angka yang digambar. Teks bersama (label batang, status lokasi) ada di `labels2c2.ts` tanpa React/ECharts agar dapat dipakai test Node.

## 34. Waterfall dari seri kustom; total dan nilai grup dari engine

Waterfall digambar dengan seri `custom` ECharts (persegi dari total berjalan awal ke akhir, garis penghubung putus-putus). Trik batang bertumpuk dengan seri "bayangan" transparan ditolak karena salah ketika total berjalan melewati nol. Total berjalan memang penjumlahan langkah (itulah geometri waterfall), tetapi batang total dan nilai grup diambil dari query engine terpisah (`total`, `groupTotals`) dan dibandingkan dengan jumlah langkah; selisih (measure tidak aditif) dilaporkan, sesuai prinsip total dihitung engine (butir 5). Penghindar tumpukan label dihitung sendiri di `renderItem` karena `labelLayout.hideOverlap` tidak berlaku untuk elemen seri kustom.

## 35. Funnel dari batang terpusat, bukan seri funnel ECharts

Seri `funnel` ECharts menggambar trapesium: sisi bawah tahap terakhir meruncing ke `minSize`, sehingga tahap terakhir tampak lebih kecil dari nilainya. Funnel NusaBI memakai seri `custom` berupa batang terpusat yang lebarnya tepat sebanding dengan nilai, ditambah poligon penghubung antartahap. Label diletakkan di tengah batang; bila lebih lebar dari batang, label memakai teks utama dengan halo warna permukaan agar terbaca di atas batang maupun latar.

## 36. Treemap bertingkat dari "level berikutnya" dan jalur drill multi-level

Level yang ditampilkan treemap diturunkan dari keadaan drill (`treemapLevels`): dari level setelah nilai induk terakhir yang difilter sampai level aktif. Dengan begitu "Tampilkan level berikutnya" menghasilkan treemap bertingkat tanpa jenis drill baru, dan bookmark lama tetap berlaku. Klik persegi mengirim kunci level terdalam lebih dulu; `levelAssignments` memetakan kunci ke level hierarki dan `drillDownPath` mengisi jalur drill untuk level aktif beserta induknya (perilaku visual lain tidak berubah karena kunci pertamanya selalu level aktif). Nilai induk dihitung dengan query `parent{n}` per prefiks kunci.

## 37. Peta: pencocokan di NusaBI, ECharts hanya menggambar

GeoJSON didaftarkan ke ECharts (`registerMap`) dengan properti sintetis `__nkey = f{indeks}` per fitur, dan seri peta memakai `nameProperty: '__nkey'`. Seluruh pencocokan lokasi (normalisasi, konflik, nama ganda, laporan tidak cocok) dilakukan oleh `geo.ts` yang diuji, bukan oleh pencarian nama ECharts yang peka huruf besar/kecil dan diam-diam mengabaikan nama yang tidak ada. Registrasi di-cache per objek GeoJSON (`WeakMap`), sehingga impor ulang membuat nama peta baru. Rasio aspek dijaga dengan `preserveAspect: 'contain'` (ECharts 6) dan `aspectScale = cos(lintang tengah)`. Label wilayah memakai teks utama dengan halo karena label dapat keluar dari wilayahnya; warna "tinta" dari warna wilayah tidak terbaca di luar wilayah. Wilayah dan sel tanpa nilai diisi pola garis (pola kanvas zrender), bukan warna saja. Peta dasar daring (ubin peta) sengaja tidak dipakai: melanggar CSP `connect-src 'self'` dan prinsip tanpa pihak ketiga.

## 38. GeoJSON di laporan: metadata wajib, isi opsional dengan batas

Aset GeoJSON disimpan di `report.geo` (bukan di data tertanam Arrow) karena bukan tabel model. Metadata selalu disimpan agar laporan tahu berkas mana yang harus diimpor ulang; isi disimpan hanya bila pengguna memilihnya dan ukurannya ≤ 5 MB (`geoForFile`). Batas ini menjaga berkas `.nusabi.json` tetap dapat dibuka cepat dan diunggah; GeoJSON yang lebih besar biasanya perlu disederhanakan di alat GIS terlebih dahulu. Validasi struktural memeriksa isi yang tersimpan dengan aturan yang sama dengan impor (`isGeoCollection`).

## 39. Skala warna dan legenda HTML

Heatmap dan peta memakai warna ujung skala format kondisional (butir 28) agar satu sumber warna teruji untuk tema terang/gelap. Warna setiap sel/wilayah dihitung di NusaBI (`colorScale.ts`), bukan oleh `visualMap` ECharts, sehingga warna teks label dapat dipilih per sel dengan aturan kontras yang diuji dan legenda berupa elemen HTML yang dapat dibaca pembaca layar (gradasi beserta teks minimum/maksimum dan contoh pola "tanpa data").

## 40. Format laporan versi 5

Versi 5 menambah jenis visual dan sumur baru, opsi `showTotal`, `subtotals`, `funnelPercent`, `gaugeMin`, `gaugeMax`, `colorScale`, `map`, dan `report.geo`. Semua opsional; migrasi v4 → v5 hanya menambah daftar GeoJSON kosong. Test membandingkan SQL dan hasil setiap visual salinan persis laporan contoh Sub-fase 2C-1 (`src/test/fixtures/laporan-fase2c1.nusabi.json`) sebelum dan sesudah migrasi.

## 41. Ukuran bundel

Modul ECharts tambahan (custom, gauge, heatmap, map/geo, treemap, funnel) menambah bundel utama ±0,3 MB (1,7 MB, ±0,55 MB gzip). Semua berkas build tetap di bawah 20 MiB. Sejak Sub-fase 2D-2 visual grafik dimuat malas (butir 55).

## 42. Undo/redo dari cuplikan store immutable, bukan pola perintah

Store Zustand diperbarui secara immutable, sehingga cuplikan keadaan cukup menyimpan rujukan ke `pages`, `bookmarks`, `filters`, `relationships`, `measures`, dan proyeksi kecil per tabel (nama, langkah, penanda tabel tanggal, penyembunyian). `src/app/history.ts` berlangganan kedua store, menggabungkan perubahan dalam satu *microtask* (satu aksi yang mengubah dua store, mis. hapus *measure* + hapus field yang memakainya, menjadi satu langkah), membandingkan cuplikan sebelum/sesudah, dan mencatat cuplikan sebelumnya bila bagian yang dicatat berubah. Jenis dan kunci perubahan (`describeChange`) dipakai untuk label tombol dan untuk menggabungkan perubahan beruntun pada properti yang sama.

Pola perintah (setiap aksi menyimpan fungsi kebalikannya) ditolak: ada puluhan aksi store dan aksi aplikasi yang menyentuh dua store, sehingga setiap aksi baru berisiko lupa didaftarkan dan kebalikannya mudah keliru. Dengan cuplikan, aksi baru otomatis tercatat selama mengubah bagian yang dicatat.

Hal yang sengaja tidak dicatat: pilihan slicer, *cross-filter*, *drill*, dan halaman aktif (keadaan interaksi); saat dipulihkan, pilihan slicer saat ini dipertahankan. Data DuckDB tidak ikut cuplikan, sehingga riwayat dikosongkan bila daftar tabel berubah. Langkah transformasi yang dipulihkan dibangun ulang lewat `rematerializeTables` (jalur yang sama dengan menerapkan langkah). Pemadatan tata letak otomatis oleh grid dijalankan lewat `withoutHistory` agar tidak menjadi langkah palsu sesudah laporan dibuka atau visual dihapus.

## 43. Kartu filter sebagai predikat kolom planner

Kartu panel Filter (`src/report/filterPane.ts`) diterjemahkan menjadi `ColumnFilter` yang sama dengan slicer dan *cross-filter*, lalu diteruskan ke *planner* sebagai filter konteks luar. Dengan begitu propagasi relasi, CALCULATE (yang dapat menimpa filter ini), ALLSELECTED (yang memulihkannya), total, dan subtotal berlaku tanpa jalur baru. `FilterPredicate` mendapat jenis `conditions` (filter lanjutan) dan batas eksklusif pada `range`; keduanya data murni yang aman disimpan dan dirender lewat `quoteString`/`sqlLiteral`. Tanggal relatif dihitung menjadi rentang tanggal konkret di klien saat query dibentuk (dari jam perangkat atau tanggal acuan kartu), sehingga SQL dan cache query mengikuti tanggal yang benar-benar dipakai.

## 44. Top N dua tahap: peringkat engine, lalu filter `in`

Top N tidak dapat dinyatakan sebagai predikat tetap karena bergantung pada konteks filter visual. `src/visuals/topN.ts` menyusun rencana *planner* (kunci field + *measure*) dalam konteks filter non-Top N visual, membungkusnya dengan `rank() OVER (ORDER BY m DESC)` sehingga nilai seri ikut seperti TOPN di DAX, lalu hasilnya menjadi filter `in` untuk query visual (`useVisualData` menunggu tahap ini sebelum menjalankan query utama). Alternatif menyisipkan subquery mentah ke predikat ditolak: `FilterPredicate` ikut tersimpan di laporan dan bookmark, dan predikat berisi SQL dari berkas akan membuka celah injeksi. Batas 10.000 nilai menjaga ukuran filter `in`.

## 45. Query lanjutan untuk kategori "Lainnya"

Nilai "Lainnya" dihitung engine sebagai *measure* dengan filter `notIn` atas kategori yang tampil, sehingga benar untuk *measure* tidak aditif dan BLANK ikut tergabung bila tidak tampil. Kategori yang tampil baru diketahui setelah query peringkat selesai, jadi `VisualQueries` mendapat `followUp(results)` yang menghasilkan query tambahan (`others`, dan `othersCount` bila peringkat terpotong). Penghubung murni (`othersData.ts`, `pieView`, `treemapView`) dipakai bersama oleh renderer, tampilan tabel, dan test. Menghitung total dikurangi jumlah irisan di klien ditolak karena salah untuk *measure* tidak aditif (butir 5).

## 46. Slicer sinkron sebagai salinan per halaman dengan pilihan yang disalin

Grup sinkronisasi disimpan sebagai `options.syncGroup` pada setiap slicer; `setSelection` menyalin pilihan ke semua anggota (grup + field sama). Satu slicer global yang tampil di banyak halaman ditolak karena memecah model "visual milik satu halaman" yang dipakai kanvas, ekspor, bookmark, dan validasi berkas. Karena setiap anggota tetap memiliki `selection`, bookmark lama dan laporan lama tetap berlaku; ketidakseragaman (mis. bookmark dibuat sebelum grup) diselesaikan saat bookmark diterapkan (`normalizeSyncGroups`).

## 47. Mode edit/baca di store UI

Mode laporan adalah keadaan sesi di `useUiStore`, bukan bagian berkas: berkas yang sama dapat disusun dan dibaca, dan mode bawaan edit menjaga perilaku penyusunan yang sudah ada. Mode baca menonaktifkan seret/ubah ukuran grid, pemilihan dan penghapusan visual, panel Visualisasi dan Data, serta pengubahan halaman dan bookmark; kartu filter terkunci/tersembunyi juga diterapkan di sini. Di mode edit, tombol mengikuti Power BI Desktop (Ctrl/Cmd+klik menjalankan aksi).

## 48. Format laporan versi 6

Versi 6 menambah kartu filter tiga tingkat, filter di bookmark, `syncGroup`, `others`, dan penanda tersembunyi pada tabel/kolom/*measure*. Semua opsional dan ketiadaannya berarti perilaku lama, sehingga migrasi v5 → v6 tidak mengubah isi. Validasi struktural memeriksa bentuk kartu (jenis, operator, tanggal acuan, id unik per tingkat) dan menolak Top N di luar tingkat visual; kecocokan kolom diperiksa saat dirender. Test membandingkan SQL dan hasil setiap visual salinan persis laporan contoh Sub-fase 2C-2 (`src/test/fixtures/laporan-fase2c2.nusabi.json`) sebelum dan sesudah migrasi, dan memastikan bookmark lama diterapkan tanpa mengubah filter.

## 49. Variabel sebagai fragmen yang dikompilasi di konteks definisi

`VAR` diikat di lingkungan kompilasi (`Env.vars`). Variabel skalar dikompilasi sekali dengan lapisan CALCULATE tempat ia didefinisikan, sehingga fragmennya merujuk atom dengan konteks definisi; memakainya di dalam CALCULATE lain tidak mengubah atom itu. Inilah semantik DAX ("variabel adalah konstanta"), dan *planner* tidak perlu berubah. Atom variabel dicatat terpisah dan baru dimasukkan ke measure saat variabel dipakai, sehingga variabel yang tidak dipakai (mis. dari tabel fakta lain) tidak menambah CTE atau baris kunci. Variabel tabel tidak dapat dinyatakan sebagai fragmen; ekspresinya disubstitusi ke posisi argumen tabel, dan substitusi hanya diizinkan bila tanda tangan lapisan di tempat pakai sama dengan tempat definisi (bukti bahwa konteks evaluasinya sama). Alternatif menyalin teks ekspresi (makro) ditolak karena memberi angka yang salah ketika variabel dipakai di dalam CALCULATE.

## 50. Sort by column lewat peta urutan di ORDER BY

Kolom pengurut disimpan sebagai metadata tabel (`TableMeta.sortBy`) dan diterapkan *planner* pada `ORDER BY` hasil akhir: setiap kunci yang punya kolom pengurut di-`LEFT JOIN` ke subquery `SELECT kolom AS v, MIN(pengurut) AS s … GROUP BY 1` (satu baris per nilai, sehingga jumlah baris tidak berubah), lalu diurutkan menurut `s` dengan nilai kunci sebagai pemutus seri. Kolom hasil tetap sama (`SELECT q.*`), sehingga renderer, format kondisional, Top N, dan cache tidak perlu tahu. Visual yang mengurutkan di klien (legenda, kolom heatmap, sumbu pai dengan "Lainnya", legenda sebar) mendapat query urutan kunci `order:{i}` hanya bila kolomnya punya kolom pengurut, sehingga SQL visual lain tidak berubah. Alternatif menambah kolom urutan tersembunyi ke hasil query ditolak karena banyak penghubung membaca nilai measure berdasarkan posisi kolom.

## 51. USERELATIONSHIP sebagai graf relasi per atom

Lapisan CALCULATE mencatat id relasi yang diaktifkan (`useRelationships`). Untuk setiap atom, relasi efektif dihitung dari lapisan luar ke dalam (`effectiveRelationships`), lalu *planner* memakai *planner* turunan dengan `ModelGraph` atas relasi efektif itu untuk seluruh perhitungan atom tersebut: penerapan lapisan (perluasan tabel), pembatasan konteks pada tabel yang terjangkau, `JOIN` dari tabel rumah, dan relasi himpunan tanggal. Grup atom dibedakan menurut kunci himpunan relasi, sehingga measure yang memakai relasi aktif dan relasi yang diaktifkan dapat berada di satu visual dan digabung per baris kunci seperti biasa. Kompilator memeriksa bahwa jalur dari tabel rumah tetap unik pada graf efektif; bila tidak, galat dilaporkan (lewat measure yang dirujuk pun tetap dengan kode aslinya). Alternatif menulis ulang relasi model secara global selama query ditolak karena satu query visual dapat memuat measure dengan relasi berbeda.

## 52. CALCULATETABLE: lapisan pada tabel, atau lapisan dasar himpunan dinamis

Sebagai argumen tabel, filter CALCULATETABLE menjadi lapisan tambahan pada atom iterator/COUNTROWS, persis seperti CALCULATE yang membungkus agregasinya. Sebagai filter CALCULATE, isi tabel (nilai satu kolom atau himpunan tanggal) dihitung di konteks luar yang sudah diubah filter CALCULATETABLE: filter dinamis mendapat `baseLayers`, dan *planner* menerapkan lapisan itu pada konteks luar sebelum membentuk relasi nilai yang terlihat. Dengan begitu `ALL`, filter boolean yang menimpa, dan fungsi tanggal di dalam CALCULATETABLE berperilaku sama dengan di CALCULATE. Tabel utuh sebagai filter membutuhkan filter tabel diperluas dengan konteks yang berbeda dari konteks luar, yang belum dapat dinyatakan oleh lapisan saat ini, sehingga ditolak dengan galat.

## 53. Context transition sebagai kunci tambahan dan CTE iterasi

Iterasi atas satu kolom dikompilasi menjadi atom iterasi: ekspresi per nilai dikompilasi dengan lapisan *transition* (kolom iterasi) sesudah lapisan luar, sehingga atom di dalamnya punya konteks "konteks luar + kolom = nilai". *Planner* menyatakan lapisan *transition* sebagai kunci tambahan (indeks ≥ 1000) yang menimpa filter kolom itu; atom dalam dihitung di grup CTE biasa dengan kunci tambahan tersebut. CTE iterasi lalu menggabungkan, per baris kunci visual, domain iterasi dengan grup dalam (`LEFT JOIN` pada kunci visual dan nilai domain) dan mengagregasi ekspresinya. Domain dihitung dari tabel kolom itu di konteks luar atom iterasi (relasi yang sama dengan nilai terlihat himpunan dinamis), ditambah baris BLANK virtual bila kondisi keberadaannya (anti-join setiap relasi aktif yang menuju tabel itu, termasuk rantai lewat baris BLANK tabel perantara) terpenuhi dan filter luar meloloskan baris yang seluruh kolomnya BLANK.

Karena hasil iterasi dapat bernilai di luar baris data (mis. `[M] + 0`), baris kunci visual untuk measure dengan iterasi ditambah domain seluruh kunci (beserta baris BLANK virtual), lalu baris yang semua measure-nya BLANK dibuang, sama dengan SUMMARIZECOLUMNS. Visual tanpa iterasi tidak berubah. Iterasi atas tabel fakta (transisi semua kolom baris), FILTER dengan measure sebagai filter CALCULATE, dan iterasi bertingkat tetap ditolak: bentuk itu membutuhkan kunci gabungan atau himpunan yang bergantung pada measure, yang belum dapat diuji kebenarannya dengan cakupan yang sama.

## 54. Peninjauan dependensi (npm audit, November 2026)

`npm audit` melaporkan 10 temuan bertingkat *moderate* yang semuanya berasal dari satu kerentanan: `minimatch` 7.0.0–11.0.0 (GHSA-g3hv-75wg-m249, *denial of service* lewat pola glob tertentu). Paket yang terdampak hanya alat pengembangan: `eslint` 10, `@eslint/js`, `@eslint/config-array`, dan rantai `typescript-eslint` 8.72 (`@typescript-eslint/*`). Tidak ada yang masuk ke berkas build produksi, dan pola glob yang diproses berasal dari konfigurasi repo sendiri, bukan dari masukan pengguna, sehingga risikonya rendah.

| Paket | Tingkat | Dipakai di produksi | Status |
|---|---|---|---|
| `minimatch` 10.2.6 (transitif) | moderate | tidak (lint) | Ditunda. Semua rilis 10.x terdampak; versi yang diperbaiki (11.0.1+) adalah major dan berada di luar rentang yang diminta `eslint`/`typescript-eslint`. |
| `eslint` 10.14, `@eslint/js` 10.0, `@eslint/config-array` 0.23 | moderate (lewat `minimatch`) | tidak | Ditunda. `npm audit fix --force` menurunkan `eslint` ke 9.39 (major, mundur) dan tidak dipakai. Diperbarui begitu `eslint` merilis versi yang memakai `minimatch` 11. |
| `typescript-eslint` 8.72 dan `@typescript-eslint/*` | moderate (lewat `minimatch`) | tidak | Ditunda dengan alasan yang sama; perbaikan yang ditawarkan audit (8.36) adalah turun versi. |

Pembaruan yang aman dan diterapkan (seluruh test, lint, typecheck, build, dan e2e hijau): `tailwindcss` dan `@tailwindcss/vite` 4.3.4 → 4.3.5 (patch), `zustand` 5.0.16 → 5.1.0 (minor). Yang sengaja tidak dinaikkan: `@playwright/test` (dipin sama dengan Chromium yang terpasang, butir 1), `typescript` 7 (`typescript-eslint` belum mendukung), `@types/node` 26 (mengikuti Node 22 di CI), dan `apache-arrow` 21 (major; harness test DuckDB memakai salinan Arrow sendiri dan format IPC data tertanam perlu diuji ulang).

## 55. Pemuatan malas visual dan uji performa 1 juta baris

**Pemuatan malas.** Komponen visual berbasis ECharts (kartu/KPI, batang/kolom/garis/area, pai, sebar, waterfall, funnel, gauge, treemap, heatmap, peta) dimuat dengan `React.lazy` dari `VisualFrame`, dengan *spinner* yang sama dengan pemuatan data sebagai *fallback*. `EChart.tsx` hanya mendaftarkan komponen bersama (grid, tooltip, legenda, aria, renderer kanvas); setiap modul visual mendaftarkan jenis grafiknya sendiri (`registerCharts`), sehingga kode peta, treemap, gauge, dan lainnya hanya diunduh saat visual itu tampil. `FunnelChart` tidak lagi didaftarkan karena funnel memakai seri `custom` (butir 35). Tabel, matriks, dan slicer tetap dimuat langsung karena ringan dan tidak memakai ECharts. Test e2e tidak berubah karena sudah menunggu `data-chart-ready`.

| Berkas build | Sebelum | Sesudah |
|---|---|---|
| Bundel utama `index-*.js` | 1.884,5 kB (568,4 kB gzip) | 1.156,3 kB (324,4 kB gzip) |
| Potongan ECharts bersama `EChart-*.js` | (di bundel utama) | 491,2 kB (166,7 kB gzip), dimuat saat grafik pertama tampil |
| Potongan visual terbesar | (di bundel utama) | peta 45,7 kB, treemap 37,2 kB, kolom/garis 21,3 kB, pai 18,9 kB |

**Uji performa.** `src/test/perf.test.ts` membangkitkan data sintetis (penjualan 3 tahun, 200 produk, 100 toko, kalender ditandai, *sort by column* nama bulan) di DuckDB-WASM varian Node (engine yang sama dengan browser), menjalankan transformasi, *time intelligence* (YTD, tahun lalu, YoY dengan VAR, *context transition*), YTD harian, waterfall, treemap bertingkat, heatmap, funnel, gauge, pai dengan "Lainnya", matriks dengan subtotal dan format kondisional dari *measure* lain, serta tanggal relatif + Top N di panel Filter dengan evaluasi format kondisional di klien. Setiap langkah juga memeriksa angka terhadap agregasi SQL langsung. Di suite biasa dijalankan dengan 100.000 baris dan batas waktu longgar (minimal 20 detik per langkah) agar tidak rapuh; pengukuran penuh dengan `npm run perf` (1.000.000 baris, `NUSABI_PERF_DETAIL=1` mencetak waktu setiap query).

Hasil 1.000.000 baris (ms, satu kali jalan di lingkungan pengembangan; urutan besarnya stabil antarjalan):

| Langkah | Sebelum | Sesudah |
|---|---:|---:|
| Transformasi: filter baris + kolom kalkulasi (materialisasi 1 juta → ±800 ribu baris) | 241 | 273 |
| Kolom per tahun: Sales, YTD, tahun lalu, YoY (VAR), rata-rata bulanan (*context transition*) | 212 | 177 |
| Garis YTD harian 2024 (366 baris visual) | 607 | 23 |
| Waterfall kategori dengan subtotal pulau | 84 | 92 |
| Treemap kategori → subkategori → produk | 36 | 42 |
| Heatmap nama bulan (urut nomor bulan) × kategori | 75 | 83 |
| Funnel / gauge | 31 / 5 | 29 / 4 |
| Pai 200 produk dengan "Lainnya" (5 teratas) | 139 | 137 |
| Matriks 2 level baris × tahun, subtotal, format kondisional dari *measure* lain (13 query) | 520 | 501 |
| Panel Filter: tanggal relatif + Top N 50 produk | 28 | 33 |
| Tabel produk × kota dengan filter di atas | 32 | 34 |
| Evaluasi format kondisional di klien (± 5.000 baris) | 1 | 1 |

Satu-satunya hambatan yang menonjol adalah YTD harian: setiap baris fakta di-*join* dengan himpunan tanggal sampai 366 kali. Perbaikannya agregasi awal di *planner* (`preAggregate`): bila grup atom memakai filter dinamis dan semua atomnya SUM/COUNT/COUNTROWS/MIN/MAX atas kolom tabel rumah, tabel rumah dikelompokkan dulu menurut kolom yang dibutuhkan konteks (kunci dan filter pada tabel rumah, kolom tanggal, serta kunci relasi ke tabel yang di-JOIN), lalu nilai parsial digabung lagi (jumlah dari jumlah, jumlah dari hitungan, min dari min, maks dari maks). Hasilnya identik dengan query biasa (seluruh test *time intelligence* dan uji performa memeriksanya), dan YTD harian menjadi ±26 kali lebih cepat. Rata-rata dan DISTINCTCOUNT tidak dapat diuraikan dengan cara ini sehingga tetap memakai query biasa. Selisih kecil langkah lain antara dua kolom berada dalam variasi antarjalan. Matriks adalah jumlah 13 query kecil (3–90 ms) tanpa hambatan tunggal.

## 56. Format kondisional grafik memakai mesin format yang sama

Grafik memakai aturan, gradasi, rentang otomatis, dan query dasar `cf:main` yang sama dengan tabel (butir 26–28): `chartCf` mengikat format ke vektor nilai setiap baris hasil query utama, lalu renderer ECharts memberi warna per item data (`itemStyle.color`). Warna aturan memakai varian `scale` palet format kondisional (jenuh, diuji kontrasnya untuk tema terang/gelap), bukan varian `soft` yang dirancang untuk latar sel. Pengenal non-warna: pola `decal` ECharts berbentuk penanda aturan pada batang dan simbol titik berbentuk penanda pada garis/sebar, ditambah keterangan HTML di bawah grafik (dapat dibaca pembaca layar) dan baris tooltip. Pembentukan ini murni dan diuji dengan angka manual (`chartCf.test.ts`); query dasar hanya ditambahkan bila ada format dengan dasar measure lain, sehingga SQL grafik tanpa format tidak berubah. Alternatif `visualMap` ECharts ditolak karena warnanya dihitung ECharts dari nilai seri (tidak dapat memakai measure lain atau aturan berurutan) dan tidak memberi penanda bentuk.

## 57. Impor Excel, JSON, dan Parquet tanpa `eval` di bawah CSP produksi (T01)

**Akar masalah.** Data hasil parse JavaScript (Excel, JSON, Parquet) dimasukkan ke DuckDB sebagai tabel Arrow yang dibangun dengan `vectorFromArray`. Semua *builder* `apache-arrow` membuat fungsi pemeriksa nilai kosong dengan `new Function` (`builder/valid.mjs`), yang ditolak CSP `script-src 'self' 'wasm-unsafe-eval'`. Server pengembangan dan test Node tidak memakai CSP, dan e2e bawaan tidak mengimpor ketiga format itu.

**Opsi yang dipertimbangkan.**

| Opsi | Keputusan | Alasan |
|---|---|---|
| Menambah `'unsafe-eval'` ke CSP | ditolak | Melemahkan perlindungan XSS untuk seluruh aplikasi; dilarang aturan proyek. |
| Naik versi `apache-arrow` | ditolak | Versi terbaru (21.2.0, diperiksa dari *tarball* npm) masih memakai `new Function` di berkas yang sama. |
| Membangun vektor Arrow sendiri dengan `makeData` (tanpa *builder*) | tidak dipilih | Memperbaiki jalur impor, tetapi `Table` sendiri mengimpor `vectorFromArray`, sehingga kode `new Function` tetap ada di bundel dan jalur lain yang memakai *builder* tetap rapuh; pemeriksaan statis juga tidak dapat membedakannya. |
| Memasukkan data lewat teks CSV ke `read_csv` | ditolak | Tipe (tanggal, boolean, bilangan bulat besar) harus ditebak ulang dan membuka lagi masalah tafsir angka. |
| Penambalan build: modul `builder/valid.mjs` diganti versi tanpa `eval` | **dipilih** | Satu modul kecil (`src/engine/import/arrowValid.ts`) dengan semantik sama (kesamaan `===` seperti `case` pada `switch`, termasuk NaN dan *bigint*; diuji di `src/test/cspTanpaEval.test.ts`). Semua jalur *builder* Arrow menjadi aman, kode impor tidak berubah, dan ukuran bundel tidak bertambah (bundel utama 1.047,05 kB sebelum dan 1.046,95 kB sesudah). |

Plugin `nusabi:arrow-tanpa-eval` (`scripts/cspTanpaEval.ts`) mengganti modul itu saat build dan pada pra-bundel server pengembangan. Test Node tetap memakai modul asli karena dependensi tidak ditransformasi Vitest dan Node tidak menerapkan CSP.

**Pemeriksaan otomatis.** Dua lapis agar kebutuhan `eval` tidak masuk lagi diam-diam:

1. Plugin `nusabi:pemeriksa-eval` memindai setiap berkas JavaScript hasil build (termasuk worker DuckDB) untuk `eval(…)`, `(0, eval)`, `Function(…)`/`new Function(…)`, dan `setTimeout`/`setInterval` bertipe teks. Setiap kemunculan harus cocok dengan entri `IZIN` yang terikat pada nama berkas dan potongan kode di sekitarnya; selain itu build gagal dengan lokasi dan potongan kodenya. Izin saat ini hanya untuk kode pihak ketiga yang tidak berjalan di browser modern: cadangan `JSON.parse` di ECharts (peta), cadangan objek global core-js (dibawa canvg milik jsPDF), glue emscripten DuckDB (EM_ASM, `emscripten_run_script`, cabang Node.js), dan salinan *builder* Arrow di dalam worker DuckDB (berkas pihak ketiga yang disalin apa adanya; NusaBI tidak memakai jalur *builder* di worker).
2. Semua spec e2e memakai `test` dari `e2e/csp.ts`, yang menggagalkan test bila terjadi pelanggaran CSP (event `securitypolicyviolation` atau pesan konsol "Refused to …" dari halaman maupun worker). Spec `e2e/impor.spec.ts` mengimpor berkas Excel, JSON, dan Parquet kecil (`e2e/data/`, dibangkitkan `e2e/data/bangkit.py`) pada build produksi dengan CSP asli dan memeriksa nilainya di grid.

## 58. Error boundary bertingkat dengan pemulihan (T24, T30)

Galat render apa pun sebelumnya mengosongkan seluruh aplikasi karena tidak ada *error boundary*. Kini ada empat lapis (`src/ui/common/ErrorBoundary.tsx`): akar aplikasi (`main.tsx`), isi tampilan Laporan/Data/Model, setiap dialog (impor, simpan, hubungkan ulang), dan setiap visual (seluruh bingkai di `Canvas`, serta isi visual di dalam bingkai sehingga judul dan menu hapus tetap tersedia). Lapis yang lebih dalam menangkap lebih dulu, sehingga satu visual yang rusak tidak memengaruhi visual lain.

Store model dan laporan tidak ikut rusak oleh galat render, sehingga pemulihan tidak membutuhkan cadangan terpisah: fallback tampilan menawarkan **Coba lagi**, **Urungkan perubahan terakhir** (bila ada riwayat), dan **Simpan laporan…**; fallback akar menawarkan **Simpan laporan (dengan data)** langsung, **Coba lagi**, dan **Muat ulang** (peringatan `beforeunload` tetap berlaku bila ada perubahan belum disimpan). Boundary pulih sendiri saat kuncinya berubah: tampilan saat pengguna berpindah tampilan, visual saat konfigurasi atau data visual berubah. Galat tetap dicatat di konsol. Boundary bukan pengganti perbaikan akar masalah: T24 dan T30 diperbaiki di sumbernya (butir 59 dan asumsi 136), boundary adalah lapis terakhir.

E2E `e2e/ketahanan.spec.ts` menyuntikkan galat dari luar aplikasi (format nomor baris grid melempar galat saat dirender), memeriksa fallback tampilan Data muncul dengan header dan tombol simpan tetap tersedia, lalu **Coba lagi** memulihkan grid dengan laporan yang utuh.

## 59. Tata letak kanvas: store sebagai sumber kebenaran di luar seret/ubah ukuran (T24)

**Akar masalah.** `react-grid-layout` 2 menyimpan tata letak internal yang disinkronkan dari props di dalam efek, lalu memanggil `onLayoutChange` setiap kali tata letak internal itu berubah, termasuk saat perubahan itu hanya hasil sinkronisasi props. Canvas menulis setiap laporan itu kembali ke store. Saat visual digeser dengan panah beruntun, props berubah lebih cepat daripada grid menyinkronkan diri: grid melaporkan posisi lama (x = 2) sesudah store sudah di posisi baru (x = 3), Canvas menulis x = 2, grid menyinkronkan ke props x = 2 sementara tata letak internalnya baru saja menjadi x = 3 dan melaporkannya, dan seterusnya. Ping-pong ini terekam dengan log sementara (x bergantian 2 dan 3 tanpa akhir) dan berakhir dengan React #185 (*maximum update depth exceeded*) karena pembaruan store bersifat sinkron. Satu tekan, atau tekan berjeda, tidak memicunya, sehingga uji lapangan kadang lolos; enam tekan tanpa jeda memicunya dengan andal di Chromium.

**Perbaikan.** Di luar seret dan ubah ukuran dengan tetikus, laporan grid tidak lagi ditulis ke store. Canvas menghitung pemadatan vertikal tata letak store saat ini dengan fungsi yang sama dengan grid (`correctBounds` dan `verticalCompactor` dari `react-grid-layout/core`, di `src/ui/report/canvasLayout.ts`) dan hanya menulis bila hasilnya berbeda. Pemadatan bersifat idempoten, sehingga store konvergen dalam satu penulisan berapa pun lag grid. Saat diseret atau diubah ukurannya, laporan grid tetap ditulis apa adanya karena itu keputusan pengguna. Perilaku yang terlihat tidak berubah: visual yang tertimpa tetap didorong ke bawah dan geser beruntun tetap satu langkah undo. Alternatif yang ditolak: membandingkan laporan grid dengan props sebelumnya (masih rapuh terhadap lag lebih dari satu langkah) dan mematikan pemadatan grid (mengubah tata letak laporan lama).

Test: `canvasLayout.test.ts` (gema yang tertinggal tidak ditulis, tekan beruntun konvergen) dan `e2e/ketahanan.spec.ts` (enam panah kanan beruntun, lalu bawah dan atas, tanpa fallback boundary; slicer berada di bawah kartu; satu undo memulihkan posisi awal).

## 60. Tafsir angka teks: format eksplisit, otomatis yang konservatif, dan laporan nilai bertafsir ganda (T02, T03, T11)

Nilai seperti `12.500` bermakna 12.500 menurut format Indonesia dan 12,5 menurut format internasional. Sebelumnya impor CSV dan Ubah tipe memakai CAST DuckDB (titik desimal) tanpa peringatan, sehingga harga dan stok dapat bergeser seribu kali (T02) dan `2.300` menjadi 2,3 tanpa masuk laporan (T03).

**Impor CSV (T02).** Pratinjau memeriksa teks mentah setiap kolom (`all_varchar`). Kolom bermakna ganda bila ada nilai berbentuk `d.ddd` dan semua nilai tidak kosong berbentuk ribuan bertitik atau bilangan bulat polos. Bila ada, dialog menampilkan kotak "Tafsir angka perlu dipastikan" dengan dua pilihan berlabel contoh (`"12.500" = 12.500` atau `= 12,5`), pratinjau langsung mengikuti pilihan, dan setelah impor muncul notifikasi tafsir yang dipakai. Pilihan dibekukan sebagai `decimalSeparator` di opsi impor, sehingga membuka ulang laporan memberi angka yang sama. Bawaan saat pengguna belum memilih: pemisah ribuan bila berkas berpemisah titik koma dan tidak ada angka lain di berkas yang memastikan titik desimal (mis. `1.5`, `0.125`); selain itu titik desimal (asumsi 138). Laporan lama selalu menyimpan pemisah desimal yang terdeteksi saat diimpor, dan jalur buka ulang tidak menjalankan deteksi, jadi angka laporan lama tidak berubah.

**Biaya pemeriksaan pada berkas besar.** Hasil pemeriksaan berlaku untuk seluruh berkas, karena satu nilai `12.500` di baris mana pun mengubah tafsir kolomnya. Pemeriksaan dihitung bertahap: 100 ribu baris pertama menyingkirkan kolom yang sudah memuat nilai lain (kolom itu pasti tidak bermakna ganda) dan sering sudah menemukan bukti desimal bertitik; hanya kolom sisanya yang dipindai sampai akhir berkas, dan bukti desimal di kolom lain dicari sampai akhir hanya bila menentukan bawaan (berkas titik koma tanpa bukti di sampel). Pada CSV 3 juta baris (200 MB, empat kolom bilangan bulat) pratinjau di Chromium turun dari 10 detik (pemindaian penuh semua kolom) menjadi 4,9 detik; sebelum Sub-fase 2E pratinjau 0,9 detik karena tidak memeriksa apa pun di luar sampel *sniffer*. Pemeriksaan sampel saja ditolak karena dapat melewatkan `12.500` di akhir berkas dan membuat nilainya bergeser seribu kali tanpa peringatan.

**Ubah tipe (T03, T11).** Konversi teks ke angka kini memakai tafsir eksplisit (`src/engine/import/numbers.ts`): titik desimal (`1234.5`), Indonesia (`1.234,5`), atau internasional (`1,234.5`). Format lokal juga membaca mata uang (Rp, IDR, US$, $, USD, €, EUR) di depan atau belakang, persen (`12,5%` = 0,125), tanda plus/minus, dan, bila dicentang, kurung sebagai negatif. Dialog menyediakan "Otomatis" yang menghitung bukti dari seluruh kolom: format lokal hanya dipilih bila membaca **semua** nilai dan tidak ada nilai bertafsir ganda yang tidak dipastikan nilai lain (mis. `Rp 246.908` dipastikan oleh `Rp 9.013.922` di kolom yang sama). Kurung tidak pernah dipilih otomatis karena dapat berarti hal lain; bila kurung membuat semua nilai terbaca, dialog menampilkan saran dengan tombol **Pakai saran**. Selain itu dipakai titik desimal. Laporan konversi tetap menyebut nilai yang menjadi kosong dan kini juga nilai bertafsir ganda yang dibaca menurut format terpilih (mis. `25 nilai seperti "2.300" dibaca dengan titik sebagai desimal`). Bilangan bulat menolak pecahan (CAST DuckDB membulatkan `12.5` menjadi 13 tanpa galat).

**Kompatibilitas.** Tafsir yang dipilih disimpan di langkah "Ubah tipe" (`changes[].number`, format laporan 8). Langkah tanpa `number` (semua laporan lama dan langkah hasil migrasi v1) tetap memakai CAST DuckDB, sehingga angka laporan lama tidak berubah (diuji dengan fixture laporan contoh v7: isi, SQL, dan angka 86 query visual identik). Editor transformasi menampilkan dua peringatan baru untuk langkah lama: pecahan yang dibulatkan dan nilai `d.ddd` yang dibaca desimal; peringatan hanya tampil bila ada nilai yang terdampak. Baris Ubah tipe baru di editor memakai titik desimal yang ketat. Alternatif yang ditolak: mengubah CAST bawaan untuk semua langkah (mengubah angka laporan lama) dan memilih format Indonesia untuk semua kolom bertitik (menebak diam-diam).

## 61. ID panjang: BIGINT di DuckDB, teks digit di JavaScript bila melampaui 2^53 (T04, T05, T21)

**Akar masalah.** DuckDB menyimpan NIK 16 digit dan nomor rekening 18 digit sebagai BIGINT dengan persis, tetapi `arrowToResult` mengubah setiap `Int64` menjadi `Number`. Bilangan di atas 2^53 − 1 (9.007.199.254.740.991) tidak dapat diwakili persis oleh angka JavaScript, sehingga `9171172360065937` tampil `9171172360065936`, dua nomor rekening berbeda tampil sama, dan literal filter yang disusun dari label itu tidak lagi cocok dengan data (slicer memberi BLANK). Bilangan bulat di luar BIGINT (nomor resi 20 digit) dipilih DuckDB sebagai DOUBLE sehingga digit belakangnya hilang sejak impor.

**Representasi.** Di DuckDB kolom tetap BIGINT (urutan, perbandingan, dan relasi numerik tidak berubah). Di JavaScript, `exactInteger` mengembalikan angka bila nilainya aman dan teks digit bila tidak; `sqlLiteral` menulis teks digit apa adanya untuk kolom bilangan bulat, dan panel Filter menyimpan masukan digit panjang sebagai teks. Dengan begitu label sumbu, tabel, matriks, slicer, *cross-filter*, filter halaman, pilihan slicer yang tersimpan di laporan, dan data tertanam (Arrow IPC dari DuckDB) memakai digit yang tepat. Bilangan bulat yang aman tetap angka, sehingga laporan lama tidak berubah.

Alternatif yang ditolak: `bigint` di tipe `Scalar` (tidak dapat diserialkan JSON tanpa penanganan khusus di laporan, bookmark, dan riwayat, dan banyak jalur numerik perlu diubah), selalu teks untuk semua `Int64` (hitungan, tahun, dan kunci kecil kehilangan format angka), dan mengimpor semua kolom ID sebagai teks (mengubah tipe kolom laporan lama dan urutan numerik).

**Di luar BIGINT.** Dengan aturan impor 2 (`source.importRules`, format laporan 8), kolom CSV yang dibaca DuckDB sebagai DOUBLE tetapi seluruh nilainya bilangan bulat dan ada yang melampaui 2^63 dibaca ulang sebagai teks (kolom bernotasi ilmiah seperti `1e20` tetap angka), dan literal JSON bilangan bulat di atas 2^53 dibungkus kutip sebelum `JSON.parse` sehingga kolomnya menjadi teks. Dialog impor dan notifikasi sesudah impor menyebut kolomnya. Teks dipilih karena nilai seperti nomor resi adalah pengenal, bukan besaran; HUGEINT ditolak karena jalur pratinjau dan hasil query mengubahnya menjadi DOUBLE. Laporan lama (tanpa `importRules`) membaca berkas dengan aturan lama agar angka dan tipe tidak berubah.

**Batas yang tetap.** Hasil agregasi angka (SUM, AVERAGE) di atas 2^53 ditampilkan sebagai angka pendekatan 15 sampai 17 digit penting, sama dengan Excel. MIN/MAX atas kolom ID memberi digit persis sebagai teks (tanpa format angka). Slicer rentang angka tidak berguna untuk kolom ID panjang. Excel sendiri hanya menyimpan 15 digit penting untuk sel angka, jadi ID panjang di Excel harus berupa teks; Parquet INT64 dibaca persis.

## 62. Data tertanam dikodekan di Web Worker (T29)

Pengukuran pada 3 juta baris (260 MB Arrow IPC) di Chromium menunjukkan bahwa tugas panjang 6,5 detik berasal dari gzip lewat `CompressionStream` di thread utama: walau data diberikan per 1 MB, kompresi tetap dijalankan sebagai satu tugas. Base64 sekaligus (2,3 detik) dan `JSON.stringify` atas payload (0,5 detik) menambah jeda.

Perubahan: `exportIPC` mengambil byte Arrow IPC langsung dari worker DuckDB (`runQuery` lewat `useUnsafe`) dan mengubah format file menjadi format stream tanpa salinan (`src/engine/arrowIpc.ts`: potong magic dan footer, tambah penanda akhir bila belum ada), sehingga tabel Arrow tidak dibangun lalu diserialkan ulang di thread utama. Gzip dan base64 dikerjakan di Web Worker modul (`src/report/encodeWorker.ts`, dimuat dari origin yang sama sehingga lolos `worker-src 'self'` dan pemeriksa `eval`), dengan buffer dipindahkan tanpa salinan. Berkas laporan disusun sebagai bagian-bagian Blob (`reportFileBlob`), sehingga payload base64 tidak disalin oleh `JSON.stringify`; hasilnya identik byte demi byte dengan `JSON.stringify(file)` (diuji). Di lingkungan tanpa Worker (test Node) jalur lama dipakai.

Hasil: tugas terpanjang thread utama saat menyimpan 3 juta baris turun dari 6,0 sampai 6,8 detik menjadi 0,54 detik; waktu total tidak berubah berarti. Membuka laporan dengan data tertanam besar (base64 ke byte di thread utama) belum dipindahkan ke worker. Alternatif yang ditolak: kompresi JavaScript murni di thread utama dengan jeda per potongan (lebih lambat dan menambah dependensi) dan menyimpan tanpa kompresi (berkas tiga kali lebih besar).

## 63. Ukuran build Sub-fase 2E

| Berkas build | Sebelum 2E (commit `36d5ce3`) | Sesudah 2E |
|---|---|---|
| Bundel utama `index-*.js` | 1.047,04 kB (292,49 kB gzip) | 1.109,12 kB (311,84 kB gzip) |
| Worker pengodean `encodeWorker-*.js` | (tidak ada) | 0,5 kB, dimuat saat menyimpan dengan data |
| Seluruh `dist/` | 40,07 MB (38,2 MiB) dalam 47 berkas | 40,13 MB (38,3 MiB) dalam 48 berkas; berkas terbesar 20 MiB (potongan WASM), tidak ada yang di atas 25 MiB |

Angka diambil dari keluaran `vite build`. Perbaikan T01 sendiri tidak menambah ukuran (modul pengganti Arrow lebih kecil dari aslinya). Kenaikan bundel utama 62 kB (19 kB gzip, sekitar 6%) berasal dari fitur Sub-fase 2E yang dimuat bersama tampilan Data dan dialog impor: tafsir angka dan tanggal, deteksi tata letak lembar, *error boundary*, penerjemah galat, lapisan teks PDF, dan teks antarmuka baru dalam dua bahasa. Tidak ada dependensi besar baru: `fflate` (pembaca sheet tersembunyi) sudah menjadi dependensi `read-excel-file` dan dimuat malas bersama pembaca Excel.

## 64. Statistik robust untuk anomali dan *insight*: median bergerak dan skor-z termodifikasi

Kebutuhan dari rencana Fase 3: perubahan besar, titik pencilan, dan kontributor utama yang menyebut metode, ambang, dan angkanya sehingga dapat diverifikasi. Metode dipilih menurut tiga syarat: dapat dihitung ulang pembaca dari angka yang ditampilkan, tidak terganggu oleh pencilan yang sedang dicari, dan tetap bekerja pada deret pendek (24 bulan) maupun deret harian yang bernilai bulat.

| Opsi | Keputusan | Alasan |
|---|---|---|
| Skor-z biasa (rata-rata dan simpangan baku seluruh deret) | ditolak | Rata-rata dan simpangan baku ikut tertarik oleh pencilan itu sendiri, sehingga lonjakan tunggal dapat menyembunyikan dirinya; tren naik membuat ujung deret selalu ditandai. |
| Rata-rata bergulir ± k × simpangan baku jendela sebelumnya | ditolak | Titik awal sebanyak lebar jendela tidak dapat dinilai, dan anomali sebelumnya membesarkan simpangan baku jendela berikutnya. |
| Dekomposisi musiman (mis. STL) | ditunda | Butuh sedikitnya dua musim penuh dan parameter tambahan; kartunya sulit dijelaskan dengan satu kalimat. Dicatat sebagai *backlog*. |
| Model terlatih seperti SR-CNN (dipakai deteksi anomali Power BI) | ditolak | Hasilnya tidak dapat dihitung ulang pembaca dan modelnya harus diunduh atau dijalankan di luar engine. |
| *Hampel identifier* dengan MAD per jendela | ditolak | MAD lima titik sering bernilai 0 untuk data bulat (jumlah transaksi harian), sehingga skala tidak stabil. |
| Median bergerak terpusat sebagai nilai harapan, skor-z termodifikasi (Iglewicz dan Hoaglin) atas seluruh residual | **dipilih** | Median bergerak mengikuti tren tanpa tertarik oleh lonjakan tunggal; median dan MAD seluruh residual memberi satu skala yang dapat disebut di kartu. Ambang 3,5 adalah nilai anjuran metode itu. MeanAD × 1,253314 dipakai bila MAD = 0. |

Pada data contoh, jumlah transaksi harian (731 titik, jendela 7) memiliki MAD residual 0 karena lebih dari separuh hari sama persis dengan median bergeraknya; skala MeanAD menandai satu hari (22 Desember 2024, 15 transaksi, harapan 11). Penjualan bulanan menandai Desember 2023 (skor-z 5,72). Perubahan besar memakai skor-z termodifikasi selisih antarperiode terhadap seluruh selisih, dan pencilan dimensi memakai skor-z termodifikasi nilai terhadap median semua nilai, sehingga ketiga jenis temuan memakai satu cara membaca yang sama.

## 65. Statistik dihitung di DuckDB atas hasil *planner*; kolom ordinal

Nilai *measure* selalu berasal dari *planner* dengan filter visual (termasuk slicer, *cross-filter*, kartu panel Filter, dan Top N), sehingga *measure* non-aditif dan *time intelligence* tetap benar. Statistik dihitung oleh satu query DuckDB yang membungkus query *planner* sebagai subquery (`src/insights/stats.ts`): median bergerak dengan `median(y) OVER (ORDER BY i ROWS BETWEEN h PRECEDING AND h FOLLOWING)`, selisih dengan `lag`, median dan MAD dengan agregat biasa, serta periode tahun lalu dengan *self-join* pada indeks periode. JavaScript hanya membaca hasil, memilih kartu, dan menghitung porsi serta persentase tampilan.

Urutan baris subquery tidak dijamin SQL, dan urutan sumbu dapat berasal dari *sort by column*. `PlanRequest.ordinal` menambahkan kolom `__nusabi_ord` = `row_number() OVER (ORDER BY …)` dengan ekspresi ORDER BY yang sama dengan hasil akhir (termasuk peta urutan kolom pengurut), dihitung sesudah WHERE dan sebelum LIMIT. Query lain tidak berubah karena kolom itu hanya ditambahkan bila diminta.

Implementasi acuan JavaScript (`src/test/robustReference.ts`) ditulis terpisah dan hanya dipakai test: 300 deret acak (termasuk nilai seri dan MAD = 0), fixture *time intelligence*, dan halaman Insight laporan contoh dibandingkan titik demi titik dengan hasil DuckDB. Alternatif menghitung statistik di JavaScript ditolak karena menyimpang dari rencana Fase 3 dan membuat dua jalur angka untuk deret yang sama.

## 66. Penyumbang perubahan: konteks sama dengan deret, nama query memuat pasangan periode

Nilai per dimensi untuk dua periode dapat diambil dengan menambahkan filter periode (mis. bulan ∈ {11, 12}). Cara itu ditolak karena mengubah hasil *measure* yang membaca filter luar: `DIVIDE([Total], CALCULATE([Total], ALLSELECTED()))` akan memakai penyebut dua bulan, bukan seluruh filter visual. Query kontribusi memakai kunci [kunci periode, dimensi] dengan filter visual yang sama tanpa filter tambahan, lalu memilih baris kedua periode di DuckDB (`contributionSql`). Konteks setiap nilai sama dengan titik deret ditambah nilai dimensi, sehingga jumlah selisih semua nilai sama dengan selisih total untuk *measure* aditif dan selisihnya dilaporkan untuk *measure* tidak aditif. Batas 50.000 baris per dimensi menjaga ukuran query.

Pasangan periode bergantung pada hasil deret, sehingga query kontribusi dijalankan sebagai query lanjutan (`followUp`). Pilihan "Jelaskan" adalah opsi *runtime* yang tidak mengubah SQL query utama; tanda tangan `useVisualData` kini memuat opsi *runtime* agar query lanjutan dijalankan ulang. Nama query kontribusi memuat kunci kedua periode, sehingga selama query baru berjalan kartu tidak memakai hasil pasangan sebelumnya (kartu menampilkan "Menghitung penyumbang perubahan…").

## 67. Ukuran build dan performa Sub-fase 3A

| Berkas build | Sesudah 2E | Sesudah 3A |
|---|---|---|
| Bundel utama `index-*.js` | 1.109,12 kB (311,84 kB gzip) | 1.129,52 kB (317,21 kB gzip) |
| Visual Insight `InsightVisual-*.js` | (tidak ada) | 11,07 kB (3,91 kB gzip), dimuat saat visual Insight pertama tampil |
| Seluruh `dist/` | 40,13 MB dalam 48 berkas | 40,18 MB dalam 50 berkas; berkas terbesar 20 MiB (potongan WASM) |

Kenaikan bundel utama 20 kB (5 kB gzip) berasal dari penyusun SQL statistik dan query insight yang dipakai `VisualQueryBuilder`, pengaturan Analitik dan Insight di panel Format, dan teks antarmuka dalam dua bahasa. Tidak ada dependensi baru.

Performa (`npm run perf`, 1 juta baris sintetis, satu kali jalan di Node): visual Insight dengan deret bulanan 36 periode, tiga dimensi (8 kategori, 6 pulau, 200 produk), pencilan, dan penyumbang perubahan selesai dalam 320 ms untuk seluruh query termasuk query lanjutan; grafik garis harian 1.096 titik dengan deteksi anomali (jendela 7) 41 ms. Angka setiap titik diperiksa terhadap SQL langsung di test yang sama. Langkah Fase 2 lain tidak berubah berarti (mis. matriks dengan format kondisional 472 ms, sebelumnya 501 ms).

## 68. Folder dataset demo: data diuji, lisensi diperiksa, klaim README dikunci test

Permintaan: satu folder di repo yang menyediakan dataset demo dari fase sebelumnya, fase berjalan, fase yang direncanakan, dan data terbuka berbagai bidang. Folder `datasets/` berisi data sintetis (`datasets/sintetis`, dibangkitkan `scripts/datasets/bangkit-sintetis.mjs` dengan seed tetap) dan data terbuka (`datasets/terbuka`, diunduh `scripts/datasets/unduh-terbuka.mjs` dengan rentang waktu tetap), masing-masing dengan README dan `meta.json`, serta `katalog.json` yang disusun `scripts/datasets/katalog.mjs`. Data riwayat dirujuk dari tempat asalnya (asumsi 176).

Dataset demo hanya berguna bila terbuka mulus di aplikasi dan langkah demonya benar, jadi `src/test/datasets.test.ts` memeriksa tiga hal: setiap CSV diimpor dengan jalur impor aplikasi (pratinjau, opsi terdeteksi, aturan impor 2) dan harus memberi jumlah baris, nama kolom, dan tipe yang dicatat katalog tanpa jatuh ke teks semua; contoh *measure* di blok kode pertama README dibaca langsung dari README, dikompilasi, dan dibandingkan dengan SQL langsung; dan setiap temuan yang disebut README (anomali teratas, penyumbang perubahan, jumlah titik yang ditandai) dihitung ulang lewat `VisualQueryBuilder` dan statistik DuckDB yang sama dengan visual Insight. Pemeriksaan ini menemukan dua kesalahan pada draf README yang kemudian diperbaiki: contoh *measure* keuangan yang memfilter `Akun[kelompok]` di dalam `[Beban]` sehingga CALCULATE luar pada kolom yang sama ditimpa (semantik DAX) dan beban pokok ikut terhitung, serta klaim anomali curah hujan dan jumlah hari yang ditandai yang berasal dari *query* penjajakan dengan `row_number() OVER (ORDER BY 1)` (mengurutkan menurut konstanta, bukan kolom pertama).

Lisensi sumber terbuka diperiksa dari halaman resminya dan kutipannya ditulis di README (asumsi 177). Sumber yang syarat redistribusinya tidak dapat dipastikan tidak dipakai (mis. data stasiun cuaca dengan pembatasan WMO, kumpulan data dengan lisensi nonkomersial). Folder `datasets/` berisi 38 berkas sebesar 3,6 MB (4,7 MB bila berkas riwayat yang dirujuk ikut dihitung); berkas terbesar 1,2 MB (katalog gempa).

## 69. Template diterapkan sebagai langkah transformasi pada tabel pengguna

Permintaan Fase 3: template laporan siap pakai (penjualan, keuangan, persediaan) yang memetakan kolom data pengguna ke model template lewat dialog pencocokan, dengan validasi tipe dan laporan kolom yang tidak cocok. Ada tiga cara membentuk tabel template dari data pengguna: menulis ulang data, membuat tabel turunan salinan, atau menambahkan langkah transformasi pada tabel pengguna. Cara ketiga dipilih. Langkah berlabel (ganti nama kolom, ubah tipe, kolom kategori, kolom turunan) terlihat dan dapat diubah di editor transformasi, laporan tersimpan tetap memuat ulang data dari berkas sumber dengan langkah yang sama, dan data tidak tersimpan dua kali. Dimensi yang dibentuk dari fakta menjadi tabel turunan (*group by*) sehingga ikut diperbarui bila data fakta berubah. Konsekuensinya, satu tabel pengguna hanya dapat menjadi sumber satu tabel template (asumsi 181) dan kolom yang bentrok nama diberi akhiran (asumsi 182).

Template ditulis dengan id internal, bukan nama, dan rujukan di ekspresi *measure* memakai penanda (`{c:sales.amount}`) yang diganti nama sesuai bahasa saat penerapan. Dengan begitu satu definisi menghasilkan model berbahasa Indonesia atau Inggris, dan test dapat memeriksa setiap rujukan secara statis. *Measure* punya beberapa varian ekspresi, dan visual yang sumur wajibnya kosong tidak dibuat, sehingga template tetap berguna untuk data yang tidak lengkap (mis. penjualan tanpa tabel toko, keuangan tanpa anggaran) tanpa menghasilkan visual galat.

Validasi berjalan di DuckDB atas data pengguna tanpa mengubahnya, dengan aturan yang sama dengan bagian lain aplikasi: kegagalan konversi dihitung dengan fungsi yang dipakai Ubah tipe, tafsir angka teks dengan kebijakan dialog impor, dan relasi dengan pemeriksaan dialog relasi. Hasilnya dibagi menjadi galat yang menghalangi penerapan dan peringatan yang ditampilkan bersama contoh nilai.

## 70. Validasi, rencana, dan penerapan template sebagai modul murni dengan rollback

`src/templates` tidak menyentuh store aplikasi: `validateMapping` menerima engine query, `planTemplate` adalah fungsi murni yang menghasilkan metadata tabel, relasi, *measure*, dan halaman, dan `materializePlan` menjalankan rencana pada engine materialisasi. Pemisahan ini membuat seluruh alur dapat diuji di Node dengan DuckDB dan jalur impor aplikasi (`src/test/importNode.ts`) pada enam dataset, termasuk tiga dataset riil yang angkanya dibandingkan dengan total resmi sumbernya (608 nilai World Bank, 520 stok mingguan EIA). `src/app/templates.ts` hanya memasang hasilnya ke store.

Penerapan mengubah tabel fisik (data mentah dipisahkan, tabel hasil dibangun ulang, tabel baru dibuat) sebelum store diperbarui. Bila satu langkah gagal, `materializePlan` membuang tabel baru, mengembalikan data mentah ke nama fisik semula, dan membangun ulang tabel yang sempat terdampak dengan metadata lama, lalu galatnya diteruskan ke pengguna. Test memalsukan kegagalan saat tabel tanggal dibuat dan memeriksa bahwa daftar tabel fisik serta isi dan skema setiap tabel pengguna sama dengan sebelum penerapan; tanpa rollback test itu gagal. Riwayat *undo* tidak mencakup tabel fisik, sehingga penerapan yang berhasil mengosongkan riwayat (asumsi 189).

## 71. Ukuran build Sub-fase 3B

| Berkas build | Sesudah 3A | Sesudah 3B |
|---|---|---|
| Bundel utama `index-*.js` | 1.129,52 kB (317,21 kB gzip) | 1.144,10 kB (321,49 kB gzip) |
| Dialog template `TemplateDialog-*.js` | (tidak ada) | 74,51 kB (21,00 kB gzip), dimuat saat dialog template pertama dibuka |
| Seluruh `dist/` | 40,18 MB dalam 50 berkas | 42,13 MB dalam 55 berkas; berkas terbesar tetap 20 MiB (potongan WASM) |

Definisi template, perencana, validasi, dan dialog dimuat malas: tanpa itu bundel utama naik menjadi 1.217,56 kB (341,70 kB gzip). Kenaikan bundel utama yang tersisa (sekitar 15 kB) berasal dari teks antarmuka template dalam dua bahasa, yang dipakai juga oleh menu dan layar kosong. Data contoh template (CSV Online Retail II 1,6 MB, realisasi APBD 151 kB, arus minyak mingguan 101 kB, dan tiga berkas kecil) disalin ke `dist/assets` sebagai aset statis dan baru diunduh saat tombol **Coba dengan data contoh** ditekan. Tidak ada dependensi baru.

## 72. Asisten lewat Pages Function dengan Anthropic API; handler murni

Permintaan Fase 3: asisten bahasa alami dengan lapisan penyedia yang dapat diganti, tanpa kunci di sisi klien, yang menerjemahkan pertanyaan menjadi *measure* atau visual dalam bahasa *measure* NusaBI; setiap usulan harus dapat diperiksa dan dijalankan engine yang sama sebelum dipakai. Penyedianya Anthropic API, sesuai persetujuan pemilik proyek. NusaBI sebelumnya sepenuhnya statis, dan asisten menambah satu Pages Function (`functions/api/asisten.ts`) di proyek Pages yang sama. Dengan begitu origin tetap sama (CSP `connect-src 'self'` tidak berubah), Cloudflare Access yang melindungi aplikasi juga melindungi `/api/asisten`, dan kunci API disimpan sebagai *secret* Pages yang tidak pernah sampai ke browser. Aplikasi tetap dapat disajikan hosting statis lain; di sana asisten menyatakan dirinya tidak tersedia (asumsi 203).

Logika server ada di `src/assistant/server/handler.ts` sebagai fungsi murni atas `Request` dan `Response`, dengan klien *messages* yang dapat disuntikkan. Fungsi yang sama dipakai Pages Function, *middleware* server pengembangan Vite (kunci dari variabel lingkungan `ANTHROPIC_API_KEY`), dan test unit dengan klien tiruan, sehingga validasi permintaan, pemetaan galat, dan pembacaan jawaban diuji tanpa jaringan. Kontrak permintaan dan jawaban (`src/assistant/contract.ts`, versi 1) dipakai bersama oleh klien dan server: server memeriksa metode, tipe konten, ukuran, dan bentuk isi sebelum memanggil model, lalu memeriksa ulang jawaban model terhadap kontrak. Lapisan penyedia yang dapat diganti diwujudkan di batas kontrak ini. Klien hanya mengenal `/api/asisten`, sehingga penyedia lain cukup mengganti handler server tanpa mengubah pemeriksaan di browser.

Bundel Functions diperiksa dengan `wrangler pages functions build` (wrangler 4.171.0) dan dijalankan di workerd dengan `wrangler pages dev` tanpa *flag* `nodejs_compat`. Modul termuat, status dan permintaan tanpa kunci dijawab sesuai kontrak, dan permintaan dengan kunci palsu ditolak Anthropic API lalu dipetakan menjadi `serverAuth`. Bundel berukuran 1,5 MB (235 KB gzip). Galat bertipe SDK dipetakan ke kode yang dijelaskan antarmuka (kunci salah, batas permintaan, layanan sibuk, koneksi putus), dan rincian galat dari API tidak diteruskan ke browser.

## 73. Usulan terstruktur yang diperiksa di browser; parameter permintaan

Model diminta mengembalikan satu objek JSON menurut skema `PROPOSAL_SCHEMA` lewat *structured outputs* (`output_config.format`), sehingga jawaban selalu dapat diurai; pilihan yang terbatas (format, jenis visual, bagian tanggal) ditulis sebagai `enum`. Jawaban yang tetap tidak lolos `parseProposal` dilaporkan sebagai `invalidOutput`. Model menulis ekspresi dalam bahasa *measure* NusaBI, dan ekspresi itu dikompilasi `MeasureCompiler` yang sama dengan editor *measure* terhadap model draf (model ditambah *measure* usulan). Tidak ada SQL dari model yang dijalankan, dan usulan yang lolos pemeriksaan pasti dapat dihitung.

Pemeriksaan di browser (`src/assistant/check.ts` dan `run.ts`) mencakup nama *measure*, kompilasi, rujukan visual, sumur wajib, dan keberadaan nilai teks di data (asumsi 196). Masalahnya dikirim kembali satu kali (asumsi 197) dengan teks yang sama dengan yang dilihat pengguna, sehingga pengguna dan model menerima penjelasan yang sama. Model tidak menerima baris data, jadi pemeriksaan nilai teks adalah satu-satunya cara memperbaiki filter yang salah eja atau salah kolom (mis. "kopi" di `Produk[kategori]` yang seharusnya "Kopi" di `Produk[subkategori]`). Pilihan contoh nilai membantu mencegah kesalahan itu sejak usulan pertama.

Parameter permintaan: model pada konstanta `ANTHROPIC_MODEL`, `effort` `medium` (jawaban hanya berupa beberapa *measure* dan satu visual), `max_tokens` 16.000, tanpa parameter `thinking` (model ini selalu berpikir dan menolak `disabled`). Instruksi sistem bersifat tetap, tanpa tanggal atau data yang berubah, dan diberi `cache_control`; blok ringkasan model juga diberi `cache_control`, sehingga putaran perbaikan dan pertanyaan berikutnya atas model yang sama membaca awalan itu dari *cache*. Daftar fungsi di instruksi sistem diuji terhadap daftar fungsi kompilator, sehingga fungsi baru yang belum diajarkan ke model membuat test gagal. `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) diaktifkan: bila *classifier* keamanan menolak permintaan, API menjalankan ulang permintaan yang sama pada model pengganti yang direkomendasikan Anthropic dan mengembalikan jawabannya. Dialog menampilkan nama model dari jawaban API. Penolakan yang tetap terjadi (`stop_reason: "refusal"`) ditampilkan beserta penjelasannya bila ada, dan jawaban yang terpotong (`max_tokens`) dilaporkan tanpa diurai.

`src/assistant/assistant.test.ts` memakai 13 pertanyaan set evaluasi `datasets/sintetis/tanya-jawab-nusamart` dengan usulan tiruan berisi ekspresi acuan. Setiap usulan melewati alur penuh (ringkasan model, pemeriksaan, pratinjau) atas laporan contoh di DuckDB, dan nilainya harus sama dengan jawaban yang dihitung pembangkit langsung dari CSV. Test ini menguji jalur pemeriksaan dan perhitungan; mutu jawaban model tidak diukur di sini. Evaluasi dengan panggilan Anthropic API sungguhan belum dijalankan karena membutuhkan kunci dan berbiaya (kandidat *backlog*).

## 74. Ukuran build Sub-fase 3C dan dependensi baru

| Berkas build | Sesudah 3B | Sesudah 3C |
|---|---|---|
| Pemuatan awal (entri `index-*.js` dan *chunk* yang dimuat bersamanya) | 1.273,53 kB (362,55 kB gzip) dalam 5 berkas | 1.283,68 kB (366,94 kB gzip) dalam 9 berkas |
| Entri `index-*.js` | 1.144,10 kB (321,49 kB gzip) | 709,91 kB (203,91 kB gzip) |
| Dialog asisten `AssistantDialog-*.js` | (tidak ada) | 21,14 kB (7,14 kB gzip), dimuat saat dialog asisten pertama dibuka |
| Seluruh `dist/` | 42,13 MB dalam 55 berkas | 42,16 MB dalam 60 berkas; berkas terbesar tetap 20 MiB (potongan WASM) |

Dialog asisten dimuat malas dan memakai modul yang juga dipakai bundel utama (layanan query, store model dan laporan, kamus teks). Rolldown memindahkan modul bersama itu dari entri ke *chunk* `services-*.js` (432,71 kB), `registry-*.js`, `Icon-*.js`, dan `preload-helper-*.js` yang dimuat bersama entri, sehingga entri mengecil tetapi jumlah yang diunduh saat aplikasi dibuka hampir tetap: naik 10,15 kB (4,39 kB gzip), terutama teks antarmuka asisten dalam dua bahasa dan tombol di header. Kontrak, pemeriksaan usulan, dan dialog ada di *chunk* dialog.

Dependensi baru: `@anthropic-ai/sdk` 1.17.0 (versi dikunci tepat) beserta enam dependensi turunannya (`@opentelemetry/api`, `@stablelib/base64`, `fast-sha256`, `json-schema-to-ts`, `standardwebhooks`, `ts-algebra`). SDK hanya diimpor kode server (`src/assistant/server`, `functions/`, dan *middleware* pengembangan di `vite.config.ts`). Bundel klien tidak memuatnya; hal ini diperiksa dengan mencari nama paket dan host API di `dist/`. Hasil `npm audit` sama sebelum dan sesudah SDK ditambahkan (11 temuan, tidak satu pun dari SDK). Ada dua temuan lama yang perlu ditindaklanjuti terpisah. Pertama, `dompurify` sampai 3.4.18 (*high*), dependensi `jspdf` untuk metode `html()` yang tidak dipakai NusaBI. Kedua, `cross-spawn` 7.0.0 sampai 7.0.6 (*critical*), dependensi alat lint, dan celahnya hanya berlaku di Windows. `npm audit fix` tersedia untuk keduanya, tetapi juga mengubah banyak isi *lockfile* lain, sehingga tidak digabung dengan sub-fase ini.

## 75. Penyedia kedua: DeepSeek API lewat `fetch`, dipilih per permintaan

Permintaan pemilik proyek: menambah penyedia gratis seperti DeepSeek di samping Anthropic. Dokumentasi resmi DeepSeek yang diperiksa pada 4 Desember 2026 menunjukkan DeepSeek API berbayar dengan saldo prabayar dan tidak menyebut kuota gratis, tetapi tarifnya jauh lebih rendah (rincian di `docs/DEPLOY.md` bagian 5.2). DeepSeek tetap ditambahkan sebagai penyedia kedua. Varian `:free` di OpenRouter (50 permintaan per hari untuk akun tanpa kredit) tidak dipakai, karena ketersediaan model DeepSeek gratis di sana tidak dapat dipastikan dan jalur itu menambah satu pihak ketiga lagi.

Lapisan penyedia yang disiapkan di butir 72 diwujudkan di server. `handler.ts` memeriksa permintaan dan memilih penyedia; `anthropic.ts` berisi kode Anthropic yang sebelumnya ada di handler tanpa perubahan parameter dan tetap menjadi satu-satunya pemakai `@anthropic-ai/sdk`; `deepseek.ts` memanggil `https://api.deepseek.com/chat/completions` dengan `fetch` standar; `reply.ts` berisi bentuk jawaban bersama; `prompt.ts` berisi instruksi sistem dan susunan pesan yang dipakai keduanya. DeepSeek tidak memakai SDK: API-nya berupa HTTP JSON yang terdokumentasi, `fetch` tersedia di Workers tanpa `nodejs_compat`, dan tidak ada dependensi baru. Penyedia lain dapat ditambahkan dengan pola yang sama: satu modul yang mengembalikan `ProviderReply`, satu entri di `ASSISTANT_PROVIDERS` dan `PROVIDER_SECRETS`, dan teks `assistant.provider.<id>`.

Kontrak naik ke versi 2 (asumsi 211). Browser memilih penyedia per permintaan dari daftar yang dilaporkan GET `/api/asisten`, dan tidak ada peralihan otomatis antarpenyedia (asumsi 206).

Parameter DeepSeek: model bawaan `deepseek-flash`, karena `deepseek-chat` dan `deepseek-reasoner` sudah dipensiunkan pada Juli 2026; `DEEPSEEK_MODEL` disediakan agar pergantian nama model berikutnya tidak membutuhkan perubahan kode. *Thinking mode* dipakai dengan `reasoning_effort` `high` (bawaan API; nilai `medium` dipetakan API ke `high`), karena menulis ekspresi bahasa *measure* yang lolos kompilasi membutuhkan penalaran. DeepSeek tidak mendukung *structured outputs* berskema, hanya `response_format` `json_object` yang mensyaratkan kata "json" dan contoh bentuk jawaban di prompt. Skema `PROPOSAL_SCHEMA` dan satu contoh jawaban ditulis di akhir instruksi sistem, dan test memastikan contoh itu lolos `parseProposal`. Properti yang tidak ada dilengkapi sebelum `parseProposal` (asumsi 208), sedangkan nilai bertipe salah tetap ditolak. Jawaban yang tidak dapat diurai tidak dicoba ulang di server, agar satu putaran tetap satu permintaan seperti pada Anthropic dan jumlah permintaan di dialog sesuai tagihan. DeepSeek tidak punya *refusal fallback*; `content_filter` dilaporkan sebagai penolakan.

Pengujian: `handler.test.ts` menguji isi permintaan DeepSeek (urutan pesan untuk *context caching*, mode JSON, *thinking*, model dari variabel), pembacaan jawaban (pemakaian token, baris kosong *keep-alive* sebelum JSON, pagar kode, properti yang dilengkapi, isi kosong), pemetaan setiap kode galat HTTP dan `finish_reason`, serta pemilihan penyedia, semuanya dengan `fetch` tiruan. E2E Playwright menguji pilihan penyedia di dialog, catatan privasi DeepSeek, galat saldo, dan pilihan yang diingat. Function dijalankan di workerd dengan `wrangler pages dev` (Wrangler 4.171.0) memakai kunci palsu: GET melaporkan kedua penyedia, dan permintaan DeepSeek sampai ke `api.deepseek.com`, ditolak dengan 401, lalu dipetakan menjadi `serverAuth`. Panggilan dengan kunci DeepSeek sungguhan belum dijalankan, sehingga dua hal belum terverifikasi: apakah DeepSeek menerima kombinasi *thinking mode* dan `json_object` tanpa galat 400/422, dan mutu usulannya atas set tanya-jawab NusaMart. Keduanya perlu diuji pertama kali setelah kunci dipasang (kandidat *backlog*).

## 76. Ukuran build setelah penyedia DeepSeek

| Berkas build | Sesudah 3C | Sesudah penyedia DeepSeek |
|---|---|---|
| Entri `index-*.js` | 709,91 kB (203,91 kB gzip) | 709,91 kB (203,91 kB gzip) |
| *Chunk* `services-*.js` (memuat teks antarmuka dua bahasa) | 432,71 kB | 434,31 kB (118,66 kB gzip) |
| Dialog asisten `AssistantDialog-*.js` | 21,14 kB (7,14 kB gzip) | 22,84 kB (7,66 kB gzip) |
| Seluruh `dist/` | 42,16 MB dalam 60 berkas | 42,17 MB dalam 60 berkas |
| Bundel Pages Function (`wrangler pages functions build`) | 1,5 MB (235 KB gzip) | 1.435.303 byte (229.639 byte gzip) |

Tidak ada dependensi baru. Kode server tetap di luar bundel klien: `dist/` tidak memuat `@anthropic-ai`, `api.anthropic.com`, `api.deepseek.com`, maupun instruksi sistem DeepSeek (diperiksa dengan `grep` setelah build).

## 77. Varian gratis: model `:free` di OpenRouter

Permintaan pemilik proyek: menyediakan varian yang benar-benar gratis, dengan menerima batasannya (batas harian, satu pihak ketiga tambahan). Daftar model OpenRouter yang diambil pada 4 Desember 2026 memuat 470 model, termasuk 12 varian `:free`, dan tidak ada model DeepSeek gratis. Penyedia ketiga `openrouter` ditambahkan dengan pola butir 75: modul `openrouter.ts`, satu entri di `ASSISTANT_PROVIDERS` dan `PROVIDER_SECRETS` (`OPENROUTER_API_KEY`), dan teks antarmuka. Kontrak tetap versi 2 karena perubahannya hanya menambah satu nilai penyedia.

Model bawaan adalah router `openrouter/free`. Menyematkan satu model `:free` lebih konsisten, tetapi daftar model gratis berubah dari waktu ke waktu, dan model yang hilang membuat asisten gagal sampai variabel diganti. Router memilih acak di antara model gratis yang mendukung fitur permintaan, dan dokumentasinya menyebut *structured outputs* sebagai salah satu fitur yang disaring. `OPENROUTER_MODEL` tetap disediakan untuk menyematkan model, tetapi hanya model gratis yang diterima (asumsi 212), karena tujuan varian ini adalah tidak pernah menimbulkan tagihan.

Berbeda dengan DeepSeek, OpenRouter menerima `response_format` bertipe `json_schema`, sehingga skema usulan dikirim sebagai skema, bukan hanya teks di prompt. `provider.require_parameters: true` dipasang karena dokumentasi *provider routing* OpenRouter menyatakan parameter yang tidak didukung penyedia diabaikan tanpa galat bila opsi itu tidak dipasang. Instruksi sistem dengan skema dan contoh JSON tetap sama dengan DeepSeek, untuk model yang hanya menganggap skema sebagai petunjuk. Parameter `reasoning` tidak dikirim: dengan `require_parameters`, parameter tambahan mempersempit *endpoint* yang memenuhi syarat, dan model bernalar tetap bernalar dengan pengaturan bawaannya. Header atribusi tidak dikirim (asumsi 213).

Kode bersama format Chat Completions (susunan pesan, `fetch`, pembacaan galat `{"error": ...}`, pelengkap properti, pagar kode) dipindah dari `deepseek.ts` ke `chat.ts`. Pemetaan galat, `finish_reason`, dan token tetap per penyedia karena berbeda: OpenRouter dapat mengirim galat di badan jawaban berstatus 200, memakai 403 untuk moderasi, dan melaporkan *cache* di `prompt_tokens_details` (asumsi 214 dan 215).

Pengujian: `handler.test.ts` menguji isi permintaan (skema, `require_parameters`, pesan yang sama dengan DeepSeek, tanpa header atribusi), penolakan model berbayar di `OPENROUTER_MODEL`, pembacaan jawaban (model pilihan router, token *cache*), galat di badan jawaban 200, `finish_reason`, setiap kode galat HTTP, dan pemilihan penyedia. E2E menguji tiga penyedia di dialog, catatan batas harian, nama model gratis di baris pemakaian, dan pesan batas permintaan dari OpenRouter. Dengan kunci palsu, Pages Function di workerd (`wrangler pages dev`, Wrangler 4.171.0) dan Vercel Function hasil `vercel build` sama-sama sampai ke OpenRouter, menerima 401 `{"error":{"message":"User not found.","code":401}}`, lalu memetakannya menjadi `serverAuth`. Panggilan dengan kunci OpenRouter sungguhan belum dijalankan, sehingga belum terverifikasi: apakah router benar menyaring model yang mendukung `json_schema` saat `require_parameters` dipasang, apakah `max_tokens` 16.000 diterima semua model gratis yang terpilih, dan mutu usulannya atas set tanya-jawab NusaMart (kandidat *backlog*).

## 78. Dukungan hosting Vercel di samping Cloudflare Pages

Permintaan pemilik proyek: kemungkinan meluncurkan NusaBI dengan akun Vercel miliknya. Konfigurasi disiapkan tanpa deploy: `vercel.json` (build, durasi fungsi 300 detik, header keamanan), `api/asisten.ts` (Vercel Function dengan handler yang sama), dan `.vercelignore`. Dokumen `docs/DEPLOY-VERCEL.md` mencatat ketentuan paket Hobby yang relevan: hanya untuk pemakaian pribadi atau nonkomersial, konten dapat dipakai untuk pelatihan model kecuali pemilik akun memilih keluar, Vercel Authentication dengan cakupan *All Deployments* tersedia di semua paket tetapi akun Hobby tidak memiliki anggota tim, dan *Password Protection* tidak tersedia di Hobby. Cloudflare Pages dengan Cloudflare Access tetap menjadi jalur yang disarankan bila aplikasi dipakai bersama orang lain.

`vercel build` (Vercel CLI 68.6.0) dijalankan lokal pada salinan repo. Percobaan pertama berhasil di-*build*, tetapi fungsinya gagal dimuat Node dengan `ERR_MODULE_NOT_FOUND`: Vercel mengompilasi `api/asisten.ts` dan setiap modul yang diimpornya menjadi ES module satu per satu tanpa *bundling*, dan `package.json` memakai `"type": "module"`, sedangkan impor relatif di kode NusaBI ditulis tanpa ekstensi (Vite, Vitest, dan Wrangler menerimanya karena memakai *bundler*). Dua pilihan dipertimbangkan: membangun sendiri keluaran Build Output API (`.vercel/output`) dengan *bundler*, atau menulis ekstensi `.js` pada impor relatif di rantai modul fungsi (sembilan berkas; `moduleResolution` `bundler` memetakan `.js` ke `.ts`). Pilihan kedua dipakai karena tidak mengubah cara build Vercel maupun Cloudflare dan perubahannya kecil. `src/hosting.test.ts` menelusuri rantai impor dari `api/asisten.ts` dan gagal bila ada impor relatif tanpa `.js` (diperiksa dengan menghapus satu ekstensi), memastikan header `vercel.json` sama dengan `public/_headers`, dan memastikan durasi fungsi lebih panjang dari batas waktu penyedia tetapi tidak melebihi 300 detik.

Ukuran setelah butir 77 dan 78:

| Berkas build | Sesudah penyedia DeepSeek | Sesudah OpenRouter dan Vercel |
|---|---|---|
| Entri `index-*.js` | 709,91 kB (203,91 kB gzip) | 709,91 kB (203,91 kB gzip) |
| *Chunk* `services-*.js` | 434,31 kB (118,66 kB gzip) | 435,68 kB (119,16 kB gzip) |
| Dialog asisten `AssistantDialog-*.js` | 22,84 kB (7,66 kB gzip) | 22,88 kB (7,70 kB gzip) |
| Seluruh `dist/` | 42,17 MB dalam 60 berkas | 42,17 MB dalam 60 berkas |
| Bundel Pages Function | 1.435.303 byte (229.639 byte gzip) | 1.440.636 byte (230.775 byte gzip) |
| Vercel Function (`.vercel/output/functions/api/asisten.func`, termasuk `@anthropic-ai/sdk`) | tidak ada | 3.882.443 byte |

Tidak ada dependensi baru. `dist/` tidak memuat `openrouter.ai`, `api.deepseek.com`, `api.anthropic.com`, `@anthropic-ai`, maupun instruksi format JSON (diperiksa dengan `grep` setelah build).

## 79. Peramalan ETS di JavaScript (Web Worker), diuji terhadap statsmodels

Permintaan Fase 3: peramalan yang lebih dapat dipertanggungjawabkan daripada garis ramalan tanpa penjelasan. Ada tiga pilihan tempat hitung: SQL DuckDB (konvensi statistik proyek, butir 64), pustaka JavaScript pihak ketiga, atau implementasi sendiri. SQL tidak cocok karena ETS adalah rekursi keadaan yang parameternya dioptimasi berulang kali. Pustaka pihak ketiga berarti dependensi baru yang inisialisasi, batas parameter, dan rumus intervalnya tetap harus diperiksa sama ketatnya terhadap acuan, sedangkan validasi silang dan pembanding naive tetap perlu ditulis sendiri. Implementasi sendiri dipilih (`src/forecast`, sekitar 1.060 baris tanpa dependensi) dan dijalankan di Web Worker modul agar optimasi tidak menahan antarmuka; tanpa `Worker` (test) hitungan berjalan sinkron. Masukannya tetap hasil query utama visual, sehingga *measure*, filter, dan *time intelligence* sama dengan grafik.

Ketepatan diperiksa terhadap statsmodels 0.15.0 (`scripts/forecast/acuan_statsmodels.py`, 15 kasus atas deret kuartalan, bulanan, dan tanpa musim): keadaan awal, nilai dugaan, SSE, ramalan, dan faktor varians sama sampai 10⁻⁸, dan SSE hasil optimasi tidak lebih buruk dari statsmodels. Pemeriksaan ini menemukan dua hal. Pertama, `ExponentialSmoothing` statsmodels meramal langkah h = m, 2m, … dengan indeks musiman satu siklus lebih lama dari rumus buku acuan, sedangkan `ETSModel` mengikuti rumus itu; NusaBI mengikuti rumus buku dan `ETSModel`. Kedua, versi awal optimasi NusaBI berbatas 10⁻⁴ sampai 0,9999 dan memulai dari satu titik, sehingga terjebak di minimum lokal (SSE 8.419 berbanding 7.689 pada satu kasus); batas dilebarkan ke [0, 1] dan optimasi dimulai dari tiga titik terbaik kisi kasar.

## 80. Pemilihan model dengan validasi silang di luar sampel

Dua cara lazim memilih model ETS adalah kriteria informasi (AIC) atas galat dalam sampel dan validasi silang *rolling origin* atas galat di luar sampel (Hyndman dan Athanasopoulos, *Forecasting: Principles and Practice*). Validasi silang dipilih karena (1) skala log dan skala asli dapat dibandingkan langsung (AIC dari *likelihood* skala log tidak sebanding dengan skala asli tanpa koreksi Jacobian), (2) naive dan naive musiman ikut dinilai dengan ukuran yang sama sehingga model ETS harus mengalahkan pembanding sederhana untuk terpilih, dan (3) angkanya dapat dibaca pengguna sebagai galat ramalan sungguhan pada horizon yang diminta. Biayanya, estimasi diulang hingga lima kali per kandidat; dengan *warm start* dari parameter data penuh, deret harian 1.096 titik dengan 14 kandidat selesai dalam 164 ms di Node. MASE dipakai sebagai skor karena tidak bergantung satuan dan tetap terdefinisi saat ada nilai nol.

Lipatan dibagi bersama agar semua kandidat dinilai pada titik uji yang sama. Aturan awal menentukan jumlah lipatan dari kandidat yang paling menuntut data, sehingga pada deret delapan kuartal Holt teredam (7 titik minimal) membuat jumlah lipatan nol dan semua kandidat kehilangan validasi silang. Aturan diubah: kandidat yang tidak muat satu lipatan dikeluarkan dari validasi silang, dan jumlah lipatan mengikuti kandidat tersisa (asumsi 224). Pada data dengan satu lipatan, catatan menyebut "1 lipatan" apa adanya agar pengguna dapat menilai keandalan pilihan model.

## 81. Hasil peramalan sebagai turunan hasil query visual

Ramalan dihitung sesudah query visual selesai (`useVisualData` → `deriveResults`) dan disimpan sebagai `derived.forecast` dengan kunci dari nilai deret dan pengaturan, sehingga hasil lama tidak pernah dipadankan dengan masukan baru (status "Menghitung ramalan…" sampai hasil yang cocok tiba). Ramalan tidak menambah query DuckDB dan tidak disimpan di laporan. Kategori masa depan ditambahkan ke sumbu grafik, garis ramalan putus-putus dan pita interval berupa seri terpisah yang disambung dari titik latih terakhir, dan tampilan tabel menambah kolom ramalan serta tabel perbandingan semua kandidat (status, MASE, MAE, RMSE, MAPE, parameter). Klik pada seri ramalan tidak memicu *cross-filter* karena periodenya tidak ada di data.

## 82. Ukuran build dan performa Sub-fase 3D

| Berkas build | Sesudah OpenRouter dan Vercel | Sesudah 3D |
|---|---|---|
| Entri `index-*.js` | 709,91 kB (203,91 kB gzip) | 734,89 kB (212,32 kB gzip) |
| *Chunk* `services-*.js` | 435,68 kB (119,16 kB gzip) | 446,48 kB (122,11 kB gzip) |
| Worker peramalan `worker-*.js` | (tidak ada) | 9,32 kB, dimuat saat peramalan pertama dihitung |
| Seluruh `dist/` | 42,17 MB dalam 60 berkas | 42,22 MB dalam 61 berkas |

Kenaikan entri (25 kB) berasal dari pengaturan peramalan di panel Format, penghubung peramalan dan pengenal sumbu yang dipakai saat query disusun, dan teks antarmuka dua bahasa. Tidak ada dependensi baru; `dist/` tetap tidak memuat alamat API penyedia asisten.

Performa (`npm run perf`, 1 juta baris sintetis, Node): query grafik garis harian dengan peramalan aktif 18 ms, peramalan otomatis 1.096 titik (musim 7, 14 kandidat, 5 lipatan) 164 ms. Pada laporan contoh, peramalan bulanan 24 titik 7 ms, kuartalan 8 titik 2 ms, dan harian 731 titik 121 ms; CO2 Mauna Loa 620 bulan 93 ms.

## 83. Asisten agentik: loop manual di browser, fungsi server tanpa keadaan

Permintaan pemilik proyek: asisten yang percakapannya berlanjut dan dapat mengubah visual, filter, dan halaman yang sudah ada atau menyusun satu halaman utuh, dengan setiap langkah diperiksa dan dapat diurungkan. Data dan engine ada di browser (DuckDB-WASM), sehingga alat agen harus berjalan di browser. Tiga pilihan dipertimbangkan. Pertama, loop di fungsi server: setiap alat harus kembali ke browser lewat permintaan terpisah, dan fungsi harus menyimpan keadaan percakapan. Kedua, *Managed Agents*: Anthropic menjalankan loop dan menyimpan riwayat sesi, tetapi alat NusaBI tetap harus dijalankan browser sebagai *custom tool*, dan jalur itu hanya melayani Anthropic, sedangkan NusaBI juga memakai DeepSeek dan OpenRouter. Ketiga, loop manual di browser (pola *manual loop* Messages API): satu POST ke `/api/asisten` adalah satu langkah model, browser menjalankan alat yang dipanggil, lalu mengirim hasilnya pada langkah berikutnya. Pilihan ketiga dipakai: fungsi server tetap tanpa keadaan dan hanya menambahkan kunci API, alat berjalan di tempat data berada, persetujuan pengguna dapat disisipkan sebelum alat dijalankan, dan satu kontrak melayani tiga penyedia. Karena setiap langkah adalah permintaan sendiri, giliran panjang juga tidak terkena batas durasi fungsi (300 detik di Vercel).

Biayanya, seluruh percakapan dikirim pada setiap langkah. Hal ini ditekan dengan *prompt caching*: Anthropic memakai titik *cache* pada instruksi sistem (bersama daftar alat), ringkasan model, dan *cache* otomatis atas blok terakhir; DeepSeek membaca awalan yang sama dari *context caching*. Syaratnya, percakapan hanya bertambah di akhir. Syarat yang sama diminta penyedia: blok *thinking* Anthropic terikat pada awalan percakapan yang menghasilkannya, dan DeepSeek mewajibkan `reasoning_content` dikirim kembali pada giliran yang memanggil alat. Browser menyimpan isi asli setiap pesan asisten (`raw`) dan mengirimnya kembali tanpa diubah; test unit dan E2E memastikan setiap permintaan memuat permintaan sebelumnya sebagai awalan.

Kontrak naik ke versi 3 (asumsi 245). Modul baru: `src/assistant/agent.ts` (loop), `tools.ts` (eksekutor alat), `toolSchemas.ts` (definisi alat), `validate.ts` (pemeriksaan skema), `data.ts` (contoh nilai, pencarian nilai, nilai total), `src/app/assistant.ts` (store percakapan), dan panel `src/ui/assistant/AssistantPanel.tsx`. Dialog `AssistantDialog.tsx` dan alur usulan `run.ts` dari Sub-fase 3C dihapus.

## 84. Alat agen: skema strict, pemeriksaan di browser, persetujuan, dan grup riwayat

Lima belas alat didefinisikan sekali di `toolSchemas.ts` dan dipakai ketiga penyedia. Skema mengikuti subset *strict tool use* Anthropic (setiap objek tertutup, setiap properti wajib), sehingga nilai "tidak diubah" ditulis sebagai string kosong, angka 0, atau enum `keep`. Dengan Anthropic API, argumen dijamin sesuai skema; DeepSeek dan model OpenRouter menerima skema yang sama sebagai *function calling* biasa tanpa jaminan, sehingga `validate.ts` memeriksa setiap argumen di browser sebelum alat dijalankan (asumsi 236). Deskripsi alat ditulis dalam bahasa Inggris dan tidak memuat data laporan, agar daftar alat ikut di-*cache*; alat `query` hanya ditawarkan bila izin hasil agregat diberikan, dan izin itu tetap selama percakapan agar daftar alat tidak berubah di tengah percakapan.

Alat mengubah laporan lewat aksi store yang sama dengan antarmuka, sehingga validasi, riwayat *undo*, dan tampilan mengikuti jalur yang sudah diuji. Ekspresi *measure* dikompilasi `MeasureCompiler` yang sama dengan editor, nilai teks dicari di data, dan field visual diperiksa terhadap definisi sumur `VISUALS` (test memastikan `AGENT_WELLS` sama dengan sumur yang dipakai `VISUALS`). Alat `query` menerima *measure* dan kolom, lalu menyusun query lewat *planner* yang sama dengan visual; tidak ada SQL dari model yang dijalankan.

Persetujuan hanya diminta untuk perubahan atas isi yang sudah ada sebelum percakapan dan yang dampaknya tidak terlihat di satu tempat (asumsi 237). Meminta persetujuan untuk setiap tindakan akan membuat penyusunan satu halaman membutuhkan belasan klik, sedangkan semua perubahan satu giliran sudah dapat diurungkan sekaligus. Untuk itu `src/app/history.ts` mendapat grup riwayat (`beginHistoryGroup`, `endHistoryGroup`, `topHistoryGroup`): selama grup aktif, perubahan beruntun dicatat sebagai satu langkah riwayat. Setiap pemanggilan alat selalu mendapat hasil, termasuk saat pengguna menolak atau menghentikan giliran, agar percakapan tetap sah untuk langkah berikutnya.

## 85. Parameter permintaan Anthropic untuk agen

Model pada konstanta `ANTHROPIC_MODEL`, `max_tokens` 16.000, `output_config.effort` `medium` (ditulis eksplisit; nilai ini juga bawaan model tersebut). Satu langkah agen biasanya berupa beberapa pemanggilan alat dengan argumen pendek, dan pekerjaan yang lebih panjang dibagi ke beberapa langkah. `effort` yang lebih tinggi belum diukur manfaatnya untuk tugas ini dan dapat dinaikkan setelah evaluasi dengan kunci sungguhan (kandidat *backlog*).

`thinking` `adaptive` dengan `display: "updates"` (beta `thinking-display-updates-2026-08-18`): catatan kemajuan model di antara pemanggilan alat dikembalikan sebagai ringkasan pendek dan ditampilkan di log aksi, sedangkan penalaran lengkap tidak ditampilkan. `block_binding.prefix_mismatch_behavior: "drop_block"` (beta `thinking-binding-controls-2026-08-01`): bila pemeriksaan awalan blok *thinking* gagal, misalnya karena instruksi sistem berubah oleh *deployment* baru saat percakapan masih terbuka di browser, blok itu dibuang dan permintaan tetap berjalan, tanpa galat 400. `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) tetap aktif seperti pada butir 73. Model ini menolak `tool_choice` yang memaksa alat, sehingga parameter itu tidak dikirim (bawaan `auto`) dan instruksi sistem yang mengarahkan pemakaian alat.

Adaptor Anthropic menggabungkan pesan pengguna yang berurutan (terjadi bila giliran sebelumnya terhenti sesudah hasil alat atau sebelum model menjawab) menjadi satu pesan, sehingga hasil alat tetap berada di awal pesan sesudah pemanggilan alat dan permintaan tidak bergantung pada penggabungan oleh API.

## 86. DeepSeek dan OpenRouter sebagai agen

Kedua penyedia memakai format Chat Completions di `chat.ts`: daftar alat bertipe `function` dengan skema yang sama, `tool_choice: "auto"`, hasil alat sebagai pesan `tool` (galat diberi awalan "Error: " karena format ini tidak memiliki penanda galat), dan pesan asisten yang dikirim kembali apa adanya. Argumen alat yang bukan JSON menjadi masukan kosong, sehingga browser mengembalikan galat ke model dan model dapat mengulanginya.

DeepSeek: *thinking mode* aktif dengan `reasoning_effort` `high` dan `max_tokens` 32.000 (termasuk token penalaran), seperti pada butir 75. Menurut dokumentasi DeepSeek, `reasoning_content` pada giliran yang memanggil alat harus dikirim kembali; hal ini dipenuhi karena pesan asisten dikirim apa adanya. Mode *strict* DeepSeek memerlukan *endpoint* beta dan tidak dipakai, sehingga skema tidak ditegakkan di sisi DeepSeek.

OpenRouter: daftar alat dikirim di setiap permintaan, dan `provider.require_parameters: true` membatasi router pada *endpoint* yang mendukung semua parameter, termasuk pemanggilan alat. Setiap langkah agen memakai satu permintaan dari kuota harian, dan catatan penyedia di panel menyebutnya.

Panggilan dengan kunci sungguhan belum dijalankan untuk kedua penyedia, sehingga dua hal belum terverifikasi: apakah DeepSeek menerima *thinking mode* bersama pemanggilan alat dan `reasoning_content` yang dikirim kembali tanpa galat, dan apakah model gratis yang dipilih router mampu memakai 15 alat dengan argumen yang sah (kandidat *backlog*).

## 87. Ukuran build Sub-fase 3E

| Berkas build | Sesudah 3D | Sesudah 3E |
|---|---|---|
| Entri `index-*.js` | 734,89 kB (212,32 kB gzip) | 733,81 kB (213,06 kB gzip) |
| *Chunk* `services-*.js` (memuat teks antarmuka dua bahasa) | 446,48 kB (122,11 kB gzip) | 464,50 kB (127,12 kB gzip) |
| Asisten, dimuat saat pertama dibuka | dialog `AssistantDialog-*.js` 22,88 kB (7,70 kB gzip) | panel `AssistantPanel-*.js` 54,28 kB (17,65 kB gzip) |
| Seluruh `dist/` | 42,22 MB dalam 61 berkas | 42,26 MB dalam 60 berkas |

Panel memuat loop agen, definisi dan eksekutor alat, pemeriksaan skema, dan log aksi; deskripsi alat ikut di *chunk* ini karena browser memeriksa argumen terhadap skema yang sama. *Chunk* `services` naik 18,02 kB, terutama karena 117 teks antarmuka agen dalam dua bahasa. Tidak ada dependensi baru. `dist/` tidak memuat instruksi sistem agen, `api.anthropic.com`, `api.deepseek.com`, `openrouter.ai/api`, maupun `@anthropic-ai` (diperiksa dengan `grep` setelah build). Bundel fungsi server tidak diukur ulang karena Wrangler dan Vercel CLI tidak tersedia di lingkungan build sub-fase ini; rantai impornya tetap diperiksa `src/hosting.test.ts`.

## 88. Daftar pilihan slicer dropdown keluar dari bingkai visual

Daftar pilihan slicer dropdown digambar di dalam bingkai visualnya, dan bingkai itu (`overflow-hidden` di `VisualFrame.tsx`) memotong semua yang melewati tepinya. Pada laporan contoh, slicer tahun setinggi 156 piksel hanya memperlihatkan satu dari dua nilainya. Pada slicer setinggi 114 piksel hanya kotak pencarian yang terlihat, sehingga tidak ada nilai yang dapat dipilih dengan mouse.

Dua cara dipertimbangkan. Dengan *portal*, daftar digambar di `document.body`; posisinya harus dihitung ulang setiap kali halaman digulir atau ukurannya berubah, dan urutan fokus keyboard harus diatur sendiri. Dengan dua aturan CSS `:has()` di `src/index.css`, bingkai slicer berhenti memotong selama daftarnya terbuka dan kotak grid-nya diletakkan di atas visual lain. Cara kedua dipakai: tidak ada kode posisi yang harus dirawat, dan aturannya tidak berlaku saat daftar tertutup, termasuk saat ekspor. `:has()` tersedia di semua browser yang didukung Tailwind CSS 4.

Tautan "Hapus pilihan" pada slicer dropdown kini berada di bawah tombol dan hanya tampil saat daftar tertutup. Sebelumnya tautan itu muncul di atas tombol begitu nilai pertama dipilih, sehingga tombol turun 20 piksel dan daftar menutupi nilai yang baru dipilih.

Test lama tidak menangkap cacat ini karena `check()` Playwright menggulir isi bingkai yang terpotong sebelum mengeklik. `e2e/slicer.spec.ts` memeriksa setiap pilihan dengan `elementFromPoint` dan mengeklik lewat koordinat layar, seperti orang memakai mouse.

## Penyimpangan dan tambahan

- **SheetJS (`xlsx`) tidak dipakai.** Versi di npm (0.18.5) tidak lagi diperbarui dan memiliki kerentanan yang diketahui; distribusi resminya ada di CDN SheetJS yang tidak dapat dijangkau dari lingkungan build ini. `read-excel-file` dipakai sebagai gantinya.
- **`hyparquet`** ditambahkan untuk Parquet (lihat butir 3).
- **`@tanstack/react-virtual`**, **`@dnd-kit/core`**, **`react-grid-layout`**, **`html-to-image`**, **`jspdf`** ditambahkan sebagai pustaka pendukung UI.
- **`@anthropic-ai/sdk`** ditambahkan di Sub-fase 3C, hanya untuk kode server asisten (lihat butir 74).
- Ukuran bundel JavaScript utama ±1,4 MB (±420 KB gzip), sebagian besar ECharts dan DuckDB-WASM (glue). Pemecahan *chunk* lebih lanjut dapat dilakukan bila diperlukan.

## 89. Papan baca: laporan terbitan, Linimasa, dan Perubahan

Laporan yang sudah jadi perlu dibaca orang yang tidak mengenal NusaBI. Bila `publish.json` (`report`, `title`, opsional `lang` dan `home`) ada di folder aplikasi, laporan yang disebutnya langsung dibuka dalam mode baca (`src/app/publish.ts`, `ReaderShell.tsx`): kepala ringkas, halaman sebagai tab dengan alamat sendiri, visual tanpa bingkai kartu, dan satu kolom di ponsel. Di ponsel, slicer dropdown setinggi 112 piksel (sebelumnya 78) agar judul, tombol, dan "Hapus pilihan" muat. "Buka di penyunting" membuka aplikasi lengkap; perubahannya tidak menyentuh berkas terbitan. Tanpa `publish.json` aplikasi berjalan seperti biasa.

Format laporan naik ke versi 12 dengan tiga visual. **Teks** untuk kepala dan paragraf. **Linimasa** untuk hal yang punya tanggal mulai dan selesai, mis. kampanye, dengan garis hari ini. **Perubahan** untuk pasangan nilai lama dan baru, ditulis seperti koreksi naskah. Garis mendapat opsi bertangga dan nama di ujung garis, visual mendapat subjudul, dan ada palet `cetak` tanpa merah karena merah di visual Perubahan berarti berubah.

Aplikasi dapat dirakit untuk subfolder situs lain (`NUSABI_BASE`) dan memakai berkas mesin yang sudah ada di situs itu (`VITE_DUCKDB_URL`).

## 89. Peta jalur dan Kalender

Dua bentuk data yang sering dipakai belum punya visual yang pas. Yang pertama adalah titik yang berurutan: stasiun di satu jalur, langkah pesanan, tahap penjualan. **Peta jalur** (`LinesVisual.tsx`, `linesData.ts`) menggambar setiap jalur sebagai garis dengan pemberhentiannya. Batang ke atas adalah nilai pertama (masuk), batang ke bawah nilai kedua (keluar), garis pendek hitam nilai pembanding. Kolom status menandai pemberhentian yang perlu dilihat dengan merah. Nama ditulis hanya untuk ujung jalur dan pemberhentian yang ditandai, agar jalur dengan 37 stasiun tetap terbaca.

Yang kedua adalah satu nilai per hari selama beberapa tahun. **Kalender** (`CalendarVisual.tsx`, `calendarData.ts`) menggambar satu kotak per hari dengan warna dua arah dari nol, dan titik untuk hari yang diberi nama, mis. hari libur. Batas warnanya mengikuti sebaran nilai, jadi satu hari ekstrem tidak membuat hari lain pucat.

Format laporan naik ke versi 13. Garis dengan lebih dari 30 titik tidak lagi memakai penanda titik. Ada palet `jalur`, dan huruf di dalam grafik dapat mengikuti halaman (`--chart-font`). Di mode baca, slicer *dropdown* diberi ruang untuk tombol hapus pilihan. Alamat dengan `?edit` membuka laporan terbitan langsung di penyunting.

## 90. Titik satuan, Alur proses, dan Bacaan otomatis

Pemeriksaan semua baris (*full-population test*) menghasilkan bagian yang sangat kecil: 2.796 baris di antara 3,3 juta. Di batang bertumpuk bagian itu hilang. **Titik satuan** (`DotsVisual.tsx`, `dotsData.ts`) menggambar satu titik untuk sejumlah baris yang sama, dan bagian yang ada isinya selalu mendapat sedikitnya satu titik.

**Alur proses** (`ProcessVisual.tsx`, `processData.ts`) menggambar langkah-langkah menurut urutan yang direncanakan dan setiap jalur setebal jumlah barisnya. Lompatan digambar di atas, langkah mundur di bawah, dan jalur yang perlu ditanyakan selalu berwarna serta bertuliskan jumlahnya. Di ponsel alurnya menurun.

**Bacaan otomatis** (`ReadingVisual.tsx`, `readingData.ts`) menulis satu kesimpulan dan paling banyak tiga alasan dari hasil query yang sedang tampil: siapa yang terbesar, berapa item yang mencakup 80%, apa yang menonjol, dan perubahan titik terakhir. Kalimatnya disusun dengan aturan tetap, bukan model bahasa, sehingga tidak dapat menyebut angka yang tidak ada dan tidak meramal. Untuk rasio dan item yang tumpang tindih, total dan bagiannya tidak disebut.

Opsi baru: warna per seri (`slots`), teks tabel dibungkus (`wrap`), slicer yang selalu punya satu pilihan (`required`), kata untuk item bacaan (`words`), dan item tumpang tindih (`overlap`). Label di dalam heatmap dan peta mengikuti format measure, nama batang mendatar ditulis dua baris, dan tulisan di dalam batang bertumpuk memakai tinta yang terbaca. Ada skala `pink` dan palet `periksa` yang semua pasangan warnanya lolos uji buta warna. Format laporan naik ke versi 14.

## 91. Data karyawan: Neraca orang, Piramida, Perpindahan, Papan status, dan penjelasan setiap klik

Laporan karyawan selalu ditanya satu hal: mengapa jumlahnya berbeda dari bulan lalu. **Neraca orang** (`WalkVisual.tsx`) memulai dari jumlah awal, menambah dan mengurangi setiap alasan, dan berakhir di jumlah akhir. Perubahannya jauh lebih kecil daripada jumlah orang, jadi skala dimulai sedikit di bawah nilai terendah dan batang penuh diberi tanda potong agar tidak terbaca sebagai batang dari nol. **Piramida** (`PyramidVisual.tsx`) membandingkan dua kelompok menurut golongan umur. **Perpindahan** (`FlowVisual.tsx`) menggambar orang yang pindah dari satu unit ke unit lain. Tebal semua garis memakai satu skala, jadi dua garis selalu dapat dibandingkan; unit kecil hanya mendapat ruang untuk namanya, bukan garis yang lebih tebal. Yang digambar hanya sebanyak nama yang muat, dan sisanya disebut jumlahnya. **Papan status** (`BoardVisual.tsx`) menunjukkan hasil setiap pemeriksaan setiap bulan; hasilnya selalu berupa bentuk dan kata, bukan warna saja.

**Penjelasan setiap klik** (`explain/explain.ts`, `ui/reader/ExplainPanel.tsx`): di papan baca, klik pada satu titik memunculkan kalimat tentang nilai itu, bagiannya dari keseluruhan, urutannya, dan jaraknya dari nilai yang biasa. Kalimatnya disusun dengan aturan tetap. Penyusun laporan dapat menambah arti sebuah nilai (`report.glossary`) dan langkah berikutnya (`next`).

Cara membandingkannya mengikuti bentuk datanya. Pada Neraca orang sebuah alasan dibandingkan dengan jumlah awal dan diurutkan menurut besarnya, karena nilainya bisa positif atau negatif. Pada Papan status setiap kotak berbeda jenisnya, jadi yang disebut hanya keadaannya, artinya, dan nilainya.

**Kelompok kecil disembunyikan per measure** (`smallest`): bila jumlah orang pada satu sel di bawah batas, measure mengembalikan kosong. Aturannya dipasang di compiler, jadi berlaku sama di grafik, tabel, dan ekspor. Ini pengaman kedua: berkas data tetap harus digabung kelompok kecilnya sebelum diterbitkan.

Palet `lencana` lolos uji buta warna untuk semua pasangan warnanya. Format laporan naik ke versi 15.

Dua hal kecil ikut diperbaiki. Tabel dapat dibuka dengan urutan nilai terbesar (`sort: valueDesc`), dan garis dapat memakai sumbu yang mulai di dekat nilai terendah (`near`) bila perubahan kecil itulah yang dibaca. Batang selalu mulai dari nol. Angka sumbu persen mendapat desimal bila nilainya di bawah 5%. Pada sumbu yang sempit jumlah desimal mengikuti jarak antargaris, sehingga dua garis tidak pernah bernama sama. Nama di ujung garis pindah ke atas grafik bila layar terlalu sempit, nama baris Papan status ditulis di atas kotaknya di ponsel, dan batang dibuat lebih lebar bila kategorinya sedikit.

## 92. Analisis yang menjawab "mengapa" (Sub-fase 4A)

Lowongan kerja di bidang data yang dibaca untuk fase ini paling sering meminta uji statistik, faktor pendorong, pengelompokan, kohor, dan skenario. Delapan visual ditambahkan: **Uji beda (A/B)**, **Faktor yang membedakan**, **Uraian bertahap**, **Kelompok yang mirip**, **Kohor**, **Grafik kecil berjajar**, **Penggeser skenario**, serta **Kepekaan dan target**. Grafik batang, kolom, garis, dan area mendapat garis acuan (rata-rata, median, atau angka tetap), dan grafik sebar mendapat garis tren beserta kalimat tentang kuatnya hubungan.

Statistiknya ditulis sendiri di `src/stats` dan dicocokkan dengan SciPy (selisih relatif di bawah satu per miliar), karena pustaka statistik JavaScript yang ada terlalu besar atau tidak lagi dirawat. Semua angka dasar (jumlah, banyaknya, simpangan baku) dihitung DuckDB; yang dihitung di browser hanya ujinya. Metodenya ada di ASSUMPTIONS butir 246 sampai 252.

Setiap visual analisis menulis satu kesimpulan di atas gambarnya. Bila datanya tidak cukup untuk menyatakan beda, kalimatnya mengatakan demikian dan menyebut banyaknya data yang diperlukan. Kesimpulan ini dihitung di satu tempat (`visuals/verdicts.ts`), sehingga layar, panduan halaman, PowerPoint, dan Excel selalu mengatakan hal yang sama.

Penggeser skenario adalah *measure* berisi satu angka dengan batas dan langkah. Pembaca menggesernya tanpa mengubah laporan (`report/scenario.ts`): nilainya hanya menggantikan ekspresi *measure* itu di model yang dipakai query.

## 93. Tata kelola: aturan kualitas, kamus, asal-usul, dan peran (Sub-fase 4B)

Tampilan **Kelola** memuat empat bagian. **Kualitas data** menjalankan aturan sebagai SQL di DuckDB dan menampilkan yang dilanggar lebih dulu beserta contoh barisnya; aturan dapat diusulkan dari isi data (kolom yang tidak pernah kosong, kunci yang tidak berulang dan ada di tabel tujuannya, daftar nilai pendek, rentang angka, dan tanggal yang tidak melewati hari ini). **Kamus data** menyimpan arti, penanggung jawab, status, dan kerahasiaan. **Asal-usul angka** menggambar jalur dari berkas sampai halaman. **Siapa melihat apa** mengatur peran.

NusaBI tidak punya server yang dapat menahan data. Menyembunyikan baris di layar saja tidak melindungi apa pun, karena berkasnya tetap memuat semuanya. Oleh sebab itu peran diterapkan dengan membuat berkas tersendiri: baris yang tidak boleh dilihat dibuang dari tabelnya dan dari semua tabel yang merujuknya, dan yang ditulis hanya tabel jadi, tanpa data mentah dan tanpa langkah transformasi. Tabel yang tidak terhubung dengan syarat peran tetap utuh, dan layar menyebut namanya. **Lihat sebagai peran** memakai VIEW DuckDB dengan syarat yang sama, sehingga angkanya sama dengan yang akan dilihat penerima.

Di papan baca, dialog **Tentang datanya** menjalankan aturan yang sama saat dibuka dan menampilkan arti setiap *measure*.

## 94. SQL dan Python (Sub-fase 4C)

Tampilan **SQL** hanya membaca. Query pembaca dibungkus sebagai subquery, sehingga perintah yang mengubah data ditolak oleh DuckDB sendiri, bukan hanya oleh pemeriksaan teks. Hasilnya dibaca otomatis, dapat diunduh sebagai CSV, dan dapat dijadikan tabel model. Menu setiap visual dapat membuka SQL yang dijalankannya.

**Bawa ke Python** mengunduh skrip yang menjalankan query yang sama atas data yang sama dengan DuckDB dan pandas. Menjalankan Python di dalam browser (Pyodide) tidak dipilih karena membutuhkan `unsafe-eval` di CSP dan unduhan belasan megabyte.

## 95. PowerPoint, Excel, dan Power BI (Sub-fase 4C dan 4D)

Berkas PowerPoint memuat grafik asli yang dapat disunting beserta lembar datanya, dengan kesimpulan otomatis sebagai kalimat utama setiap slide. Berkas Excel memuat satu lembar per visual dengan angka asli dan format aslinya. Keduanya ditulis langsung sebagai OOXML dengan `fflate` yang sudah ada, tanpa dependensi baru.

**Proyek Power BI** (`output/powerbi.ts`) menulis model sebagai TMDL, halaman sebagai PBIR, dan data sebagai CSV. Rumusnya ditulis apa adanya karena bahasa *measure* NusaBI mengikuti DAX. Relasi, urutan kolom, penggeser, aturan kelompok kecil, arti, dan peran ikut dibawa; kalimat dengan angka hidup menjadi *measure* yang menulis kalimat itu. Visual tanpa padanan dicatat di `README.txt`. Modelnya dibaca kembali dengan pustaka Microsoft (`Microsoft.AnalysisServices`) tanpa galat, dan semua berkas halamannya sesuai dengan skema JSON yang diterbitkan Microsoft. Hasilnya belum dibuka di Power BI Desktop, yang hanya ada untuk Windows.

## 96. Angka hidup, panduan halaman, dan perbandingan versi (Sub-fase 4D)

Judul seperti "2,0 juta pegawai" menjadi salah begitu halaman disaring. **Angka hidup** mengatasinya: `{Nama measure}` di judul, keterangan, dan blok teks diganti nilai *measure* itu menurut filter, klik, peran, dan penggeser yang sedang berlaku. Mengganti nama *measure* mengubah teksnya juga, dan teks itu ikut tercatat di Asal-usul angka.

**Panduan halaman** menunjuk visual satu per satu, memudarkan yang lain, dan mengatakan artinya dalam satu kalimat. Panduan ini dapat dipakai untuk presentasi: panah kanan dan kiri berpindah langkah, dan tersedia layar penuh. Penyusun laporan dapat menulis kalimatnya sendiri (`options.say`); selain itu kalimatnya dihitung dari angka yang tampil. Kalimat yang sama dapat disalin sebagai ringkasan teks.

**Bandingkan dengan versi lain** membaca berkas laporan lain dan menyebut yang ditambah, dihapus, dan diubah, termasuk rumus sebelum dan sesudahnya. Hasilnya dapat diunduh sebagai catatan perubahan.

Format laporan naik ke versi 16. Bentuk tunggal bahasa Inggris didukung di kamus teks: `{n|row|rows}`.

## 97. Alamat yang membuka satu bagian, dan nama penyedia

Situs yang memuat sebuah laporan sering ingin menunjukkan satu bagian saja. `?lang=en` atau `?lang=id` memilih bahasa antarmuka. Alamat papan baca menerima `?tour` (panduan halaman), `?about` (tentang datanya), `?edit` (penyunting), `?edit=quality`, `?edit=catalog`, `?edit=lineage`, `?edit=access` (bagian Tata kelola), dan `?edit=sql` (layar SQL; `&sql=SELECT…` membuka query itu dengan jawabannya). `?new` membuka NusaBI yang kosong di situs yang memuat laporan, supaya pembaca dapat mencoba berkasnya sendiri. Contoh query pertama di layar SQL memakai tanggal terakhir saja, karena jumlah orang atau stok tidak boleh dijumlahkan antarbulan.

Penyedia asisten yang pertama bernama `anthropic` di kode, di kontrak `/api/asisten`, dan di variabel `ASSISTANT_PROVIDER`. Nilai lama yang tidak dikenal lagi, baik di variabel itu maupun pilihan yang tersimpan di browser, jatuh ke penyedia pertama yang kuncinya terpasang, sehingga pemasangan yang ada tetap berjalan.

## 98. Pembaruan harian lewat proyek dbt

Lowongan di bidang data hampir selalu meminta alur data yang berjalan sendiri, pemeriksaan berkala, dan dokumentasi. NusaBI berjalan di browser, jadi tidak ada yang dapat dijadwalkan di dalamnya. **Proyek dbt** (`output/dbt.ts`) menuliskan apa yang sudah disusun di NusaBI ke bentuk yang dapat dijalankan mesin lain: data mentah sebagai CSV, langkah transformasi sebagai model SQL dengan `ref()`, aturan kualitas sebagai *data tests* (berat menjadi `error`, catatan menjadi `warn`), kamus data sebagai deskripsi, dan `models/numbers.sql` berisi nilai setiap *measure*. dbt dipilih karena menjadi alat yang paling lazim untuk pekerjaan ini dan dapat berjalan dengan DuckDB, mesin yang sama dengan NusaBI, sehingga SQL-nya tidak perlu diterjemahkan.

Rentang tabel tanggal dihitung di dalam SQL-nya (`calendarSource(..., live)`), sehingga tabelnya memanjang saat data bulan baru masuk. Bila laporan sedang dilihat sebagai sebuah peran, yang ditulis hanya tabel jadi dengan baris peran itu. Kunci dan alamat gudang data tidak pernah ditulis.

Proyeknya dijalankan sungguhan dengan dbt 1.12 dan dbt-duckdb 1.12. Pada laporan contoh, semua tabel terbentuk, aturan yang melanggar sama dengan yang dilaporkan layar **Kelola** (3 baris berkode produk yang tidak ada), dan ke-33 *measure* bernilai sama dengan mesin NusaBI. `DBT_OUT=<folder> npx vitest run src/output/dbt.test.ts` menulis proyek itu untuk dijalankan ulang.

## 99. Server kecil untuk tim, dan apa yang tetap di browser (Fase 5)

Empat hal selalu diminta kantor dan tidak dapat dikerjakan browser sendirian: membaca *database*, akun dengan hak baca, pembaruan terjadwal, dan data yang sangat besar. Semuanya dikerjakan satu program Node.js di folder `server/`, yang dijalankan kantornya sendiri. Versi browser tidak berubah: tanpa server tidak ada permintaan yang dikirim, dan semua fitur Fase 1 sampai 4 tetap berjalan.

Program ini memakai kode TypeScript yang sama dari `src/` untuk langkah transformasi, aturan, peran, kompilator *measure*, dan penyusun query visual, serta DuckDB asli dengan versi yang sama dengan DuckDB-WASM (1.5.4). Dengan begitu angka di server dan di browser tidak dapat berbeda karena ditulis dua kali. Uji kesetaraannya menjalankan 32 berkas contoh dan query visual di kedua mesin.

Tidak ada *framework* web: alamat `/api` adalah fungsi dari `Request` ke `Response`, sehingga seluruh perjalanan dapat diuji tanpa membuka porta. Laporan, akun, dan riwayat disimpan sebagai berkas JSON yang ditulis lalu dinamai ulang, dan data sebagai berkas DuckDB, sehingga cadangan cukup dengan menyalin satu folder.

## 100. Data disalin menurut jadwal, lalu diganti sekaligus

Setiap pembaruan menulis data baru di foldernya sendiri, menjalankan langkah dan aturan, dan baru sesudah semuanya beres mengganti data lama. Pembaca tidak pernah melihat data setengah jadi. Aturan berat yang dilanggar, kolom yang hilang, atau sumber yang tidak menjawab menahan data baru, dan pembaca tetap melihat data terakhir beserta tanggalnya.

Bertanya langsung ke *database* pada setiap klik tidak dipilih: setiap jenis *database* memerlukan dialek sendiri untuk *time intelligence* dan statistik, dan beban pembaca pindah ke *database* kantor. Penggantinya ada di butir 105.

## 101. Satu berkas data untuk setiap peran

Hak baca tidak diterapkan dengan menambah filter pada query pembaca, karena satu query yang lolos dari penambahan itu sudah cukup untuk membocorkan semuanya. Sesudah pembaruan, server menulis satu berkas DuckDB untuk setiap peran, berisi hanya baris yang boleh dilihatnya, dan query seorang pembaca dijalankan atas berkas perannya. Mesinnya dibuka baca saja, tanpa akses ke berkas atau jaringan lain, dan hanya menerima satu `SELECT`.

## 102. Halaman dihitung lebih dulu

Sesudah pembaruan, server menjalankan setiap halaman satu kali untuk semua baris dan setiap peran, dan menyimpan jawabannya di memori. Pembaca pertama pun mendapat halaman yang sudah jadi: dengan 100 juta baris, enam grafik dijawab dalam 0,009 detik. Pertanyaan baru dari sebuah klik dihitung saat itu juga, 0,3 sampai 4,6 detik pada data sebesar itu.

## 103. Akun, sesi, dan akun perusahaan

Kata sandi disimpan sebagai hasil scrypt, dan sesi berupa kue bertanda tangan yang berlaku 12 jam. Setiap akun punya angka yang bertambah saat kata sandinya diganti, sehingga sesi lama langsung berakhir. *OpenID Connect* ditulis sendiri (sekitar 120 baris, dengan PKCE dan pemeriksaan tanda tangan) karena yang diperlukan hanya satu alur, dan diuji terhadap Dex. Hak menurut kelompok perusahaan dibaca saat orangnya masuk.

Bila alamatnya dapat dibuka komputer lain, server menolak berjalan tanpa enkripsi kecuali pengaturannya menyatakan bahwa hal itu disengaja.

## 104. Email menurut hak baca penerimanya

Setiap orang meminta emailnya sendiri dan hanya ke alamat di akunnya, sehingga laporan tidak dapat dikirim ke orang yang tidak punya hak. Isinya disusun dengan kode yang sama dengan panduan halaman dan ekspor PowerPoint (`src/output/pageContent.ts`), dihitung dari berkas perannya. Paling banyak satu email setiap hari untuk setiap laporan. Kata sandi server email tidak pernah dikirim tanpa enkripsi. Akun perusahaan yang 60 hari tidak masuk berhenti menerima email, karena kelompoknya mungkin sudah berubah.

## 105. Mengikuti sumbernya selama ada yang membaca

Halaman yang terbuka bertanya ke server setiap 15 detik data mana yang sekarang dipakai (`GET /api/reports/:id/now`). Bila laporannya diatur mengikuti sumbernya dan datanya sudah lebih tua dari sekian menit, pertanyaan itu memulai satu pembaruan di belakang, berapa pun pembacanya. Begitu data baru dipakai, semua grafik menghitung ulang; grafik lama tetap tampil sampai hitungannya selesai, sehingga layarnya tidak berkedip. *Database* tidak ditanya bila tidak ada yang membaca.

Cara ini dipilih, bukan sambungan yang terus terbuka (*WebSocket* atau *server-sent events*), karena bekerja di belakang semua jenis perantara jaringan kantor tanpa pengaturan tambahan. Nama data adalah waktunya, sehingga jawaban lama yang datang terlambat tidak dianggap sebagai data baru. Pertanyaan dari halaman yang lima menit tidak disentuh membawa tanda `x-nusabi-idle` dan tidak memperpanjang sesi.

## 106. Tabel besar dibaca sebagian

Pilihannya disimpan di sumber tabelnya (`source.database.recent`: kolom tanggal dan banyaknya hari). Baris mentah hasil pembaruan terakhir disimpan sebagai berkas Parquet di folder data yang sama, di luar berkas yang dibuka untuk pembaca, dan ikut diganti hanya bila pembaruannya dipakai. Pembaruan berikutnya mengambil baris yang lebih lama dari berkas itu dan membaca sisanya dari *database*, sehingga perubahan dan penghapusan di hari-hari itu ikut terbaca.

Batas tanggalnya dihitung dari tanggal terbaru yang tersimpan, tetapi tidak melewati hari ini, karena kolom seperti akhir kontrak dapat berisi tanggal di masa depan. Baris tanpa tanggal selalu dibaca lagi. Semuanya dibaca lagi seminggu sekali dan bila nama kolomnya berubah, sehingga perubahan di baris lama tidak hilang selamanya.

## 107. Komentar mengikuti hak baca penulisnya

Komentar disimpan di folder laporannya (`comments.json`) dan ikut terhapus bersamanya. Sebuah komentar dapat menyebut angka dari baris yang tidak boleh dilihat pembaca lain. Karena itu bawaannya hanya terlihat oleh orang dengan peran yang sama dan oleh yang melihat semua baris; memperlihatkannya kepada semua pembaca adalah pilihan yang harus dicentang penulisnya. Nama masuk dan peran penulis tidak dikirim ke browser.

Setiap komentar mencatat judul grafik, pilihan yang sedang aktif, dan umur datanya, karena angka di grafiknya akan berganti. Komentar baru diketahui lewat pertanyaan 15 detik yang sama dengan data baru (butir 105), sehingga tidak ada sambungan tambahan.

## 108. Akibat sebuah klik diatur di grafik yang terkena, dan disebut di penjelasannya

Sebuah klik menyaring semua visual lain di halamannya. Itu keliru untuk grafik yang memang selalu menampilkan bulan atau kelompok yang sama: irisannya kosong, dan pembaca kehilangan angkanya. Daftar pengecualiannya (`options.ignores`, id visual dan slicer) disimpan di visual yang terkena, bukan di sumbernya, karena alasannya selalu ada di sana, dan visual itu tetap benar saat disalin ke halaman lain. Menebaknya otomatis (misalnya menampilkan semuanya bila hasilnya kosong) tidak dipilih: kosong kadang adalah jawaban yang benar, dan angka semua orang yang tampil sebagai jawaban untuk satu unit menyesatkan.

Panel penjelasan membandingkan SQL setiap grafik lain dengan dan tanpa pilihan itu, lalu mengatakan apakah semuanya, sebagian, atau tidak ada yang berubah. Cara ini tidak memerlukan query tambahan dan berlaku juga untuk grafik dari tabel yang tidak berhubungan.

## 109. Bagian hanya disebut untuk angka yang dapat dijumlahkan

Kalimat "itu 22% dari semuanya" hanya benar bila nilai setiap bagian berjumlah nilai keseluruhannya. Untuk penjelasan klik hal itu dibaca dari rumusnya (`src/engine/measure/additive.ts`): SUM, COUNTROWS, dan sejenisnya, jumlah dan selisihnya, serta kali atau bagi dengan angka tetap. Rumus lain, termasuk yang tidak pasti, dianggap tidak dapat dijumlahkan dan dibandingkan dengan angka keseluruhannya. Bacaan otomatis memeriksanya dari hasilnya: bila jumlah item melebihi angka keseluruhan, tidak ada bagian yang disebut.

## 110. Batang pilihan dihitung dengan query kedua, bukan dari hasil yang sudah ada

Dengan `options.follow = 'mark'` sebuah grafik batang atau kolom menghitung dua kali: sekali tanpa klik di grafik lain, sekali dengan klik itu. Batang terang menampilkan yang pertama, batang gelap yang lebih sempit menampilkan yang kedua. Mengambil bagian itu dari hasil yang sudah ada hanya benar untuk jumlah; untuk rata-rata, persentase, dan jumlah unik angkanya harus dihitung lagi dari barisnya.

Kedua batang memakai sumbu yang sama, sehingga batang gelap dapat lebih tinggi dari batang terang bila angkanya rata-rata atau persentase. Karena itu tulisannya berbeda menurut rumusnya (butir 109): "120 dari 480" untuk angka yang dapat dijumlahkan, "22%, semua: 37%" untuk yang lain. Slicer, filter halaman, dan peran tetap menyaring keduanya, karena pembaca memakainya untuk memilih data yang dibicarakan, bukan untuk membandingkan.

## 111. Di ponsel dan tablet tegak, yang diutamakan adalah setiap nama dan angka terbaca

Papan baca yang lebih sempit dari 900 piksel (lebar isinya, bukan lebar layarnya) ditata dalam satu kolom. Tinggi setiap visual di situ mengikuti isinya, bukan tata letak laporannya: grafik batang setinggi semua batangnya, tabel setinggi semua barisnya sampai batas yang masih nyaman digulir. Mengecilkan seluruh kanvas seperti foto tidak dipilih, karena tulisannya menjadi terlalu kecil untuk dibaca. Menyusun tata letak kedua khusus ponsel (cara Power BI dan Tableau) juga tidak dipilih, karena penyusunnya harus merawat dua tata letak, dan laporan yang tidak punya tata letak ponsel tetap tidak terbaca.

Urutannya sama untuk semua visual (`src/visuals/fit.ts`): nama dibagi menjadi beberapa baris, lalu disingkat bila berupa bulan, lalu kolom digambar mendatar, dan baru yang terakhir dipotong. Angka diringkas ("417 rb"), lalu ditulis tanpa lambang mata uang bila lambangnya sudah ada di legendanya. Sumbu waktu menulis titik pertama dan terakhir dengan jarak yang sama, tidak pernah miring. Ukurannya dihitung dari lebar huruf yang sebenarnya, bukan dari jumlah hurufnya.

Judul laporan dan tombolnya ikut tergulir di halaman sempit, dan hanya tab halamannya yang menempel di atas. Di ponsel setinggi 844 piksel hal itu menambah ruang grafik dari sekitar 580 menjadi 780 piksel.

Kolom dan *waterfall* hanya diputar saat dibaca, tidak saat disunting, sehingga penyusunnya selalu melihat bentuk yang dipilihnya. Sekali diputar, bentuknya tetap selama halaman terbuka, dan tingginya tidak menyusut saat sebuah klik menyisakan sedikit batang. Tanpa kedua aturan itu halamannya bergeser di bawah jari pembaca pada setiap klik.

## 112. Berkas yang tidak sampai diminta lagi, lalu dijelaskan

Aplikasi yang dipecah menjadi banyak berkas berhenti sama sekali bila satu berkas awalnya tidak sampai: browser tidak menjalankan apa pun dan halamannya kosong. Itu terjadi di jaringan yang lemah, dan juga pada hosting yang sesekali memeriksa pengunjungnya bila permintaannya banyak dari satu alamat, misalnya satu kantor. Tiga hal menjaganya.

1. **Sebelum aplikasinya berjalan**, `public/start.js` (tanpa ketergantungan pada berkas lain) menangkap skrip atau gaya yang gagal dimuat. Halamannya dimuat sekali lagi, paling sering sekali semenit, dan bila tetap gagal tulisannya menyebut sebabnya beserta tombol "Coba lagi". Memuat ulang seluruh halaman dipilih, bukan meminta satu berkas itu saja, karena pemeriksaan pengunjung oleh hosting hanya dapat selesai lewat halamannya.
2. **Sesudah berjalan**, semua data diminta lagi tiga kali lewat `fetchAgain()` (jeda 0,5, 1,5, dan 4 detik) dan semua kode yang dimuat belakangan dua kali lewat `later()` atau `code()`. Sebagian browser (misalnya Chrome 153, sedangkan versi 159 tidak) menyimpan kegagalan sebuah berkas kode selama halamannya terbuka, sehingga meminta lagi saja tidak cukup: saat sebuah laporan dibaca halamannya dimuat ulang sendiri, paling sering sekali semenit, dan alamatnya menyimpan tab yang terbuka. Saat menyusun halamannya tidak pernah dimuat ulang sendiri, karena laporannya dapat belum tersimpan; bingkainya menyarankan menyimpan lalu memuat ulang. Meminta berkasnya dengan alamat lain (`?again=1`) tidak dipilih: perakitnya menyatukan beberapa modul dalam satu berkas dan menyingkat nama ekspornya, sehingga berkas yang diambil sendiri tidak dapat dipakai. Kode worker DuckDB diambil lebih dulu lalu dijalankan dari salinannya, karena worker yang berkasnya tidak sampai membuat setiap query menunggu selamanya.
3. **Sesudah halaman pertama tampil**, kode untuk jenis visual di halaman lain, penjelasan, panduan, dan keterangan data diambil tanpa menunggu diklik.

Jumlah berkasnya juga dikurangi, dari 53 menjadi 15 untuk laporan terbitan beserta semua halamannya. Kode yang selalu dibutuhkan dirakit menjadi dua berkas (pustaka dan NusaBI), grafik ECharts yang lazim menjadi satu, dan penjelasan, panduan, serta analisis lanjutan menjadi satu. Peta dan treemap tetap terpisah karena besar dan jarang dipakai. *Service worker* tidak dipilih: ia membuat pembaca melihat versi lama sesudah versi baru terbit, sedangkan yang dibutuhkan di sini hanya ketahanan selama satu kunjungan.
