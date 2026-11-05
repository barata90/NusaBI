import type { Measure, ModelSnapshot, Relationship, TableMeta } from '../model/types';

/**
 * Dataset kecil dengan angka yang dihitung manual, termasuk kasus tepi:
 * - baris fakta dengan kunci produk yatim (99) → kategori BLANK,
 * - baris fakta dengan id_toko NULL dan nilai NULL,
 * - produk tanpa penjualan (Celana),
 * - tabel fakta kedua (target) yang hanya berelasi ke toko.
 */
export const FIXTURE_SQL = `
CREATE TABLE tbl_produk (id_produk INTEGER, nama VARCHAR, kategori VARCHAR, harga DOUBLE);
INSERT INTO tbl_produk VALUES
  (1, 'Laptop', 'Elektronik', 10),
  (2, 'Ponsel', 'Elektronik', 5),
  (3, 'Kemeja', 'Pakaian', 2),
  (4, 'Celana', 'Pakaian', 3);

CREATE TABLE tbl_toko (id_toko INTEGER, kota VARCHAR, pulau VARCHAR);
INSERT INTO tbl_toko VALUES (1, 'Jakarta', 'Jawa'), (2, 'Surabaya', 'Jawa'), (3, 'Medan', 'Sumatra');

CREATE TABLE tbl_penjualan (id INTEGER, tanggal DATE, id_produk INTEGER, id_toko INTEGER, qty INTEGER, nilai DOUBLE);
INSERT INTO tbl_penjualan VALUES
  (1, DATE '2024-01-15', 1, 1, 2, 20),
  (2, DATE '2024-01-20', 2, 1, 1, 5),
  (3, DATE '2024-02-10', 3, 2, 5, 10),
  (4, DATE '2024-04-05', 1, 3, 1, 10),
  (5, DATE '2023-12-31', 2, 2, 3, 15),
  (6, DATE '2024-02-11', 99, 1, 1, 7),
  (7, DATE '2024-03-01', 3, NULL, 2, NULL);

CREATE TABLE tbl_target (id_toko INTEGER, target DOUBLE);
INSERT INTO tbl_target VALUES (1, 30), (2, 20), (3, 10);
`;

const col = (name: string, sqlType: string, dataType: TableMeta['columns'][number]['dataType']) => ({
  name,
  sqlType,
  dataType,
});

export const TABLES: TableMeta[] = [
  {
    id: 'produk',
    name: 'Produk',
    sqlName: 'tbl_produk',
    rowCount: 4,
    source: { format: 'csv', fileName: 'produk.csv' },
    columns: [
      col('id_produk', 'INTEGER', 'integer'),
      col('nama', 'VARCHAR', 'text'),
      col('kategori', 'VARCHAR', 'text'),
      col('harga', 'DOUBLE', 'decimal'),
    ],
  },
  {
    id: 'toko',
    name: 'Toko',
    sqlName: 'tbl_toko',
    rowCount: 3,
    source: { format: 'csv', fileName: 'toko.csv' },
    columns: [col('id_toko', 'INTEGER', 'integer'), col('kota', 'VARCHAR', 'text'), col('pulau', 'VARCHAR', 'text')],
  },
  {
    id: 'penjualan',
    name: 'Penjualan',
    sqlName: 'tbl_penjualan',
    rowCount: 7,
    source: { format: 'csv', fileName: 'penjualan.csv' },
    columns: [
      col('id', 'INTEGER', 'integer'),
      col('tanggal', 'DATE', 'date'),
      col('id_produk', 'INTEGER', 'integer'),
      col('id_toko', 'INTEGER', 'integer'),
      col('qty', 'INTEGER', 'integer'),
      col('nilai', 'DOUBLE', 'decimal'),
    ],
  },
  {
    id: 'target',
    name: 'Target Toko',
    sqlName: 'tbl_target',
    rowCount: 3,
    source: { format: 'csv', fileName: 'target.csv' },
    columns: [col('id_toko', 'INTEGER', 'integer'), col('target', 'DOUBLE', 'decimal')],
  },
];

export const RELATIONSHIPS: Relationship[] = [
  { id: 'r1', fromTableId: 'penjualan', fromColumn: 'id_produk', toTableId: 'produk', toColumn: 'id_produk', active: true },
  { id: 'r2', fromTableId: 'penjualan', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
  { id: 'r3', fromTableId: 'target', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
];

const measure = (id: string, name: string, expression: string, tableId = 'penjualan'): Measure => ({
  id,
  name,
  tableId,
  expression,
  format: { kind: 'auto' },
});

export const MEASURES: Measure[] = [
  measure('m_sales', 'Total Penjualan', 'SUM(Penjualan[nilai])'),
  measure('m_rows', 'Jumlah Transaksi', 'COUNTROWS(Penjualan)'),
  measure('m_target', 'Target', "SUM('Target Toko'[target])", 'target'),
  measure('m_real', 'Realisasi', 'DIVIDE([Total Penjualan], [Target])'),
  measure('m_share', 'Porsi', 'DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALL(Produk)))'),
  measure('m_elek', 'Penjualan Elektronik', 'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik")'),
  measure('m_cycle_a', 'Siklus A', '[Siklus B] + 1'),
  measure('m_cycle_b', 'Siklus B', '[Siklus A] * 2'),
];

export const MODEL: ModelSnapshot = { tables: TABLES, relationships: RELATIONSHIPS, measures: MEASURES };
