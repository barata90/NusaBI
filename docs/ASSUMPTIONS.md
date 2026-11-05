# Asumsi

Instruksi proyek meminta asumsi yang paling masuk akal diambil tanpa bertanya balik. Daftar ini mencatat asumsi tersebut agar mudah ditinjau dan diubah.

## Proses kerja

1. **Branch Fase 1.** Lingkungan pengembangan menetapkan branch kerja `claude/eloquent-planck-17h7fm`. Branch ini diperlakukan sebagai branch Fase 1, dengan satu PR ke `main`. Fase berikutnya memakai branch baru.
2. **Bahasa dokumentasi.** README, CLAUDE.md, dan dokumen di `docs/` ditulis dalam bahasa Indonesia, sama dengan antarmuka. Istilah teknis dipertahankan dalam bahasa aslinya.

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
