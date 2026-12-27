import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import { translate } from '../i18n';
import type { Scalar } from '../model/filters';
import type { ModelSnapshot } from '../model/types';
import type { CrossFilter, FieldRef, Page, VisualConfig, VisualType } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { makeChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder } from '../visuals/query';
import { effectOnPage, explainClick } from './click';

const SQL = `
CREATE TABLE t_orang AS SELECT * FROM (VALUES
  (DATE '2026-08-01', 'Utara', 'staf', 40, 1000.0), (DATE '2026-08-01', 'Selatan', 'staf', 10, 2000.0),
  (DATE '2026-09-01', 'Utara', 'staf', 44, 1100.0), (DATE '2026-09-01', 'Selatan', 'staf', 12, 2200.0),
  (DATE '2026-10-01', 'Utara', 'staf', 66, 1200.0), (DATE '2026-10-01', 'Selatan', 'staf', 10, 2400.0)) v(bulan, unit, peran, orang, gaji);
CREATE TABLE t_pindah AS SELECT * FROM (VALUES ('Utara', 'Selatan', 6), ('Selatan', 'Utara', 2), ('Utara', 'Timur', 4)) v(asal, tujuan, orang);
`;
const text = (name: string) => ({ name, sqlType: 'VARCHAR', dataType: 'text' as const });
const whole = (name: string) => ({ name, sqlType: 'INTEGER', dataType: 'integer' as const });
const model: ModelSnapshot = {
  tables: [
    { id: 'o', name: 'Pegawai', sqlName: 't_orang', rowCount: 6, source: { format: 'csv', fileName: 'o.csv' }, columns: [{ name: 'bulan', sqlType: 'DATE', dataType: 'date' }, text('unit'), text('peran'), whole('orang'), { name: 'gaji', sqlType: 'DOUBLE', dataType: 'decimal' }] },
    { id: 'p', name: 'Pindah', sqlName: 't_pindah', rowCount: 3, source: { format: 'csv', fileName: 'p.csv' }, columns: [text('asal'), text('tujuan'), whole('orang')] },
  ],
  relationships: [],
  measures: [
    { id: 'n', name: 'Orang', tableId: 'o', expression: 'SUM(Pegawai[orang])', format: { kind: 'number', decimals: 0 } },
    { id: 'g', name: 'Gaji', tableId: 'o', expression: 'AVERAGE(Pegawai[gaji])', format: { kind: 'number', decimals: 0 } },
  ],
};
const col = (tableId: string, column: string): FieldRef => ({ kind: 'column', tableId, column });
const measure = (measureId: string): FieldRef => ({ kind: 'measure', measureId });
const visual = (id: string, type: VisualType, fields: VisualConfig['fields'], options: VisualConfig['options'] = {}): VisualConfig => ({ id, type, layout: { x: 0, y: 0, w: 4, h: 4 }, fields, options });
const click = (from: VisualConfig, tableId: string, chosen: Record<string, Scalar>): CrossFilter => ({
  sourceVisualId: from.id,
  filters: Object.entries(chosen).map(([column, v]) => ({ target: { tableId, column }, values: [v] })),
  tuples: [Object.values(chosen)],
});
const env = makeChartEnv((k, p) => translate('en', k, p), 'en-US', 'light', 'standar');
const builder = new VisualQueryBuilder(model);

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const s of SQL.split(';').map((x) => x.trim()).filter(Boolean)) db.run(s);
});
function say(v: VisualConfig, filter: CrossFilter, glossary = {}) {
  const queries = builder.build(v, [], undefined);
  const results: Record<string, QueryResult> = {};
  for (const [k, p] of Object.entries(queries.plans)) results[k] = db.run(p.sql);
  return explainClick({ visual: v, filter, queries, results, env, glossary })!;
}

describe('isi penjelasan klik', () => {
  it('bulan ditulis seperti di grafiknya, juga bulan pembandingnya', () => {
    const line = visual('garis', 'line', { axis: [col('o', 'bulan')], values: [measure('n')] });
    const out = say(line, click(line, 'o', { bulan: '2026-10-01' }));
    expect(out.title).toBe('Oct 2026');
    expect(out.said).toEqual(['Oct 2026: 76 orang. That is 36% more than Sep 2026 (56).']);
  });
  it('jumlah orang disebut sebagai bagian dari semuanya; gaji rata-rata tidak', () => {
    const table = visual('tabel', 'table', { columns: [col('o', 'unit')], values: [measure('n'), measure('g')] });
    const out = say(table, click(table, 'o', { unit: 'Utara' }), { Utara: 'Kantor pusat.' });
    expect(out.title).toBe('Utara');
    expect(out.said[0]).toMatch(/^Utara: 150 orang\. That is 82% of the 182 shown here\./);
    expect(out.said[1]).toBe('Utara, gaji: 1,100. That is 33% below the overall figure, 1,650.');
    expect(out.notes).toEqual(['Kantor pusat.']);
  });
  it('perpindahan menyebut asal dan tujuan, dan dibandingkan dengan semua perpindahan', () => {
    const flow = visual('pita', 'flow', { start: [col('p', 'asal')], end: [col('p', 'tujuan')], values: [{ kind: 'aggregate', tableId: 'p', column: 'orang', agg: 'sum' }] });
    const out = say(flow, click(flow, 'p', { asal: 'Utara', tujuan: 'Selatan' }));
    expect(out.title).toBe('From Utara to Selatan');
    expect(out.said[0]).toMatch(/^From Utara to Selatan: 6 /);
    expect(out.said[0]).toContain('That is 50% of the 12 shown here. It is the highest of 3.');
  });
  it('nama yang berakhir dengan tanda tanya tidak diikuti koma atau titik dua', () => {
    const table = visual('tabel', 'table', { columns: [col('p', 'asal')], values: [{ kind: 'aggregate', tableId: 'p', column: 'orang', agg: 'sum' }] });
    db.run("INSERT INTO t_pindah VALUES ('Cocok?', 'Timur', 1)");
    expect(say(table, click(table, 'p', { asal: 'Cocok?' })).said[0]).toMatch(/^Cocok\? 1 /);
    db.run("DELETE FROM t_pindah WHERE asal = 'Cocok?'");
  });
  it('mengatakan berapa grafik lain yang ikut berubah', () => {
    const line = visual('garis', 'line', { axis: [col('o', 'bulan')], values: [measure('n')] });
    const bar = visual('batang', 'bar', { axis: [col('o', 'unit')], values: [measure('n')] });
    const flow = visual('pita', 'flow', { start: [col('p', 'asal')], end: [col('p', 'tujuan')], values: [{ kind: 'aggregate', tableId: 'p', column: 'orang', agg: 'sum' }] });
    const plain = visual('teks', 'text', {}, { text: { heading: 'Tanpa angka' } });
    const live = visual('kepala', 'text', {}, { text: { heading: '{Orang} orang' } });
    const chosen = click(bar, 'o', { unit: 'Utara' });
    const effect = (...visuals: VisualConfig[]) => effectOnPage(builder, { id: 'h', name: 'H', visuals } as unknown as Page, chosen, model.measures, {});
    const rest = { key: 'explain.rest' };
    expect(effect(bar, line, live)).toEqual([{ key: 'explain.scope', n: 1, m: 1 }]);
    expect(effect(bar, line, flow)).toEqual([{ key: 'explain.one', n: 1, m: 2 }, rest]);
    expect(effect(bar, line, { ...line, id: 'garis2' }, flow)).toEqual([{ key: 'explain.some', n: 2, m: 3 }, rest]);
    expect(effect(bar, flow, plain)).toEqual([{ key: 'explain.alone' }]);
    expect(effect(bar, flow, live)).toEqual([{ key: 'explain.headline' }]);
    expect(effect(bar, plain)).toEqual([]);
    // Grafik yang diatur mengabaikan pilihan di grafik batang tidak ikut berubah.
    expect(effect(bar, { ...line, options: { ignores: ['batang'] } })).toEqual([{ key: 'explain.alone' }]);
    // Grafik yang menandai pilihannya disebut sendiri; garis tidak dapat menandai, jadi tetap disaring.
    const marks = visual('kolom', 'column', { axis: [col('o', 'bulan')], values: [measure('n')] }, { follow: 'mark' });
    expect(effect(bar, marks)).toEqual([{ key: 'explain.markOne', n: 1, m: 1 }]);
    expect(effect(bar, marks, line, flow)).toEqual([{ key: 'explain.one', n: 1, m: 3 }, { key: 'explain.markOne', n: 1, m: 3 }, rest]);
    expect(effect(bar, { ...line, options: { follow: 'mark' } })).toEqual([{ key: 'explain.scope', n: 1, m: 1 }]);
  });
});
