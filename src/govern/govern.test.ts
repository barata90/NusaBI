import { beforeAll, describe, expect, it } from 'vitest';
import type { ModelSnapshot, TableMeta } from '../model/types';
import type { Page, VisualConfig } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { modelForRole, roleSelects } from './access';
import { buildLineage, reach } from './lineage';
import { examplesSql, profileSql, readProfile, readRule, ruleProblem, ruleSql, suggestRules } from './quality';
import { parseReferences } from './references';
import { renameInGovernance, withoutTable } from './rename';
import { columnKey, measureKey, tableKey, type Governance, type QualityRule } from './types';

const SQL = `
CREATE TABLE t_unit AS SELECT * FROM (VALUES (1, 'Utara', 'A'), (2, 'Selatan', 'B'), (3, 'Timur', 'B')) v(id, nama, wilayah);
CREATE TABLE t_pegawai AS SELECT * FROM (VALUES
  (1, 1, 30, 'aktif', DATE '2026-01-01'), (2, 1, -5, 'aktif', DATE '2026-02-01'), (3, 2, 200, 'cuti', DATE '2026-03-01'),
  (4, 9, 41, 'Aktif', DATE '2099-01-01'), (4, 3, 52, NULL, NULL), (6, NULL, 33, ' ', DATE '2026-04-01')) v(id, unit, usia, status, masuk);
CREATE TABLE t_gaji AS SELECT * FROM (VALUES (1, 100), (3, 300), (4, 400), (6, 600)) v(pegawai, jumlah);
`;
const col = (name: string, sqlType: string, dataType: string) => ({ name, sqlType, dataType }) as TableMeta['columns'][number];
const table = (id: string, name: string, columns: TableMeta['columns']): TableMeta => ({ id, name, sqlName: `t_${id}`, rowCount: 0, source: { format: 'csv', fileName: `${id}.csv` }, columns });
const model: ModelSnapshot = {
  tables: [
    table('unit', 'Unit', [col('id', 'INTEGER', 'integer'), col('nama', 'VARCHAR', 'text'), col('wilayah', 'VARCHAR', 'text')]),
    table('pegawai', 'Pegawai', [col('id', 'INTEGER', 'integer'), col('unit', 'INTEGER', 'integer'), col('usia', 'INTEGER', 'integer'), col('status', 'VARCHAR', 'text'), col('masuk', 'DATE', 'date')]),
    table('gaji', 'Gaji', [col('pegawai', 'INTEGER', 'integer'), col('jumlah', 'INTEGER', 'integer')]),
  ],
  relationships: [
    { id: 'r1', fromTableId: 'pegawai', fromColumn: 'unit', toTableId: 'unit', toColumn: 'id', active: true },
    { id: 'r2', fromTableId: 'gaji', fromColumn: 'pegawai', toTableId: 'pegawai', toColumn: 'id', active: true },
  ],
  measures: [
    { id: 'n', name: 'Orang', tableId: 'pegawai', expression: 'COUNTROWS(Pegawai)', format: { kind: 'number' } },
    { id: 'g', name: 'Gaji per orang', tableId: 'gaji', expression: "DIVIDE(SUM(Gaji[jumlah]), [Orang]) // bukan [Lain] atau 'Unit'[nama]", format: { kind: 'number' } },
  ],
};
const TODAY = '2026-12-27';
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const s of SQL.split(';').map((x) => x.trim()).filter(Boolean)) db.run(s);
});
const rule = (r: Partial<QualityRule>): QualityRule => ({ id: 'x', tableId: 'pegawai', kind: 'notEmpty', level: 'note', ...r });
const check = (r: QualityRule) => readRule(r, db.run(ruleSql(r, model, TODAY)));

describe('aturan kualitas data', () => {
  it('menghitung baris yang melanggar setiap jenis aturan', () => {
    // Dihitung dari tabel di atas: status kosong 2 (NULL dan spasi), id 4 muncul dua kali, usia -5 dan 200, unit 9 tidak ada.
    expect(check(rule({ column: 'status' })).bad).toBe(2);
    expect(check(rule({ column: 'id', kind: 'unique' })).bad).toBe(2);
    expect(check(rule({ column: 'usia', kind: 'range', min: 0, max: 120 })).bad).toBe(2);
    expect(check(rule({ column: 'unit', kind: 'inTable', other: { tableId: 'unit', column: 'id' } })).bad).toBe(1);
    expect(check(rule({ column: 'status', kind: 'oneOf', values: ['aktif', 'cuti'] })).bad).toBe(2);
    expect(check(rule({ column: 'status', kind: 'pattern', pattern: '[a-z]+' })).bad).toBe(2);
    expect(check(rule({ column: 'masuk', kind: 'notFuture' })).bad).toBe(1);
  });
  it('batas toleransi, jumlah baris, dan data terbaru', () => {
    expect(check(rule({ column: 'usia', kind: 'range', min: 0, max: 120, allow: 0.4 })).ok).toBe(true);
    expect(check(rule({ column: 'usia', kind: 'range', min: 0, max: 120, allow: 0.3 })).ok).toBe(false);
    expect([check(rule({ kind: 'rows', min: 6 })).ok, check(rule({ kind: 'rows', min: 7 })).ok]).toEqual([true, false]);
    expect(check(rule({ column: 'masuk', kind: 'fresh', days: 30 }))).toMatchObject({ ok: true, found: '2099-01-01' });
  });
  it('peringatan pada measure: angka jadi di luar batas', () => {
    // Gaji 1400 dibagi 6 orang = 233,33.
    const m = (min?: number, max?: number) => check(rule({ kind: 'measure', tableId: 'gaji', measureId: 'g', ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) }));
    expect([m(200, 250).ok, m(undefined, 230).ok, m(240).ok]).toEqual([true, false, false]);
    expect(Number(m(200).found)).toBeCloseTo(1400 / 6, 8);
    expect(ruleProblem(rule({ kind: 'measure', measureId: 'hilang' }), model)).toBe('noColumn');
  });
  it('contoh baris yang melanggar, dengan kolom yang diperiksa di depan', () => {
    const r = db.run(examplesSql(rule({ column: 'usia', kind: 'range', min: 0, max: 120 }), model, TODAY)!);
    expect(r.rows.map((x) => x[0]).sort()).toEqual([-5, 200]);
    expect(examplesSql(rule({ kind: 'rows', min: 1 }), model, TODAY)).toBeNull();
  });
  it('aturan yang kolomnya hilang tidak dijalankan', () => {
    expect(ruleProblem(rule({ column: 'hilang' }), model)).toBe('noColumn');
    expect(ruleProblem(rule({ column: 'unit', kind: 'inTable', other: { tableId: 'lama', column: 'id' } }), model)).toBe('noTable');
    expect(ruleProblem(rule({ kind: 'rows' }), model)).toBeNull();
  });
  it('teks dari pengguna tidak dapat menyisipkan SQL', () => {
    expect(check(rule({ column: 'status', kind: 'oneOf', values: ["aktif'); DROP TABLE t_gaji; --"] })).bad).toBe(5);
    expect(db.run('SELECT count(*) FROM t_gaji').rows[0]![0]).toBe(4);
  });
  it('usulan hanya aturan yang dipenuhi data hari ini, dan tidak mengulang yang sudah ada', () => {
    const unit = model.tables[0]!;
    const profile = readProfile(unit, db.run(profileSql(unit)));
    expect(profile.rows).toBe(3);
    const got = suggestRules(unit, model, profile, []);
    expect(got.map((r) => `${r.kind}:${r.column ?? ''}`)).toEqual(['rows:', 'notEmpty:id', 'unique:id', 'range:id', 'notEmpty:nama', 'notEmpty:wilayah']);
    const kept = got.map((r, i): QualityRule => ({ ...r, id: String(i) }));
    expect(kept.every((r) => check(r).ok)).toBe(true);
    expect(suggestRules(unit, model, profile, kept)).toEqual([]);
  });
});

describe('akses per peran', () => {
  const role = { id: 'b', name: 'Wilayah B', rules: [{ tableId: 'unit', column: 'wilayah', values: ['B'] }] };
  it('baris dibuang dari tabelnya dan dari semua tabel yang merujuknya', () => {
    const s = roleSelects(model, role);
    const n = (id: string) => db.run(`SELECT count(*) FROM (${s[id]!})`).rows[0]![0];
    // Unit 2 dan 3; pegawai 3 dan 4 (yang di unit 3); gaji pegawai 3 dan 4.
    expect([n('unit'), n('pegawai'), n('gaji')]).toEqual([2, 2, 2]);
  });
  it('tabel yang tidak tersentuh tidak berubah, dan aturan tanpa nilai berarti tidak ada yang terlihat', () => {
    const own = roleSelects(model, { id: 'c', name: 'C', rules: [{ tableId: 'gaji', column: 'pegawai', values: [] }] });
    expect(Object.keys(own)).toEqual(['gaji']);
    expect(db.run(`SELECT count(*) FROM (${own.gaji!})`).rows[0]![0]).toBe(0);
  });
  it('model peran membaca pandangan, bukan tabel aslinya', () => {
    const m = modelForRole(model, role);
    expect(m.model.tables.map((t) => t.sqlName)).toEqual(['t_unit__peran', 't_pegawai__peran', 't_gaji__peran']);
    expect(m.views).toHaveLength(3);
  });
});

describe('asal-usul', () => {
  const visual = { id: 'v', type: 'bar', title: 'Gaji per unit', layout: { x: 0, y: 0, w: 1, h: 1 }, options: {}, fields: { axis: [{ kind: 'column', tableId: 'unit', column: 'nama' }], values: [{ kind: 'measure', measureId: 'g' }] } } as VisualConfig;
  const pages: Page[] = [{ id: 'p', name: 'Ringkasan', visuals: [visual] }];
  const lineage = buildLineage(model, pages, (v) => v.title ?? v.type);
  it('rujukan measure dibaca dari ekspresinya, bukan dari komentar', () => {
    expect(parseReferences(model.measures[1]!.expression, model)).toEqual({ columns: [{ tableId: 'gaji', column: 'jumlah' }], tables: [], measures: ['n'] });
    expect(parseReferences('COUNTROWS(Pegawai', model).tables).toEqual(['pegawai']);
  });
  it('ke hulu: dari halaman sampai berkas sumber', () => {
    const up = reach(lineage, 'visual:v', 'up');
    expect(up.has('source:gaji.csv')).toBe(true);
    expect(up.has(measureKey('n'))).toBe(true);
    expect(up.has(tableKey('pegawai'))).toBe(true);
    expect(up.has(columnKey('unit', 'wilayah'))).toBe(false);
  });
  it('ke hilir: apa yang berubah bila sebuah kolom diubah', () => {
    expect([...reach(lineage, columnKey('gaji', 'jumlah'), 'down')].sort()).toEqual([measureKey('g'), 'page:p', 'visual:v'].sort());
    expect(reach(lineage, columnKey('pegawai', 'usia'), 'down').size).toBe(0);
  });
});

describe('perubahan nama dan penghapusan', () => {
  const g: Governance = {
    rules: [rule({ id: '1', column: 'usia' }), rule({ id: '2', tableId: 'gaji', column: 'pegawai', kind: 'inTable', other: { tableId: 'pegawai', column: 'id' } })],
    entries: { [columnKey('pegawai', 'usia')]: { description: 'Umur' }, [tableKey('gaji')]: { owner: 'Keuangan' } },
    roles: [{ id: 'r', name: 'R', rules: [{ tableId: 'pegawai', column: 'usia', values: [30] }] }],
  };
  it('kolom yang diganti nama diikuti', () => {
    const next = renameInGovernance(g, 'pegawai', new Map([['usia', 'umur'], ['id', 'nomor']]));
    expect(next.rules.map((r) => [r.column, r.other?.column])).toEqual([['umur', undefined], ['pegawai', 'nomor']]);
    expect(next.entries[columnKey('pegawai', 'umur')]).toEqual({ description: 'Umur' });
    expect(next.roles[0]!.rules[0]!.column).toBe('umur');
  });
  it('tabel yang dihapus membawa serta semua yang merujuknya', () => {
    const next = withoutTable(g, 'pegawai');
    expect(next).toEqual({ rules: [], entries: { [tableKey('gaji')]: { owner: 'Keuangan' } }, roles: [{ id: 'r', name: 'R', rules: [] }] });
  });
});
