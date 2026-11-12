# Temuan uji lapangan NusaBI

Dokumen ini mencatat hasil uji lapangan otomatis atas hasil *build* produksi NusaBI (commit `d1810b9`, Fase 1 dan Fase 2 selesai). Uji meniru pekerjaan analis dengan data yang menyerupai data nyata, lalu membandingkan setiap angka dengan hitungan independen (*oracle*) yang dibuat di luar kode NusaBI. Selama uji, kode aplikasi di `src/` tidak diubah; perbaikannya dikerjakan di Sub-fase 2E, dengan hasil di bagian [Status perbaikan Sub-fase 2E](#status-perbaikan-sub-fase-2e).

Cara menjalankan ulang ada di bagian [Cara menjalankan ulang](#cara-menjalankan-ulang). Judul test atau pesan pemeriksaannya memuat ID temuan (`[Txx]`), sehingga test yang sekarang gagal akan lolos setelah temuannya diperbaiki. Pada jalan uji asli di Chromium: 28 test lolos, 29 gagal (seluruhnya ber-ID temuan), dan 1 dilewati (uji asap, karena folder `uji-data/` kosong). T15, T16, dan T27 dicatat dari pengamatan tanpa pemeriksaan otomatis; perbaikan T15 dan T27 kemudian diperiksa di e2e bawaan. Sesudah Sub-fase 2E seluruh test lolos di Chromium dan WebKit (31 temuan diperbaiki, T16 ditunda).

## Ringkasan temuan

Jumlah temuan: 32, terdiri atas 8 menghalangi, 12 sedang, dan 12 kecil. Tidak ada selisih angka pada measure, agregasi lintas relasi, interaksi dashboard, maupun simpan dan buka ulang; temuan yang menghalangi berada di impor, tampilan ID panjang, dan dua jalur yang berakhir dengan layar putih.

| ID | Area | Tingkat | Judul | Status |
|---|---|---|---|---|
| [T01](#t01) | A | menghalangi | Impor Excel, JSON, dan Parquet gagal total di *build* produksi (CSP) | diperbaiki (`2b37012`) |
| [T02](#t02) | A | menghalangi | Titik pemisah ribuan tanpa desimal dibaca sebagai desimal (`12.500` menjadi 12,5) | diperbaiki (`2177930`) |
| [T03](#t03) | A | menghalangi | Ubah tipe teks ke desimal mengubah `2.300` menjadi 2,3 tanpa masuk laporan konversi | diperbaiki (`2177930`) |
| [T04](#t04) | A | menghalangi | ID di atas 2^53 tampil dengan digit yang salah di grid | diperbaiki (`6cc6d4f`) |
| [T05](#t05) | A | menghalangi | ID 20 digit diimpor sebagai DOUBLE sehingga nilainya rusak | diperbaiki (`6cc6d4f`) |
| [T06](#t06) | A | sedang | Grid data menampilkan nilai lama setelah tipe kolom diubah | diperbaiki (`a5d4d9d`) |
| [T07](#t07) | A | sedang | CSV Windows-1252 tidak dapat diimpor | diperbaiki (`0e226b7`) |
| [T08](#t08) | A | sedang | Galat encoding menampilkan pesan mentah DuckDB | diperbaiki (`0e226b7`) |
| [T09](#t09) | A | sedang | Tidak ada cara menentukan baris *header* saat impor (judul laporan, sel gabungan, baris total) | diperbaiki (`29dafec`) |
| [T10](#t10) | A | sedang | Waktu dari Excel meleset satu milidetik | diperbaiki (`66a6158`) |
| [T11](#t11) | A | sedang | Angka berformat lokal di kolom teks tidak dapat dikonversi lewat Ubah tipe | diperbaiki (`2177930`) |
| [T12](#t12) | A | kecil | Tanggal ISO menjadi "Tanggal & waktu" bila berkas juga memuat dd/mm/yyyy | diperbaiki (`70ce393`) |
| [T13](#t13) | A | kecil | Tanggal berbahasa Indonesia dan serial Excel tidak punya jalur konversi | diperbaiki (`70ce393`) |
| [T14](#t14) | A | kecil | Sheet tersembunyi tampil tanpa tanda | diperbaiki (`22482cc`) |
| [T15](#t15) | A | kecil | Profil kolom: nilai unik meleset pada tabel kecil, format angka tidak seragam | diperbaiki (`8ab1f98`) |
| [T16](#t16) | A | kecil | Nama kolom otomatis tidak seragam antara CSV dan Excel | ditunda |
| [T17](#t17) | B | sedang | Deteksi relasi otomatis membuat relasi yang seluruh barisnya yatim | diperbaiki (`895937f`) |
| [T18](#t18) | B | kecil | Kunci berbeda huruf besar/kecil atau berspasi tidak diberi petunjuk | diperbaiki (`895937f`) |
| [T19](#t19) | B | sedang | Mengganti nama kolom kunci lewat transformasi memutus relasi tanpa pemberitahuan | diperbaiki (`51fba85`) |
| [T20](#t20) | B | kecil | Deteksi relasi otomatis tidak menyebut baris yatim | diperbaiki (`895937f`) |
| [T21](#t21) | B | menghalangi | ID di atas 2^53 sebagai kunci visual dan slicer: label salah, filter tidak cocok | diperbaiki (`6cc6d4f`) |
| [T22](#t22) | C | sedang | Ekspresi yang gagal saat dijalankan tampil "valid" tanpa nilai; visual menampilkan galat mentah | diperbaiki (`2f56d64`) |
| [T23](#t23) | C | kecil | Ekspresi kosong tanpa pesan; nilai sangat kecil tampil "0" | diperbaiki (`2f56d64`) |
| [T24](#t24) | D | menghalangi | Menggeser visual dengan tombol panah beberapa kali membuat layar putih (Chromium) | diperbaiki (`5511c62`) |
| [T25](#t25) | E | sedang | Perubahan tipe kolom pada berkas sumber tidak diberitahukan | diperbaiki (`22482cc`) |
| [T26](#t26) | E | sedang | PDF satu halaman berukuran 8,6 MB dan teksnya tidak dapat dicari | diperbaiki (`e0a8cb0`) |
| [T27](#t27) | E | kecil | Angka tabel terpotong elipsis; bingkai pilihan ikut terekspor | diperbaiki (`d302c5b`, `c844c3b`) |
| [T28](#t28) | F | sedang | Grid data tidak dapat digulir melewati baris ke-1.198.394 | diperbaiki (`6ab46ca`) |
| [T29](#t29) | F | kecil | Menyimpan 3 juta baris dengan data tertanam membekukan antarmuka sekitar 6 detik | diperbaiki (`f9d26ed`) |
| [T30](#t30) | H | menghalangi | Memilih berkas yang tidak didukung (termasuk `.xls`) lewat pemilih berkas membuat layar putih | diperbaiki (`91cfe84`) |
| [T31](#t31) | H | kecil | Pesan galat mentah berbahasa Inggris pada berkas rusak | diperbaiki (`2f56d64`) |
| [T32](#t32) | H | kecil | Impor yang sedang berjalan tidak dapat dibatalkan | diperbaiki (`724a374`) |

Perilaku yang sudah tercatat di bagian "Ditunda dari Fase 2" README (kini daftar "Kandidat *backlog* dari Fase 2" di bagian "Fase 3 (rencana)") dan terkena selama uji (misalnya *context transition* atas tabel fakta, `.xls` lama lewat seret-lepas) menghasilkan pesan yang jelas, jadi dicatat di bagian "Yang lolos dan diuji" sebagai batasan terdokumentasi, tanpa nomor temuan.

## Status perbaikan Sub-fase 2E

Sub-fase 2E memperbaiki 31 dari 32 temuan: kedelapan temuan menghalangi, kedua belas temuan sedang, dan 11 dari 12 temuan kecil. Status per temuan ada di kolom Status tabel di atas dan di baris **Status** rincian masing-masing; runner uji lapangan membaca kolom itu untuk membedakan regresi dari temuan yang masih terbuka.

Setiap temuan menghalangi punya test regresi di suite bawaan (`npm test` dan `npm run test:e2e`, yang berjalan pada *build* produksi dengan CSP asli):

| Temuan | Test regresi di suite bawaan |
|---|---|
| T01 | `e2e/impor.spec.ts` (impor Excel, JSON, dan Parquet di bawah CSP); `e2e/csp.ts` (setiap pelanggaran CSP menggagalkan semua e2e); `src/test/cspTanpaEval.test.ts` dan plugin build `nusabi:pemeriksa-eval` (build gagal bila `eval`/`new Function` baru masuk ke hasil build) |
| T02, T03 | `e2e/impor.spec.ts`; `src/engine/import/import.test.ts`; `src/engine/import/numbers.test.ts` |
| T04, T05, T21 | `e2e/impor.spec.ts`; `src/engine/import/bigIds.test.ts` |
| T24 | `e2e/ketahanan.spec.ts`; `src/ui/report/canvasLayout.test.ts` |
| T30 | `e2e/ketahanan.spec.ts` |

Hasil `UJI_BROWSER=chromium,webkit npm run uji:lapangan` (mesin yang sama dengan uji asli):

| Jalan | Browser | Lolos | Gagal | Dilewati |
|---|---|---:|---:|---:|
| Uji asli (commit `d1810b9`) | Chromium | 28 | 29 | 1 |
| Sesudah Sub-fase 2E | Chromium | 57 | 0 | 1 |
| Sesudah Sub-fase 2E | WebKit | 51 | 0 | 7 |

Tidak ada regresi: tidak ada temuan berstatus diperbaiki yang gagal dan tidak ada test gagal tanpa ID temuan. Test yang dilewati adalah uji asap (folder `uji-data/` kosong) di kedua browser, ditambah enam test di WebKit yang mengamati parser Excel dan Parquet dengan CSP dilewati; Playwright tidak dapat melewati CSP di WebKit, dan impor Excel, JSON, dan Parquet di bawah CSP produksi sudah diuji di WebKit oleh test `[T01]`.

Temuan yang masih terbuka:

- **T16** (kecil, ditunda): menyeragamkan nama kolom otomatis CSV dengan pola Excel mengubah nama kolom pada impor baru dan oracle uji T11 yang memakai `Nilai_1` dan `column14`. Perubahan ini perlu dirancang bersama migrasi nama kolom; lihat rincian T16.

Angka performa sesudah Sub-fase 2E (Chromium, satu kali jalan) dibandingkan dengan [tabel performa](#tabel-performa) uji asli:

| Ukuran | Uji asli | Sesudah Sub-fase 2E |
|---|---|---|
| Pratinjau CSV 200 ribu, 1 juta, dan 3 juta baris | 0,4 s, 0,9 s, 0,9 s | 1,4 s, 2,4 s, 4,4 s |
| Impor CSV 200 ribu, 1 juta, dan 3 juta baris | 0,6 s, 2,4 s, 6,6 s | 0,9 s, 2,6 s, 7,6 s |
| Klik slicer sampai 5 visual siap, 3 juta baris | 0,53 s dan 0,89 s | 0,56 s dan 1,31 s |
| Grid data digulir ke baris terakhir, 3 juta baris | berhenti di baris ke-1.198.394 (T28) | baris terakhir tercapai |
| Simpan 3 juta baris dengan data tertanam | 10,1 s, antarmuka beku sekitar 6 s (T29) | 10,4 s, tugas terpanjang thread utama 0,54 s |
| Ekspor PDF satu halaman (alur ringkas area G) | 8,6 MB (T26) | 172 kB (PNG halaman yang sama 223 kB) |

Pratinjau CSV kini lebih lambat karena pemeriksaan tafsir `12.500` (T02) memindai kolom bilangan bulat sampai akhir berkas; sebelumnya pratinjau hanya membaca sampel *sniffer*. Pemeriksaan itu dihitung bertahap (100 ribu baris pertama, lalu hanya kolom kandidat sampai akhir berkas), sehingga pada CSV 3 juta baris waktunya turun dari 10 detik (pemindaian penuh semua kolom) menjadi 4,4 detik dengan hasil yang tetap persis (keputusan 60). Pada tiga jalan sesudah Sub-fase 2E, impor CSV 3 juta baris memakan 7,3 sampai 7,6 detik (uji asli 6,6 detik); impor kini juga memeriksa bilangan bulat di luar rentang BIGINT dan tanggal tanpa jam di seluruh berkas. Klik slicer kedua pada 3 juta baris memakan 0,92 sampai 1,31 detik pada tiga jalan itu. Di WebKit angka sejenisnya: pratinjau 2,0 s, 2,4 s, dan 5,0 s; impor 0,9 s, 3,0 s, dan 8,0 s; simpan 3 juta baris dengan data tertanam 8,2 s tanpa tugas panjang.

## Rincian temuan

### Area A: impor data

Berkas uji dibuat oleh `scripts/uji-lapangan/bangkit_data.py` ke `e2e/uji-lapangan/data/`, bersama `oracle-impor.json` yang dihitung dari daftar nilai pembangkit (Python murni). Test ada di `e2e/uji-lapangan/a-impor.uji.ts`.

<a id="t01"></a>

#### T01. Impor Excel, JSON, dan Parquet gagal total di *build* produksi

- **Apa yang dilakukan:** membuka hasil *build* produksi dengan *header* `public/_headers`, lalu mengimpor `x1_laporan.xlsx` (sheet mana pun), sebuah JSON dua baris, dan `penjualan_200k.parquet` dengan opsi bawaan.
- **Apa yang terjadi:** pratinjau di dialog impor tampil normal, tetapi setelah tombol **Impor** diklik muncul notifikasi "Impor gagal: Evaluating a string as JavaScript violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed source of script: script-src 'self' 'wasm-unsafe-eval'". Tidak ada tabel yang dibuat. Ketiga format gagal dengan pesan yang sama untuk semua tipe kolom (teks, angka, tanggal, boolean).
- **Apa yang diharapkan:** tabel terimpor seperti pada server pengembangan.
- **Tingkat:** menghalangi (tiga dari empat format sumber tidak dapat dipakai di *deployment*).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `2b37012`. Build mengganti `apache-arrow/builder/valid.mjs` dengan versi tanpa `new Function`; build gagal bila kode baru yang membutuhkan `eval` masuk ke hasil build; semua e2e bawaan gagal bila terjadi pelanggaran CSP; `e2e/impor.spec.ts` mengimpor Excel, JSON, dan Parquet di bawah CSP produksi (DECISIONS.md butir 57).
- **Dugaan akar masalah:** `importParsed` membangun tabel Arrow dengan `vectorFromArray` (`src/engine/import/infer.ts`). *Builder* `apache-arrow` membuat fungsi pemeriksa nilai kosong dengan `new Function` (`apache-arrow/builder/valid.mjs`), yang ditolak CSP tanpa `'unsafe-eval'`. Server pengembangan dan test Node tidak memakai CSP, dan e2e bawaan tidak mengimpor Excel, JSON, atau Parquet, sehingga tidak tertangkap.
- **Bukti:** ![T01](uji-lapangan/img/T01.jpg)

<a id="t02"></a>

#### T02. Titik pemisah ribuan tanpa bagian desimal dibaca sebagai desimal

- **Apa yang dilakukan:** mengimpor `a7_ribuan_tanpa_desimal.csv` (pemisah titik koma; kolom `harga` dan `stok` berisi bilangan bulat berformat Indonesia seperti `12.500`, `4.500`, `999.900`, tanpa koma desimal) dengan opsi bawaan.
- **Apa yang terjadi:** dialog menampilkan "Terdeteksi: pemisah ";", desimal "."". Kolom `harga` dan `stok` menjadi Desimal dan `12.500` tersimpan sebagai 12,5. Jumlah `harga` = 29.897,9 (oracle 12.815.000), `stok` = 3.413,9 (oracle 267.050). Tidak ada peringatan. Kolom `omzet` yang memuat nilai dengan dua titik (`2.825.000`) tetap teks.
- **Apa yang diharapkan:** nilai dibaca 12.500, atau kolom dibiarkan teks, atau pengguna diberi peringatan bahwa titik ditafsirkan sebagai desimal.
- **Tingkat:** menghalangi (angka salah seribu kali tanpa peringatan; pola ini lazim pada harga dan stok).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `2177930`. Dialog impor menandai kolom yang angkanya hanya berbentuk `12.500` dan meminta kepastian tafsir titik dengan contoh; bawaannya pemisah ribuan untuk berkas titik koma tanpa angka desimal bertitik lain (asumsi 138), dan tafsir yang dipakai diumumkan setelah impor (DECISIONS.md butir 60). `a7_ribuan_tanpa_desimal.csv` kini terimpor dengan `harga` dan `stok` sama dengan oracle. Regresi: `import.test.ts` dan `e2e/impor.spec.ts`.
- **Dugaan akar masalah:** `guessDecimalSeparator` (`src/engine/import/csv.ts`) baru memilih koma bila menemukan angka dengan koma desimal. Kolom yang seluruh nilainya di bawah satu juta dan tanpa desimal cocok dengan pola angka bertitik biasa.
- **Bukti:** ![T02](uji-lapangan/img/T02.jpg)

<a id="t03"></a>

#### T03. Ubah tipe teks ke desimal mengubah "2.300" menjadi 2,3 tanpa masuk laporan konversi

- **Apa yang dilakukan:** mengimpor `a4_kotor.csv`, lalu di tampilan Data mengklik *header* kolom `Saldo` (teks; berisi `1.250.000`, `2.300`, `75`, `(1.500)`, `(250.000)`) dan mengubah tipenya ke Desimal.
- **Apa yang terjadi:** laporan konversi menyebut "70 nilai tidak dapat dikonversi ke Desimal dan akan menjadi kosong. Contoh: "1.250.000", "(1.500)", "(250.000)"". Nilai `2.300` tidak disebut dan menjadi 2,3. Profil kolom sesudahnya: min 2,3, maks 75 (oracle: min -250.000, maks 1.250.000, jumlah lihat `oracle-impor.json`).
- **Apa yang diharapkan:** `2.300` ikut dilaporkan sebagai nilai bermasalah, atau dialog menyediakan pilihan format angka (desimal koma, ribuan titik) seperti dialog impor.
- **Tingkat:** menghalangi (angka salah tanpa peringatan, justru pada langkah yang dimaksudkan untuk membersihkan data).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `2177930`. Ubah tipe teks ke angka menampilkan nilai bertafsir ganda yang dibaca menurut format terpilih (`25 nilai seperti "2.300" dibaca dengan titik sebagai desimal`) dan menyediakan format Indonesia dengan kurung sebagai negatif (DECISIONS.md butir 60). Langkah lama tetap memakai CAST DuckDB dan editor transformasi kini memperingatkan nilai yang sama. Regresi: `numbers.test.ts`, `transform.test.ts`, `e2e/impor.spec.ts`.
- **Dugaan akar masalah:** `castExpr` memakai `TRY_CAST(... AS DOUBLE)`, yang menerima `2.300` sebagai 2.3; laporan hanya menghitung nilai yang hasil konversinya NULL.
- **Bukti:** ![T03 dan T06](uji-lapangan/img/T03-T06.jpg)

<a id="t04"></a>

#### T04. ID di atas 2^53 tampil dengan digit yang salah

- **Apa yang dilakukan:** mengimpor `a6_id_panjang.csv` (NIK 16 digit, sebagian berawalan 91 sampai 94 sehingga melampaui 9.007.199.254.740.992; nomor rekening 18 digit) dan `a4_kotor.csv` (kolom `ID Panjang` 18 digit), lalu melihat grid data. Dua baris pertama `a6` sengaja hanya berbeda pada digit terakhir.
- **Apa yang terjadi:** kolom terdeteksi Bilangan bulat (BIGINT) dan nilai tersimpan persis, tetapi grid menampilkan `9171172360065936` untuk NIK `9171172360065937`, dan `316725358090125060` untuk dua nomor rekening berbeda `316725358090125068` dan `316725358090125061`. Pengaruhnya pada slicer, tabel, dan filter dicatat di T21.
- **Apa yang diharapkan:** ID tampil persis, atau kolom ID panjang diimpor sebagai teks.
- **Tingkat:** menghalangi (nilai tampil salah tanpa peringatan; dua ID berbeda tampil sama).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `6cc6d4f`. Nilai BIGINT di atas 2^53 dibawa sebagai teks digit dari hasil query, sehingga grid dan pratinjau impor menampilkan digit yang tepat (DECISIONS.md butir 61). Regresi: `bigIds.test.ts` dan `e2e/impor.spec.ts`.
- **Dugaan akar masalah:** `converterFor` (`src/engine/result.ts`) mengubah semua `Int64` menjadi `Number`.
- **Bukti:** ![T04](uji-lapangan/img/T04.jpg)

<a id="t05"></a>

#### T05. ID 20 digit diimpor sebagai DOUBLE sehingga nilainya rusak

- **Apa yang dilakukan:** mengimpor `a6_id_panjang.csv`; kolom `no_resi` berisi 20 digit.
- **Apa yang terjadi:** kolom terdeteksi Desimal (DOUBLE). Nilai tersimpan `45878176075302570000` untuk sumber yang berbeda di lima digit terakhir; nilai asli tidak dapat dipulihkan, juga bila tipenya kemudian diubah ke teks. Tidak ada peringatan.
- **Apa yang diharapkan:** kolom bilangan bulat yang melampaui BIGINT diimpor sebagai teks, atau diberi peringatan.
- **Tingkat:** menghalangi (kehilangan data tanpa peringatan).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `6cc6d4f`. Kolom CSV yang seluruhnya bilangan bulat di luar rentang BIGINT dan kolom JSON dengan literal di atas 2^53 diimpor sebagai teks dengan peringatan di dialog dan sesudah impor (aturan impor 2, asumsi 144 dan 145). Regresi: `bigIds.test.ts` dan `e2e/impor.spec.ts`.
- **Dugaan akar masalah:** deteksi tipe DuckDB memilih DOUBLE untuk bilangan di luar rentang BIGINT, dan impor tidak memeriksa kolom DOUBLE yang seluruh nilainya bilangan bulat panjang.

<a id="t06"></a>

#### T06. Grid data menampilkan nilai lama setelah tipe kolom diubah

- **Apa yang dilakukan:** langkah T03, lalu melihat grid tanpa berpindah tabel.
- **Apa yang terjadi:** ikon kolom `Saldo` berubah menjadi angka, tetapi sel tetap menampilkan `1.250.000` dan `(1.500)`, padahal nilainya sudah kosong (profil: 58,33% kosong). Setelah berpindah ke tabel lain dan kembali, sel menampilkan "(kosong)".
- **Apa yang diharapkan:** grid langsung memperlihatkan nilai hasil konversi.
- **Tingkat:** sedang (tampilan menyesatkan: konversi tampak berhasil).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `a5d4d9d`. Grid membuang halaman yang sudah dimuat setiap kali metadata tabel berubah dan mengabaikan jawaban query lama yang terlambat (asumsi 143). Regresi: `e2e/impor.spec.ts` (nilai berkurung tampil -1500 sesudah ubah tipe).
- **Dugaan akar masalah:** kunci *cache* halaman `DataGrid` terdiri atas nama tabel, jumlah baris, dan daftar kolom, yang semuanya tidak berubah saat tipe diganti.
- **Bukti:** gambar T03.

<a id="t07"></a>

#### T07. CSV Windows-1252 tidak dapat diimpor

- **Apa yang dilakukan:** mengimpor `a3_win1252.csv` (ekspor khas Excel Windows; memuat `“ ” ’ – €`) dengan Encoding bawaan, lalu dengan setiap pilihan Encoding yang tersedia (UTF-8, Latin-1, UTF-16).
- **Apa yang terjadi:** bawaan gagal (lihat T08). Latin-1 gagal dengan "File is not latin-1 encoded". Tidak ada pilihan Windows-1252, sehingga berkas tidak dapat diimpor tanpa disimpan ulang sebagai UTF-8. CSV Latin-1 murni (hanya huruf beraksen) berhasil setelah Latin-1 dipilih.
- **Apa yang diharapkan:** pilihan Windows-1252, idealnya dengan deteksi otomatis bila berkas bukan UTF-8.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `0e226b7`. Pilihan Encoding kini memuat Otomatis (bawaan) dan Windows-1252; Windows-1252 didekode di JavaScript lalu diberikan ke DuckDB sebagai UTF-8, dan impor baru menebak encoding dari awal berkas (asumsi 149). `a3_win1252.csv` terimpor dengan jumlah baris sama dengan oracle.
- **Dugaan akar masalah:** opsi `encoding` DuckDB hanya mengenal `latin-1` dan `utf-16`; byte 0x80 sampai 0x9F ditolak. Berkas dapat didekode di JavaScript (`TextDecoder('windows-1252')`) sebelum didaftarkan ke DuckDB.

<a id="t08"></a>

#### T08. Galat encoding menampilkan pesan mentah DuckDB

- **Apa yang dilakukan:** mengimpor CSV non-UTF-8 dengan opsi bawaan.
- **Apa yang terjadi:** dialog menampilkan satu paragraf panjang berbahasa Inggris: "File tidak dapat dibaca: Invalid Input Error: CSV Error on Line: 2 ... Possible Solution: Enable ignore errors (ignore_errors=true) ... LINE 1: ...LECT column_name, column_type FROM (DESCRIBE SELECT * FROM read_csv('nusabi_...". Pilihan Encoding di panel kiri tidak disebut.
- **Apa yang diharapkan:** pesan singkat berbahasa antarmuka yang menyarankan mengganti Encoding, tanpa potongan SQL.
- **Tingkat:** sedang.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `0e226b7`. Galat byte yang tidak sesuai encoding menjadi pesan singkat yang menyebut encoding yang dicoba dan menyarankan opsi Encoding, tanpa potongan SQL; dengan opsi bawaan berkas Windows-1252 kini terbaca tanpa galat.

<a id="t09"></a>

#### T09. Tidak ada cara menentukan baris header saat impor

- **Apa yang dilakukan:** mengimpor sheet `Laporan` dari `x1_laporan.xlsx` (judul di baris 1 dan 2, *header* di baris 4, sel gabungan pada kolom Wilayah, satu kolom kosong di tengah, baris TOTAL di bawah) dan `a8_ekspor_excel.csv` (susunan yang sama dalam CSV, dengan pemisah berlebih di akhir baris). Excel diuji dengan CSP dilewati karena T01.
- **Apa yang terjadi:** judul laporan menjadi nama kolom pertama, kolom lain bernama `Kolom 2` dan seterusnya (CSV: `column0` dan seterusnya), semua kolom bertipe teks, baris *header* asli dan baris TOTAL menjadi data (39 baris, oracle 36), sel gabungan hanya terisi di baris pertama kelompoknya (84,62% kosong), dan kolom kosong ikut diimpor. Bila kolom Penjualan diubah ke angka dan dijumlahkan, hasilnya 2.057.614.000 (oracle 1.028.807.000) karena baris TOTAL ikut terhitung. Tidak ada baris yang hilang dan semuanya terlihat di pratinjau.
- **Apa yang diharapkan:** opsi "header di baris ke-N" atau "lewati N baris" di dialog impor (`CsvOptions.skipRows` sudah ada tetapi tidak tampil di dialog), dan petunjuk ke langkah transformasi yang relevan (hapus baris teratas, gunakan baris pertama sebagai *header*, isi ke bawah, hapus baris terbawah).
- **Tingkat:** sedang.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `29dafec`. Dialog impor CSV dan Excel memiliki opsi "Baris header" dengan deteksi judul laporan, opsi melewati baris total yang terverifikasi (angkanya sama dengan jumlah kolom di atasnya), dan petunjuk langkah Isi ke bawah untuk sel gabungan; kolom Excel tanpa nama yang kosong tidak diimpor (asumsi 150 dan 151). Sheet `Laporan` kini terimpor 36 baris dengan jumlah Penjualan sama dengan oracle.
- **Bukti:** ![T09](uji-lapangan/img/T09.jpg)

<a id="t10"></a>

#### T10. Waktu dari Excel meleset satu milidetik

- **Apa yang dilakukan:** mengimpor sheet `Tipe` (kolom `waktu` bertipe tanggal dan waktu, menit 00, 15, 30, atau 45) dengan CSP dilewati.
- **Apa yang terjadi:** `2023-01-12 14:30:00` tersimpan sebagai `2023-01-12 14:29:59.999` dan tampil "14.29"; `16:00` tampil "15.59". Pengelompokan per jam atau perbandingan dengan waktu persis ikut meleset.
- **Apa yang diharapkan:** waktu dibulatkan ke milidetik terdekat.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `66a6158`. Akar masalah: `read-excel-file` memakai `Math.floor` saat mengubah serial Excel ke milidetik. Dengan aturan impor 2, waktu berakhiran ,999 dinaikkan ke detik utuh berikutnya (asumsi 147); laporan lama dibaca seperti sebelumnya. Regresi: `bigIds.test.ts` dan `e2e/impor.spec.ts` (kolom waktu Excel 14.30).
- **Dugaan akar masalah:** pecahan hari Excel bersifat *floating point*; konversi ke milidetik memotong, tidak membulatkan.
- **Bukti:** ![T10](uji-lapangan/img/T10.jpg)

<a id="t11"></a>

#### T11. Angka berformat lokal di kolom teks tidak dapat dikonversi lewat Ubah tipe

- **Apa yang dilakukan:** pada `a4_kotor.csv`, mengubah tipe `Nilai Rp` (`Rp 1.234.567`), `Persen` (`12,5%`), dan `Saldo` (`(1.500)` untuk negatif) ke Desimal.
- **Apa yang terjadi:** laporan konversi menyebut semua nilai (120 dari 120) akan menjadi kosong. Peringatannya jelas dan tidak ada yang berubah diam-diam, tetapi tidak ada jalur satu langkah; pengguna harus menyusun beberapa langkah "Ganti nilai". Penanda kosong `-`, `N/A`, dan `NULL` dilaporkan dengan benar (53 nilai menjadi kosong).
- **Apa yang diharapkan:** opsi format angka pada Ubah tipe: desimal koma, ribuan titik, awalan mata uang, akhiran persen, dan kurung sebagai negatif.
- **Tingkat:** sedang.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `2177930`. Ubah tipe memiliki pilihan format angka (otomatis, titik desimal, Indonesia, internasional) dengan mata uang, persen, dan kurung sebagai negatif; `12,5%` dan `Rp 1.234.567` terbaca otomatis, `(1.500)` lewat pilihan kurung atau tombol saran (asumsi 139 dan 140).

<a id="t12"></a>

#### T12. Tanggal ISO menjadi "Tanggal & waktu" bila berkas juga memuat tanggal dd/mm/yyyy

- **Apa yang dilakukan:** mengimpor `a4_kotor.csv`; kolom `Tgl ISO` berisi `2023-07-07` tanpa jam.
- **Apa yang terjadi:** kolom bertipe Tanggal & waktu (TIMESTAMP) dan tampil "7 Jul 2023, 00.00". Relasi otomatis ke tabel tanggal tidak dibuat untuk TIMESTAMP (asumsi 56). Mengubah tipe ke Tanggal berhasil tanpa kegagalan.
- **Apa yang diharapkan:** kolom yang seluruh nilainya tanpa jam dikenali sebagai Tanggal.
- **Tingkat:** kecil.
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `70ce393`. Dengan aturan impor 2, kolom yang dibaca DuckDB sebagai TIMESTAMP tetapi seluruh teksnya `yyyy-mm-dd` menjadi Tanggal, di pratinjau dan hasil impor; laporan lama tidak berubah.

<a id="t13"></a>

#### T13. Tanggal berbahasa Indonesia dan serial tanggal Excel tidak punya jalur konversi

- **Apa yang dilakukan:** mengubah tipe `Tgl Panjang` (`12 Januari 2024`) dan `Tgl Serial` (`45303`) ke Tanggal.
- **Apa yang terjadi:** laporan konversi menyebut 120 dari 120 nilai akan menjadi kosong. Daftar format tanggal tidak memuat nama bulan, dan bilangan tidak dapat dijadikan tanggal. Serial masih dapat diubah dengan kolom kalkulasi `DATE(1899, 12, 30) + [Tgl Serial]`.
- **Apa yang diharapkan:** format "d MMMM yyyy" dengan nama bulan Indonesia dan Inggris, serta pilihan "serial tanggal Excel".
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `70ce393`. Ubah tipe ke tanggal memiliki format "Nama bulan" (Indonesia/Inggris, termasuk singkatan) dan "Serial tanggal Excel" (juga dari kolom angka), dan Otomatis memilih format yang membaca semua nilai (asumsi 157).

<a id="t14"></a>

#### T14. Sheet tersembunyi tampil tanpa tanda

- **Apa yang dilakukan:** membuka dialog impor `x1_laporan.xlsx`; sheet `Rahasia` berstatus tersembunyi di Excel.
- **Apa yang terjadi:** daftar sheet berisi `Data, Laporan, Rahasia, Tipe` tanpa penanda.
- **Apa yang diharapkan:** sheet tersembunyi diberi tanda, misalnya "Rahasia (tersembunyi)".
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `22482cc`. Daftar sheet menandai sheet tersembunyi, mis. "Rahasia (tersembunyi)", berdasarkan atribut `state` di `xl/workbook.xml`.

<a id="t15"></a>

#### T15. Profil kolom: nilai unik meleset pada tabel kecil dan format angka tidak seragam

- **Apa yang dilakukan:** membuka **Profil kolom** untuk tabel 80 sampai 300 baris.
- **Apa yang terjadi:** "≈ Unik" menampilkan 339 untuk kolom `id` yang berisi 300 nilai unik, 243 untuk 300 nomor faktur unik, dan 106 untuk 80 kode unik. Kolom Min dan Maks memakai bentuk mentah (`950.0`, `1.1586348034116655e+19`), sedangkan Rata-rata berformat lokal (`259.739,01`).
- **Apa yang diharapkan:** hitungan persis untuk tabel kecil (misalnya di bawah satu juta baris), dan format angka yang seragam.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `8ab1f98`. Tabel sampai 1 juta baris memakai hitungan unik persis (label "Unik"); di atasnya tetap perkiraan ("≈ Unik"). Min dan maks angka diformat sesuai lokal seperti rata-rata; bilangan bulat tetap persis. Diperiksa otomatis di e2e bawaan `e2e/impor.spec.ts` (300 nilai unik tampil 300, min dan maks berformat lokal).

<a id="t16"></a>

#### T16. Nama kolom otomatis tidak seragam antara CSV dan Excel

- **Apa yang dilakukan:** mengimpor berkas dengan *header* kosong dan *header* ganda.
- **Apa yang terjadi:** CSV memberi `column14` dan `Nilai_1`; Excel memberi `Kolom 4` dan pola `Nama (2)`.
- **Apa yang diharapkan:** satu pola penamaan berbahasa antarmuka.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** ditunda. Menyeragamkan nama kolom otomatis CSV (`column14`, `Nilai_1`) dengan pola Excel (`Kolom 15`, `Nilai (2)`) mengubah nama kolom pada impor baru, sehingga rujukan yang sudah dikenal pengguna dan oracle uji lapangan T11 (yang memakai `Nilai_1` dan `column14`) berubah. Perubahan ini perlu dirancang bersama migrasi nama kolom dan pembaruan oracle, di luar cakupan perbaikan yang tidak boleh melemahkan asersi.

### Area B: model dan relasi

Data model dibuat oleh `scripts/uji-lapangan/bangkit_model.py`: fakta `m_transaksi.csv` (2.500 baris, 2023 sampai 2024, Maret 2023 sengaja kosong, 7 baris berkode `P999` yang tidak ada di dimensi, 5 baris tanpa kode, retur bernilai negatif), dimensi `m_produk.csv` dan `m_cabang.csv`, serta `m_kategori.csv` sebagai *snowflake* (Transaksi → Produk → Kategori). Oracle (`oracle-model.json`) dihitung dengan pandas lewat *join* manual. Test ada di `e2e/uji-lapangan/b-model.uji.ts`.

<a id="t17"></a>

#### T17. Deteksi relasi otomatis membuat relasi yang seluruh barisnya yatim

- **Apa yang dilakukan:** mengimpor `b_auto_penjualan.csv` (kolom `id`, `id_produk`, `nama` berisi nama pelanggan, `qty`) dan `b_auto_produk.csv` (kolom `id`, `nama` berisi nama barang, `harga`), lalu **Model → Deteksi otomatis**.
- **Apa yang terjadi:** notifikasi "1 relasi dibuat dari deteksi otomatis." dan relasi `Penjualan[nama] → Barang[nama]` aktif, padahal tidak ada satu pun nilai yang cocok. Relasi yang benar (`id_produk → id`) tidak ditemukan karena nama kolomnya berbeda. Tabel `nama` barang × Jumlah `qty` menampilkan satu baris "(Kosong)" = 125 (oracle: delapan barang, misalnya Barang A = 35). Pada kumpulan tabel yang lebih besar, deteksi juga menghubungkan dua salinan dimensi satu sama lain (`ProdukDup[kode_produk] → Produk[kode_produk]`).
- **Apa yang diharapkan:** kandidat yang tingkat kecocokan nilainya nol (atau sangat rendah) tidak dibuat, atau ditawarkan lebih dulu beserta jumlah baris yatim.
- **Tingkat:** sedang (angka pindah ke "(Kosong)" sehingga terlihat, tetapi penyebabnya tidak diberitahukan).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `895937f`. Kandidat relasi otomatis kini diperiksa kecocokan nilainya: bila kurang dari separuh baris sisi many punya pasangan, relasi tidak dibuat dan notifikasi menyebut jumlah yang cocok; kolom bernama sama berikutnya tetap dicoba (asumsi 152). Regresi: `relationships.test.ts`.
- **Dugaan akar masalah:** `suggestRelationships` hanya memeriksa nama kolom, kecocokan tipe, dan keunikan satu sisi; `createRelationshipQuiet` membuang peringatan hasil `checkRelationship`.
- **Bukti:** ![T17](uji-lapangan/img/T17.jpg)

<a id="t18"></a>

#### T18. Kunci yang berbeda huruf besar/kecil atau berspasi di tepi tidak diberi petunjuk

- **Apa yang dilakukan:** mengimpor `b_transaksi_kunci_kotor.csv` (kode `p001`, ` P002`, `P003 `) dan `m_produk.csv`, lalu memeriksa relasi lewat formulir.
- **Apa yang terjadi:** "30 baris di TrxKotor memiliki kunci yang tidak ada di sisi satu (contoh:  P002, P003 , P999, p001)". Jumlahnya sama dengan oracle (30) dan relasi tetap dapat dibuat, jadi tidak ada yang diam-diam. Spasi di tepi sulit terlihat pada contoh, dan tidak ada petunjuk bahwa 29 dari 30 baris itu akan cocok setelah *trim* dan penyeragaman huruf (Power BI mencocokkan teks tanpa membedakan huruf besar/kecil).
- **Apa yang diharapkan:** peringatan menyebut berapa baris yatim yang cocok bila spasi dan huruf besar/kecil diabaikan, dengan tautan ke langkah "Format teks".
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `895937f`. Pemeriksaan relasi menyebut berapa baris yatim yang akan cocok bila spasi di tepi dan huruf besar/kecil diabaikan, dengan petunjuk langkah Format teks; contoh nilai berspasi tampil bertanda kutip. Pencocokan tetap persis.

<a id="t19"></a>

#### T19. Mengganti nama kolom kunci lewat transformasi memutus relasi tanpa pemberitahuan

- **Apa yang dilakukan:** membangun model bersih dengan relasi otomatis dan sebuah tabel `kategori` × measure, lalu di **Data → Produk → Transformasi** menambah langkah "Ganti nama kolom" (`kode_produk` menjadi `kode`) dan **Terapkan ke model**.
- **Apa yang terjadi:** notifikasi hanya "Langkah transformasi tabel Produk diterapkan." Daftar relasi tetap menampilkan `Transaksi[kode_produk] → Produk[kode_produk] (Aktif)`. Setiap visual yang melewati relasi itu menampilkan galat mentah: "Binder Error: Table "t1" does not have a column named "kode_produk" ... LINE 4: LEFT JOIN "tbl_produk" AS t1 ON ...". Mengganti nama tabel, sebaliknya, berjalan benar: relasi, ekspresi measure (`SUM('Faktur Penjualan'[nilai])`), dan angka visual ikut.
- **Apa yang diharapkan:** relasi mengikuti nama kolom baru, atau relasi ditandai rusak di tampilan Model dan visual menampilkan pesan yang menyebut relasi mana yang kehilangan kolomnya.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `51fba85`. Ganti nama kolom lewat transformasi kini diikuti relasi, ekspresi measure, field visual, kartu filter, urutan kolom, penanda tabel tanggal, dan kolom tersembunyi (dengan notifikasi); relasi yang kolomnya hilang tanpa jejak ganti nama dilaporkan, dan visual yang melewatinya menyebut relasi dan kolomnya (asumsi 153). Regresi: `columnRename.test.ts`.
- **Bukti:** ![T19](uji-lapangan/img/T19.jpg)

<a id="t20"></a>

#### T20. Deteksi relasi otomatis tidak menyebut baris yatim

- **Apa yang dilakukan:** **Deteksi otomatis** pada model bersih.
- **Apa yang terjadi:** tiga relasi yang benar dibuat, dengan notifikasi "3 relasi dibuat dari deteksi otomatis." Tujuh baris berkode `P999` baru diketahui bila relasi yang sama diperiksa lewat formulir ("7 baris di Transaksi memiliki kunci yang tidak ada di sisi satu (contoh: P999)").
- **Apa yang diharapkan:** ringkasan deteksi menyebut relasi yang memiliki baris yatim.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `895937f`. Ringkasan deteksi otomatis menyebut setiap relasi yang punya baris tanpa pasangan beserta jumlah dan contohnya (mis. 7 baris P999).

<a id="t21"></a>

#### T21. ID di atas 2^53 sebagai kunci visual dan slicer: label salah dan filter tidak cocok

- **Apa yang dilakukan:** mengimpor `a6_id_panjang.csv`, membuat tabel `nik` × Jumlah `nilai`, slicer `nik`, dan kartu Jumlah `nilai`, lalu memilih NIK `9171172360065931` di slicer.
- **Apa yang terjadi:** tabel menampilkan label yang tidak ada di sumber (`9171172360065932`, `9171172360065936`, ...). Slicer menampilkan `9171172360065932` untuk NIK tersebut; setelah dipilih, kartu menjadi "(Kosong)" (oracle 246) karena nilai filter yang dikirim sudah dibulatkan.
- **Apa yang diharapkan:** label persis dan filter mengembalikan baris NIK itu.
- **Tingkat:** menghalangi (hasil filter salah tanpa peringatan).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `6cc6d4f`. Label kunci, slicer, *cross-filter*, dan filter panel memakai teks digit yang persis, dan literal filternya ditulis apa adanya, sehingga memilih NIK di slicer mengembalikan baris NIK itu (DECISIONS.md butir 61). Regresi: `bigIds.test.ts` (planner) dan `e2e/impor.spec.ts` (slicer dan kartu).
- **Dugaan akar masalah:** sama dengan T04; nilai kunci BIGINT melewati `Number` sebelum dipakai sebagai label dan literal filter.
- **Bukti:** ![T21](uji-lapangan/img/T21.jpg)

### Area C: measure

Model uji (`e2e/uji-lapangan/model.ts`) dibuat seluruhnya lewat antarmuka: empat tabel area B, tabel tanggal Kalender dari `Transaksi[tanggal]` (731 hari), relasi nonaktif `Transaksi[tanggal_kirim] → Kalender[Tanggal]`, dan 21 measure: total, rata-rata, jumlah baris, hitung unik, rasio dengan DIVIDE, porsi dari semua (ALL), porsi total visual (ALLSELECTED), CALCULATE dengan filter kolom fakta dan kolom *snowflake*, VAR/RETURN, SWITCH kategori, USERELATIONSHIP, total berjalan, YTD, MTD, tahun lalu, YoY, MoM, rata-rata bergerak tiga bulan, dan rata-rata bulanan dengan *context transition*. Test ada di `e2e/uji-lapangan/c-measure.uji.ts`.

Hasil utama: 917 sel (matriks Tahun > Bulan dengan 20 measure termasuk subtotal tahun, total, dan baris "(Kosong)" untuk kiriman di luar kalender; tabel per kategori, pulau, dan divisi dengan 21 measure) sama dengan oracle pandas. Tidak ada selisih angka.

<a id="t22"></a>

#### T22. Ekspresi yang lolos validasi tetapi gagal saat dijalankan tampil "valid" tanpa nilai

- **Apa yang dilakukan:** di editor measure menulis `CALCULATE([Total Nilai], Kalender[Tanggal] > "kemarin")` atau `SQRT(-1)`, menyimpannya, lalu memakainya di kartu.
- **Apa yang terjadi:** editor menampilkan "✓ Ekspresi valid" tanpa nilai pratinjau dan tanpa pesan, tombol Simpan aktif. Kartu lalu menampilkan galat mentah mesin: "Conversion Error: invalid date field format: "kemarin", expected format is (YYYY-MM-DD) LINE 5: WHERE (t1."Tanggal" > 'kemarin') ^" dan "Out of Range Error: cannot take square root of a negative number".
- **Apa yang diharapkan:** perbandingan tanggal dengan teks yang bukan tanggal ditolak saat validasi; galat saat menjalankan pratinjau ditampilkan di editor; visual menampilkan pesan berbahasa antarmuka tanpa potongan SQL.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `2f56d64`. Perbandingan tanggal dengan teks bukan tanggal ditolak saat validasi; galat saat menjalankan pratinjau tampil di editor dan Simpan nonaktif; galat mesin di visual diterjemahkan tanpa potongan SQL. Regresi: `compiler.test.ts` dan `errors.test.ts`.
- **Dugaan akar masalah:** `MeasuresPanel` menelan galat `runQuery` pratinjau (`.catch(() => undefined)`), dan galat query visual ditampilkan apa adanya.
- **Bukti:** ![T22](uji-lapangan/img/T22.jpg)

<a id="t23"></a>

#### T23. Hal kecil di editor measure

- **Apa yang dilakukan:** mengosongkan ekspresi; menulis `[Total Nilai] / 1e15`.
- **Apa yang terjadi:** ekspresi kosong tidak menampilkan pesan apa pun (tombol Simpan nonaktif tanpa alasan yang terlihat). Nilai 0,0000056635 tampil sebagai "0" pada format otomatis (maksimum empat desimal untuk nilai di bawah 1), sehingga tidak dapat dibedakan dari nol.
- **Apa yang diharapkan:** pesan "Ekspresi wajib diisi", dan notasi ilmiah atau digit bermakna untuk nilai yang sangat kecil.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `2f56d64`. Ekspresi kosong menampilkan "Ekspresi wajib diisi."; format otomatis menampilkan nilai di bawah 0,0001 dengan empat digit bermakna dan di bawah 0,000001 dengan notasi ilmiah (asumsi 154).

Pesan galat lain yang diuji sudah jelas, berbahasa Indonesia, dan menandai posisi: kurung tidak seimbang ("Ekspresi belum lengkap. Diharapkan )."), kurung berlebih, kolom, tabel, measure, dan fungsi tidak dikenal, kolom tanpa agregasi, jumlah argumen, teks dijumlahkan dan `"abc" + 1` ("Nilai di sini harus berupa angka."), *string* tidak ditutup, referensi melingkar, operator menggantung, dan *context transition* yang belum didukung (batasan terdokumentasi, berpesan jelas). Tidak satu pun dapat disimpan.

### Area D: dashboard

Test `e2e/uji-lapangan/d-dashboard.uji.ts` membangun tiga halaman lewat antarmuka (menu "+" di panel Data, panel Visualisasi, panel Filter, panel Bookmark) di atas model area C: halaman Ringkasan (kartu, KPI dengan target, slicer pulau, grafik kolom per pulau, grafik garis bulanan, tabel kategori), halaman Detail (matriks divisi > kategori × tahun, grafik batang berhierarki Tahun > Bulan, tabel pulau, filter halaman), dan halaman Navigasi (dua tombol, kartu). Setelah setiap interaksi, angka setiap visual dibaca dari tampilan (tabel, matriks, "Lihat sebagai tabel" pada grafik, nilai lengkap kartu) dan dibandingkan dengan oracle. Empat belas langkah verifikasi tidak menemukan selisih angka.

<a id="t24"></a>

#### T24. Menggeser visual dengan tombol panah beberapa kali membuat layar putih

- **Apa yang dilakukan:** pada halaman berisi kartu dan slicer yang bersebelahan (dua visual pertama yang ditambahkan), memfokuskan kartu, menekan Enter untuk memilihnya, lalu menekan Panah Kanan tiga kali berturut-turut, sesuai petunjuk "Visual terpilih: panah untuk memindah".
- **Apa yang terjadi:** seluruh antarmuka hilang (isi `body` kosong) dengan galat "Minified React error #185" (*maximum update depth exceeded*). Laporan yang belum disimpan hilang; pengguna harus memuat ulang halaman. Satu kali tekan, atau menggeser visual yang tidak bertabrakan dengan visual lain, berjalan normal.
- **Apa yang diharapkan:** visual bergeser dan visual lain menyesuaikan, tanpa galat.
- **Tingkat:** menghalangi (layar putih dan kehilangan pekerjaan pada alur keyboard yang dianjurkan antarmuka).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `5511c62`. Akar masalah: grid melaporkan tata letak yang tertinggal satu langkah dari store, Canvas menuliskannya kembali, dan keduanya saling menimpa tanpa akhir (DECISIONS.md butir 59). Enam tekan panah tanpa jeda memicunya dengan andal; uji lapangan semula kadang lolos karena tekanannya berjeda. Regresi: `canvasLayout.test.ts` dan `e2e/ketahanan.spec.ts`; *error boundary* (butir 58) menjadi lapis terakhir.
- **Dugaan akar masalah:** perubahan tata letak beruntun saat visual bertabrakan memicu pemadatan `react-grid-layout` dan penulisan ulang tata letak ke store secara berulang. Aplikasi juga tidak memiliki *error boundary*, sehingga galat render apa pun berakhir dengan layar kosong.
- **Bukti:** layar kosong (gambar tidak disertakan karena seluruhnya putih).

### Area E: simpan, buka ulang, dan ekspor

Test ada di `e2e/uji-lapangan/e-simpan.uji.ts`. Yang lolos: simpan dengan dan tanpa data tertanam, buka ulang dengan angka, pilihan slicer, dan susunan yang sama; data tertanam identik setelah simpan, buka, simpan; pencocokan otomatis berkas bernama sama; pemilihan manual untuk berkas bernama lain; kolom hilang dilaporkan ("Kolom berikut tidak ditemukan di m_transaksi.csv: diskon") dan visual yang terdampak menyebut measure serta kolomnya; **Ganti file sumber** memberi angka yang sama dengan oracle berkas baru (1.500 baris). Laporan dengan data tertanam untuk model uji (2.556 baris di empat tabel) berukuran 77,6 kB, yaitu 0,53 kali ukuran CSV sumbernya (146 kB); tanpa data 8,8 kB. Ukuran untuk data besar ada di tabel performa.

<a id="t25"></a>

#### T25. Perubahan tipe kolom pada berkas sumber tidak diberitahukan

- **Apa yang dilakukan:** menyimpan laporan tanpa data, membukanya lagi, lalu di dialog "Hubungkan ulang data" memberi `e_transaksi_qty_teks.csv` (kolom `qty` berisi teks seperti `12 pcs`) sebagai `m_transaksi.csv`.
- **Apa yang terjadi:** dialog menutup tanpa notifikasi. Tabel yang memakai measure `Nilai per Unit` menampilkan "Measure Nilai per Unit: Nilai di sini harus berupa angka." tanpa menyebut bahwa kolom `qty` kini bertipe teks. Kartu Total Nilai tetap benar. Berkas yang kehilangan kolom, sebaliknya, dilaporkan dengan jelas.
- **Apa yang diharapkan:** notifikasi "Tipe kolom qty berubah dari Bilangan bulat menjadi Teks", seperti notifikasi kolom hilang.
- **Tingkat:** sedang.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `22482cc`. Hubungkan ulang data dan Ganti file sumber melaporkan kolom yang tipenya berubah ("Tipe kolom di m_transaksi.csv berubah: qty dari Bilangan bulat menjadi Teks"), dan visual yang terdampak berpesan tanpa galat mentah.
- **Dugaan akar masalah:** `reloadTableFromFile` hanya membandingkan nama kolom dengan skema tersimpan.
- **Bukti:** ![T25](uji-lapangan/img/T25.jpg)

<a id="t26"></a>

#### T26. PDF satu halaman berukuran 8,6 MB dan teksnya tidak dapat dicari

- **Apa yang dilakukan:** **File → Ekspor halaman ke PDF** untuk halaman berisi kartu, slicer, tabel, dan grafik kolom, pada tema terang dan gelap. Berkas diperiksa dengan pypdf dan Pillow.
- **Apa yang terjadi:** PDF valid, satu halaman 624 × 645 pt, memuat satu gambar 1.664 × 1.720 piksel, dengan latar mengikuti tema. Ukurannya 8.589.481 byte pada kedua tema, 37 kali PNG halaman yang sama (232 kB). Halaman tidak memuat teks (`extract_text()` kosong), jadi angka tidak dapat dicari, dipilih, atau dibaca pembaca layar. PNG valid dan terbaca.
- **Apa yang diharapkan:** ukuran setara PNG, dan idealnya teks yang dapat dipilih.
- **Tingkat:** sedang (lampiran surel 8,6 MB per halaman).
- **Jenis:** kinerja.
- **Status:** diperbaiki di commit `e0a8cb0`. Gambar halaman dikompresi dan teks yang tampil di kanvas ditulis ulang sebagai lapisan teks tak terlihat. Pada uji lapangan PDF berukuran 180 kB (PNG 232 kB, sebelumnya 8,6 MB) dan `extract_text()` mengembalikan judul, kategori, dan angka tabel. Isi grafik yang digambar di kanvas tetap berupa gambar (asumsi 148).
- **Dugaan akar masalah:** `pdf.addImage(dataUrl, 'PNG', ...)` di `exportPage` menyimpan piksel tanpa kompresi (jsPDF dibuat tanpa `compress: true`).

<a id="t27"></a>

#### T27. Hal kecil pada tampilan tabel dan ekspor

- **Apa yang dilakukan:** melihat tabel empat measure pada ukuran bawaan, di layar dan di hasil ekspor.
- **Apa yang terjadi:** angka dipotong dengan elipsis ("411.838....", "5.663.51…") dan judul kolom terpotong ("Jumlah T…"); nilai lengkap hanya ada di *tooltip*, yang tidak ikut ke PNG atau PDF. Bingkai visual yang sedang terpilih dan batang gulir tabel ikut terekspor.
- **Apa yang diharapkan:** kolom angka tidak dipotong (lebar minimum mengikuti isi, atau teks mengecil), dan ekspor tanpa bingkai pilihan.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `d302c5b` dan `c844c3b`. Kolom measure tabel selebar angka terpanjang dan teks tabel mengecil sampai 72% bila kolom tidak muat (baru kemudian gulir mendatar); judul kolom boleh dua baris; baris total tetap di bawah area gulir dan kolomnya sejajar dengan kolom judul; ekspor melepas pilihan visual dan menyembunyikan batang gulir. Diperiksa visual pada PNG uji T26 (empat measure tampil utuh, tanpa elipsis) dan otomatis di e2e bawaan `e2e/app.spec.ts` (tanpa elipsis pada sel angka, posisi kolom baris total sama dengan kolom judul).

### Area F: skala dan performa

Data dibuat oleh `scripts/uji-lapangan/bangkit_besar.py` (10 kolom: bilangan bulat, tanggal, kode, teks, desimal). Test `e2e/uji-lapangan/f-skala.uji.ts` mengukur setiap ukuran pada halaman baru dan tetap membandingkan total dan nilai per pulau dengan oracle. Hasil lengkap ada di [Tabel performa](#tabel-performa). Ringkasnya: CSV sampai 20 juta baris (1,35 GB) terimpor tanpa galat, thread utama tetap merespons selama impor (jeda terpanjang 0,3 detik), dan seluruh angka cocok. Batas memori tidak tercapai pada mesin uji, sehingga pesan saat memori habis belum teramati.

<a id="t28"></a>

#### T28. Grid data tidak dapat digulir melewati baris ke-1.198.394

- **Apa yang dilakukan:** mengimpor CSV 3 juta, 6 juta, dan 20 juta baris, lalu di tampilan Data menggulir grid sampai paling bawah.
- **Apa yang terjadi:** baris terbawah yang tampil selalu nomor 1.198.394; baris sesudahnya tidak dapat dilihat dan tidak ada keterangan. Pada 200 ribu dan 1 juta baris, baris terakhir tercapai dalam 0,1 detik. Angka visual tidak terpengaruh.
- **Apa yang diharapkan:** semua baris dapat dijangkau (misalnya lewat "lompat ke baris" atau pengguliran berskala), atau keterangan bahwa pratinjau dibatasi.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `6ab46ca`. Untuk tabel yang tinggi gulirnya melampaui 8 juta piksel (sekitar 285 ribu baris), area gulir dibatasi dan posisi gulir dipetakan proporsional ke indeks baris; uji 3 juta baris kini mencapai baris terakhir (asumsi 156).
- **Dugaan akar masalah:** tinggi elemen gulir = jumlah baris × 28 px melampaui tinggi maksimum elemen di Chromium (33.554.428 px ≈ 1.198.372 baris).

<a id="t29"></a>

#### T29. Menyimpan 3 juta baris dengan data tertanam membekukan antarmuka sekitar 6 detik

- **Apa yang dilakukan:** mengimpor 3 juta baris, membuka dialog Simpan (kotak "Sertakan data di dalam file" bawaannya mati di atas 2 juta baris), mencentangnya, lalu menyimpan.
- **Apa yang terjadi:** berkas 89 MB tersimpan dalam 10,1 detik, dengan satu tugas panjang 6,0 detik di thread utama; selama itu animasi indikator proses berhenti. Untuk 1 juta baris: 4 detik, berkas 29,6 MB. Dialog tidak memperkirakan ukuran berkas.
- **Apa yang diharapkan:** serialisasi (base64 dan `JSON.stringify`) dipecah atau dipindah ke *worker*, dan dialog menampilkan perkiraan ukuran.
- **Tingkat:** kecil.
- **Jenis:** kinerja.
- **Status:** diperbaiki di commit `f9d26ed`. Data tertanam diambil sebagai byte Arrow IPC langsung dari worker DuckDB, dikompresi dan diubah ke base64 di Web Worker, dan berkas disusun sebagai bagian Blob; dialog Simpan menampilkan perkiraan kasar ukuran berkas. Uji 3 juta baris: tugas terpanjang thread utama turun dari sekitar 6,5 detik menjadi 0,54 detik (DECISIONS.md butir 62).

Catatan lain tanpa nomor temuan: Parquet 1 juta baris (CSP dilewati) dibaca seluruhnya di thread utama, dua kali (pratinjau lalu impor), dengan tugas panjang 1,1 sampai 1,2 detik dan *heap* JavaScript 290 MB; ini sesuai batasan yang sudah dicatat di asumsi 8.

### Area G: lintas browser dan produksi

Test ada di `e2e/uji-lapangan/g-lintas.uji.ts`; seluruh rangkaian A sampai H juga dijalankan di WebKit dengan `UJI_BROWSER=webkit`. Browser yang dipakai: Chromium 153 dan WebKit 26.6 (*build* Playwright untuk Linux, yang mendekati Safari tetapi bukan Safari macOS).

Pemeriksaan produksi lolos di kedua browser: laporan contoh dibuka dan kedelapan halamannya dirender tanpa visual yang galat, tanpa galat konsol, tanpa pelanggaran CSP, dan tanpa satu pun permintaan ke host luar (38 permintaan di Chromium, 43 di WebKit, semuanya ke origin yang sama). Dokumen membawa *header* CSP dari `public/_headers`. Mesin siap dalam 1,6 detik (Chromium) dan 2,6 detik (WebKit). DuckDB-WASM disajikan sebagai dua potongan (`duckdb-eh-*.wasm.part0` 20 MiB dan `.part1` 14,2 MiB) bertipe `application/octet-stream`, lalu disatukan di browser; ini sesuai rancangan (keputusan 2) dan berjalan di kedua browser. Ukuran `dist/` 38,2 MB dalam 47 berkas, tidak ada berkas di atas 25 MiB, bundel utama 1.023 kB.

Alur ringkas A sampai E (impor CSV gaya Indonesia terhadap oracle, model, measure baru, kartu, slicer, tabel dengan YTD dan YoY, simpan dengan data, buka ulang, ekspor PNG dan PDF) lolos di kedua browser dengan angka yang sama.

Perbedaan antarbrowser yang teramati:

- T24 (layar putih saat menggeser visual dengan panah) hanya muncul di Chromium; di WebKit visual bergeser normal.
- Semua temuan lain muncul sama di WebKit, termasuk T01 (pesannya "Refused to evaluate a string as JavaScript because 'unsafe-eval' or 'trusted-types-eval' is not an allowed source of script ...") dan batas grid T28 pada baris yang sama.
- Performa WebKit setara: impor CSV 200 ribu, 1 juta, dan 3 juta baris dalam 0,7, 2,5, dan 7,2 detik; klik slicer 0,2 sampai 0,9 detik; simpan 3 juta baris dengan data tertanam 9,3 detik dengan jeda thread utama 6,4 detik.
- PNG hasil ekspor berukuran sama (1.664 × 1.720 piksel) tetapi lebih kecil di WebKit (141 kB, Chromium 232 kB); PDF sama persis ukurannya (8,6 MB).
- Bagian uji yang melewati CSP (perilaku parser Excel dan Parquet) hanya dapat dijalankan di Chromium, karena Playwright tidak dapat melonggarkan larangan `eval` di WebKit. Memori proses dan tugas panjang juga hanya terukur di Chromium.

### Area H: ketahanan

Test ada di `e2e/uji-lapangan/h-ketahanan.uji.ts`. Yang lolos: berkas yang tidak didukung lewat seret-lepas ("Format file tidak didukung: foto.png"; untuk `.xls` "Format .xls lama tidak didukung. Simpan ulang file sebagai .xlsx."), CSV kosong ("File kosong."), CSV yang hanya berisi *header*, laporan berversi lebih baru ("Laporan dibuat dengan format versi 99 yang lebih baru dari versi aplikasi ini."), laporan terpotong, bukan laporan, atau dengan data tertanam rusak (ditolak tanpa mengubah keadaan aplikasi, dan laporan yang benar tetap dapat dibuka sesudahnya), enam berkas dijatuhkan sekaligus (antrean impor berurutan, satu dibatalkan tanpa mengganggu yang lain), peringatan `beforeunload` saat memuat ulang dengan pekerjaan belum disimpan (tidak muncul bila belum ada perubahan), dan dua tab yang bekerja terpisah.

<a id="t30"></a>

#### T30. Memilih berkas yang tidak didukung lewat pemilih berkas membuat layar putih

- **Apa yang dilakukan:** **File → Impor data…** (atau tombol **Impor data**), lalu memilih `foto.png`, `laporan.pdf`, atau `lama.xls`. Pemilih berkas menyaring ekstensi, tetapi pengguna dapat beralih ke "Semua berkas"; `.xls` adalah pilihan yang wajar bagi pengguna Excel.
- **Apa yang terjadi:** seluruh antarmuka hilang (galat tak tertangkap `unsupportedFormat: foto.png` atau `legacyExcel`). Model dan laporan yang belum disimpan hilang. Berkas yang sama lewat seret-lepas ditolak dengan notifikasi yang benar.
- **Apa yang diharapkan:** notifikasi yang sama dengan jalur seret-lepas.
- **Tingkat:** menghalangi (layar putih dan kehilangan pekerjaan).
- **Jenis:** *bug*.
- **Status:** diperbaiki di commit `91cfe84`. Pemilih berkas memakai pemeriksaan format yang sama dengan seret-lepas, dialog impor tidak lagi melempar galat saat render, dan *error boundary* bertingkat menangkap galat render dengan pilihan pemulihan (DECISIONS.md butir 58). Regresi: `e2e/ketahanan.spec.ts`.
- **Dugaan akar masalah:** input berkas di `Header` memasukkan berkas ke antrean tanpa pemeriksaan format; `ImportDialogInner` memanggil `formatOf(file)` di dalam inisialisasi *state*, sehingga `ImportError` terlempar saat render. `handleDroppedFiles` sudah menyaringnya. Bersama T24, ini menunjukkan perlunya *error boundary* di tingkat aplikasi.

<a id="t31"></a>

#### T31. Pesan galat mentah berbahasa Inggris pada berkas rusak

- **Apa yang dilakukan:** mengimpor JSON rusak, gambar berekstensi `.csv` atau `.xlsx`, teks berekstensi `.parquet`; membuka laporan terpotong atau dengan data tertanam rusak.
- **Apa yang terjadi:** aplikasi tetap berjalan dan menolak berkas, tetapi pesannya mentah: "File tidak dapat dibaca: Unexpected end of JSON input", "Doesn't look like an `.xlsx` file", "parquet file invalid (footer != PAR1)", "Invalid Input Error: Error when sniffing file "nusabi_..." ... Delimiter Candidates: ...", "File bukan laporan NusaBI yang valid: JSON: Unterminated string in JSON at position 38419", "$.format: expected "nusabi-report"", dan "Failed to fetch" untuk data tertanam rusak.
- **Apa yang diharapkan:** pesan berbahasa antarmuka yang menyebut dugaan penyebab (berkas bukan CSV, berkas terpotong, data tertanam rusak), dengan rincian teknis di bagian yang dapat dibuka.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `2f56d64`. Berkas JSON, Excel, Parquet, dan CSV rusak serta laporan terpotong, bukan laporan, atau dengan data tertanam rusak diberi pesan berbahasa antarmuka yang menyebut dugaan penyebab; pesan mentah pustaka dan DuckDB tidak tampil, rinciannya dicatat di konsol (asumsi 155).

<a id="t32"></a>

#### T32. Impor yang sedang berjalan tidak dapat dibatalkan

- **Apa yang dilakukan:** mengimpor CSV 3 juta baris, lalu mencoba membatalkan saat indikator "Mengimpor…" tampil (tombol dan Escape).
- **Apa yang terjadi:** indikator tidak memiliki tombol batal dan Escape tidak berpengaruh; impor berjalan sampai selesai (6,6 detik untuk 3 juta baris, 43 detik untuk 20 juta baris). Membatalkan di dialog sebelum impor dimulai berjalan benar.
- **Apa yang diharapkan:** tombol batal untuk impor yang lama.
- **Tingkat:** kecil.
- **Jenis:** saran UX.
- **Status:** diperbaiki di commit `724a374`. Indikator impor memiliki tombol Batalkan (juga Escape); tabel yang terbentuk dibuang dan model tidak berubah. Pada uji 3 juta baris DuckDB baru berhenti sesudah berkas selesai dibaca (sekitar 5 detik), selama itu indikator menampilkan "Membatalkan impor…" (asumsi 158).


## Yang lolos dan diuji

- **Impor CSV:** pemisah titik koma dan koma, desimal koma dengan ribuan titik (bila ada bagian desimal), BOM UTF-8, CRLF dan LF, kutip bersarang, pemisah dan baris baru di dalam sel berkutip, baris kosong di akhir, nama kolom berspasi dan bersimbol, kode dengan nol di depan tetap teks, sel kosong, tanggal dd/mm/yyyy termasuk yang seluruhnya ambigu (dibaca hari/bulan; nilai per bulan cocok), hari di atas 12 yang baru muncul di baris akhir, kolom mm/dd/yyyy dibiarkan teks, berkas tanpa *header*, Latin-1 setelah dipilih. Jumlah baris, jumlah, minimum, maksimum, dan jumlah nilai kosong setiap kolom sama dengan oracle.
- **Ubah tipe:** penanda kosong `-`, `N/A`, `NULL` dan nilai campuran dilaporkan beserta jumlah dan contoh sebelum diterapkan; dd-mm-yyyy dengan format eksplisit; TIMESTAMP ke tanggal.
- **Excel (CSP dilewati):** banyak sheet, tanggal bertipe tanggal, kode teks, sel formula (nilai tersimpan), sel kosong, boolean, persen, ID 15 digit, kolom campuran dan kolom kosong menjadi teks tanpa kehilangan nilai.
- **Model:** deteksi otomatis pada model bersih (tiga relasi benar), *snowflake* dua langkah, baris yatim dan kunci kosong tampil sebagai "(Kosong)" dengan angka yang benar, kunci duplikat ditolak dengan contoh, tipe tidak cocok ditolak, relasi tanggal kedua otomatis nonaktif, ganti nama tabel memperbarui relasi, ekspresi measure, dan visual. Agregasi per kategori, divisi, pulau, dan cabang sama dengan *join* manual.
- **Measure:** 21 measure pada 917 sel (baris, subtotal, total) sama dengan oracle; 14 jenis ekspresi salah berpesan jelas dan tidak dapat disimpan; nol baris, semua BLANK, DIVIDE dengan nol, angka sangat besar, dan negatif sesuai dokumentasi. *Context transition* atas tabel fakta ditolak dengan pesan yang jelas (batasan terdokumentasi).
- **Dashboard:** kartu, KPI dengan target, kolom, batang, garis, tabel, matriks dengan subtotal, slicer, *cross-filter* dari baris tabel (sendiri dan bersama slicer), panel Filter tingkat halaman (termasuk ALLSELECTED), "level berikutnya" dan naik level, bookmark, tombol pindah halaman dan terapkan bookmark, mode edit dan baca, tombol kembali, *undo*/*redo* lewat tombol dan Ctrl+Z. Empat belas langkah verifikasi tanpa selisih.
- **Keyboard:** tombol tambah visual tercapai dalam 16 Tab dengan indikator fokus di setiap perhentian, menu "+" dengan panah dan Enter, slicer dengan Spasi, Delete, Ctrl+Z, Ctrl+S, Escape, dan pengalih mode.
- **Bahasa dan tampilan:** bahasa Inggris (label, KPI, format angka `5,663,517,615`), tema gelap (kontras teks 6,6 sampai 14,6 banding 1), jendela 1280 × 720, 1440 × 900, dan 1920 × 1080 tanpa luberan mendatar dan tanpa kontrol *header* terpotong.
- **Simpan dan buka:** lihat pembuka area E.
- **Skala:** lihat tabel performa.
- **Produksi dan lintas browser:** lihat area G.
- **Ketahanan:** lihat pembuka area H.

## Tabel performa

Chromium 153 *headless*, mesin Linux 4 vCPU dan 15 GB RAM, *build* produksi dengan CSP. Satu kali jalan per ukuran; urutan besarnya stabil antarjalan. Memori adalah RSS seluruh proses browser (awal sekitar 665 MB sebelum data dimuat); *heap* JavaScript thread utama hanya 28 sampai 391 MB karena data berada di *worker* DuckDB.

| Data | Ukuran berkas | Pratinjau | Impor | RSS setelah impor | Kartu pertama | Klik slicer sampai 5 visual siap | Tugas terpanjang thread utama (impor) | Simpan | Ukuran laporan |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| CSV 200 ribu baris | 13 MB | 0,4 s | 0,6 s | 793 MB | 0,3 s | 0,16 s dan 0,20 s | 53 ms | 1 s (dengan data) | 5,9 MB |
| CSV 1 juta baris | 66 MB | 0,9 s | 2,4 s | 898 MB | 0,3 s | 0,32 s dan 0,47 s | 59 ms | 4 s (dengan data) | 29,6 MB |
| CSV 3 juta baris | 200 MB | 0,9 s | 6,6 s | 1.094 MB | 0,3 s | 0,53 s dan 0,89 s | 110 ms | 10,1 s (dengan data, T29) | 89 MB |
| CSV 6 juta baris | 400 MB | 0,9 s | 13,1 s | 1.517 MB | 0,4 s | 0,91 s dan 1,76 s | 157 ms | 0,2 s (tanpa data) | 0,01 MB |
| CSV 20 juta baris | 1.347 MB | 0,9 s | 43,3 s | 3.274 MB | 0,4 s | 2,46 s dan 4,73 s | 327 ms | 0,2 s (tanpa data) | 0,01 MB |
| Parquet 200 ribu baris (CSP dilewati) | 2,3 MB | 0,6 s | 1,6 s | 1.024 MB | tidak diukur | tidak diukur | 535 ms | tidak diukur | tidak diukur |
| Parquet 1 juta baris (CSP dilewati) | 10,6 MB | 1,5 s | 7,0 s | 2.100 MB | tidak diukur | tidak diukur | 1.099 ms | tidak diukur | tidak diukur |

Klik slicer diukur dua kali (pilihan pertama, lalu pilihan kedua ditambahkan) pada halaman berisi kartu, grafik kolom, grafik garis, tabel 50 kota, dan slicer. Tidak ada tugas panjang di thread utama saat slicer diklik. Batas praktis pada mesin uji: CSV sampai 6 juta baris terasa seketika (slicer di bawah 2 detik); 20 juta baris masih dapat dipakai dengan slicer 2,5 sampai 5 detik dan memori 3,3 GB. Grid pratinjau terbatas pada 1,2 juta baris pertama (T28). Parquet praktis sampai sekitar 1 juta baris karena dibaca di thread utama.

## Usulan isi Sub-fase 2E

Diurutkan menurut dampak. Semua usulan di bawah sudah dikerjakan di Sub-fase 2E kecuali T16 (lihat [Status perbaikan Sub-fase 2E](#status-perbaikan-sub-fase-2e)).

1. **T01:** bangun tabel Arrow tanpa `new Function` (atau muat data hasil parse lewat jalur lain) sehingga impor Excel, JSON, dan Parquet berjalan di bawah CSP, dan tambahkan e2e impor ketiga format itu.
2. **T30 dan T24:** pasang *error boundary* tingkat aplikasi, validasi format pada input berkas sebelum masuk antrean, dan hentikan pembaruan tata letak berulang saat visual digeser dengan keyboard.
3. **T02, T03, dan T11:** kenali titik sebagai pemisah ribuan tanpa desimal (atau peringatkan), dan beri Ubah tipe opsi format angka lokal dengan laporan nilai yang maknanya berubah, bukan hanya yang menjadi kosong.
4. **T04, T05, dan T21:** tampilkan dan filter BIGINT di luar 2^53 secara persis (sebagai teks atau BigInt), dan impor bilangan bulat di luar rentang BIGINT sebagai teks.
5. **T19:** ikutkan relasi saat kolom kunci diganti nama, atau tandai relasi rusak dan tampilkan pesan yang menyebut relasinya.
6. **T17 dan T20:** periksa kecocokan nilai sebelum membuat relasi otomatis dan sebutkan baris yatim di ringkasannya.
7. **T06:** segarkan grid data setelah tipe kolom atau langkah transformasi berubah.
8. **T07 dan T08:** dukung Windows-1252 (dekode di JavaScript) dan ganti galat encoding dengan pesan yang menuntun ke opsi Encoding.
9. **T09 dan T14:** tambahkan opsi baris *header* dan lewati baris untuk CSV dan Excel, dan tandai sheet tersembunyi.
10. **T22 dan T31:** tampilkan galat pratinjau di editor measure, tolak perbandingan tanggal dengan teks saat validasi, dan terjemahkan galat mesin serta galat berkas rusak menjadi pesan antarmuka.
11. **T10:** bulatkan waktu Excel ke milidetik terdekat.
12. **T25:** beri tahu perubahan tipe kolom saat berkas sumber dihubungkan ulang atau diganti.
13. **T26:** kompres gambar PDF (ukuran setara PNG).
14. **T28:** buat grid dapat menjangkau baris di atas 1,2 juta, atau beri keterangan batas pratinjau.
15. **T12, T13, T15, T16, T18, T23, T27, T29, dan T32:** perbaikan kecil sesuai rincian masing-masing.

## Area yang belum sempat diuji

- Safari macOS asli dan Firefox; WebKit yang diuji adalah *build* Playwright untuk Linux.
- Batas memori: tidak tercapai sampai 20 juta baris (RSS 3,3 GB pada mesin 15 GB), sehingga pesan saat memori habis belum teramati; perangkat ber-RAM 8 GB belum diuji.
- Uji asap berkas asli pengguna: folder `uji-data/` kosong saat uji dijalankan; mekanismenya sudah divalidasi dengan berkas contoh.
- Visual lanjutan (waterfall, funnel, gauge, treemap, heatmap, peta), format kondisional, slicer sinkron, Top N, dan tanggal relatif hanya diperiksa lewat laporan contoh (dirender tanpa galat), tidak dibandingkan dengan oracle baru.
- Langkah transformasi selain "Ganti nama kolom" dan "Ubah tipe"; tabel turunan.
- Seret-lepas field ke sumur dan ubah ukuran visual dengan tetikus (yang diuji jalur menu "+" dan keyboard); *drill* dengan klik pada grafik (yang diuji "level berikutnya" dan naik level).
- TSV, UTF-16, JSON bersarang dan NDJSON, Excel besar (di atas puluhan ribu baris), `.xlsm`.
- Pembaca layar, *zoom* browser, layar HiDPI, sentuhan, dan sesi panjang (kebocoran memori).
- Fungsi measure di luar 21 pola yang diuji (misalnya tahun fiskal, PARALLELPERIOD, CALCULATETABLE).

Asumsi yang diambil selama uji:

1. Uji dijalankan *headless* di Linux terhadap hasil *build* produksi yang disajikan `scripts/serve-dist.mjs` pada port 4174 dengan *header* `public/_headers`.
2. Oracle model mengikuti semantik DAX; pada satu kasus (filter CALCULATE pada kolom yang sama dengan kunci baris) oracle awal keliru dan diperbaiki mengikuti DAX, bukan mengikuti aplikasi.
3. Nilai tampil dibandingkan pada jumlah desimal yang ditampilkan format otomatis (dua desimal; empat untuk nilai di bawah 1).
4. Nilai kotor yang dibiarkan sebagai teks dianggap lolos (terlihat oleh pengguna); yang dinilai menghalangi adalah nilai yang berubah makna tanpa peringatan.
5. Perilaku parser Excel dan Parquet diamati dengan CSP dilewati (opsi `bypassCSP` Playwright) karena T01 menghalangi jalur produksi; hasil bagian itu ditandai di judul test.
6. Model untuk area D sampai H dibuat sekali lewat antarmuka oleh test area C, disimpan ke `uji-data/hasil/model-dasar.nusabi.json`, lalu dibuka lewat "Buka laporan"; halaman dashboard selalu dibangun lewat antarmuka.
7. WebKit dipasang dengan `npx playwright install webkit` (tanpa `--with-deps`, karena repositori apt tidak terjangkau dari lingkungan uji).
8. Commit memakai identitas pemilik repo yang sama dengan riwayat `main`.

## Cara menjalankan ulang

Prasyarat: Node.js 20 atau lebih baru dan `npm install`. Data kecil dan oracle-nya sudah di-commit di `e2e/uji-lapangan/data/`. Untuk membangkitkan ulang data dan untuk uji skala diperlukan Python 3 dengan `openpyxl`, `pandas`, `numpy`, dan `pyarrow`.

```bash
npm run uji:lapangan
```

Perintah itu membangun `dist/`, membangkitkan data uji skala bila belum ada (200 ribu, 1 juta, dan 3 juta baris ke `uji-data/generated/`), menjalankan semua area di Chromium, lalu mencetak ringkasan: jumlah test lolos dan gagal, lalu ID temuan yang gagal dipilah menurut kolom Status tabel ringkasan di dokumen ini:

- `REGRESI`: temuan berstatus "diperbaiki" yang gagal lagi;
- temuan terbuka atau ditunda yang harapannya belum terpenuhi (bukan regresi);
- test gagal tanpa ID temuan (patut dicurigai sebagai regresi baru).

Perintah keluar dengan kode 1 bila ada regresi atau test gagal tanpa ID temuan, sehingga dapat dipakai sebagai gerbang. Status temuan dibaca dari kolom terakhir tabel ringkasan (`diperbaiki (...)`, `ditunda`, atau lainnya yang dianggap terbuka); perbarui kolom itu bersama perbaikannya.

Pilihan lain:

```bash
npm run uji:lapangan -- a-impor
```

```bash
UJI_BROWSER=chromium,webkit npm run uji:lapangan
```

```bash
UJI_TANPA_BUILD=1 UJI_BARIS=200k,1jt npm run uji:lapangan -- f-skala
```

```bash
UJI_BUKTI=1 npm run uji:lapangan
```

`UJI_BROWSER=webkit` memerlukan `npx playwright install webkit`. `UJI_BUKTI=1` menulis ulang gambar bukti di `docs/uji-lapangan/img/`. Berkas asli untuk uji asap ditaruh di `uji-data/` (lihat `uji-data/BACA-DULU.md`); hasilnya ada di `uji-data/hasil/uji-asap.md`. Membangkitkan ulang data kecil:

```bash
python3 scripts/uji-lapangan/bangkit_data.py
```

```bash
python3 scripts/uji-lapangan/bangkit_model.py
```

Suite bawaan (`npm test`, `npm run test:e2e`) tidak berubah: berkas uji lapangan berakhiran `.uji.ts` dan memakai konfigurasi `playwright.uji-lapangan.config.ts`.
