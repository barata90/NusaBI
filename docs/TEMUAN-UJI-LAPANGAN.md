# Temuan uji lapangan NusaBI

Dokumen ini mencatat hasil uji lapangan otomatis atas hasil *build* produksi NusaBI (commit `d1810b9`, Fase 1 dan Fase 2 selesai). Uji meniru pekerjaan analis dengan data yang menyerupai data nyata, lalu membandingkan setiap angka dengan hitungan independen (*oracle*) yang dibuat di luar kode NusaBI. Kode aplikasi di `src/` tidak diubah; perbaikan dikerjakan di Sub-fase 2E.

Cara menjalankan ulang ada di bagian [Cara menjalankan ulang](#cara-menjalankan-ulang). Judul setiap test memuat ID temuan (`[Txx]`), sehingga test yang sekarang gagal akan lolos setelah temuannya diperbaiki.

## Ringkasan temuan

<!-- RINGKASAN -->

## Rincian temuan

### Area A: impor data

Berkas uji dibuat oleh `scripts/uji-lapangan/bangkit_data.py` ke `e2e/uji-lapangan/data/`, bersama `oracle-impor.json` yang dihitung dari daftar nilai pembangkit (Python murni). Test ada di `e2e/uji-lapangan/a-impor.uji.ts`.

#### T01. Impor Excel, JSON, dan Parquet gagal total di *build* produksi

- **Apa yang dilakukan:** membuka hasil *build* produksi dengan *header* `public/_headers`, lalu mengimpor `x1_laporan.xlsx` (sheet mana pun), sebuah JSON dua baris, dan `penjualan_200k.parquet` dengan opsi bawaan.
- **Apa yang terjadi:** pratinjau di dialog impor tampil normal, tetapi setelah tombol **Impor** diklik muncul notifikasi "Impor gagal: Evaluating a string as JavaScript violates the following Content Security Policy directive because 'unsafe-eval' is not an allowed source of script: script-src 'self' 'wasm-unsafe-eval'". Tidak ada tabel yang dibuat. Ketiga format gagal dengan pesan yang sama untuk semua tipe kolom (teks, angka, tanggal, boolean).
- **Apa yang diharapkan:** tabel terimpor seperti pada server pengembangan.
- **Tingkat:** menghalangi (tiga dari empat format sumber tidak dapat dipakai di *deployment*).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** `importParsed` membangun tabel Arrow dengan `vectorFromArray` (`src/engine/import/infer.ts`). *Builder* `apache-arrow` membuat fungsi pemeriksa nilai kosong dengan `new Function` (`apache-arrow/builder/valid.mjs`), yang ditolak CSP tanpa `'unsafe-eval'`. Server pengembangan dan test Node tidak memakai CSP, dan e2e bawaan tidak mengimpor Excel, JSON, atau Parquet, sehingga tidak tertangkap.
- **Bukti:** ![T01](uji-lapangan/img/T01.jpg)

#### T02. Titik pemisah ribuan tanpa bagian desimal dibaca sebagai desimal

- **Apa yang dilakukan:** mengimpor `a7_ribuan_tanpa_desimal.csv` (pemisah titik koma; kolom `harga` dan `stok` berisi bilangan bulat berformat Indonesia seperti `12.500`, `4.500`, `999.900`, tanpa koma desimal) dengan opsi bawaan.
- **Apa yang terjadi:** dialog menampilkan "Terdeteksi: pemisah ";", desimal "."". Kolom `harga` dan `stok` menjadi Desimal dan `12.500` tersimpan sebagai 12,5. Jumlah `harga` = 29.897,9 (oracle 12.815.000), `stok` = 3.413,9 (oracle 267.050). Tidak ada peringatan. Kolom `omzet` yang memuat nilai dengan dua titik (`2.825.000`) tetap teks.
- **Apa yang diharapkan:** nilai dibaca 12.500, atau kolom dibiarkan teks, atau pengguna diberi peringatan bahwa titik ditafsirkan sebagai desimal.
- **Tingkat:** menghalangi (angka salah seribu kali tanpa peringatan; pola ini lazim pada harga dan stok).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** `guessDecimalSeparator` (`src/engine/import/csv.ts`) baru memilih koma bila menemukan angka dengan koma desimal. Kolom yang seluruh nilainya di bawah satu juta dan tanpa desimal cocok dengan pola angka bertitik biasa.
- **Bukti:** ![T02](uji-lapangan/img/T02.jpg)

#### T03. Ubah tipe teks ke desimal mengubah "2.300" menjadi 2,3 tanpa masuk laporan konversi

- **Apa yang dilakukan:** mengimpor `a4_kotor.csv`, lalu di tampilan Data mengklik *header* kolom `Saldo` (teks; berisi `1.250.000`, `2.300`, `75`, `(1.500)`, `(250.000)`) dan mengubah tipenya ke Desimal.
- **Apa yang terjadi:** laporan konversi menyebut "70 nilai tidak dapat dikonversi ke Desimal dan akan menjadi kosong. Contoh: "1.250.000", "(1.500)", "(250.000)"". Nilai `2.300` tidak disebut dan menjadi 2,3. Profil kolom sesudahnya: min 2,3, maks 75 (oracle: min -250.000, maks 1.250.000, jumlah lihat `oracle-impor.json`).
- **Apa yang diharapkan:** `2.300` ikut dilaporkan sebagai nilai bermasalah, atau dialog menyediakan pilihan format angka (desimal koma, ribuan titik) seperti dialog impor.
- **Tingkat:** menghalangi (angka salah tanpa peringatan, justru pada langkah yang dimaksudkan untuk membersihkan data).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** `castExpr` memakai `TRY_CAST(... AS DOUBLE)`, yang menerima `2.300` sebagai 2.3; laporan hanya menghitung nilai yang hasil konversinya NULL.
- **Bukti:** ![T03 dan T06](uji-lapangan/img/T03-T06.jpg)

#### T04. ID di atas 2^53 tampil dengan digit yang salah

- **Apa yang dilakukan:** mengimpor `a6_id_panjang.csv` (NIK 16 digit, sebagian berawalan 91 sampai 94 sehingga melampaui 9.007.199.254.740.992; nomor rekening 18 digit) dan `a4_kotor.csv` (kolom `ID Panjang` 18 digit), lalu melihat grid data. Dua baris pertama `a6` sengaja hanya berbeda pada digit terakhir.
- **Apa yang terjadi:** kolom terdeteksi Bilangan bulat (BIGINT) dan nilai tersimpan persis, tetapi grid menampilkan `9171172360065936` untuk NIK `9171172360065937`, dan `316725358090125060` untuk dua nomor rekening berbeda `316725358090125068` dan `316725358090125061`. Pengaruhnya pada slicer, tabel, dan filter dicatat di T21.
- **Apa yang diharapkan:** ID tampil persis, atau kolom ID panjang diimpor sebagai teks.
- **Tingkat:** menghalangi (nilai tampil salah tanpa peringatan; dua ID berbeda tampil sama).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** `converterFor` (`src/engine/result.ts`) mengubah semua `Int64` menjadi `Number`.
- **Bukti:** ![T04](uji-lapangan/img/T04.jpg)

#### T05. ID 20 digit diimpor sebagai DOUBLE sehingga nilainya rusak

- **Apa yang dilakukan:** mengimpor `a6_id_panjang.csv`; kolom `no_resi` berisi 20 digit.
- **Apa yang terjadi:** kolom terdeteksi Desimal (DOUBLE). Nilai tersimpan `45878176075302570000` untuk sumber yang berbeda di lima digit terakhir; nilai asli tidak dapat dipulihkan, juga bila tipenya kemudian diubah ke teks. Tidak ada peringatan.
- **Apa yang diharapkan:** kolom bilangan bulat yang melampaui BIGINT diimpor sebagai teks, atau diberi peringatan.
- **Tingkat:** menghalangi (kehilangan data tanpa peringatan).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** deteksi tipe DuckDB memilih DOUBLE untuk bilangan di luar rentang BIGINT, dan impor tidak memeriksa kolom DOUBLE yang seluruh nilainya bilangan bulat panjang.

#### T06. Grid data menampilkan nilai lama setelah tipe kolom diubah

- **Apa yang dilakukan:** langkah T03, lalu melihat grid tanpa berpindah tabel.
- **Apa yang terjadi:** ikon kolom `Saldo` berubah menjadi angka, tetapi sel tetap menampilkan `1.250.000` dan `(1.500)`, padahal nilainya sudah kosong (profil: 58,33% kosong). Setelah berpindah ke tabel lain dan kembali, sel menampilkan "(kosong)".
- **Apa yang diharapkan:** grid langsung memperlihatkan nilai hasil konversi.
- **Tingkat:** sedang (tampilan menyesatkan: konversi tampak berhasil).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** kunci *cache* halaman `DataGrid` terdiri atas nama tabel, jumlah baris, dan daftar kolom, yang semuanya tidak berubah saat tipe diganti.
- **Bukti:** gambar T03.

#### T07. CSV Windows-1252 tidak dapat diimpor

- **Apa yang dilakukan:** mengimpor `a3_win1252.csv` (ekspor khas Excel Windows; memuat `“ ” ’ – €`) dengan Encoding bawaan, lalu dengan setiap pilihan Encoding yang tersedia (UTF-8, Latin-1, UTF-16).
- **Apa yang terjadi:** bawaan gagal (lihat T08). Latin-1 gagal dengan "File is not latin-1 encoded". Tidak ada pilihan Windows-1252, sehingga berkas tidak dapat diimpor tanpa disimpan ulang sebagai UTF-8. CSV Latin-1 murni (hanya huruf beraksen) berhasil setelah Latin-1 dipilih.
- **Apa yang diharapkan:** pilihan Windows-1252, idealnya dengan deteksi otomatis bila berkas bukan UTF-8.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Dugaan akar masalah:** opsi `encoding` DuckDB hanya mengenal `latin-1` dan `utf-16`; byte 0x80 sampai 0x9F ditolak. Berkas dapat didekode di JavaScript (`TextDecoder('windows-1252')`) sebelum didaftarkan ke DuckDB.

#### T08. Galat encoding menampilkan pesan mentah DuckDB

- **Apa yang dilakukan:** mengimpor CSV non-UTF-8 dengan opsi bawaan.
- **Apa yang terjadi:** dialog menampilkan satu paragraf panjang berbahasa Inggris: "File tidak dapat dibaca: Invalid Input Error: CSV Error on Line: 2 ... Possible Solution: Enable ignore errors (ignore_errors=true) ... LINE 1: ...LECT column_name, column_type FROM (DESCRIBE SELECT * FROM read_csv('nusabi_...". Pilihan Encoding di panel kiri tidak disebut.
- **Apa yang diharapkan:** pesan singkat berbahasa antarmuka yang menyarankan mengganti Encoding, tanpa potongan SQL.
- **Tingkat:** sedang.
- **Jenis:** saran UX.

#### T09. Tidak ada cara menentukan baris header saat impor

- **Apa yang dilakukan:** mengimpor sheet `Laporan` dari `x1_laporan.xlsx` (judul di baris 1 dan 2, *header* di baris 4, sel gabungan pada kolom Wilayah, satu kolom kosong di tengah, baris TOTAL di bawah) dan `a8_ekspor_excel.csv` (susunan yang sama dalam CSV, dengan pemisah berlebih di akhir baris). Excel diuji dengan CSP dilewati karena T01.
- **Apa yang terjadi:** judul laporan menjadi nama kolom pertama, kolom lain bernama `Kolom 2` dan seterusnya (CSV: `column0` dan seterusnya), semua kolom bertipe teks, baris *header* asli dan baris TOTAL menjadi data (39 baris, oracle 36), sel gabungan hanya terisi di baris pertama kelompoknya (84,62% kosong), dan kolom kosong ikut diimpor. Bila kolom Penjualan diubah ke angka dan dijumlahkan, hasilnya 2.057.614.000 (oracle 1.028.807.000) karena baris TOTAL ikut terhitung. Tidak ada baris yang hilang dan semuanya terlihat di pratinjau.
- **Apa yang diharapkan:** opsi "header di baris ke-N" atau "lewati N baris" di dialog impor (`CsvOptions.skipRows` sudah ada tetapi tidak tampil di dialog), dan petunjuk ke langkah transformasi yang relevan (hapus baris teratas, gunakan baris pertama sebagai *header*, isi ke bawah, hapus baris terbawah).
- **Tingkat:** sedang.
- **Jenis:** saran UX.
- **Bukti:** ![T09](uji-lapangan/img/T09.jpg)

#### T10. Waktu dari Excel meleset satu milidetik

- **Apa yang dilakukan:** mengimpor sheet `Tipe` (kolom `waktu` bertipe tanggal dan waktu, menit 00, 15, 30, atau 45) dengan CSP dilewati.
- **Apa yang terjadi:** `2023-01-12 14:30:00` tersimpan sebagai `2023-01-12 14:29:59.999` dan tampil "14.29"; `16:00` tampil "15.59". Pengelompokan per jam atau perbandingan dengan waktu persis ikut meleset.
- **Apa yang diharapkan:** waktu dibulatkan ke milidetik terdekat.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Dugaan akar masalah:** pecahan hari Excel bersifat *floating point*; konversi ke milidetik memotong, tidak membulatkan.
- **Bukti:** ![T10](uji-lapangan/img/T10.jpg)

#### T11. Angka berformat lokal di kolom teks tidak dapat dikonversi lewat Ubah tipe

- **Apa yang dilakukan:** pada `a4_kotor.csv`, mengubah tipe `Nilai Rp` (`Rp 1.234.567`), `Persen` (`12,5%`), dan `Saldo` (`(1.500)` untuk negatif) ke Desimal.
- **Apa yang terjadi:** laporan konversi menyebut semua nilai (120 dari 120) akan menjadi kosong. Peringatannya jelas dan tidak ada yang berubah diam-diam, tetapi tidak ada jalur satu langkah; pengguna harus menyusun beberapa langkah "Ganti nilai". Penanda kosong `-`, `N/A`, dan `NULL` dilaporkan dengan benar (53 nilai menjadi kosong).
- **Apa yang diharapkan:** opsi format angka pada Ubah tipe: desimal koma, ribuan titik, awalan mata uang, akhiran persen, dan kurung sebagai negatif.
- **Tingkat:** sedang.
- **Jenis:** saran UX.

#### T12. Tanggal ISO menjadi "Tanggal & waktu" bila berkas juga memuat tanggal dd/mm/yyyy

- **Apa yang dilakukan:** mengimpor `a4_kotor.csv`; kolom `Tgl ISO` berisi `2023-07-07` tanpa jam.
- **Apa yang terjadi:** kolom bertipe Tanggal & waktu (TIMESTAMP) dan tampil "7 Jul 2023, 00.00". Relasi otomatis ke tabel tanggal tidak dibuat untuk TIMESTAMP (asumsi 56). Mengubah tipe ke Tanggal berhasil tanpa kegagalan.
- **Apa yang diharapkan:** kolom yang seluruh nilainya tanpa jam dikenali sebagai Tanggal.
- **Tingkat:** kecil.
- **Jenis:** *bug*.

#### T13. Tanggal berbahasa Indonesia dan serial tanggal Excel tidak punya jalur konversi

- **Apa yang dilakukan:** mengubah tipe `Tgl Panjang` (`12 Januari 2024`) dan `Tgl Serial` (`45303`) ke Tanggal.
- **Apa yang terjadi:** laporan konversi menyebut 120 dari 120 nilai akan menjadi kosong. Daftar format tanggal tidak memuat nama bulan, dan bilangan tidak dapat dijadikan tanggal. Serial masih dapat diubah dengan kolom kalkulasi `DATE(1899, 12, 30) + [Tgl Serial]`.
- **Apa yang diharapkan:** format "d MMMM yyyy" dengan nama bulan Indonesia dan Inggris, serta pilihan "serial tanggal Excel".
- **Tingkat:** kecil.
- **Jenis:** saran UX.

#### T14. Sheet tersembunyi tampil tanpa tanda

- **Apa yang dilakukan:** membuka dialog impor `x1_laporan.xlsx`; sheet `Rahasia` berstatus tersembunyi di Excel.
- **Apa yang terjadi:** daftar sheet berisi `Data, Laporan, Rahasia, Tipe` tanpa penanda.
- **Apa yang diharapkan:** sheet tersembunyi diberi tanda, misalnya "Rahasia (tersembunyi)".
- **Tingkat:** kecil.
- **Jenis:** saran UX.

#### T15. Profil kolom: nilai unik meleset pada tabel kecil dan format angka tidak seragam

- **Apa yang dilakukan:** membuka **Profil kolom** untuk tabel 80 sampai 300 baris.
- **Apa yang terjadi:** "≈ Unik" menampilkan 339 untuk kolom `id` yang berisi 300 nilai unik, 243 untuk 300 nomor faktur unik, dan 106 untuk 80 kode unik. Kolom Min dan Maks memakai bentuk mentah (`950.0`, `1.1586348034116655e+19`), sedangkan Rata-rata berformat lokal (`259.739,01`).
- **Apa yang diharapkan:** hitungan persis untuk tabel kecil (misalnya di bawah satu juta baris), dan format angka yang seragam.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

#### T16. Nama kolom otomatis tidak seragam antara CSV dan Excel

- **Apa yang dilakukan:** mengimpor berkas dengan *header* kosong dan *header* ganda.
- **Apa yang terjadi:** CSV memberi `column14` dan `Nilai_1`; Excel memberi `Kolom 4` dan pola `Nama (2)`.
- **Apa yang diharapkan:** satu pola penamaan berbahasa antarmuka.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

### Area B: model dan relasi

Data model dibuat oleh `scripts/uji-lapangan/bangkit_model.py`: fakta `m_transaksi.csv` (2.500 baris, 2023 sampai 2024, Maret 2023 sengaja kosong, 7 baris berkode `P999` yang tidak ada di dimensi, 5 baris tanpa kode, retur bernilai negatif), dimensi `m_produk.csv` dan `m_cabang.csv`, serta `m_kategori.csv` sebagai *snowflake* (Transaksi → Produk → Kategori). Oracle (`oracle-model.json`) dihitung dengan pandas lewat *join* manual. Test ada di `e2e/uji-lapangan/b-model.uji.ts`.

#### T17. Deteksi relasi otomatis membuat relasi yang seluruh barisnya yatim

- **Apa yang dilakukan:** mengimpor `b_auto_penjualan.csv` (kolom `id`, `id_produk`, `nama` berisi nama pelanggan, `qty`) dan `b_auto_produk.csv` (kolom `id`, `nama` berisi nama barang, `harga`), lalu **Model → Deteksi otomatis**.
- **Apa yang terjadi:** notifikasi "1 relasi dibuat dari deteksi otomatis." dan relasi `Penjualan[nama] → Barang[nama]` aktif, padahal tidak ada satu pun nilai yang cocok. Relasi yang benar (`id_produk → id`) tidak ditemukan karena nama kolomnya berbeda. Tabel `nama` barang × Jumlah `qty` menampilkan satu baris "(Kosong)" = 125 (oracle: delapan barang, misalnya Barang A = 35). Pada kumpulan tabel yang lebih besar, deteksi juga menghubungkan dua salinan dimensi satu sama lain (`ProdukDup[kode_produk] → Produk[kode_produk]`).
- **Apa yang diharapkan:** kandidat yang tingkat kecocokan nilainya nol (atau sangat rendah) tidak dibuat, atau ditawarkan lebih dulu beserta jumlah baris yatim.
- **Tingkat:** sedang (angka pindah ke "(Kosong)" sehingga terlihat, tetapi penyebabnya tidak diberitahukan).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** `suggestRelationships` hanya memeriksa nama kolom, kecocokan tipe, dan keunikan satu sisi; `createRelationshipQuiet` membuang peringatan hasil `checkRelationship`.
- **Bukti:** ![T17](uji-lapangan/img/T17.jpg)

#### T18. Kunci yang berbeda huruf besar/kecil atau berspasi di tepi tidak diberi petunjuk

- **Apa yang dilakukan:** mengimpor `b_transaksi_kunci_kotor.csv` (kode `p001`, ` P002`, `P003 `) dan `m_produk.csv`, lalu memeriksa relasi lewat formulir.
- **Apa yang terjadi:** "30 baris di TrxKotor memiliki kunci yang tidak ada di sisi satu (contoh:  P002, P003 , P999, p001)". Jumlahnya sama dengan oracle (30) dan relasi tetap dapat dibuat, jadi tidak ada yang diam-diam. Spasi di tepi sulit terlihat pada contoh, dan tidak ada petunjuk bahwa 29 dari 30 baris itu akan cocok setelah *trim* dan penyeragaman huruf (Power BI mencocokkan teks tanpa membedakan huruf besar/kecil).
- **Apa yang diharapkan:** peringatan menyebut berapa baris yatim yang cocok bila spasi dan huruf besar/kecil diabaikan, dengan tautan ke langkah "Format teks".
- **Tingkat:** kecil.
- **Jenis:** saran UX.

#### T19. Mengganti nama kolom kunci lewat transformasi memutus relasi tanpa pemberitahuan

- **Apa yang dilakukan:** membangun model bersih dengan relasi otomatis dan sebuah tabel `kategori` × measure, lalu di **Data → Produk → Transformasi** menambah langkah "Ganti nama kolom" (`kode_produk` menjadi `kode`) dan **Terapkan ke model**.
- **Apa yang terjadi:** notifikasi hanya "Langkah transformasi tabel Produk diterapkan." Daftar relasi tetap menampilkan `Transaksi[kode_produk] → Produk[kode_produk] (Aktif)`. Setiap visual yang melewati relasi itu menampilkan galat mentah: "Binder Error: Table "t1" does not have a column named "kode_produk" ... LINE 4: LEFT JOIN "tbl_produk" AS t1 ON ...". Mengganti nama tabel, sebaliknya, berjalan benar: relasi, ekspresi measure (`SUM('Faktur Penjualan'[nilai])`), dan angka visual ikut.
- **Apa yang diharapkan:** relasi mengikuti nama kolom baru, atau relasi ditandai rusak di tampilan Model dan visual menampilkan pesan yang menyebut relasi mana yang kehilangan kolomnya.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Bukti:** ![T19](uji-lapangan/img/T19.jpg)

#### T20. Deteksi relasi otomatis tidak menyebut baris yatim

- **Apa yang dilakukan:** **Deteksi otomatis** pada model bersih.
- **Apa yang terjadi:** tiga relasi yang benar dibuat, dengan notifikasi "3 relasi dibuat dari deteksi otomatis." Tujuh baris berkode `P999` baru diketahui bila relasi yang sama diperiksa lewat formulir ("7 baris di Transaksi memiliki kunci yang tidak ada di sisi satu (contoh: P999)").
- **Apa yang diharapkan:** ringkasan deteksi menyebut relasi yang memiliki baris yatim.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

#### T21. ID di atas 2^53 sebagai kunci visual dan slicer: label salah dan filter tidak cocok

- **Apa yang dilakukan:** mengimpor `a6_id_panjang.csv`, membuat tabel `nik` × Jumlah `nilai`, slicer `nik`, dan kartu Jumlah `nilai`, lalu memilih NIK `9171172360065931` di slicer.
- **Apa yang terjadi:** tabel menampilkan label yang tidak ada di sumber (`9171172360065932`, `9171172360065936`, ...). Slicer menampilkan `9171172360065932` untuk NIK tersebut; setelah dipilih, kartu menjadi "(Kosong)" (oracle 246) karena nilai filter yang dikirim sudah dibulatkan.
- **Apa yang diharapkan:** label persis dan filter mengembalikan baris NIK itu.
- **Tingkat:** menghalangi (hasil filter salah tanpa peringatan).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** sama dengan T04; nilai kunci BIGINT melewati `Number` sebelum dipakai sebagai label dan literal filter.
- **Bukti:** ![T21](uji-lapangan/img/T21.jpg)

### Area C: measure

Model uji (`e2e/uji-lapangan/model.ts`) dibuat seluruhnya lewat antarmuka: empat tabel area B, tabel tanggal Kalender dari `Transaksi[tanggal]` (731 hari), relasi nonaktif `Transaksi[tanggal_kirim] → Kalender[Tanggal]`, dan 21 measure: total, rata-rata, jumlah baris, hitung unik, rasio dengan DIVIDE, porsi dari semua (ALL), porsi total visual (ALLSELECTED), CALCULATE dengan filter kolom fakta dan kolom *snowflake*, VAR/RETURN, SWITCH kategori, USERELATIONSHIP, total berjalan, YTD, MTD, tahun lalu, YoY, MoM, rata-rata bergerak tiga bulan, dan rata-rata bulanan dengan *context transition*. Test ada di `e2e/uji-lapangan/c-measure.uji.ts`.

Hasil utama: 917 sel (matriks Tahun > Bulan dengan 20 measure termasuk subtotal tahun, total, dan baris "(Kosong)" untuk kiriman di luar kalender; tabel per kategori, pulau, dan divisi dengan 21 measure) sama dengan oracle pandas. Tidak ada selisih angka.

#### T22. Ekspresi yang lolos validasi tetapi gagal saat dijalankan tampil "valid" tanpa nilai

- **Apa yang dilakukan:** di editor measure menulis `CALCULATE([Total Nilai], Kalender[Tanggal] > "kemarin")` atau `SQRT(-1)`, menyimpannya, lalu memakainya di kartu.
- **Apa yang terjadi:** editor menampilkan "✓ Ekspresi valid" tanpa nilai pratinjau dan tanpa pesan, tombol Simpan aktif. Kartu lalu menampilkan galat mentah mesin: "Conversion Error: invalid date field format: "kemarin", expected format is (YYYY-MM-DD) LINE 5: WHERE (t1."Tanggal" > 'kemarin') ^" dan "Out of Range Error: cannot take square root of a negative number".
- **Apa yang diharapkan:** perbandingan tanggal dengan teks yang bukan tanggal ditolak saat validasi; galat saat menjalankan pratinjau ditampilkan di editor; visual menampilkan pesan berbahasa antarmuka tanpa potongan SQL.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Dugaan akar masalah:** `MeasuresPanel` menelan galat `runQuery` pratinjau (`.catch(() => undefined)`), dan galat query visual ditampilkan apa adanya.
- **Bukti:** ![T22](uji-lapangan/img/T22.jpg)

#### T23. Hal kecil di editor measure

- **Apa yang dilakukan:** mengosongkan ekspresi; menulis `[Total Nilai] / 1e15`.
- **Apa yang terjadi:** ekspresi kosong tidak menampilkan pesan apa pun (tombol Simpan nonaktif tanpa alasan yang terlihat). Nilai 0,0000056635 tampil sebagai "0" pada format otomatis (maksimum empat desimal untuk nilai di bawah 1), sehingga tidak dapat dibedakan dari nol.
- **Apa yang diharapkan:** pesan "Ekspresi wajib diisi", dan notasi ilmiah atau digit bermakna untuk nilai yang sangat kecil.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

Pesan galat lain yang diuji sudah jelas, berbahasa Indonesia, dan menandai posisi: kurung tidak seimbang ("Ekspresi belum lengkap. Diharapkan )."), kurung berlebih, kolom, tabel, measure, dan fungsi tidak dikenal, kolom tanpa agregasi, jumlah argumen, teks dijumlahkan dan `"abc" + 1` ("Nilai di sini harus berupa angka."), *string* tidak ditutup, referensi melingkar, operator menggantung, dan *context transition* yang belum didukung (batasan terdokumentasi, berpesan jelas). Tidak satu pun dapat disimpan.

### Area D: dashboard

Test `e2e/uji-lapangan/d-dashboard.uji.ts` membangun tiga halaman lewat antarmuka (menu "+" di panel Data, panel Visualisasi, panel Filter, panel Bookmark) di atas model area C: halaman Ringkasan (kartu, KPI dengan target, slicer pulau, grafik kolom per pulau, grafik garis bulanan, tabel kategori), halaman Detail (matriks divisi > kategori × tahun, grafik batang berhierarki Tahun > Bulan, tabel pulau, filter halaman), dan halaman Navigasi (dua tombol, kartu). Setelah setiap interaksi, angka setiap visual dibaca dari tampilan (tabel, matriks, "Lihat sebagai tabel" pada grafik, nilai lengkap kartu) dan dibandingkan dengan oracle. Empat belas langkah verifikasi tidak menemukan selisih angka.

#### T24. Menggeser visual dengan tombol panah beberapa kali membuat layar putih

- **Apa yang dilakukan:** pada halaman berisi kartu dan slicer yang bersebelahan (dua visual pertama yang ditambahkan), memfokuskan kartu, menekan Enter untuk memilihnya, lalu menekan Panah Kanan tiga kali berturut-turut, sesuai petunjuk "Visual terpilih: panah untuk memindah".
- **Apa yang terjadi:** seluruh antarmuka hilang (isi `body` kosong) dengan galat "Minified React error #185" (*maximum update depth exceeded*). Laporan yang belum disimpan hilang; pengguna harus memuat ulang halaman. Satu kali tekan, atau menggeser visual yang tidak bertabrakan dengan visual lain, berjalan normal.
- **Apa yang diharapkan:** visual bergeser dan visual lain menyesuaikan, tanpa galat.
- **Tingkat:** menghalangi (layar putih dan kehilangan pekerjaan pada alur keyboard yang dianjurkan antarmuka).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** perubahan tata letak beruntun saat visual bertabrakan memicu pemadatan `react-grid-layout` dan penulisan ulang tata letak ke store secara berulang. Aplikasi juga tidak memiliki *error boundary*, sehingga galat render apa pun berakhir dengan layar kosong.
- **Bukti:** layar kosong (gambar tidak disertakan karena seluruhnya putih).

### Area E: simpan, buka ulang, dan ekspor

Test ada di `e2e/uji-lapangan/e-simpan.uji.ts`. Yang lolos: simpan dengan dan tanpa data tertanam, buka ulang dengan angka, pilihan slicer, dan susunan yang sama; data tertanam identik setelah simpan, buka, simpan; pencocokan otomatis berkas bernama sama; pemilihan manual untuk berkas bernama lain; kolom hilang dilaporkan ("Kolom berikut tidak ditemukan di m_transaksi.csv: diskon") dan visual yang terdampak menyebut measure serta kolomnya; **Ganti file sumber** memberi angka yang sama dengan oracle berkas baru (1.500 baris). Laporan dengan data tertanam untuk model uji (2.556 baris) berukuran 77,6 kB, yaitu 0,53 kali ukuran CSV sumbernya (146 kB); tanpa data 8,8 kB. Ukuran untuk data besar ada di tabel performa.

#### T25. Perubahan tipe kolom pada berkas sumber tidak diberitahukan

- **Apa yang dilakukan:** menyimpan laporan tanpa data, membukanya lagi, lalu di dialog "Hubungkan ulang data" memberi `e_transaksi_qty_teks.csv` (kolom `qty` berisi teks seperti `12 pcs`) sebagai `m_transaksi.csv`.
- **Apa yang terjadi:** dialog menutup tanpa notifikasi. Tabel yang memakai measure `Nilai per Unit` menampilkan "Measure Nilai per Unit: Nilai di sini harus berupa angka." tanpa menyebut bahwa kolom `qty` kini bertipe teks. Kartu Total Nilai tetap benar. Berkas yang kehilangan kolom, sebaliknya, dilaporkan dengan jelas.
- **Apa yang diharapkan:** notifikasi "Tipe kolom qty berubah dari Bilangan bulat menjadi Teks", seperti notifikasi kolom hilang.
- **Tingkat:** sedang.
- **Jenis:** saran UX.
- **Dugaan akar masalah:** `reloadTableFromFile` hanya membandingkan nama kolom dengan skema tersimpan.
- **Bukti:** ![T25](uji-lapangan/img/T25.jpg)

#### T26. PDF satu halaman berukuran 8,6 MB dan teksnya tidak dapat dicari

- **Apa yang dilakukan:** **File → Ekspor halaman ke PDF** untuk halaman berisi kartu, slicer, tabel, dan grafik kolom, pada tema terang dan gelap. Berkas diperiksa dengan pypdf dan Pillow.
- **Apa yang terjadi:** PDF valid, satu halaman 624 × 645 pt, memuat satu gambar 1.664 × 1.720 piksel, dengan latar mengikuti tema. Ukurannya 8.589.481 byte pada kedua tema, 37 kali PNG halaman yang sama (232 kB). Halaman tidak memuat teks (`extract_text()` kosong), jadi angka tidak dapat dicari, dipilih, atau dibaca pembaca layar. PNG valid dan terbaca.
- **Apa yang diharapkan:** ukuran setara PNG, dan idealnya teks yang dapat dipilih.
- **Tingkat:** sedang (lampiran surel 8,6 MB per halaman).
- **Jenis:** kinerja.
- **Dugaan akar masalah:** `pdf.addImage(dataUrl, 'PNG', ...)` di `exportPage` menyimpan piksel tanpa kompresi (jsPDF dibuat tanpa `compress: true`).

#### T27. Hal kecil pada tampilan tabel dan ekspor

- **Apa yang dilakukan:** melihat tabel empat measure pada ukuran bawaan, di layar dan di hasil ekspor.
- **Apa yang terjadi:** angka dipotong dengan elipsis ("411.838....", "5.663.51…") dan judul kolom terpotong ("Jumlah T…"); nilai lengkap hanya ada di *tooltip*, yang tidak ikut ke PNG atau PDF. Bingkai visual yang sedang terpilih dan batang gulir tabel ikut terekspor.
- **Apa yang diharapkan:** kolom angka tidak dipotong (lebar minimum mengikuti isi, atau teks mengecil), dan ekspor tanpa bingkai pilihan.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

### Area F: skala dan performa

Data dibuat oleh `scripts/uji-lapangan/bangkit_besar.py` (10 kolom: bilangan bulat, tanggal, kode, teks, desimal). Test `e2e/uji-lapangan/f-skala.uji.ts` mengukur setiap ukuran pada halaman baru dan tetap membandingkan total dan nilai per pulau dengan oracle. Hasil lengkap ada di [Tabel performa](#tabel-performa). Ringkasnya: CSV sampai 20 juta baris (1,35 GB) terimpor tanpa galat, thread utama tetap merespons selama impor (jeda terpanjang 0,3 detik), dan seluruh angka cocok. Batas memori tidak tercapai pada mesin uji, sehingga pesan saat memori habis belum teramati.

#### T28. Grid data tidak dapat digulir melewati baris ke-1.198.394

- **Apa yang dilakukan:** mengimpor CSV 3 juta, 6 juta, dan 20 juta baris, lalu di tampilan Data menggulir grid sampai paling bawah.
- **Apa yang terjadi:** baris terbawah yang tampil selalu nomor 1.198.394; baris sesudahnya tidak dapat dilihat dan tidak ada keterangan. Pada 200 ribu dan 1 juta baris, baris terakhir tercapai dalam 0,1 detik. Angka visual tidak terpengaruh.
- **Apa yang diharapkan:** semua baris dapat dijangkau (misalnya lewat "lompat ke baris" atau pengguliran berskala), atau keterangan bahwa pratinjau dibatasi.
- **Tingkat:** sedang.
- **Jenis:** *bug*.
- **Dugaan akar masalah:** tinggi elemen gulir = jumlah baris × 28 px melampaui tinggi maksimum elemen di Chromium (33.554.428 px ≈ 1.198.372 baris).

#### T29. Menyimpan 3 juta baris dengan data tertanam membekukan antarmuka sekitar 6 detik

- **Apa yang dilakukan:** mengimpor 3 juta baris, membuka dialog Simpan (kotak "Sertakan data di dalam file" bawaannya mati di atas 2 juta baris), mencentangnya, lalu menyimpan.
- **Apa yang terjadi:** berkas 89 MB tersimpan dalam 10,1 detik, dengan satu tugas panjang 6,0 detik di thread utama; selama itu animasi indikator proses berhenti. Untuk 1 juta baris: 4 detik, berkas 29,6 MB. Dialog tidak memperkirakan ukuran berkas.
- **Apa yang diharapkan:** serialisasi (base64 dan `JSON.stringify`) dipecah atau dipindah ke *worker*, dan dialog menampilkan perkiraan ukuran.
- **Tingkat:** kecil.
- **Jenis:** kinerja.

Catatan lain tanpa nomor temuan: Parquet 1 juta baris (CSP dilewati) dibaca seluruhnya di thread utama, dua kali (pratinjau lalu impor), dengan tugas panjang 1,1 sampai 1,2 detik dan *heap* JavaScript 290 MB; ini sesuai batasan yang sudah dicatat di asumsi 8.

<!-- AREA-G -->

### Area H: ketahanan

Test ada di `e2e/uji-lapangan/h-ketahanan.uji.ts`. Yang lolos: berkas yang tidak didukung lewat seret-lepas ("Format file tidak didukung: foto.png"; untuk `.xls` "Format .xls lama tidak didukung. Simpan ulang file sebagai .xlsx."), CSV kosong ("File kosong."), CSV yang hanya berisi *header*, laporan berversi lebih baru ("Laporan dibuat dengan format versi 99 yang lebih baru dari versi aplikasi ini."), laporan terpotong, bukan laporan, atau dengan data tertanam rusak (ditolak tanpa mengubah keadaan aplikasi, dan laporan yang benar tetap dapat dibuka sesudahnya), enam berkas dijatuhkan sekaligus (antrean impor berurutan, satu dibatalkan tanpa mengganggu yang lain), peringatan `beforeunload` saat memuat ulang dengan pekerjaan belum disimpan (tidak muncul bila belum ada perubahan), dan dua tab yang bekerja terpisah.

#### T30. Memilih berkas yang tidak didukung lewat pemilih berkas membuat layar putih

- **Apa yang dilakukan:** **File → Impor data…** (atau tombol **Impor data**), lalu memilih `foto.png`, `laporan.pdf`, atau `lama.xls`. Pemilih berkas menyaring ekstensi, tetapi pengguna dapat beralih ke "Semua berkas"; `.xls` adalah pilihan yang wajar bagi pengguna Excel.
- **Apa yang terjadi:** seluruh antarmuka hilang (galat tak tertangkap `unsupportedFormat: foto.png` atau `legacyExcel`). Model dan laporan yang belum disimpan hilang. Berkas yang sama lewat seret-lepas ditolak dengan notifikasi yang benar.
- **Apa yang diharapkan:** notifikasi yang sama dengan jalur seret-lepas.
- **Tingkat:** menghalangi (layar putih dan kehilangan pekerjaan).
- **Jenis:** *bug*.
- **Dugaan akar masalah:** input berkas di `Header` memasukkan berkas ke antrean tanpa pemeriksaan format; `ImportDialogInner` memanggil `formatOf(file)` di dalam inisialisasi *state*, sehingga `ImportError` terlempar saat render. `handleDroppedFiles` sudah menyaringnya. Bersama T24, ini menunjukkan perlunya *error boundary* di tingkat aplikasi.

#### T31. Pesan galat mentah berbahasa Inggris pada berkas rusak

- **Apa yang dilakukan:** mengimpor JSON rusak, gambar berekstensi `.csv` atau `.xlsx`, teks berekstensi `.parquet`; membuka laporan terpotong atau dengan data tertanam rusak.
- **Apa yang terjadi:** aplikasi tetap berjalan dan menolak berkas, tetapi pesannya mentah: "File tidak dapat dibaca: Unexpected end of JSON input", "Doesn't look like an `.xlsx` file", "parquet file invalid (footer != PAR1)", "Invalid Input Error: Error when sniffing file "nusabi_..." ... Delimiter Candidates: ...", "File bukan laporan NusaBI yang valid: JSON: Unterminated string in JSON at position 38419", "$.format: expected "nusabi-report"", dan "Failed to fetch" untuk data tertanam rusak.
- **Apa yang diharapkan:** pesan berbahasa antarmuka yang menyebut dugaan penyebab (berkas bukan CSV, berkas terpotong, data tertanam rusak), dengan rincian teknis di bagian yang dapat dibuka.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

#### T32. Impor yang sedang berjalan tidak dapat dibatalkan

- **Apa yang dilakukan:** mengimpor CSV 3 juta baris, lalu mencoba membatalkan saat indikator "Mengimpor…" tampil (tombol dan Escape).
- **Apa yang terjadi:** indikator tidak memiliki tombol batal dan Escape tidak berpengaruh; impor berjalan sampai selesai (6,6 detik untuk 3 juta baris, 43 detik untuk 20 juta baris). Membatalkan di dialog sebelum impor dimulai berjalan benar.
- **Apa yang diharapkan:** tombol batal untuk impor yang lama.
- **Tingkat:** kecil.
- **Jenis:** saran UX.

<!-- AREA-H-SELESAI -->

## Yang lolos dan diuji

<!-- LOLOS -->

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

<!-- USULAN -->

## Area yang belum sempat diuji

<!-- BELUM -->

## Cara menjalankan ulang

<!-- CARA -->
