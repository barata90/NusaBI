import { beforeAll, describe, expect, it } from 'vitest';
import type { ModelSnapshot } from '../model/types';
import { canMark, crossReaches, marksSelection } from '../report/filterContext';
import type { CrossFilter, VisualConfig } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { markedPlan, markedValues } from './marked';
import { VisualQueryBuilder } from './query';

const model: ModelSnapshot = {
  tables: [{ id: 't', name: 'Catatan', sqlName: 't_catatan', rowCount: 6, source: { format: 'csv', fileName: 'c.csv' }, columns: [{ name: 'kolom', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'unit', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'salah', sqlType: 'INTEGER', dataType: 'integer' }] }],
  relationships: [],
  measures: [
    { id: 'n', name: 'Salah', tableId: 't', expression: 'SUM(Catatan[salah])', format: { kind: 'number' } },
    { id: 'r', name: 'Rata-rata', tableId: 't', expression: 'AVERAGE(Catatan[salah])', format: { kind: 'number' } },
  ],
};
const chart = (more: Partial<VisualConfig> = {}): VisualConfig => ({
  id: 'v', type: 'bar', layout: { x: 0, y: 0, w: 4, h: 4 },
  fields: { axis: [{ kind: 'column', tableId: 't', column: 'kolom' }], values: [{ kind: 'measure', measureId: 'n' }] },
  options: { follow: 'mark', maxCategories: 2, sort: 'valueDesc' }, ...more,
});
const cross: CrossFilter = { sourceVisualId: 'lain', tuples: [['A']], filters: [{ target: { tableId: 't', column: 'unit' }, values: ['A'] }] };
const builder = new VisualQueryBuilder(model);

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  db.run("CREATE TABLE t_catatan AS SELECT * FROM (VALUES ('usia', 'A', 1), ('usia', 'B', 90), ('gaji', 'A', 2), ('gaji', 'B', 50), ('kode', 'A', 9), ('nama', 'B', 4)) v(kolom, unit, salah)");
});

describe('menandai pilihan di dalam grafik', () => {
  it('batangnya tetap untuk semuanya, dan bagiannya ada walaupun bukan yang terbesar untuk pilihannya', () => {
    const v = chart();
    const main = db.run(builder.build(v, [], undefined).plans.main!.sql);
    expect(main.rows.slice(0, 2)).toEqual([['usia', 91], ['gaji', 52]]);
    // Untuk unit A yang terbesar adalah "kode"; tanpa pengecualian batas dua kategori, "usia" akan hilang.
    const marked = markedValues({ marked: db.run(markedPlan(builder, v, [], cross.filters, undefined).sql) })!;
    expect(marked.get('["usia"]')).toBe(1);
    expect(marked.get('["gaji"]')).toBe(2);
    expect(marked.has('["nama"]')).toBe(false);
    expect(markedValues({ main })).toBeNull();
  });
  it('hanya batang dan kolom dengan satu ukuran dan tanpa legenda', () => {
    expect(marksSelection(chart())).toBe(true);
    expect(marksSelection(chart({ options: {} }))).toBe(false);
    expect(canMark(chart({ type: 'line' }))).toBe(false);
    expect(canMark(chart({ fields: { ...chart().fields, legend: [{ kind: 'column', tableId: 't', column: 'unit' }] } }))).toBe(false);
    expect(canMark(chart({ fields: { ...chart().fields, values: [{ kind: 'measure', measureId: 'n' }, { kind: 'measure', measureId: 'r' }] } }))).toBe(false);
  });
  it('tidak menandai pilihannya sendiri atau pilihan yang diabaikan', () => {
    expect(crossReaches(chart(), cross)).toBe(true);
    expect(crossReaches(chart({ id: 'lain' }), cross)).toBe(false);
    expect(crossReaches(chart({ options: { ignores: ['lain'] } }), cross)).toBe(false);
    expect(crossReaches(chart(), null)).toBe(false);
  });
  it('angka tahu apakah bagiannya dapat dijumlahkan', () => {
    expect(builder.resolve({ kind: 'measure', measureId: 'n' }).adds).toBe(true);
    expect(builder.resolve({ kind: 'measure', measureId: 'r' }).adds).toBe(false);
    expect(builder.resolve({ kind: 'aggregate', tableId: 't', column: 'salah', agg: 'distinctcount' }).adds).toBe(false);
  });
});
