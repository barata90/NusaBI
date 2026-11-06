# Keputusan teknis

Catatan keputusan arsitektur Fase 1 dan Fase 2A beserta alasannya. Stack mengikuti permintaan; tidak ada komponen stack yang diganti. Bagian "Penyimpangan dan tambahan" menjelaskan pustaka pelengkap.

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

## Penyimpangan dan tambahan

- **SheetJS (`xlsx`) tidak dipakai.** Versi di npm (0.18.5) tidak lagi diperbarui dan memiliki kerentanan yang diketahui; distribusi resminya ada di CDN SheetJS yang tidak dapat dijangkau dari lingkungan build ini. `read-excel-file` dipakai sebagai gantinya.
- **`hyparquet`** ditambahkan untuk Parquet (lihat butir 3).
- **`@tanstack/react-virtual`**, **`@dnd-kit/core`**, **`react-grid-layout`**, **`html-to-image`**, **`jspdf`** ditambahkan sebagai pustaka pendukung UI.
- Ukuran bundel JavaScript utama ±1,4 MB (±420 KB gzip), sebagian besar ECharts dan DuckDB-WASM (glue). Pemecahan *chunk* lebih lanjut dapat dilakukan bila diperlukan.
