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

## Time intelligence, tabel tanggal, dan fungsi konteks filter (Sub-fase 2B)

Semantik fungsi mengikuti DAX. Perbedaan yang disengaja dicatat di `docs/MEASURES.md` (bagian "Perbedaan dari DAX").

53. **Tabel tanggal otomatis** dibangun dari satu kolom tanggal yang dipilih. Secara bawaan rentangnya diperluas ke tahun penuh (1 Januari tahun awal s.d. 31 Desember tahun akhir), seperti praktik yang disarankan untuk tabel tanggal Power BI; opsi ini dapat dimatikan. Rentang dibatasi 73.050 hari (± 200 tahun) agar nilai tanggal janggal tidak menghasilkan tabel raksasa; bila terlampaui, tabel ditandai bermasalah dengan pesan yang menyebut rentangnya.
54. **Kolom tabel tanggal**: Tanggal, Tahun, Kuartal (1–4), Bulan (1–12), Nama Bulan, Minggu (minggu ISO 8601, dimulai Senin), Hari dalam Minggu (1 = Senin … 7 = Minggu), Nama Hari, dan Tahun-Bulan (teks `yyyy-mm` yang urut kronologis). Nama kolom, bulan, dan hari mengikuti bahasa antarmuka **saat tabel dibuat** dan disimpan bersama tabel, sehingga rujukan measure dan pilihan slicer tidak berubah ketika bahasa diganti. Untuk nama dalam bahasa lain, buat tabel tanggal baru.
55. **Tabel tanggal dibangun ulang otomatis** setiap kali tabel sumbernya berubah (impor ulang, langkah transformasi, ganti file sumber), sama dengan tabel turunan. Datanya tidak disimpan sebagai data tertanam di `.nusabi.json`; tabel dibangkitkan lagi saat laporan dibuka. Langkah transformasi tetap dapat ditambahkan pada tabel tanggal.
56. **Relasi otomatis** dari kolom sumber ke kolom Tanggal hanya dibuat bila kolom sumber bertipe DATE. Untuk kolom TIMESTAMP, nilai yang memiliki jam tidak akan cocok dengan tanggal saja, sehingga relasi tidak dibuat dan pengguna diberi keterangan.
57. **Syarat tabel tanggal** sama dengan Power BI: kolom bertipe tanggal, tanpa BLANK, unik, kontinu (tidak ada tanggal terlewat antara minimum dan maksimum), dan untuk TIMESTAMP tanpa jam selain 00:00. Kolom yang tidak memenuhi syarat tidak dapat ditandai; jumlah masalah dan contoh nilainya ditampilkan. Rentang yang bukan tahun penuh hanya diberi saran, tidak ditolak.
58. **Penanda tabel tanggal tidak dihapus otomatis** bila data kemudian berubah dan tidak lagi memenuhi syarat. Status diperiksa ulang setiap kali tabel ditampilkan dan lencana berubah merah dengan penjelasan, sehingga pengguna dapat memperbaiki data atau menghapus penanda. Tabel tanggal yang dibangkitkan langsung ditandai.
59. **Aturan tabel tanggal DAX**: filter pada kolom tanggal tabel tanggal (fungsi tabel tanggal maupun filter boolean CALCULATE) menghapus filter lain pada tabel itu. Aturan ini juga berlaku untuk kolom bertipe tanggal yang menjadi kunci sisi *one* relasi aktif walaupun tabelnya belum ditandai, sama dengan DAX. Laporan lama tanpa filter CALCULATE pada kolom seperti itu tidak terpengaruh.
60. **Ketidakjelasan dokumentasi DAX** diselesaikan dengan sumber resmi terbaru: PREVIOUSYEAR memakai tanggal pertama yang terlihat; perluasan akhir bulan DATEADD diterapkan bila dua hari terakhir bulan terpilih; pilihan tanggal yang tidak kontinu digeser per tanggal (bukan galat). Situs dokumentasi DAX tidak dapat diakses langsung dari lingkungan pengembangan, sehingga rincian ini diverifikasi lewat ringkasan hasil pencarian dokumentasi Microsoft dan diuji dengan angka manual.
61. **Context transition** (measure di dalam iterator atau kondisi FILTER, iterasi atas VALUES atau fungsi tabel tanggal) belum didukung dan menghasilkan galat yang jelas. Hasil yang benar membutuhkan domain iterasi yang persis, termasuk nilai yang measure-nya BLANK; perluasan *planner* untuk itu ditunda agar tidak ada angka yang keliru.
62. **ALLSELECTED** memulihkan filter tingkat laporan: slicer, *cross-filter*, dan *drill* pada visual itu. Pengelompokan visual dan filter CALCULATE di dalam cakupan dilepas.
63. **Galeri measure**: dasar dapat berupa measure atau penjumlahan kolom angka; kolom tanggal bawaan adalah kolom tabel tanggal yang ditandai, lalu kunci relasi bertipe tanggal, lalu kolom tanggal pertama. Nama measure dibentuk dalam bahasa antarmuka dan dapat diubah. Pertumbuhan YoY/MoM bernilai BLANK bila periode berjalan kosong. Rata-rata bergerak memakai bulan kalender penuh dan membagi dengan jumlah bulan dalam jendela yang ada di kolom tanggal (pada tabel tanggal yang kontinu, bulan tanpa transaksi tetap dihitung sebagai pembagi, berbeda dengan AVERAGEX yang melewati bulan BLANK). Kontribusi bawaan memakai total visual (`ALLSELECTED()`).
64. **Gunakan baris pertama sebagai header**: sel header BLANK atau kosong mempertahankan nama kolom lama; nama ganda (tidak peka huruf besar/kecil, karena DuckDB juga tidak peka) diberi akhiran `_1`, `_2`, …; tabel tanpa baris tidak berubah. Deteksi tipe aktif secara bawaan, seperti langkah "Changed Type" otomatis di Power Query, dan hanya mengubah kolom teks: bilangan bulat dan desimal bertitik (`1.5`), tanggal ISO (`yyyy-mm-dd`), dan `true`/`false`. Angka berawalan nol (mis. kode `007`) tetap teks. Desimal koma dan format tanggal lain diubah lewat langkah "Ubah tipe".
65. **Format laporan versi 3** menambah tabel tanggal yang dibangkitkan, penanda tabel tanggal, dan langkah `promoteHeaders`. Laporan versi 1 dan 2 tetap dapat dibuka; migrasi v2 → v3 tidak mengubah isi sehingga angka laporan lama sama. Laporan versi 3 tidak dapat dibuka oleh aplikasi Sub-fase 2A.
66. **Laporan contoh**: Kalender ditandai sebagai tabel tanggal dan mendapat kolom kalkulasi `tahun_bulan`; halaman baru **Time Intelligence** memuat YTD, YTD tahun lalu, pertumbuhan YTD dan YoY, rata-rata 3 bulan, porsi dari total visual, dan bulan terpilih. Data CSV tidak berubah.
67. **Domain kunci dari tabel yang sama**: bila sebuah measure melepas sebagian kunci visual dari satu tabel (mis. `ALLEXCEPT` atau `ALLSELECTED(kolom)`), baris visual hanya memuat kombinasi kunci yang ada di tabel itu (*auto-exist*), seperti Power BI. Sebelumnya kombinasi dibentuk dari perkalian domain tiap kolom.

## Format kondisional, bookmark, dan tombol navigasi (Sub-fase 2C-1)

68. **Cakupan format kondisional**: tabel (kolom kunci dan kolom nilai), matriks (measure di sumur Nilai), kartu, dan KPI (nilai utama). Grafik belum mendukung format kondisional. Satu kolom boleh memiliki beberapa format; warna latar/teks format berikutnya menimpa format sebelumnya, sedangkan ikon dan penanda dikumpulkan.
69. **Urutan aturan**: aturan dievaluasi dari atas dan aturan pertama yang cocok dipakai. Urutan dapat diubah di panel. Untuk set ikon, aturan terakhir bawaan adalah "tidak kosong (selain itu)".
70. **BLANK** hanya cocok dengan kondisi "kosong"; kondisi angka dan teks lain (termasuk "tidak sama dengan" dan "tidak berisi") tidak pernah cocok dengan BLANK. Teks kosong dianggap kosong, sama dengan `"" = BLANK()` di DAX. Nol bukan BLANK. Pada skala gradasi, BLANK secara bawaan tidak diformat dan dapat diperlakukan sebagai nol.
71. **Perbandingan**: teks (sama dengan, berisi) tidak peka huruf besar/kecil, seperti perbandingan DAX. Angka dibandingkan persis tanpa toleransi pembulatan. Measure berformat persen disimpan sebagai pecahan (0,98); panel menampilkan dan menerima ambangnya dalam persen (98). Kondisi "antara" secara bawaan memuat kedua batas; setiap batas dapat dibuat eksklusif, dan batas yang tertukar diurutkan ulang.
72. **Ambang persen** berarti p% dari rentang min..maks kelompok sel (bukan persentil), sama dengan opsi "Percent" Power BI.
73. **Rentang otomatis** (min/maks gradasi dan data bar, dasar ambang persen) dihitung dari nilai dasar pada kelompok sel yang setara, tanpa BLANK: tabel (baris data; baris total), matriks (sel nilai; subtotal per level baris; kolom Total per level; baris Total per kombinasi kolom; total keseluruhan). Baris matriks yang sedang diciutkan tetap ikut dihitung agar warna tidak berubah saat baris dibuka/ditutup. Rentang yang hanya berisi satu nilai memakai posisi tengah skala gradasi. Nilai di luar batas manual memakai warna ujung.
74. **Matriks**: secara bawaan format hanya diterapkan pada sel nilai (baris level terdalam × kolom), sama dengan "Values only" di Power BI. Subtotal (baris induk dan kolom Total) dan baris Total dapat diaktifkan masing-masing di panel. Tabel memiliki pilihan yang sama untuk baris total.
75. **Skala tiga warna**: titik tengah otomatis = (min + maks) / 2, dapat diganti angka.
76. **Data bar** tumbuh dari nol: batas otomatis selalu memuat nol, sehingga panjang batang sebanding dengan nilainya; nilai negatif tumbuh ke kiri dari garis sumbu dan memakai warna negatif. Batas manual dipakai apa adanya. Opsi "batang saja" menyembunyikan angka secara visual tetapi angka tetap dibacakan pembaca layar.
77. **Dasar nilai measure lain** dihitung dengan query terpisah yang memakai kunci dan filter yang sama, lalu dicocokkan per kunci. Baris visual tidak bertambah atau berkurang karena format kondisional; baris tanpa pasangan dianggap BLANK.
78. **Warna dan aksesibilitas**: warna dipilih dari delapan warna bernama yang punya varian terang dan gelap (diuji kontras ≥ 4,5:1 untuk teks, latar aturan, dan data bar). Aturan warna selalu disertai penanda bentuk yang berbeda per aturan, dan teks pendamping (label pengguna atau kondisi yang dibentuk otomatis) tampil di tooltip dan untuk pembaca layar; pada kartu dan KPI teks pendamping tampil langsung. Gradasi tetap menampilkan angka di sel; bila dasarnya measure lain, nilai dasar ikut dicantumkan di tooltip. Di atas latar gradasi, warna teks dipilih otomatis (hitam/putih) dan format warna teks pada sel yang sama diabaikan agar kontras terjaga. Preset gradasi memakai satu rona (netral → warna) atau pasangan oranye–biru yang aman untuk buta warna.
79. **Format yang rusak** (field target dihapus dari visual, measure dasar dihapus atau galat, gradasi/data bar pada kolom teks) tidak diterapkan dan ditandai di panel dengan alasannya; format tidak dihapus otomatis. Mengganti agregasi field (mis. Jumlah → Rata-rata) memindahkan format ke field baru.
80. **Kartu dan KPI** hanya memiliki satu nilai, sehingga batas skala dan ambang selalu berupa angka (tanpa pilihan otomatis atau persen).
81. **Isi bookmark**: halaman aktif, pilihan seluruh slicer di semua halaman, cross-filter per halaman, dan keadaan drill per visual. Mode telusur, urutan kolom tabel, baris matriks yang diciutkan, tema, dan pilihan visual tidak disimpan.
82. **Penerapan bookmark**: slicer yang dibuat sesudah bookmark tidak diubah (bookmark tidak tahu keadaannya); cross-filter dan drill diganti seluruhnya dengan isi bookmark. Rujukan yang hilang dilewati dan dilaporkan, bagian lain tetap diterapkan: halaman yang dihapus (tetap di halaman aktif), slicer yang dihapus, slicer yang fieldnya diganti (pilihan lama tidak dipasang ke field baru), visual sumber cross-filter yang dihapus, kolom cross-filter yang tidak ada lagi di model, visual drill yang dihapus, dan hierarki yang menyusut (level drill disesuaikan ke level terdalam yang ada). Daftar bookmark menandai masalah ini sebelum bookmark diterapkan.
83. **Perbarui bookmark** menimpa seluruh isinya dengan keadaan saat ini dan mempertahankan namanya. Nama bookmark baru "Bookmark N" dapat diganti; nama ganda diizinkan.
84. **Tombol**: aksi pindah halaman, terapkan bookmark, kembali, dan hapus semua filter. "Hapus semua filter" menghapus pilihan slicer dan cross-filter di halaman aktif (slicer berlaku per halaman, asumsi 17); keadaan drill tidak diubah karena merupakan level tampilan. Tombol yang tujuannya sudah dihapus ditandai ikon peringatan dan memberi pesan saat diklik. Karena NusaBI tidak memiliki mode baca terpisah, klik tombol di kanvas langsung menjalankan aksinya; tombol dipindah lewat pegangan di atasnya atau keyboard. Tombol tanpa teks dan tanpa ikon menampilkan teks bawaan "Tombol"; tombol hanya-ikon memakai tooltip sebagai nama aksesibelnya.
85. **Riwayat halaman** untuk aksi "Kembali" dicatat selama sesi setiap kali halaman berganti (tab halaman, tombol, bookmark), maksimal 50 langkah, tidak disimpan di laporan, dan melewati halaman yang sudah dihapus. Tombol panah di kiri bilah halaman menjalankan aksi yang sama.
86. **Format laporan versi 4** menambah `conditionalFormats` per visual, jenis visual `button` (`options.button`), dan `report.bookmarks`. Laporan versi 1–3 tetap dapat dibuka; migrasi v3 → v4 hanya menambah daftar bookmark kosong sehingga tampilan dan angka laporan lama tidak berubah. Laporan versi 4 tidak dapat dibuka oleh aplikasi Sub-fase 2B.
87. **Laporan contoh**: halaman baru **Format & Navigasi** (tombol, kartu dan KPI berformat, tabel dengan data bar/ikon capaian/aturan teks/gradasi warna teks, matriks dengan gradasi pada nilai dan subtotal) serta tiga bookmark ("Elektronik 2024", "Tren kuartal 2024", "Format tanpa filter"). Ambang ikon capaian (≥ 100%, ≥ 98%, lainnya) dipilih agar ketiga ikon muncul pada data sintetis. Data CSV tidak berubah.
