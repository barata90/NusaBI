import { beforeAll, describe, expect, it } from 'vitest';
import type { Scalar } from '../../model/filters';
import type { TableMeta } from '../../model/types';
import { createTestDb, type TestDb } from '../../test/duckdbNode';
import { tableColumns } from '../import/importer';
import type { TransformError } from './errors';
import { materializeSql, previewSql, runPipeline, tableSource, type PipelineResult } from './pipeline';
import type { FilterOp, JoinKind, StepParams, TransformStep } from './types';

/**
 * Setiap operasi diuji atas data kecil dengan hasil yang dihitung manual.
 * Data `t_jual` memuat kasus tepi: BLANK, teks kosong, huruf besar/kecil berbeda,
 * baris duplikat (baris 4 = baris 1 pada kolom bisnis), dan teks yang tidak dapat dikonversi.
 */
const FIXTURE = `
CREATE TABLE t_jual (id INTEGER, kota VARCHAR, kategori VARCHAR, nilai DOUBLE, tgl DATE, catatan VARCHAR, kode VARCHAR, tgl_teks VARCHAR);
INSERT INTO t_jual VALUES
  (1, 'Medan', 'A', 10, DATE '2024-01-05', 'x,y,z', '10', '05/01/2024'),
  (2, 'Jakarta', 'B', NULL, DATE '2024-02-29', 'p', '20', '29/02/2024'),
  (3, NULL, 'A', 5, DATE '2023-12-31', NULL, 'abc', 'salah'),
  (4, 'Medan', 'A', 10, DATE '2024-01-05', 'x,y,z', NULL, NULL),
  (5, 'medan', NULL, 7.5, NULL, '', '', '31/12/2023'),
  (6, 'Surabaya', 'B', 2, DATE '2024-03-01', 'a,,b', '30', '01/03/2024');
CREATE TABLE t_kota (kota VARCHAR, pulau VARCHAR);
INSERT INTO t_kota VALUES ('Medan', 'Sumatera'), ('Jakarta', 'Jawa'), ('Bandung', 'Jawa'), (NULL, 'Tidak diketahui');
CREATE TABLE t_kota_dup (kota VARCHAR, pulau VARCHAR);
INSERT INTO t_kota_dup VALUES ('Medan', 'Sumatera'), ('Medan', 'Sumatera Utara');
CREATE TABLE t_tambah (id INTEGER, kota VARCHAR, ekstra VARCHAR);
INSERT INTO t_tambah VALUES (7, 'Bali', 'e1');
CREATE TABLE t_kosong (a VARCHAR, b INTEGER);
INSERT INTO t_kosong VALUES ('x', 1), (NULL, NULL), ('', NULL), ('y', 2);
CREATE TABLE t_long (toko VARCHAR, bulan VARCHAR, nilai INTEGER);
INSERT INTO t_long VALUES ('T1', 'Jan', 10), ('T1', 'Feb', 20), ('T2', 'Jan', 5), ('T1', 'Jan', 1), ('T2', NULL, 3);
CREATE TABLE t_lebar (toko VARCHAR, jan INTEGER, feb INTEGER, mar DOUBLE);
INSERT INTO t_lebar VALUES ('T1', 1, NULL, 3.5), ('T2', 4, 5, NULL);
CREATE TABLE t_besar AS SELECT range AS x FROM range(201);
CREATE TABLE t_mentah (c0 VARCHAR, c1 VARCHAR, c2 VARCHAR, c3 VARCHAR, c4 VARCHAR, c5 VARCHAR);
INSERT INTO t_mentah VALUES
  ('Kode', ' Jumlah ', 'Harga', 'Tanggal', 'Aktif', NULL),
  ('007', '3', '1.5', '2024-02-29', 'true', 'x'),
  ('010', '', '2', '2023-12-31', 'FALSE', 'y'),
  ('A1', '5', NULL, NULL, 'true', 'z');
CREATE TABLE t_dup_header (c0 VARCHAR, c1 VARCHAR, c2 VARCHAR, c3 VARCHAR);
INSERT INTO t_dup_header VALUES ('A', 'A', 'a', ''), ('1', '2', '3', '4');
CREATE TABLE t_kosong_header (c0 VARCHAR);
`;

let db: TestDb;
let tables: TableMeta[] = [];

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
  const names: Array<[string, string]> = [
    ['jual', 't_jual'],
    ['kota', 't_kota'],
    ['kotadup', 't_kota_dup'],
    ['tambah', 't_tambah'],
    ['kosong', 't_kosong'],
    ['long', 't_long'],
    ['lebar', 't_lebar'],
    ['besar', 't_besar'],
    ['mentah', 't_mentah'],
    ['dupheader', 't_dup_header'],
    ['kosongheader', 't_kosong_header'],
  ];
  const display: Record<string, string> = { kota: 'Kota', kotadup: 'KotaDup', tambah: 'Tambahan' };
  tables = await Promise.all(
    names.map(async ([id, sqlName]) => ({
      id,
      name: display[id] ?? id,
      sqlName,
      rowCount: 0,
      columns: await tableColumns(db, sqlName),
      source: { format: 'csv' as const, fileName: `${id}.csv` },
    })),
  );
});

let counter = 0;
const st = (p: StepParams, enabled = true): TransformStep => ({ id: `st${++counter}`, enabled, ...p }) as TransformStep;

async function run(steps: TransformStep[], tableId = 'jual'): Promise<{ result: PipelineResult; rows: Scalar[][]; cols: string[] }> {
  const table = tables.find((t) => t.id === tableId)!;
  const result = await runPipeline(steps, tableSource(table.sqlName, table.columns), { query: db.query, tables, selfTableId: tableId }, { diagnostics: true });
  const res = db.run(previewSql(result, result.finalCte, 10_000));
  return { result, rows: res.rows, cols: res.columns };
}

const column = (rows: Scalar[][], cols: string[], name: string) => rows.map((r) => r[cols.indexOf(name)]);

async function errorOf(steps: TransformStep[], tableId = 'jual'): Promise<TransformError> {
  const { result } = await run(steps, tableId);
  expect(result.errorIndex).toBeGreaterThanOrEqual(0);
  return result.steps[result.errorIndex]!.error!;
}

describe('kolom: pilih, hapus, ganti nama', () => {
  it('pilih kolom mengikuti urutan yang diminta', async () => {
    const { cols, rows } = await run([st({ kind: 'selectColumns', columns: ['kota', 'id'] })]);
    expect(cols).toEqual(['kota', 'id']);
    expect(rows[0]).toEqual(['Medan', 1]);
  });

  it('hapus kolom; menghapus semua kolom ditolak', async () => {
    const { cols } = await run([st({ kind: 'removeColumns', columns: ['catatan', 'tgl', 'kode', 'tgl_teks'] })]);
    expect(cols).toEqual(['id', 'kota', 'kategori', 'nilai']);
    const all = tables.find((t) => t.id === 'jual')!.columns.map((c) => c.name);
    expect((await errorOf([st({ kind: 'removeColumns', columns: all })])).code).toBe('noColumns');
  });

  it('ganti nama; bentrok dengan kolom lain (tidak peka huruf) ditolak', async () => {
    const { cols } = await run([st({ kind: 'renameColumns', renames: [{ from: 'kota', to: 'Kota Toko' }] })]);
    expect(cols[1]).toBe('Kota Toko');
    expect((await errorOf([st({ kind: 'renameColumns', renames: [{ from: 'kota', to: 'ID' }] })])).code).toBe('duplicateColumnName');
    const e = await errorOf([st({ kind: 'renameColumns', renames: [{ from: 'tidakada', to: 'x' }] })]);
    expect(e).toMatchObject({ code: 'columnNotFound', params: { column: 'tidakada' } });
  });
});

describe('ubah tipe', () => {
  it('teks → bilangan bulat; nilai gagal dilaporkan, teks kosong tidak dihitung gagal', async () => {
    const { result, rows, cols } = await run([st({ kind: 'changeType', changes: [{ column: 'kode', to: 'integer' }] })]);
    expect(column(rows, cols, 'kode')).toEqual([10, 20, null, null, null, 30]);
    expect(result.columns.find((c) => c.name === 'kode')!.dataType).toBe('integer');
    expect(result.steps[0]!.diagnostics).toEqual([{ key: 'conversionFailures', value: 1, params: { column: 'kode' } }]);
  });

  it('teks → angka: CAST lama melaporkan pecahan yang dibulatkan dan "2.300" yang dibaca desimal; tafsir angka eksplisit tidak membulatkan (T03)', async () => {
    db.run("CREATE OR REPLACE TABLE t_angka AS SELECT * FROM (VALUES (1, '12.5', '2.300'), (2, '7', '1.250.000'), (3, '3.0', '75')) t(id, pecahan, saldo)");
    tables.push({ id: 'angka', name: 'angka', sqlName: 't_angka', rowCount: 3, columns: await tableColumns(db, 't_angka'), source: { format: 'csv', fileName: 'angka.csv' } });
    const legacy = await run([st({ kind: 'changeType', changes: [{ column: 'pecahan', to: 'integer' }, { column: 'saldo', to: 'decimal' }] })], 'angka');
    expect(column(legacy.rows, legacy.cols, 'pecahan')).toEqual([13, 7, 3]);
    expect(column(legacy.rows, legacy.cols, 'saldo')).toEqual([2.3, null, 75]);
    const diag = Object.fromEntries(legacy.result.steps[0]!.diagnostics.map((d) => [`${d.key}:${d.params.column}`, d.value]));
    expect(diag).toEqual({ 'conversionFailures:pecahan': 0, 'roundedNumbers:pecahan': 1, 'conversionFailures:saldo': 1, 'ambiguousNumbers:saldo': 1 });
    const explicit = await run(
      [st({ kind: 'changeType', changes: [{ column: 'pecahan', to: 'integer', number: { format: 'plain' } }, { column: 'saldo', to: 'decimal', number: { format: 'id' } }] })],
      'angka',
    );
    expect(column(explicit.rows, explicit.cols, 'pecahan')).toEqual([null, 7, 3]);
    expect(column(explicit.rows, explicit.cols, 'saldo')).toEqual([2300, 1250000, 75]);
    expect(explicit.result.steps[0]!.diagnostics.map((d) => `${d.key}:${d.params.column}=${d.value}`)).toEqual(['conversionFailures:pecahan=1', 'conversionFailures:saldo=0']);
    const bad = await errorOf([st({ kind: 'changeType', changes: [{ column: 'saldo', to: 'decimal', number: { format: 'xx' as never } }] })], 'angka');
    expect(bad.code).toBe('invalidValue');
    tables.pop();
  });

  it('teks → tanggal dengan format dd/mm/yyyy (termasuk 29 Februari tahun kabisat)', async () => {
    const { result, rows, cols } = await run([
      st({ kind: 'changeType', changes: [{ column: 'tgl_teks', to: 'date', dateFormat: '%d/%m/%Y' }] }),
    ]);
    expect(column(rows, cols, 'tgl_teks')).toEqual(['2024-01-05', '2024-02-29', null, null, '2023-12-31', '2024-03-01']);
    expect(result.steps[0]!.diagnostics[0]!.value).toBe(1);
  });

  it('format tanggal diabaikan bila kolom sudah bertipe tanggal (tidak menjadi BLANK)', async () => {
    const { result, rows, cols } = await run([
      st({ kind: 'changeType', changes: [{ column: 'tgl', to: 'date', dateFormat: '%d/%m/%Y' }] }),
    ]);
    expect(column(rows, cols, 'tgl')).toEqual(['2024-01-05', '2024-02-29', '2023-12-31', '2024-01-05', null, '2024-03-01']);
    expect(result.steps[0]!.diagnostics[0]!.value).toBe(0);
  });
});

describe('filter baris', () => {
  const ids = async (p: StepParams) => column((await run([st(p)])).rows, (await run([st(p)])).cols, 'id');
  const f = (column: string, op: FilterOp, extra: object = {}) =>
    ({ kind: 'filterRows', combine: 'and', conditions: [{ column, op, ...extra }] }) as StepParams;

  it('teks: sama dengan (peka/tidak peka huruf) dan tidak sama dengan mempertahankan BLANK', async () => {
    expect(await ids(f('kota', 'eq', { value: 'Medan' }))).toEqual([1, 4]);
    expect(await ids(f('kota', 'eq', { value: 'medan', ignoreCase: true }))).toEqual([1, 4, 5]);
    expect(await ids(f('kota', 'neq', { value: 'Medan' }))).toEqual([2, 3, 5, 6]);
  });

  it('angka: lebih besar, di antara (inklusif); BLANK tidak lolos', async () => {
    expect(await ids(f('nilai', 'gt', { value: 5 }))).toEqual([1, 4, 5]);
    expect(await ids(f('nilai', 'between', { value: 5, value2: 10 }))).toEqual([1, 3, 4, 5]);
  });

  it('tanggal', async () => {
    expect(await ids(f('tgl', 'gte', { value: '2024-01-01' }))).toEqual([1, 2, 4, 6]);
    expect(await ids(f('tgl', 'lt', { value: '2024-01-05' }))).toEqual([3]);
  });

  it('teks berisi / tidak berisi, kosong, BLANK, daftar', async () => {
    expect(await ids(f('catatan', 'contains', { value: ',' }))).toEqual([1, 4, 6]);
    expect(await ids(f('catatan', 'notContains', { value: ',' }))).toEqual([2, 3, 5]);
    expect(await ids(f('kategori', 'isNull'))).toEqual([5]);
    expect(await ids(f('catatan', 'isEmpty'))).toEqual([3, 5]);
    expect(await ids(f('catatan', 'isNotEmpty'))).toEqual([1, 2, 4, 6]);
    expect(await ids(f('kota', 'in', { values: ['Medan', null] }))).toEqual([1, 3, 4]);
    expect(await ids(f('kota', 'notIn', { values: ['Medan'] }))).toEqual([2, 3, 5, 6]);
  });

  it('kombinasi OR', async () => {
    const p: StepParams = {
      kind: 'filterRows',
      combine: 'or',
      conditions: [
        { column: 'kategori', op: 'eq', value: 'B' },
        { column: 'nilai', op: 'isNull' },
      ],
    };
    expect(await ids(p)).toEqual([2, 6]);
  });

  it('nilai yang tidak cocok dengan tipe kolom menjadi galat yang jelas', async () => {
    expect(await errorOf([st(f('nilai', 'gt', { value: 'abc' }))])).toMatchObject({ code: 'invalidValue', params: { column: 'nilai' } });
  });

  it('jumlah baris sebelum/sesudah dilaporkan', async () => {
    const { result } = await run([st(f('kota', 'eq', { value: 'Medan' }))]);
    expect(result.steps[0]).toMatchObject({ rowsBefore: 6, rowsAfter: 2 });
  });
});

describe('urutkan, hapus duplikat, hapus baris', () => {
  it('urut naik menaruh BLANK di awal; urutan stabil untuk nilai sama', async () => {
    const asc = await run([st({ kind: 'sortRows', keys: [{ column: 'nilai', dir: 'asc' }] })]);
    expect(column(asc.rows, asc.cols, 'id')).toEqual([2, 6, 3, 5, 1, 4]);
    const desc = await run([st({ kind: 'sortRows', keys: [{ column: 'nilai', dir: 'desc' }] })]);
    expect(column(desc.rows, desc.cols, 'id')).toEqual([1, 4, 5, 3, 6, 2]);
  });

  it('hapus duplikat mempertahankan kemunculan pertama', async () => {
    const r = await run([st({ kind: 'removeDuplicates', columns: ['kota', 'kategori', 'nilai'] })]);
    expect(column(r.rows, r.cols, 'id')).toEqual([1, 2, 3, 5, 6]);
    const all = await run([st({ kind: 'removeDuplicates', columns: [] })]);
    expect(all.rows).toHaveLength(6);
  });

  it('hapus baris kosong total (NULL dan teks kosong)', async () => {
    const r = await run([st({ kind: 'removeRows', mode: 'blank' })], 'kosong');
    expect(r.rows).toEqual([
      ['x', 1],
      ['y', 2],
    ]);
  });

  it('hapus baris kosong di kolom tertentu, bernilai tertentu, atas/bawah', async () => {
    const idsOf = async (p: StepParams) => {
      const r = await run([st(p)]);
      return column(r.rows, r.cols, 'id');
    };
    expect(await idsOf({ kind: 'removeRows', mode: 'blankInColumns', columns: ['kota'] })).toEqual([1, 2, 4, 5, 6]);
    expect(await idsOf({ kind: 'removeRows', mode: 'values', column: 'kota', values: ['Medan', null] })).toEqual([2, 5, 6]);
    expect(await idsOf({ kind: 'removeRows', mode: 'top', count: 2 })).toEqual([3, 4, 5, 6]);
    expect(await idsOf({ kind: 'removeRows', mode: 'bottom', count: 2 })).toEqual([1, 2, 3, 4]);
    expect(await idsOf({ kind: 'removeRows', mode: 'keepTop', count: 2 })).toEqual([1, 2]);
  });
});

describe('ganti nilai dan isi', () => {
  it('ganti seluruh nilai (peka huruf, tidak peka huruf, BLANK)', async () => {
    const a = await run([st({ kind: 'replaceValues', columns: ['kota'], find: 'Medan', replace: 'Kota Medan', matchWhole: true })]);
    expect(column(a.rows, a.cols, 'kota')).toEqual(['Kota Medan', 'Jakarta', null, 'Kota Medan', 'medan', 'Surabaya']);
    const b = await run([
      st({ kind: 'replaceValues', columns: ['kota'], find: 'medan', replace: 'MDN', matchWhole: true, ignoreCase: true }),
    ]);
    expect(column(b.rows, b.cols, 'kota')).toEqual(['MDN', 'Jakarta', null, 'MDN', 'MDN', 'Surabaya']);
    const c = await run([st({ kind: 'replaceValues', columns: ['kota'], find: null, replace: 'Tidak diketahui', matchWhole: true })]);
    expect(column(c.rows, c.cols, 'kota')[2]).toBe('Tidak diketahui');
  });

  it('ganti sebagian teks; kolom angka hanya seluruh nilai', async () => {
    const a = await run([st({ kind: 'replaceValues', columns: ['catatan'], find: ',', replace: ';', matchWhole: false })]);
    expect(column(a.rows, a.cols, 'catatan')).toEqual(['x;y;z', 'p', null, 'x;y;z', '', 'a;;b']);
    const b = await run([st({ kind: 'replaceValues', columns: ['nilai'], find: 10, replace: 100, matchWhole: true })]);
    expect(column(b.rows, b.cols, 'nilai')).toEqual([100, null, 5, 100, 7.5, 2]);
    expect((await errorOf([st({ kind: 'replaceValues', columns: ['nilai'], find: '1', replace: '2', matchWhole: false })])).code).toBe(
      'notTextColumn',
    );
  });

  it('isi ke bawah dan ke atas hanya mengisi BLANK', async () => {
    const down = await run([st({ kind: 'fill', columns: ['kota'], direction: 'down' })]);
    expect(column(down.rows, down.cols, 'kota')).toEqual(['Medan', 'Jakarta', 'Jakarta', 'Medan', 'medan', 'Surabaya']);
    const up = await run([st({ kind: 'fill', columns: ['kategori'], direction: 'up' })]);
    expect(column(up.rows, up.cols, 'kategori')).toEqual(['A', 'B', 'A', 'A', 'B', 'B']);
  });
});

describe('pisah, gabung, format, dan kolom kalkulasi', () => {
  it('pisah di setiap pemisah; jumlah kolom dari data; pemisah tidak ditemukan dilaporkan', async () => {
    const r = await run([st({ kind: 'splitColumn', column: 'catatan', mode: 'delimiter', delimiter: ',', at: 'each' })]);
    expect(r.cols).toEqual(['id', 'kota', 'kategori', 'nilai', 'tgl', 'catatan.1', 'catatan.2', 'catatan.3', 'kode', 'tgl_teks']);
    const parts = r.rows.map((row) => row.slice(5, 8));
    expect(parts).toEqual([
      ['x', 'y', 'z'],
      ['p', null, null],
      [null, null, null],
      ['x', 'y', 'z'],
      ['', null, null],
      ['a', '', 'b'],
    ]);
    expect(r.result.steps[0]!.diagnostics).toEqual([{ key: 'splitNotFound', value: 2, params: { column: 'catatan' } }]);
  });

  it('pisah di pemisah pertama/terakhir dan berdasarkan posisi', async () => {
    const first = await run([st({ kind: 'splitColumn', column: 'catatan', mode: 'delimiter', delimiter: ',', at: 'first' })]);
    expect(first.rows.map((r) => r.slice(5, 7))).toEqual([['x', 'y,z'], ['p', null], [null, null], ['x', 'y,z'], ['', null], ['a', ',b']]);
    const last = await run([st({ kind: 'splitColumn', column: 'catatan', mode: 'delimiter', delimiter: ',', at: 'last' })]);
    expect(last.rows.map((r) => r.slice(5, 7))).toEqual([['x,y', 'z'], ['p', null], [null, null], ['x,y', 'z'], ['', null], ['a,', 'b']]);
    const pos = await run([st({ kind: 'splitColumn', column: 'kota', mode: 'positions', positions: [0, 2] })]);
    expect(pos.rows.map((r) => r.slice(1, 3))).toEqual([['Me', 'dan'], ['Ja', 'karta'], [null, null], ['Me', 'dan'], ['me', 'dan'], ['Su', 'rabaya']]);
  });

  it('pemisah kosong dan posisi tidak valid ditolak', async () => {
    expect((await errorOf([st({ kind: 'splitColumn', column: 'catatan', mode: 'delimiter', delimiter: '' })])).code).toBe('emptyDelimiter');
    expect((await errorOf([st({ kind: 'splitColumn', column: 'kota', mode: 'positions', positions: [2, 1] })])).code).toBe('invalidPositions');
  });

  it('gabung kolom melewati BLANK dan menempati posisi kolom pertama', async () => {
    const r = await run([st({ kind: 'mergeColumns', columns: ['kota', 'kategori'], separator: '-', newName: 'kk' })]);
    expect(r.cols.slice(0, 3)).toEqual(['id', 'kk', 'nilai']);
    expect(column(r.rows, r.cols, 'kk')).toEqual(['Medan-A', 'Jakarta-B', 'A', 'Medan-A', 'medan', 'Surabaya-B']);
  });

  it('format teks hanya untuk kolom teks', async () => {
    const r = await run([st({ kind: 'formatText', columns: ['kota'], op: 'upper' })]);
    expect(column(r.rows, r.cols, 'kota')).toEqual(['MEDAN', 'JAKARTA', null, 'MEDAN', 'MEDAN', 'SURABAYA']);
    expect((await errorOf([st({ kind: 'formatText', columns: ['nilai'], op: 'trim' })])).code).toBe('notTextColumn');
  });

  it('kolom kalkulasi memakai bahasa ekspresi yang sama dengan measure', async () => {
    const r = await run([
      st({ kind: 'addColumn', name: 'ganda', expression: '[nilai] * 2' }),
      st({ kind: 'addColumn', name: 'label', expression: 'IF([nilai] > 5, "tinggi", "rendah")' }),
      st({ kind: 'addColumn', name: 'tahun', expression: 'YEAR([tgl])' }),
      st({ kind: 'addColumn', name: 'awal', expression: 'LEFT([kota], 3)' }),
    ]);
    expect(column(r.rows, r.cols, 'ganda')).toEqual([20, null, 10, 20, 15, 4]);
    expect(column(r.rows, r.cols, 'label')).toEqual(['tinggi', 'rendah', 'rendah', 'tinggi', 'tinggi', 'rendah']);
    expect(column(r.rows, r.cols, 'tahun')).toEqual([2024, 2024, 2023, 2024, null, 2024]);
    expect(column(r.rows, r.cols, 'awal')).toEqual(['Med', 'Jak', null, 'Med', 'med', 'Sur']);
  });

  it('fungsi teks kolom kalkulasi: RIGHT, MID, TRIM, SUBSTITUTE, VALUE (termasuk BLANK)', async () => {
    const r = await run([
      st({ kind: 'addColumn', name: 'akhir', expression: 'RIGHT([kota], 2)' }),
      st({ kind: 'addColumn', name: 'akhir1', expression: 'RIGHT([kota])' }),
      st({ kind: 'addColumn', name: 'tengah', expression: 'MID([kota], 2, 3)' }),
      st({ kind: 'addColumn', name: 'rapi', expression: 'TRIM("  " & [kota] & "   kota  ")' }),
      st({ kind: 'addColumn', name: 'titikkoma', expression: 'SUBSTITUTE([catatan], ",", ";")' }),
      st({ kind: 'addColumn', name: 'angka', expression: 'VALUE([kode])' }),
    ]);
    expect(column(r.rows, r.cols, 'akhir')).toEqual(['an', 'ta', null, 'an', 'an', 'ya']);
    expect(column(r.rows, r.cols, 'akhir1')).toEqual(['n', 'a', null, 'n', 'n', 'a']);
    expect(column(r.rows, r.cols, 'tengah')).toEqual(['eda', 'aka', null, 'eda', 'eda', 'ura']);
    // BLANK & teks = teks; spasi ganda di tengah dirapatkan.
    expect(column(r.rows, r.cols, 'rapi')).toEqual(['Medan kota', 'Jakarta kota', 'kota', 'Medan kota', 'medan kota', 'Surabaya kota']);
    expect(column(r.rows, r.cols, 'titikkoma')).toEqual(['x;y;z', 'p', null, 'x;y;z', '', 'a;;b']);
    // Teks bukan angka dan teks kosong menjadi BLANK.
    expect(column(r.rows, r.cols, 'angka')).toEqual([10, 20, null, null, null, 30]);
  });

  it('galat ekspresi membawa kode galat measure dan posisinya', async () => {
    const e = await errorOf([st({ kind: 'addColumn', name: 'x', expression: '[tidakada] + 1' })]);
    expect(e.code).toBe('invalidExpression');
    expect(e.detail).toMatchObject({ code: 'unknownColumn', start: 0, end: 10 });
    expect((await errorOf([st({ kind: 'addColumn', name: 'x', expression: 'SUM([nilai])' })])).detail!.code).toBe('aggregateInRowContext');
    expect((await errorOf([st({ kind: 'addColumn', name: 'kota', expression: '1' })])).code).toBe('duplicateColumnName');
  });
});

describe('group by', () => {
  it('grup menurut kemunculan pertama; BLANK menjadi grup sendiri', async () => {
    const r = await run([
      st({
        kind: 'groupBy',
        keys: ['kota'],
        aggregations: [
          { name: 'total', op: 'sum', column: 'nilai' },
          { name: 'n', op: 'countRows' },
          { name: 'unik', op: 'countDistinct', column: 'kategori' },
          { name: 'rata', op: 'avg', column: 'nilai' },
        ],
      }),
    ]);
    expect(r.rows).toEqual([
      ['Medan', 20, 2, 1, 10],
      ['Jakarta', null, 1, 1, null],
      [null, 5, 1, 1, 5],
      ['medan', 7.5, 1, 0, 7.5],
      ['Surabaya', 2, 1, 1, 2],
    ]);
  });

  it('tanpa kunci: satu baris agregat seluruh tabel', async () => {
    const r = await run([
      st({ kind: 'groupBy', keys: [], aggregations: [{ name: 'total', op: 'sum', column: 'nilai' }, { name: 'n', op: 'countRows' }] }),
    ]);
    expect(r.rows).toEqual([[34.5, 6]]);
  });

  it('SUM pada kolom teks ditolak', async () => {
    const e = await errorOf([st({ kind: 'groupBy', keys: ['kota'], aggregations: [{ name: 's', op: 'sum', column: 'kategori' }] })]);
    expect(e.code).toBe('notNumericColumn');
  });
});

describe('merge queries', () => {
  const merge = (joinKind: JoinKind, extra: object = {}) =>
    st({ kind: 'merge', tableId: 'kota', joinKind, leftKeys: ['kota'], rightKeys: ['kota'], columns: ['pulau'], ...extra } as StepParams);

  it('left join: BLANK cocok dengan BLANK; baris tanpa pasangan dilaporkan', async () => {
    const r = await run([merge('left')]);
    expect(r.cols.at(-1)).toBe('Kota.pulau');
    expect(column(r.rows, r.cols, 'Kota.pulau')).toEqual(['Sumatera', 'Jawa', 'Tidak diketahui', 'Sumatera', null, null]);
    expect(r.result.steps[0]!.diagnostics).toEqual([{ key: 'joinUnmatched', value: 2, params: { table: 'Kota', side: 'left' } }]);
  });

  it('inner, anti kiri, anti kanan, kanan, dan penuh', async () => {
    const ids = async (kind: JoinKind) => {
      const r = await run([merge(kind)]);
      return r.rows.map((row) => [row[0], row.at(-1)]);
    };
    expect(await ids('inner')).toEqual([
      [1, 'Sumatera'],
      [2, 'Jawa'],
      [3, 'Tidak diketahui'],
      [4, 'Sumatera'],
    ]);
    expect(await ids('leftAnti')).toEqual([
      [5, null],
      [6, null],
    ]);
    expect(await ids('rightAnti')).toEqual([[null, 'Jawa']]);
    expect(await ids('right')).toEqual([
      [1, 'Sumatera'],
      [2, 'Jawa'],
      [3, 'Tidak diketahui'],
      [4, 'Sumatera'],
      [null, 'Jawa'],
    ]);
    expect(await ids('full')).toHaveLength(7);
  });

  it('kunci kanan tidak unik memperbanyak baris dan terlihat di jumlah baris', async () => {
    const r = await run([st({ kind: 'merge', tableId: 'kotadup', joinKind: 'left', leftKeys: ['kota'], rightKeys: ['kota'] } as StepParams)]);
    expect(r.result.steps[0]).toMatchObject({ rowsBefore: 6, rowsAfter: 8 });
  });

  it('kunci bertipe berbeda, tabel tidak ada, dan merge ke diri sendiri ditolak', async () => {
    expect((await errorOf([st({ kind: 'merge', tableId: 'kota', joinKind: 'left', leftKeys: ['id'], rightKeys: ['kota'] } as StepParams)])).code).toBe(
      'keyTypeMismatch',
    );
    expect((await errorOf([st({ kind: 'merge', tableId: 'x', joinKind: 'left', leftKeys: ['id'], rightKeys: ['id'] } as StepParams)])).code).toBe(
      'tableNotFound',
    );
    expect((await errorOf([st({ kind: 'merge', tableId: 'jual', joinKind: 'left', leftKeys: ['id'], rightKeys: ['id'] } as StepParams)])).code).toBe(
      'circularReference',
    );
  });
});

describe('append, pivot, unpivot, transpose', () => {
  it('append mencocokkan kolom berdasarkan nama; kolom yang tidak ada menjadi BLANK', async () => {
    const r = await run([st({ kind: 'append', tableIds: ['tambah'] })]);
    expect(r.rows).toHaveLength(7);
    expect(r.cols.at(-1)).toBe('ekstra');
    expect(r.rows[6]).toEqual([7, 'Bali', null, null, null, null, null, null, 'e1']);
    expect(column(r.rows, r.cols, 'ekstra').slice(0, 6)).toEqual([null, null, null, null, null, null]);
  });

  it('pivot dengan SUM dan COUNT; kunci BLANK menjadi kolom "(null)"', async () => {
    const sum = await run([st({ kind: 'pivot', column: 'bulan', valueColumn: 'nilai', agg: 'sum' })], 'long');
    expect(sum.cols).toEqual(['toko', 'Feb', 'Jan', '(null)']);
    expect(sum.rows).toEqual([
      ['T1', 20, 11, null],
      ['T2', null, 5, 3],
    ]);
    const count = await run([st({ kind: 'pivot', column: 'bulan', valueColumn: 'nilai', agg: 'count' })], 'long');
    expect(count.rows).toEqual([
      ['T1', 1, 2, null],
      ['T2', null, 1, 1],
    ]);
  });

  it('unpivot kolom lain dengan BLANK dipertahankan (tidak ada baris hilang diam-diam)', async () => {
    const r = await run(
      [st({ kind: 'unpivot', mode: 'others', columns: ['toko'], attributeName: 'bulan', valueName: 'nilai', includeNulls: true })],
      'lebar',
    );
    expect(r.cols).toEqual(['toko', 'bulan', 'nilai']);
    expect(r.rows).toEqual([
      ['T1', 'jan', 1],
      ['T1', 'feb', null],
      ['T1', 'mar', 3.5],
      ['T2', 'jan', 4],
      ['T2', 'feb', 5],
      ['T2', 'mar', null],
    ]);
    const noNull = await run(
      [st({ kind: 'unpivot', mode: 'others', columns: ['toko'], attributeName: 'bulan', valueName: 'nilai', includeNulls: false })],
      'lebar',
    );
    expect(noNull.rows).toHaveLength(4);
    // Dua sel BLANK (T1.feb, T2.mar) dilaporkan, bukan hilang diam-diam.
    expect(noNull.result.steps[0]!.diagnostics).toEqual([{ key: 'unpivotNullsSkipped', value: 2, params: { column: 'nilai' } }]);
    const selected = await run(
      [st({ kind: 'unpivot', mode: 'selected', columns: ['jan', 'feb'], attributeName: 'bulan', valueName: 'nilai', includeNulls: true })],
      'lebar',
    );
    expect(selected.cols).toEqual(['toko', 'mar', 'bulan', 'nilai']);
    expect(selected.rows).toHaveLength(4);
  });

  it('transpose; batas jumlah baris dilaporkan', async () => {
    const r = await run([st({ kind: 'transpose' })], 'lebar');
    expect(r.cols).toEqual(['Kolom', 'Baris 1', 'Baris 2']);
    expect(r.rows).toEqual([
      ['toko', 'T1', 'T2'],
      ['jan', '1', '4'],
      ['feb', null, '5'],
      ['mar', '3.5', null],
    ]);
    expect(await errorOf([st({ kind: 'transpose' })], 'besar')).toMatchObject({ code: 'tooManyRows', params: { n: 201, max: 200 } });
  });
});

describe('pipeline', () => {
  it('langkah nonaktif dilewati', async () => {
    const r = await run([st({ kind: 'filterRows', combine: 'and', conditions: [{ column: 'id', op: 'gt', value: 3 }] }, false)]);
    expect(r.rows).toHaveLength(6);
    expect(r.result.steps[0]!.status).toBe('disabled');
  });

  it('galat menandai langkah penyebab; langkah sesudahnya tidak diterapkan; hasil = langkah valid terakhir', async () => {
    const steps = [
      st({ kind: 'renameColumns', renames: [{ from: 'kota', to: 'lokasi' }] }),
      st({ kind: 'selectColumns', columns: ['id', 'kota'] }),
      st({ kind: 'removeColumns', columns: ['kode'] }),
    ];
    const r = await run(steps);
    expect(r.result.steps.map((s) => s.status)).toEqual(['ok', 'error', 'skipped']);
    expect(r.result.steps[1]!.error).toMatchObject({ code: 'columnNotFound', params: { column: 'kota' } });
    expect(r.cols).toContain('lokasi');
    expect(r.rows).toHaveLength(6);
  });

  it('urutan langkah menentukan hasil', async () => {
    const filter = st({ kind: 'filterRows', combine: 'and', conditions: [{ column: 'kota', op: 'eq', value: 'Medan' }] });
    const dedup = st({ kind: 'removeDuplicates', columns: ['kota'] });
    expect((await run([filter, dedup])).rows).toHaveLength(1);
    expect((await run([dedup, filter])).rows).toHaveLength(1);
    const keepTop = st({ kind: 'removeRows', mode: 'keepTop', count: 1 });
    expect(column((await run([keepTop, filter])).rows, (await run([keepTop, filter])).cols, 'id')).toEqual([1]);
    expect((await run([filter, keepTop])).rows).toHaveLength(1);
  });

  it('materialisasi menghasilkan tabel model berurutan tanpa kolom internal', async () => {
    const r = await run([st({ kind: 'sortRows', keys: [{ column: 'nilai', dir: 'desc' }] })]);
    db.run(materializeSql(r.result, 't_hasil'));
    expect(db.run('SELECT * FROM t_hasil LIMIT 0').columns).not.toContain('__nusabi_rn');
    const res = db.run('SELECT rowid, id FROM t_hasil');
    expect(res.rows.map((x) => x[1])).toEqual([1, 4, 5, 3, 6, 2]);
    expect(res.rows.map((x) => x[0])).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('gunakan baris pertama sebagai header', () => {
  it('nama dari baris pertama, baris itu dibuang, tipe dideteksi (kode berawalan nol tetap teks)', async () => {
    const r = await run([st({ kind: 'promoteHeaders', detectTypes: true })], 'mentah');
    expect(r.cols).toEqual(['Kode', 'Jumlah', 'Harga', 'Tanggal', 'Aktif', 'c5']);
    expect(r.rows).toEqual([
      ['007', 3, 1.5, '2024-02-29', true, 'x'],
      ['010', null, 2, '2023-12-31', false, 'y'],
      ['A1', 5, null, null, true, 'z'],
    ]);
    expect(r.result.steps[0]!.columns.map((c) => c.dataType)).toEqual(['text', 'integer', 'decimal', 'date', 'boolean', 'text']);
    expect(r.result.steps[0]).toMatchObject({ rowsBefore: 4, rowsAfter: 3 });
  });

  it('tanpa deteksi tipe semua kolom tetap teks', async () => {
    const r = await run([st({ kind: 'promoteHeaders', detectTypes: false })], 'mentah');
    expect(r.result.steps[0]!.columns.every((c) => c.dataType === 'text')).toBe(true);
    expect(column(r.rows, r.cols, 'Jumlah')).toEqual(['3', '', '5']);
  });

  it('nama ganda (tidak peka huruf besar/kecil) diberi akhiran; sel header kosong memakai nama lama', async () => {
    const r = await run([st({ kind: 'promoteHeaders' })], 'dupheader');
    expect(r.cols).toEqual(['A', 'A_1', 'a_2', 'c3']);
    expect(r.rows).toEqual([[1, 2, 3, 4]]);
  });

  it('header dari kolom bukan teks dan tabel tanpa baris', async () => {
    const r = await run([st({ kind: 'promoteHeaders' })], 'lebar');
    expect(r.cols).toEqual(['T1', '1', 'feb', '3.5']);
    expect(r.rows).toEqual([['T2', 4, 5, null]]);
    const empty = await run([st({ kind: 'promoteHeaders' })], 'kosongheader');
    expect(empty.cols).toEqual(['c0']);
    expect(empty.rows).toEqual([]);
  });

  it('setelah hapus baris teratas (alur umum Excel berjudul)', async () => {
    const r = await run([st({ kind: 'removeRows', mode: 'top', count: 1 }), st({ kind: 'promoteHeaders' })], 'mentah');
    expect(r.cols).toEqual(['007', '3', '1.5', '2024-02-29', 'true', 'x']);
    expect(r.rows).toHaveLength(2);
  });
});

describe('ketahanan engine', () => {
  /** Satu contoh langkah valid untuk setiap jenis operasi atas t_jual. */
  const SAMPLES: StepParams[] = [
    { kind: 'selectColumns', columns: ['id', 'kota', 'nilai', 'catatan'] },
    { kind: 'removeColumns', columns: ['kode'] },
    { kind: 'renameColumns', renames: [{ from: 'tgl_teks', to: 'teks tanggal' }] },
    { kind: 'changeType', changes: [{ column: 'id', to: 'decimal' }] },
    { kind: 'filterRows', combine: 'and', conditions: [{ column: 'id', op: 'gte', value: 2 }] },
    { kind: 'sortRows', keys: [{ column: 'id', dir: 'desc' }] },
    { kind: 'removeDuplicates', columns: ['kota'] },
    { kind: 'removeRows', mode: 'keepTop', count: 4 },
    { kind: 'replaceValues', columns: ['kota'], find: 'Medan', replace: 'MDN', matchWhole: true },
    { kind: 'fill', columns: ['kota'], direction: 'down' },
    { kind: 'splitColumn', column: 'catatan', mode: 'delimiter', delimiter: ',', at: 'each' },
    { kind: 'mergeColumns', columns: ['kota', 'kategori'], separator: '/', newName: 'gabung' },
    { kind: 'formatText', columns: ['kota'], op: 'lower' },
    { kind: 'addColumn', name: 'dua', expression: '[id] * 2' },
    { kind: 'groupBy', keys: ['kota'], aggregations: [{ name: 'n', op: 'countRows' }] },
    { kind: 'merge', tableId: 'kota', joinKind: 'left', leftKeys: ['kota'], rightKeys: ['kota'] },
    { kind: 'append', tableIds: ['tambah'] },
    { kind: 'pivot', column: 'kategori', valueColumn: 'nilai', agg: 'sum' },
    { kind: 'unpivot', mode: 'selected', columns: ['kode', 'tgl_teks'], attributeName: 'atribut', valueName: 'nilai teks', includeNulls: true },
    { kind: 'unpivot', mode: 'others', columns: ['id', 'kota'], attributeName: 'atribut', valueName: 'isi', includeNulls: false },
    { kind: 'transpose' },
    { kind: 'removeRows', mode: 'top', count: 1 },
    { kind: 'removeRows', mode: 'bottom', count: 1 },
    { kind: 'promoteHeaders', detectTypes: true },
  ];

  it('setiap pasangan operasi berjalan tanpa galat internal DuckDB (pratinjau, diagnostik, materialisasi)', async () => {
    let checked = 0;
    for (const a of SAMPLES) {
      for (const b of SAMPLES) {
        const { result } = await run([st(a), st(b)]);
        for (const s of result.steps) {
          if (s.error?.code === 'sqlError') throw new Error(`${a.kind} → ${b.kind}: ${String(s.error.params.message)}`);
        }
        db.run(materializeSql(result, 't_pasangan'));
        checked++;
      }
    }
    expect(db.run('SELECT 1').rows).toEqual([[1]]);
    expect(checked).toBe(SAMPLES.length ** 2);
  }, 120_000);
});
