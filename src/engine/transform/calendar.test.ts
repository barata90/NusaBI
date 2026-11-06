import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../measure/compiler';
import { QueryPlanner } from '../../model/planner';
import type { ModelSnapshot, TableMeta } from '../../model/types';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../../test/fixtures';
import { nodeEngine } from '../../test/loadReport';
import { tableColumns } from '../import/importer';
import { calendarColumns, checkDateTable, MAX_CALENDAR_DAYS } from './calendar';
import { materializeTable, materializeWithDependents } from './materialize';

/**
 * Tabel tanggal otomatis dari rentang kolom Penjualan[tanggal] fixture Fase 1
 * (2023-12-31 s.d. 2024-04-05): tahun penuh → 2023-01-01 s.d. 2024-12-31 (731 hari, 2024 kabisat).
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

function calendarMeta(id: string, fullYears: boolean, locale: 'id' | 'en' = 'id'): TableMeta {
  return {
    id,
    name: id,
    sqlName: `tbl_${id}`,
    rowCount: 0,
    columns: [],
    source: { format: 'calendar', fileName: '', calendar: { tableId: 'penjualan', column: 'tanggal', fullYears, locale } },
    steps: [],
  };
}

describe('pembangkitan tabel tanggal', () => {
  it('tahun penuh: 731 hari, kolom lengkap, kabisat dan nama berbahasa Indonesia', async () => {
    const meta = calendarMeta('kal_id', true);
    const out = await materializeTable(nodeEngine(db), meta, [...MODEL.tables, meta]);
    expect(out.patch.stepIssues).toEqual([]);
    expect(out.patch.rowCount).toBe(731);
    expect(out.patch.columns).toEqual(calendarColumns('id'));
    expect(db.run(`SELECT MIN("Tanggal"), MAX("Tanggal"), COUNT(DISTINCT "Tanggal") FROM tbl_kal_id`).rows).toEqual([['2023-01-01', '2024-12-31', 731]]);
    // 29 Feb 2024 = Kamis, minggu ISO ke-9, hari ke-4.
    expect(db.run(`SELECT * FROM tbl_kal_id WHERE "Tanggal" = DATE '2024-02-29'`).rows).toEqual([
      ['2024-02-29', 2024, 1, 2, 'Februari', 9, 4, 'Kamis', '2024-02'],
    ]);
    // 1 Januari 2023 jatuh pada hari Minggu dan masuk minggu ISO ke-52 tahun 2022.
    expect(db.run(`SELECT "Nama Hari", "Minggu", "Hari dalam Minggu" FROM tbl_kal_id LIMIT 1`).rows).toEqual([['Minggu', 52, 7]]);
    // Urutan baris mengikuti tanggal.
    const dates = db.run('SELECT "Tanggal" FROM tbl_kal_id').rows.map((r) => r[0]);
    expect(dates).toEqual([...dates].sort());
  });

  it('nama kolom, bulan, dan hari dalam bahasa Inggris', async () => {
    const meta = calendarMeta('kal_en', true, 'en');
    await materializeTable(nodeEngine(db), meta, [...MODEL.tables, meta]);
    expect(db.run(`SELECT "Month Name", "Day Name", "Year-Month" FROM tbl_kal_en WHERE "Date" = DATE '2024-02-29'`).rows).toEqual([
      ['February', 'Thursday', '2024-02'],
    ]);
  });

  it('tanpa perluasan tahun: persis dari tanggal minimum sampai maksimum', async () => {
    const meta = calendarMeta('kal_pas', false);
    const out = await materializeTable(nodeEngine(db), meta, [...MODEL.tables, meta]);
    expect(out.patch.rowCount).toBe(1 + 31 + 29 + 31 + 5);
    expect(db.run(`SELECT MIN("Tanggal"), MAX("Tanggal") FROM tbl_kal_pas`).rows).toEqual([['2023-12-31', '2024-04-05']]);
  });

  it('kolom sumber hilang atau bukan tanggal dilaporkan sebagai masalah tabel', async () => {
    const missing: TableMeta = { ...calendarMeta('kal_x', true), source: { format: 'calendar', fileName: '', calendar: { tableId: 'penjualan', column: 'tidak_ada', fullYears: true, locale: 'id' } } };
    const out = await materializeTable(nodeEngine(db), missing, [...MODEL.tables, missing]);
    expect(out.sourceError?.code).toBe('columnNotFound');
    const notDate: TableMeta = { ...calendarMeta('kal_y', true), source: { format: 'calendar', fileName: '', calendar: { tableId: 'penjualan', column: 'nilai', fullYears: true, locale: 'id' } } };
    expect((await materializeTable(nodeEngine(db), notDate, [...MODEL.tables, notDate])).sourceError?.code).toBe('notDateColumn');
  });

  it('rentang yang terlalu panjang ditolak', async () => {
    db.run(`CREATE TABLE tbl_aneh AS SELECT * FROM (VALUES (DATE '0001-01-01'), (DATE '2024-01-01')) v(tgl)`);
    const aneh: TableMeta = { id: 'aneh', name: 'Aneh', sqlName: 'tbl_aneh', rowCount: 2, columns: await tableColumns(db, 'tbl_aneh'), source: { format: 'csv', fileName: 'a.csv' } };
    const meta: TableMeta = { ...calendarMeta('kal_aneh', true), source: { format: 'calendar', fileName: '', calendar: { tableId: 'aneh', column: 'tgl', fullYears: true, locale: 'id' } } };
    const out = await materializeTable(nodeEngine(db), meta, [aneh, meta]);
    expect(out.sourceError?.code).toBe('calendarTooLarge');
    expect(out.sourceError?.params.max).toBe(MAX_CALENDAR_DAYS);
  });

  it('dibangun ulang otomatis saat tabel sumber berubah', async () => {
    db.run(`CREATE TABLE tbl_src AS SELECT * FROM (VALUES (DATE '2024-03-10')) v(tgl)`);
    let tables: TableMeta[] = [
      { id: 'src', name: 'Src', sqlName: 'tbl_src', rowCount: 1, columns: await tableColumns(db, 'tbl_src'), source: { format: 'csv', fileName: 's.csv' } },
      { ...calendarMeta('kal_dep', false), source: { format: 'calendar', fileName: '', calendar: { tableId: 'src', column: 'tgl', fullYears: false, locale: 'id' } } },
    ];
    const update = (id: string, patch: Partial<TableMeta>) => {
      tables = tables.map((t) => (t.id === id ? { ...t, ...patch } : t));
    };
    await materializeWithDependents(nodeEngine(db), 'src', () => tables, update);
    expect(tables[1]!.rowCount).toBe(1);
    db.run(`INSERT INTO tbl_src VALUES (DATE '2024-03-14')`);
    await materializeWithDependents(nodeEngine(db), 'src', () => tables, update);
    expect(tables[1]!.rowCount).toBe(5);
  });
});

describe('validasi tabel tanggal', () => {
  it('tabel tanggal yang dibangkitkan lolos; rentang parsial hanya ditandai', async () => {
    const full = await checkDateTable(db, { ...calendarMeta('kal_id', true), columns: calendarColumns('id') }, 'Tanggal');
    expect(full).toMatchObject({ ok: true, problems: [], start: '2023-01-01', end: '2024-12-31', rows: 731, partialYears: false });
    const pas = await checkDateTable(db, { ...calendarMeta('kal_pas', false), columns: calendarColumns('id') }, 'Tanggal');
    expect(pas).toMatchObject({ ok: true, partialYears: true });
  });

  it('duplikat, BLANK, tanggal terlewat, dan jam dilaporkan dengan jumlah dan contoh', async () => {
    db.run(`CREATE TABLE tbl_buruk AS SELECT * FROM (VALUES
      (TIMESTAMP '2024-01-01 00:00:00'), (TIMESTAMP '2024-01-01 00:00:00'), (TIMESTAMP '2024-01-02 08:30:00'),
      (TIMESTAMP '2024-01-05 00:00:00'), (NULL)) v(tgl)`);
    const table: TableMeta = { id: 'buruk', name: 'Buruk', sqlName: 'tbl_buruk', rowCount: 5, columns: await tableColumns(db, 'tbl_buruk'), source: { format: 'csv', fileName: 'b.csv' } };
    const check = await checkDateTable(db, table, 'tgl');
    expect(check.ok).toBe(false);
    expect(check.problems).toEqual([
      { kind: 'blank', count: 1 },
      { kind: 'duplicate', count: 1, examples: ['2024-01-01'] },
      { kind: 'gaps', count: 2, examples: ['2024-01-03', '2024-01-04'] },
      { kind: 'hasTime', count: 1 },
    ]);
  });

  it('kolom bukan tanggal dan tabel kosong', async () => {
    const produk = MODEL.tables.find((t) => t.id === 'produk')!;
    expect((await checkDateTable(db, produk, 'nama')).problems).toEqual([{ kind: 'notDate' }]);
    db.run(`CREATE TABLE tbl_kosong (tgl DATE)`);
    const kosong: TableMeta = { id: 'kosong', name: 'Kosong', sqlName: 'tbl_kosong', rowCount: 0, columns: await tableColumns(db, 'tbl_kosong'), source: { format: 'csv', fileName: 'k.csv' } };
    expect((await checkDateTable(db, kosong, 'tgl')).problems).toEqual([{ kind: 'empty' }]);
  });
});

describe('tabel tanggal dalam model', () => {
  it('relasi ke fakta, hierarki tanggal otomatis, dan TOTALYTD', async () => {
    const cal = { ...calendarMeta('kal_id', true), columns: calendarColumns('id'), rowCount: 731, dateTable: { column: 'Tanggal' } };
    const model: ModelSnapshot = {
      tables: [...MODEL.tables, cal],
      relationships: [...MODEL.relationships, { id: 'rk', fromTableId: 'penjualan', fromColumn: 'tanggal', toTableId: 'kal_id', toColumn: 'Tanggal', active: true }],
      measures: MODEL.measures,
    };
    const compiler = new MeasureCompiler(model);
    const planner = new QueryPlanner(compiler.graph);
    const keys = [
      { tableId: 'kal_id', column: 'Tanggal', datePart: 'year' as const },
      { tableId: 'kal_id', column: 'Tanggal', datePart: 'month' as const },
    ];
    const plan = planner.plan({ keys, measures: [compiler.compile('[Total Penjualan]'), compiler.compile('TOTALYTD([Total Penjualan], Kalender[Tanggal])'.replace('Kalender', 'kal_id'))], filters: [] });
    // Fixture: 2023-12-31 → 15; Jan 2024 → 25; Feb 2024 → 17; Mar 2024 → BLANK; Apr 2024 → 10.
    expect(db.run(plan.sql).rows).toEqual([
      [2023, 12, 15, 15],
      [2024, 1, 25, 25],
      [2024, 2, 17, 42],
      [2024, 3, null, 42],
      [2024, 4, 10, 52],
      ...[5, 6, 7, 8, 9, 10, 11, 12].map((m) => [2024, m, null, 52]),
    ]);
  });
});
