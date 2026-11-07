import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';
import type { ModelSnapshot, TableMeta } from './types';

/**
 * USERELATIONSHIP dengan tanggal ganda (*role-playing date*). Angka manual:
 *
 * Pesanan  pesan       kirim       toko  nilai
 *   1      2024-01-30  2024-02-02  A     10
 *   2      2024-01-15  2024-01-20  B     20
 *   3      2024-02-10  2024-03-01  A     30
 *   4      2024-03-05  (kosong)    B     40
 *
 * Relasi: Pesanan[pesan] → Kalender (aktif), Pesanan[kirim] → Kalender (nonaktif),
 * Pesanan[toko] → Toko (aktif), Toko[buka] → Kalender (nonaktif; A dibuka 2024-01-10, B 2024-03-02).
 * Per bulan pesan: Jan 30, Feb 30, Mar 40. Per bulan kirim: Jan 20, Feb 10, Mar 30, belum dikirim 40.
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  db.run(`CREATE TABLE ur_kal AS SELECT CAST(d AS DATE) AS tanggal, month(d) AS bulan FROM range(DATE '2024-01-01', DATE '2024-04-01', INTERVAL 1 DAY) t(d)`);
  db.run(`CREATE TABLE ur_toko (id_toko VARCHAR, buka DATE)`);
  db.run(`INSERT INTO ur_toko VALUES ('A', DATE '2024-01-10'), ('B', DATE '2024-03-02')`);
  db.run(`CREATE TABLE ur_pesanan (id INTEGER, pesan DATE, kirim DATE, id_toko VARCHAR, nilai DOUBLE)`);
  db.run(`INSERT INTO ur_pesanan VALUES
    (1, DATE '2024-01-30', DATE '2024-02-02', 'A', 10),
    (2, DATE '2024-01-15', DATE '2024-01-20', 'B', 20),
    (3, DATE '2024-02-10', DATE '2024-03-01', 'A', 30),
    (4, DATE '2024-03-05', NULL, 'B', 40)`);
});

const col = (name: string, sqlType: string, dataType: TableMeta['columns'][number]['dataType']) => ({ name, sqlType, dataType });
const table = (id: string, name: string, sqlName: string, columns: TableMeta['columns']): TableMeta => ({
  id,
  name,
  sqlName,
  rowCount: 0,
  source: { format: 'csv', fileName: `${id}.csv` },
  columns,
});

const MODEL: ModelSnapshot = {
  tables: [
    { ...table('kal', 'Kalender', 'ur_kal', [col('tanggal', 'DATE', 'date'), col('bulan', 'BIGINT', 'integer')]), dateTable: { column: 'tanggal' } },
    table('toko', 'Toko', 'ur_toko', [col('id_toko', 'VARCHAR', 'text'), col('buka', 'DATE', 'date')]),
    table('psn', 'Pesanan', 'ur_pesanan', [
      col('id', 'INTEGER', 'integer'),
      col('pesan', 'DATE', 'date'),
      col('kirim', 'DATE', 'date'),
      col('id_toko', 'VARCHAR', 'text'),
      col('nilai', 'DOUBLE', 'decimal'),
    ]),
  ],
  relationships: [
    { id: 'r_pesan', fromTableId: 'psn', fromColumn: 'pesan', toTableId: 'kal', toColumn: 'tanggal', active: true },
    { id: 'r_kirim', fromTableId: 'psn', fromColumn: 'kirim', toTableId: 'kal', toColumn: 'tanggal', active: false },
    { id: 'r_toko', fromTableId: 'psn', fromColumn: 'id_toko', toTableId: 'toko', toColumn: 'id_toko', active: true },
    { id: 'r_buka', fromTableId: 'toko', fromColumn: 'buka', toTableId: 'kal', toColumn: 'tanggal', active: false },
  ],
  measures: [
    { id: 'm_s', name: 'Nilai', tableId: 'psn', expression: 'SUM(Pesanan[nilai])', format: { kind: 'auto' } },
    { id: 'm_k', name: 'Nilai Kirim', tableId: 'psn', expression: 'CALCULATE([Nilai], USERELATIONSHIP(Pesanan[kirim], Kalender[tanggal]))', format: { kind: 'auto' } },
  ],
};

const BULAN: FieldTarget = { tableId: 'kal', column: 'bulan' };
const TOKO: FieldTarget = { tableId: 'toko', column: 'id_toko' };

function run(keys: FieldTarget[], measures: string[], filters: ColumnFilter[] = []): Scalar[][] {
  const compiler = new MeasureCompiler(MODEL);
  const compiled = measures.map((m) => compiler.compile(m));
  return db.run(new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters }).sql).rows;
}

const total = (expr: string, filters: ColumnFilter[] = []) => run([], [expr], filters)[0]![0];

function errorOf(expr: string): MeasureError {
  try {
    new MeasureCompiler(MODEL).compile(expr);
  } catch (e) {
    if (e instanceof MeasureError) return e;
    throw e;
  }
  throw new Error(`tidak ada galat: ${expr}`);
}

describe('USERELATIONSHIP', () => {
  it('per bulan: relasi aktif (pesan) dan relasi yang diaktifkan (kirim) dalam satu visual', () => {
    expect(run([BULAN], ['[Nilai]', '[Nilai Kirim]'])).toEqual([
      [1, 30, 20],
      [2, 30, 10],
      [3, 40, 30],
      // Pesanan yang belum dikirim masuk baris BLANK pada relasi kirim (seperti baris kosong DAX).
      [null, null, 40],
    ]);
  });

  it('total tanpa filter memuat semua baris; urutan argumen tidak berpengaruh', () => {
    expect(total('[Nilai Kirim]')).toBe(100);
    expect(total('CALCULATE([Nilai], USERELATIONSHIP(Kalender[tanggal], Pesanan[kirim]))')).toBe(100);
  });

  it('slicer pada tabel tanggal mengikuti relasi yang diaktifkan', () => {
    const janFeb: ColumnFilter = { target: BULAN, predicate: { kind: 'in', values: [1, 2] } };
    expect(total('[Nilai]', [janFeb])).toBe(60);
    expect(total('[Nilai Kirim]', [janFeb])).toBe(30);
  });

  it('dimensi lain tetap memfilter lewat relasinya sendiri', () => {
    const rows = run([TOKO, BULAN], ['[Nilai Kirim]']);
    expect(rows).toEqual([
      ['A', 2, 10],
      ['A', 3, 30],
      ['B', 1, 20],
      ['B', null, 40],
    ]);
  });

  it('TOTALYTD dengan USERELATIONSHIP sebagai argumen filter', () => {
    const rows = run([BULAN], ['TOTALYTD([Nilai], Kalender[tanggal], USERELATIONSHIP(Pesanan[kirim], Kalender[tanggal]))']);
    expect(rows.filter((r) => r[0] !== null)).toEqual([
      [1, 20],
      [2, 30],
      [3, 60],
    ]);
  });

  it('CALCULATE bertingkat: USERELATIONSHIP paling dalam yang berlaku', () => {
    const back = 'CALCULATE(CALCULATE([Nilai], USERELATIONSHIP(Pesanan[pesan], Kalender[tanggal])), USERELATIONSHIP(Pesanan[kirim], Kalender[tanggal]))';
    expect(run([BULAN], [back, '[Nilai]']).map((r) => r[1])).toEqual(run([BULAN], ['[Nilai]', '[Nilai]']).map((r) => r[1]));
    // Filter luar pada bulan diterapkan lewat relasi kirim di dalam.
    expect(total('CALCULATE([Nilai Kirim], Kalender[bulan] = 1)')).toBe(20);
  });

  it('relasi dimensi ke tanggal: jumlah toko dibuka per bulan', () => {
    const expr = 'CALCULATE(COUNTROWS(Toko), USERELATIONSHIP(Toko[buka], Kalender[tanggal]))';
    expect(run([BULAN], [expr])).toEqual([
      [1, 1],
      [3, 1],
    ]);
    expect(total(expr)).toBe(2);
  });

  it('variabel dan USERELATIONSHIP', () => {
    expect(total('VAR k = [Nilai Kirim] RETURN DIVIDE(k, [Nilai])', [{ target: BULAN, predicate: { kind: 'in', values: [1] } }])).toBeCloseTo(20 / 30, 12);
  });

  it.each([
    ['CALCULATE([Nilai], USERELATIONSHIP(Pesanan[nilai], Kalender[tanggal]))', 'useRelationshipNotFound'],
    ['CALCULATE([Nilai], USERELATIONSHIP(Toko[buka], Kalender[tanggal]))', 'useRelationshipAmbiguous'],
    ['USERELATIONSHIP(Pesanan[kirim], Kalender[tanggal])', 'invalidFilterArgument'],
    ['CALCULATE([Nilai], USERELATIONSHIP(Pesanan[kirim]))', 'wrongArgCount'],
  ])('%s → %s', (expr, code) => {
    expect(errorOf(expr).code).toBe(code);
  });
});
