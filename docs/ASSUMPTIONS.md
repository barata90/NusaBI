# Asumsi

Instruksi proyek meminta asumsi yang paling masuk akal diambil tanpa bertanya balik. Daftar ini mencatat asumsi tersebut agar mudah ditinjau dan diubah.

## Proses kerja

1. **Branch dan PR.** Branch kerja ditetapkan oleh lingkungan pengembangan. Setiap fase atau sub-fase dikerjakan di satu branch dengan satu PR ke `main`; bila PR sebelumnya sudah di-*merge*, branch dimulai ulang dari `main` terbaru.
2. **Bahasa dokumentasi.** README dan dokumen di `docs/` (termasuk `PANDUAN-PENGEMBANGAN.md`) ditulis dalam bahasa Indonesia, sama dengan antarmuka. Istilah teknis dipertahankan dalam bahasa aslinya.

## Data dan impor

3. **Deteksi tipe CSV memindai seluruh file** (`sample_size = -1`). Lebih lambat untuk file sangat besar, tetapi mencegah impor gagal atau salah tipe karena nilai janggal di baris akhir. Bila konversi tetap gagal, semua kolom diimpor sebagai teks dan pengguna diberi peringatan; tidak ada baris yang dibuang diam-diam (`ignore_errors` tidak dipakai).
4. **Desimal koma ditebak dengan heuristik**: file berpemisah titik koma/tab/garis tegak yang berisi angka seperti `1.234,56` dianggap memakai desimal koma dan titik sebagai pemisah ribuan. Pengguna dapat mengubahnya di dialog impor.
5. **Tanggal ambigu** (mis. `05/01/2024`) mengikuti deteksi DuckDB, yang pada pengujian memilih `dd/mm/yyyy`. Format eksplisit dapat dipilih di dialog impor.
6. **Excel**: hanya `.xlsx`/`.xlsm` (bukan `.xls` lama); baris pertama dianggap *header* (dapat dimatikan); baris kosong diabaikan; kolom bertipe campuran menjadi teks. Sel tanggal dibaca sebagai tanggal UTC tanpa zona waktu.
7. **JSON**: diparse di JavaScript. Objek bersarang diratakan satu tingkat (`alamat.kota`); tingkat lebih dalam dan array disimpan sebagai teks JSON. String ISO `YYYY-MM-DD` dikenali sebagai tanggal.
8. **Parquet**: dibaca seluruhnya ke memori dengan `hyparquet`; tipe diambil dari skema Parquet. DECIMAL dibaca sebagai DOUBLE. Untuk file Parquet berukuran ratusan MB, impor dapat lambat (lihat DECISIONS.md).
9. **Zona waktu**: tanggal dan waktu diperlakukan sebagai nilai tanpa zona (UTC) dan tidak dikonversi ke zona waktu lokal.
10. **Pratinjau data menampilkan nilai mentah** tanpa pembulatan dan tanpa pemisah ribuan agar dapat diverifikasi; pemformatan hanya berlaku di visual.

## Model dan semantik

11. **Relasi hanya *one-to-many* dan satu arah** (filter mengalir dari sisi *one* ke sisi *many*). Relasi dua arah, *many-to-many*, dan USERELATIONSHIP ditunda. Relasi yang menimbulkan jalur ganda dibuat nonaktif dan diabaikan oleh query.
12. **Kunci duplikat di sisi *one* ditolak**; baris yatim di sisi *many* diizinkan dan tampil sebagai kategori "(Kosong)", sama dengan Power BI.
13. **Kategori dari tabel yang tidak terhubung** ke tabel agregasi membuat nilai measure berulang. Bila kunci visual berasal dari dua tabel berbeda yang sama-sama tidak terhubung ke suatu tabel fakta, kombinasi barisnya dibentuk dari perkalian domain nilai masing-masing tabel.
14. **Hierarki tanggal** otomatis berisi Tahun → Kuartal → Bulan (tanpa Hari agar sumbu tidak terlalu padat). Bagian tanggal diperlakukan sebagai turunan kolom dasarnya untuk keperluan CALCULATE.
15. **Perbedaan kecil dari DAX** dicatat di `docs/MEASURES.md` (pembagian `/` dengan nol menjadi BLANK, `BLANK() = 0` bernilai FALSE, pembulatan menjauhi nol).
16. **Nama measure unik** di seluruh model (tidak peka huruf besar/kecil). Mengganti nama tabel atau measure memperbarui ekspresi yang merujuknya.

## Visual dan interaksi

17. **Slicer dan *cross-filter* berlaku per halaman.** Slicer tidak disinkronkan antar halaman pada Fase 1. Slicer saling memfilter daftar nilainya.
18. ***Cross-filter* dengan pilihan ganda pada dua kunci** (mis. sumbu + legenda) diterapkan sebagai filter IN per kolom; untuk pilihan tunggal hasilnya persis.
19. **Batas jumlah**: grafik batang/kolom 50 kategori (dapat diubah), garis/area 500, pai 8 kategori teratas tanpa irisan "Lainnya" (menjumlah sisa kategori di klien tidak akurat untuk measure non-aditif), legenda 20 seri, tabel 5.000 baris, matriks 20.000 baris dan 50 kombinasi kolom, daftar slicer 1.000 nilai. Visual menampilkan catatan bila hasil terpotong.
20. **Warna seri** diambil berurutan dari palet; seri ke-9 dan seterusnya memakai abu-abu netral. Warna pai mengikuti urutan nilai kunci, bukan peringkat nilai.
21. **Kartu memakai satuan ringkas** (rb, jt, M) untuk nilai ≥ 1 juta bila format measure "Otomatis"; nilai lengkap tersedia di *tooltip* elemen.
22. **Kanvas** memakai grid 24 kolom, tinggi baris 30 px, dan pemadatan vertikal (visual tidak saling menimpa).

## Laporan dan penyimpanan

23. **Data tertanam aktif secara default** bila total baris model ≤ 2 juta. Format: Arrow IPC → gzip → base64 di dalam JSON. Laporan tanpa data meminta file sumber dan mencocokkan nama file otomatis.
24. **Tema terang/gelap disimpan di file laporan**; laporan baru mengikuti preferensi sistem.
25. **Pilihan slicer ikut tersimpan** di laporan; status *cross-filter* dan *drill* tidak disimpan.
26. **Lokal format angka** mengikuti bahasa antarmuka (`id-ID` atau `en-US`); mata uang default IDR.
27. ***Undo/redo* belum tersedia** di Fase 1; peringatan muncul saat meninggalkan halaman dengan perubahan belum disimpan.

## Akses dan keamanan

28. **Akses terbatas sepenuhnya diserahkan ke Cloudflare Access** (undangan berbasis email). Aplikasi tidak memiliki login sendiri dan tidak menyimpan rahasia di sisi klien.
29. **Tidak ada telemetri atau analitik** di dalam aplikasi.

## Transformasi data (Fase 2A)

Semantik operasi mengikuti Power Query kecuali disebut lain. Setiap langkah yang mengubah jumlah baris atau nilai melaporkan jumlahnya di editor; tidak ada baris yang hilang tanpa keterangan.

30. **BLANK pada filter.** "Tidak sama dengan", "tidak berisi", dan "tidak termasuk dalam" mempertahankan baris BLANK; kondisi lain yang bernilai BLANK dianggap tidak lolos. Perbandingan teks peka huruf besar/kecil kecuali opsi "abaikan huruf besar/kecil" dicentang.
31. **Urutan baris selalu deterministik.** Setiap langkah membawa kolom urutan tersembunyi. Pengurutan bersifat stabil; BLANK di awal untuk urut naik dan di akhir untuk urut turun.
32. **Hapus duplikat** mempertahankan kemunculan pertama, peka huruf besar/kecil, dan menganggap BLANK sama dengan BLANK. Tanpa pilihan kolom, semua kolom dibandingkan.
33. **Baris kosong** adalah baris yang semua kolomnya BLANK atau teks yang hanya berisi spasi. Mode "kosong di kolom terpilih" membuang baris yang salah satu kolom terpilihnya kosong.
34. **Isi ke bawah/atas** hanya mengisi BLANK, tidak mengisi teks kosong.
35. **Ganti nilai** dengan "cocokkan seluruh isi sel" membandingkan nilai sel; tanpa opsi itu, penggantian dilakukan pada bagian teks (hanya kolom teks). Mencari BLANK berarti mengganti sel BLANK.
36. **Pisah kolom** menghasilkan kolom `nama.1`, `nama.2`, dan seterusnya bertipe teks. Mode "setiap pemisah" membuat kolom sebanyak bagian terbanyak pada data saat langkah dijalankan (maksimal 50). Bila pemisah tidak ditemukan, seluruh teks masuk ke bagian pertama, bagian lain BLANK, dan jumlah nilainya dilaporkan. Mode posisi memakai posisi awal berbasis 0.
37. **Gabung kolom** melewati nilai BLANK (sama dengan `Text.Combine`); bila semua BLANK hasilnya teks kosong.
38. **Kolom kalkulasi** memakai bahasa ekspresi *measure* dalam mode baris: `[kolom]` merujuk kolom hasil langkah sebelumnya. Agregasi, referensi *measure*, CALCULATE, dan RELATED tidak tersedia di mode ini dan menghasilkan galat yang jelas.
39. **Group by**: urutan grup mengikuti kemunculan pertama, BLANK membentuk grup sendiri. Jumlah/rata-rata hanya untuk kolom angka; "hitung" menghitung nilai non-BLANK, "hitung baris" menghitung semua baris.
40. **Merge** mencocokkan kunci BLANK dengan kunci BLANK (perilaku Power Query, berbeda dengan SQL). Kolom tabel kanan langsung diekspansi dengan awalan `NamaTabel.` (dapat diubah atau dikosongkan). Baris tanpa pasangan di tiap sisi dilaporkan; bila kunci kanan tidak unik, pertambahan baris dilaporkan.
41. **Append** mencocokkan kolom berdasarkan nama; kolom yang tidak ada di salah satu tabel diisi BLANK dan tipe disatukan ke tipe bersama.
42. **Pivot** membuat satu kolom per nilai unik kolom atribut (diurutkan, maksimal 200 kolom); nilai BLANK menjadi kolom `(null)`. Sel tanpa baris sumber bernilai BLANK, termasuk untuk agregasi "hitung".
43. **Unpivot** secara default tidak menjadikan sel BLANK sebagai baris, sama dengan Power Query; jumlah sel yang dilewati dilaporkan dan opsi "Pertahankan nilai BLANK" tersedia. Kolom nilai memakai tipe bersama kolom-kolom yang di-*unpivot*.
44. **Transpose** dibatasi 200 baris masukan. Hasilnya bertipe teks: kolom `Kolom` berisi nama kolom asal, diikuti `Baris 1` sampai `Baris N`.
45. **Ubah tipe** mengubah nilai yang gagal dikonversi menjadi BLANK dan melaporkan jumlahnya. Format tanggal hanya berlaku untuk kolom teks; kolom yang sudah bertipe tanggal cukup di-*cast*. Mengubah tipe dari tampilan Data sekarang menambahkan langkah "Ubah tipe" sehingga tercatat dan dapat dibatalkan.
46. **Langkah galat.** Bila sebuah langkah gagal (mis. kolom yang dirujuk hilang), langkah itu dan langkah sesudahnya tidak diterapkan; tabel memakai hasil langkah valid terakhir. Langkah ditandai di editor dan tabel ditandai di daftar tabel, serta pesan muncul saat langkah diterapkan, file sumber diganti, atau laporan dibuka.
47. **Data mentah disimpan terpisah** begitu tabel mendapat langkah pertama. Data tertanam di `.nusabi.json` adalah data mentah, sehingga langkah tetap dapat diubah setelah laporan dibuka ulang.
48. **Ganti file sumber** membandingkan kolom file baru dengan skema sumber terakhir dan melaporkan kolom yang hilang, lalu menerapkan ulang semua langkah pada tabel itu dan tabel yang bergantung padanya.
49. **Tabel turunan** (*reference query*) dibangun dari hasil akhir tabel lain dan tidak memiliki data sendiri, sehingga tidak ikut disimpan sebagai data tertanam. Tabel turunan diperbarui otomatis bila tabel dasarnya berubah. Rujukan melingkar ditolak.
50. **Pratinjau editor** menampilkan 100 baris pertama tiap langkah; jumlah baris dihitung atas seluruh data.
51. **Format laporan versi 2.** Laporan versi 1 (Fase 1) tetap dapat dibuka: penggantian tipe (`typeOverrides`) dimigrasikan menjadi langkah "Ubah tipe" pertama. Laporan yang disimpan ulang memakai versi 2, yang tidak dapat dibuka oleh aplikasi Fase 1.
52. **Laporan contoh.** Toko dan Target kini dimuat dari `toko_mentah.csv` dan `target_bulanan.csv` lalu dibersihkan dengan langkah transformasi; hasil akhirnya identik dengan `toko.csv` dan `target.csv`, sehingga angka laporan tidak berubah. Kolom `Tgl Buka` (dd/mm/yyyy) sudah dikenali sebagai DATE oleh deteksi otomatis CSV, sehingga contoh tidak memerlukan langkah ubah tipe tanggal. Tabel tanggal contoh tetap `kalender.csv`, ditambah kolom kalkulasi `periode_kuartal`; pembuatan tabel tanggal otomatis (CALENDAR) tidak termasuk Sub-fase 2A.
