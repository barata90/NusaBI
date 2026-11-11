# uji-data

Folder kerja uji lapangan. Seluruh isinya diabaikan Git kecuali berkas ini.

- Taruh berkas data asli (CSV, Excel .xlsx, Parquet, JSON) langsung di folder ini. `npm run uji:lapangan` menjalankan uji asap atas setiap berkas: impor dengan opsi bawaan, profil kolom, tipe terdeteksi, jumlah baris dibandingkan dengan sumber, dan galat konsol. Hasilnya ditulis ke `uji-data/hasil/uji-asap.md` dan hanya memuat nama kolom, tipe, dan jumlah, tanpa nilai sel.
- `generated/` berisi data sintetis besar (200 ribu sampai 3 juta baris) yang dibuat `scripts/uji-lapangan/bangkit_besar.py`.
- `hasil/` berisi keluaran jalan terakhir (catatan pengamatan, ringkasan performa, laporan Playwright).
