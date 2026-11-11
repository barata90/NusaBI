import { beforeAll, describe, expect, it } from 'vitest';
import { tableToIPC, type Table } from 'apache-arrow';
import { MeasureCompiler } from '../measure/compiler';
import { QueryPlanner } from '../../model/planner';
import { sqlLiteral, type FieldTarget } from '../../model/filters';
import type { ModelSnapshot } from '../../model/types';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { exactInteger } from '../result';
import { importCsv, previewCsv, tableColumns, type ImportEngine } from './importer';
import { parseJsonText, quoteBigIntegers } from './sources';

/**
 * ID di atas 2^53 (T04, T05, T21). NIK 16 digit di atas 9.007.199.254.740.992 tetap BIGINT dan harus
 * tampil, difilter, dan dicocokkan persis; bilangan bulat di luar BIGINT (nomor resi 20 digit) diimpor
 * sebagai teks.
 */
let db: TestDb;
let engine: ImportEngine;

beforeAll(async () => {
  db = await createTestDb();
  engine = {
    query: db.query,
    exec: async (sql) => {
      db.run(sql);
    },
    registerFile: async (name, file) => db.db.registerFileText(name, await file.text()),
    registerText: async (name, text) => db.db.registerFileText(name, text),
    dropFile: async () => undefined,
    insertArrow: async (table: Table, name, create) => {
      const conn = db.conn as unknown as { insertArrowFromIPCStream(b: Uint8Array, o: object): void };
      conn.insertArrowFromIPCStream(tableToIPC(table, 'stream'), { name, create });
    },
  };
});

const CSV = [
  'nik;no_rekening;no_resi;nilai',
  '9171172360065937;316725358090125068;45878176075302564877;10',
  '9171172360065931;316725358090125061;18570391634283007542;20',
  '3201010101010001;123;46995553104442055914;5',
  '9171172360065937;316725358090125068;25354646650441297102;1',
].join('\n');
const csv = () => new File([CSV], 'id.csv', { type: 'text/csv' });

describe('bilangan bulat di atas 2^53 dari engine', () => {
  it('BIGINT yang tidak dapat diwakili persis menjadi teks digit; yang aman tetap angka', () => {
    const r = db.run('SELECT 9171172360065937::BIGINT, 9007199254740991::BIGINT, 9007199254740992::BIGINT, (-9223372036854775807 - 1)::BIGINT, 12::BIGINT, 18446744073709551615::UBIGINT');
    expect(r.rows[0]).toEqual(['9171172360065937', 9007199254740991, '9007199254740992', '-9223372036854775808', 12, '18446744073709551615']);
    expect(exactInteger(-9007199254740991n)).toBe(-9007199254740991);
  });

  it('literal filter dari teks digit ditulis persis, juga dengan nol di depan', () => {
    expect(sqlLiteral('9171172360065931', 'integer')).toBe('9171172360065931');
    expect(sqlLiteral('-9171172360065931', 'integer')).toBe('-9171172360065931');
    expect(sqlLiteral('009171172360065931', 'integer')).toBe('9171172360065931');
    expect(sqlLiteral(42, 'integer')).toBe('42');
    expect(sqlLiteral('42', 'integer')).toBe('42');
  });
});

describe('impor CSV dengan ID panjang (aturan impor 2)', () => {
  it('NIK dan nomor rekening tetap BIGINT persis; nomor resi 20 digit menjadi teks dengan peringatan', async () => {
    const preview = await previewCsv(engine, csv(), { delimiter: ';' }, 2);
    expect(preview.columns.map((c) => c.sqlType)).toEqual(['BIGINT', 'BIGINT', 'VARCHAR', 'BIGINT']);
    expect(preview.rows[0]!.slice(0, 3)).toEqual(['9171172360065937', '316725358090125068', '45878176075302564877']);
    expect(preview.warnings).toEqual(['bigIntText:no_resi']);
    const { warnings } = await importCsv(engine, csv(), 't_id', { delimiter: ';' }, 2);
    expect(warnings).toEqual(['bigIntText:no_resi']);
    expect((await tableColumns(db, 't_id')).map((c) => c.sqlType)).toEqual(['BIGINT', 'BIGINT', 'VARCHAR', 'BIGINT']);
    expect(db.run('SELECT nik, no_rekening, no_resi FROM t_id').rows[1]).toEqual(['9171172360065931', '316725358090125061', '18570391634283007542']);
  });

  it('aturan impor 1 (laporan lama) tetap seperti sebelumnya: nomor resi DOUBLE', async () => {
    const { warnings } = await importCsv(engine, csv(), 't_id_lama', { delimiter: ';' });
    expect(warnings).toEqual([]);
    expect((await tableColumns(db, 't_id_lama')).find((c) => c.name === 'no_resi')!.sqlType).toBe('DOUBLE');
  });

  it('bilangan besar bernotasi ilmiah tetap angka', async () => {
    const f = new File(['a;b\n1;1e20\n2;3e21\n'], 'e.csv');
    const { warnings } = await importCsv(engine, f, 't_e', { delimiter: ';' }, 2);
    expect(warnings).toEqual([]);
    expect((await tableColumns(db, 't_e')).find((c) => c.name === 'b')!.sqlType).toBe('DOUBLE');
  });
});

describe('ID panjang sebagai kunci visual dan filter (T21)', () => {
  const model: ModelSnapshot = {
    tables: [
      {
        id: 'id',
        name: 'Penduduk',
        sqlName: 't_id',
        rowCount: 4,
        source: { format: 'csv', fileName: 'id.csv' },
        columns: [
          { name: 'nik', sqlType: 'BIGINT', dataType: 'integer' },
          { name: 'no_rekening', sqlType: 'BIGINT', dataType: 'integer' },
          { name: 'no_resi', sqlType: 'VARCHAR', dataType: 'text' },
          { name: 'nilai', sqlType: 'BIGINT', dataType: 'integer' },
        ],
      },
    ],
    relationships: [],
    measures: [{ id: 'm', name: 'Total', tableId: 'id', expression: 'SUM(Penduduk[nilai])', format: { kind: 'auto' } }],
  };
  const NIK: FieldTarget = { tableId: 'id', column: 'nik' };

  it('label kunci persis dan filter dari label itu mengembalikan baris NIK tersebut', () => {
    const compiler = new MeasureCompiler(model);
    const planner = new QueryPlanner(compiler.graph);
    const rows = db.run(planner.plan({ keys: [NIK], measures: [compiler.compile('[Total]')], filters: [] }).sql).rows;
    expect(rows).toEqual(
      expect.arrayContaining([
        ['9171172360065937', 11],
        ['9171172360065931', 20],
        [3201010101010001, 5],
      ]),
    );
    const picked = rows.find((r) => r[0] === '9171172360065931')![0]!;
    const filtered = db.run(
      planner.plan({ keys: [], measures: [compiler.compile('[Total]')], filters: [{ target: NIK, predicate: { kind: 'in', values: [picked] } }] }).sql,
    ).rows;
    expect(filtered).toEqual([[20]]);
    const excluded = db.run(
      planner.plan({ keys: [], measures: [compiler.compile('[Total]')], filters: [{ target: NIK, predicate: { kind: 'notIn', values: ['9171172360065937'] } }] }).sql,
    ).rows;
    expect(excluded).toEqual([[25]]);
  });
});

describe('JSON dengan bilangan bulat besar (aturan impor 2)', () => {
  it('literal di atas 2^53 dibungkus kutip sebelum JSON.parse; string, desimal, dan angka kecil tidak berubah', () => {
    const src = '[{"nik": 9171172360065937, "nama": "a 9171172360065937 \\" x", "v": 1.5, "n": -12, "e": 1e300}, {"nik": 12}]';
    const q = quoteBigIntegers(src);
    expect(q.keys).toEqual(['nik']);
    expect(JSON.parse(q.text)).toEqual([{ nik: '9171172360065937', nama: 'a 9171172360065937 " x', v: 1.5, n: -12, e: 1e300 }, { nik: 12 }]);
  });

  it('kolom yang memuat ID besar menjadi teks persis, termasuk nilai kecilnya; aturan 1 tetap angka', () => {
    const text = '[{"nik": 9171172360065937, "v": 1}, {"nik": 12, "v": 2}]\n';
    const parsed = parseJsonText(text, 2);
    expect(parsed.columns).toEqual([
      { name: 'nik', dataType: 'text' },
      { name: 'v', dataType: 'integer' },
    ]);
    expect(parsed.rows).toEqual([
      ['9171172360065937', 1],
      [12, 2],
    ]);
    expect(parsed.warnings).toEqual(['bigIntText:nik']);
    expect(parseJsonText(text).columns[0]!.dataType).toBe('decimal');
  });
});

describe('waktu dari Excel (T10)', () => {
  it('nilai yang terpotong ke ,999 dipulihkan ke detik utuh; nilai lain tidak berubah', async () => {
    const { fixExcelTimes } = await import('./sources');
    const rows: unknown[][] = [
      [new Date(Date.UTC(2023, 0, 12, 14, 29, 59, 999)), 'x'],
      [new Date(Date.UTC(2023, 0, 12, 16, 0, 0, 0)), new Date(Date.UTC(1960, 0, 1, 7, 59, 59, 999))],
      [new Date(Date.UTC(2023, 0, 12, 8, 15, 30, 250)), null],
    ];
    expect(fixExcelTimes(rows)).toBe(2);
    expect((rows[0]![0] as Date).toISOString()).toBe('2023-01-12T14:30:00.000Z');
    expect((rows[1]![0] as Date).toISOString()).toBe('2023-01-12T16:00:00.000Z');
    expect((rows[1]![1] as Date).toISOString()).toBe('1960-01-01T08:00:00.000Z');
    expect((rows[2]![0] as Date).toISOString()).toBe('2023-01-12T08:15:30.250Z');
  });
});
