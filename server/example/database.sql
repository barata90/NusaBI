-- Data contoh NusaMart, dan akun yang hanya dapat membaca. NusaBI memakai akun itu.
CREATE TABLE penjualan (id_transaksi text PRIMARY KEY, tanggal date, id_produk text, id_toko text, jumlah integer, harga_satuan integer, diskon numeric(4, 2), nilai_penjualan bigint, metode_bayar text);
CREATE TABLE produk (id_produk text PRIMARY KEY, nama_produk text, kategori text, subkategori text, harga_satuan integer);
CREATE TABLE toko ("Kode Toko" text, "Nama Toko" text, "Lokasi" text, "Pulau" text, "Tgl Buka" date);
CREATE TABLE kalender (tanggal date PRIMARY KEY, tahun integer, kuartal text, bulan integer, nama_bulan text, akhir_pekan boolean);
CREATE TABLE target_bulanan (id_toko text, tahun integer, bulan_01 bigint, bulan_02 bigint, bulan_03 bigint, bulan_04 bigint, bulan_05 bigint, bulan_06 bigint, bulan_07 bigint, bulan_08 bigint, bulan_09 bigint, bulan_10 bigint, bulan_11 bigint, bulan_12 bigint);

SET datestyle = 'ISO, DMY';
COPY penjualan FROM '/samples/penjualan.csv' (FORMAT csv, HEADER);
COPY produk FROM '/samples/produk.csv' (FORMAT csv, HEADER);
COPY toko FROM '/samples/toko_mentah.csv' (FORMAT csv, HEADER);
COPY kalender FROM '/samples/kalender.csv' (FORMAT csv, HEADER);
COPY target_bulanan FROM '/samples/target_bulanan.csv' (FORMAT csv, HEADER);

CREATE ROLE nusabi LOGIN PASSWORD 'baca-saja';
GRANT SELECT ON ALL TABLES IN SCHEMA public TO nusabi;
