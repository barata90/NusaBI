import type { Measure, ModelSnapshot, TableMeta } from '../model/types';

/**
 * Fixture *time intelligence*: tabel Kalender kontinu 2023-01-01 s.d. 2024-12-31 (2024 kabisat,
 * 731 hari), relasi Penjualan[tanggal] → Kalender[tanggal] dan Penjualan[id_toko] → Toko.
 *
 * Penjualan (angka dipilih agar mudah dihitung manual):
 * - Toko A, tanggal 15 setiap bulan: 2023 bulan m → 100·m; 2024 bulan m → 1000·m.
 * - Toko B, tanggal tepi: 2023-02-28 → 7, 2023-03-31 → 11, 2023-12-31 → 17,
 *   2024-01-01 → 19, 2024-02-28 → 3, 2024-02-29 → 9, 2024-03-01 → 13.
 *
 * Total bulanan:
 *   2023: Jan 100, Feb 207, Mar 311, Apr 400, Mei 500, Jun 600, Jul 700, Agu 800, Sep 900,
 *         Okt 1000, Nov 1100, Des 1217 → setahun 7835
 *   2024: Jan 1019, Feb 2012, Mar 3013, Apr 4000, Mei 5000, Jun 6000, Jul 7000, Agu 8000,
 *         Sep 9000, Okt 10000, Nov 11000, Des 12000 → setahun 78044
 */
export const TI_SQL = `
CREATE TABLE ti_kalender AS
  SELECT CAST(d AS DATE) AS tanggal, year(d) AS tahun, quarter(d) AS kuartal, month(d) AS bulan
  FROM range(DATE '2023-01-01', DATE '2025-01-01', INTERVAL 1 DAY) AS t(d);
CREATE TABLE ti_toko (id_toko VARCHAR, nama VARCHAR);
INSERT INTO ti_toko VALUES ('A', 'Toko A'), ('B', 'Toko B');
CREATE TABLE ti_penjualan AS
  SELECT make_date(2023, m, 15) AS tanggal, 'A' AS id_toko, CAST(100 * m AS DOUBLE) AS nilai FROM range(1, 13) AS r(m)
  UNION ALL
  SELECT make_date(2024, m, 15), 'A', CAST(1000 * m AS DOUBLE) FROM range(1, 13) AS r(m)
  UNION ALL
  SELECT * FROM (VALUES
    (DATE '2023-02-28', 'B', 7.0), (DATE '2023-03-31', 'B', 11.0), (DATE '2023-12-31', 'B', 17.0),
    (DATE '2024-01-01', 'B', 19.0), (DATE '2024-02-28', 'B', 3.0), (DATE '2024-02-29', 'B', 9.0),
    (DATE '2024-03-01', 'B', 13.0)
  ) AS v(tanggal, id_toko, nilai);
`;

const col = (name: string, sqlType: string, dataType: TableMeta['columns'][number]['dataType']) => ({ name, sqlType, dataType });

export const TI_TABLES: TableMeta[] = [
  {
    id: 'kal',
    name: 'Kalender',
    sqlName: 'ti_kalender',
    rowCount: 731,
    source: { format: 'csv', fileName: 'kalender.csv' },
    columns: [col('tanggal', 'DATE', 'date'), col('tahun', 'BIGINT', 'integer'), col('kuartal', 'BIGINT', 'integer'), col('bulan', 'BIGINT', 'integer')],
    dateTable: { column: 'tanggal' },
  },
  {
    id: 'toko',
    name: 'Toko',
    sqlName: 'ti_toko',
    rowCount: 2,
    source: { format: 'csv', fileName: 'toko.csv' },
    columns: [col('id_toko', 'VARCHAR', 'text'), col('nama', 'VARCHAR', 'text')],
  },
  {
    id: 'pj',
    name: 'Penjualan',
    sqlName: 'ti_penjualan',
    rowCount: 31,
    source: { format: 'csv', fileName: 'penjualan.csv' },
    columns: [col('tanggal', 'DATE', 'date'), col('id_toko', 'VARCHAR', 'text'), col('nilai', 'DOUBLE', 'decimal')],
  },
];

const measure = (id: string, name: string, expression: string): Measure => ({ id, name, tableId: 'pj', expression, format: { kind: 'auto' } });

export const TI_MODEL: ModelSnapshot = {
  tables: TI_TABLES,
  relationships: [
    { id: 'r1', fromTableId: 'pj', fromColumn: 'tanggal', toTableId: 'kal', toColumn: 'tanggal', active: true },
    { id: 'r2', fromTableId: 'pj', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
  ],
  measures: [
    measure('m_sales', 'Sales', 'SUM(Penjualan[nilai])'),
    measure('m_ytd', 'Sales YTD', 'TOTALYTD([Sales], Kalender[tanggal])'),
    measure('m_ly', 'Sales LY', 'CALCULATE([Sales], SAMEPERIODLASTYEAR(Kalender[tanggal]))'),
  ],
};

/** Model yang sama tanpa penanda tabel tanggal dan tanpa relasi tanggal (TI atas kolom tanggal fakta). */
export const TI_MODEL_FACT_DATE: ModelSnapshot = {
  ...TI_MODEL,
  tables: TI_TABLES.map((t) => (t.id === 'kal' ? { ...t, dateTable: undefined } : t)),
  relationships: TI_MODEL.relationships.filter((r) => r.id !== 'r1'),
};
