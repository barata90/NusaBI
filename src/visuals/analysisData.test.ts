import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ModelSnapshot } from '../model/types';
import type { VisualConfig, VisualType } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { breakdownColumns, cohortView, compareView, driversView, groupsView, smallCharts, swings, traits } from './analysisData';
import type { ChartEnv } from './chartEnv';
import { VisualQueryBuilder, VisualQueryError, type RuntimeOptions } from './query';

/**
 * Seribu orang dengan hasil yang ditanam: yang berusia 60+ dan paruh waktu lebih sering berhenti.
 * Kolom lain (warna) tidak ada hubungannya.
 */
const SQL = `
CREATE TABLE t_orang AS
SELECT i AS id, CASE WHEN i % 4 = 0 THEN '60+' ELSE 'di bawah 60' END AS usia, CASE WHEN i % 2 = 0 THEN 'paruh' ELSE 'penuh' END AS kerja,
  CASE i % 3 WHEN 0 THEN 'merah' WHEN 1 THEN 'biru' ELSE 'hijau' END AS warna,
  CASE WHEN i % 4 = 0 THEN (i % 40) < 16 ELSE (i % 50) < 5 END AS berhenti,
  CAST(3000 + (i % 7) * 100 + CASE WHEN i % 4 = 0 THEN 900 ELSE 0 END AS DOUBLE) AS gaji
FROM range(0, 1000) r(i);
CREATE TABLE t_kunjungan AS SELECT * FROM (VALUES
  ('a', DATE '2026-01-05'), ('a', DATE '2026-02-09'), ('a', DATE '2026-03-01'), ('b', DATE '2026-01-20'), ('b', DATE '2026-03-02'), ('c', DATE '2026-01-31'),
  ('d', DATE '2026-02-02'), ('d', DATE '2026-02-20'), ('d', DATE '2026-03-15'), ('e', DATE '2026-03-09'), (NULL, DATE '2026-01-01')) v(siapa, tanggal);
`;
const model: ModelSnapshot = {
  tables: [
    {
      id: 'orang', name: 'Orang', sqlName: 't_orang', rowCount: 1000, source: { format: 'csv', fileName: 'orang.csv' },
      columns: [['id', 'BIGINT', 'integer'], ['usia', 'VARCHAR', 'text'], ['kerja', 'VARCHAR', 'text'], ['warna', 'VARCHAR', 'text'], ['berhenti', 'BOOLEAN', 'boolean'], ['gaji', 'DOUBLE', 'decimal']].map(([name, sqlType, dataType]) => ({ name, sqlType, dataType }) as never),
    },
    { id: 'kunjungan', name: 'Kunjungan', sqlName: 't_kunjungan', rowCount: 11, source: { format: 'csv', fileName: 'k.csv' }, columns: [{ name: 'siapa', sqlType: 'VARCHAR', dataType: 'text' }, { name: 'tanggal', sqlType: 'DATE', dataType: 'date' }] },
  ],
  relationships: [],
  measures: [
    { id: 'n', name: 'Orang', tableId: 'orang', expression: 'COUNTROWS(Orang)', format: { kind: 'number' } },
    { id: 'x', name: 'Berhenti', tableId: 'orang', expression: 'CALCULATE(COUNTROWS(Orang), Orang[berhenti] = TRUE())', format: { kind: 'number' } },
    { id: 'naik', name: 'Kenaikan gaji', tableId: 'orang', expression: '0.05', format: { kind: 'percent' }, parameter: { min: 0, max: 0.2, step: 0.01 } },
    { id: 'masuk', name: 'Orang baru', tableId: 'orang', expression: '100', format: { kind: 'number' }, parameter: { min: 0, max: 400, step: 10 } },
    { id: 'biaya', name: 'Biaya', tableId: 'orang', expression: '([Orang] + [Orang baru]) * 100 * (1 + [Kenaikan gaji])', format: { kind: 'number' } },
  ],
};
const env = { keyText: (_: unknown, v: Scalar) => String(v) } as unknown as ChartEnv;
const col = (column: string, tableId = 'orang') => ({ kind: 'column' as const, tableId, column });
const measure = (measureId: string) => ({ kind: 'measure' as const, measureId });
const visual = (type: VisualType, fields: VisualConfig['fields'], options: VisualConfig['options'] = {}): VisualConfig => ({ id: 'v', type, layout: { x: 0, y: 0, w: 4, h: 4 }, fields, options });

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const s of SQL.split(';').map((x) => x.trim()).filter(Boolean)) db.run(s);
});
function run(v: VisualConfig, runtime: RuntimeOptions = {}) {
  const queries = new VisualQueryBuilder(model).build(v, [], undefined, runtime);
  const results: Record<string, QueryResult> = {};
  for (const [k, p] of Object.entries(queries.plans)) results[k] = db.run(p.sql);
  return { queries, results };
}

describe('uji beda', () => {
  // 60+: 4 dari setiap 10 orang = 100 dari 250. Yang lain: 100 orang pertama dari setiap 50, dikurangi 30 yang berusia 60+ = 70 dari 750.
  it('bagian: 60+ berhenti 40%, yang lain 9,3%, dan bedanya jelas', () => {
    const { queries, results } = run(visual('compare', { group: [col('usia')], values: [measure('x')], size: [measure('n')] }));
    const v = compareView(queries, results, env, { compareWith: 'di bawah 60' });
    expect(v.groups.map((g) => [g.label, g.n, Math.round(g.rate * 1000) / 1000])).toEqual([['60+', 250, 0.4], ['di bawah 60', 750, 0.093]]);
    const d = v.groups[0]!.versus!;
    expect(v.groups[1]!.versus).toBeUndefined();
    expect(d.diff).toBeCloseTo(0.4 - 70 / 750, 10);
    expect(d.sure).toBe(true);
    expect(d.low).toBeGreaterThan(0.2);
    expect(d.high).toBeLessThan(0.4);
  });
  it('rata-rata: gaji menurut warna tidak jelas berbeda, dengan ukuran sampel yang diperlukan', () => {
    const { queries, results } = run(visual('compare', { group: [col('warna')], values: [{ kind: 'aggregate', tableId: 'orang', column: 'gaji', agg: 'avg' }] }));
    const v = compareView(queries, results, env, {});
    expect(v.kind).toBe('average');
    expect(v.groups).toHaveLength(3);
    expect(v.groups.slice(1).every((g) => g.versus && !g.versus.sure && g.versus.need > 1000)).toBe(true);
    const [mean, sd, n] = db.run("SELECT AVG(gaji), STDDEV_SAMP(gaji), COUNT(*) FROM t_orang WHERE warna = 'biru'").rows[0]! as number[];
    expect(v.groups[0]!.rate).toBeCloseTo(mean!, 9);
    expect(v.groups[0]!.high - v.groups[0]!.rate).toBeCloseTo((1.9671 * sd!) / Math.sqrt(n!), 1);
  });
  it('measure tanpa "dari berapa" ditolak dengan alasan', () => {
    expect(() => run(visual('compare', { group: [col('usia')], values: [measure('x')] }))).toThrow(VisualQueryError);
  });
});

describe('faktor yang membedakan', () => {
  const fields = { values: [measure('x')], size: [measure('n')], category: [col('usia'), col('kerja'), col('warna')] };
  it('menemukan faktor yang ditanam dan tidak menyebut yang kebetulan', () => {
    const { queries, results } = run(visual('drivers', fields));
    const v = driversView(queries, results, env)!;
    expect(v.all.n).toBe(1000);
    expect([v.up[0]!.label, v.up[0]!.rate]).toEqual(['60+', 0.4]);
    expect(v.up[0]!.rest).toBeCloseTo(70 / 750, 12);
    expect(v.up[0]!.ratio).toBeCloseTo(0.4 / (70 / 750), 12);
    expect(v.down[0]!.label).toBe('di bawah 60');
    expect([...v.up, ...v.down].some((d) => d.factor === 2)).toBe(false);
    expect(v.tested).toBe(7);
  });
  it('rata-rata: yang lain dihitung dari jumlah kuadrat, sama dengan SQL langsung', () => {
    const { queries, results } = run(visual('drivers', { values: [{ kind: 'aggregate', tableId: 'orang', column: 'gaji', agg: 'avg' }], category: [col('usia'), col('warna')] }));
    const v = driversView(queries, results, env)!;
    const rest = db.run("SELECT AVG(gaji) FROM t_orang WHERE usia <> '60+'").rows[0]![0] as number;
    expect(v.up[0]!.label).toBe('60+');
    expect(v.up[0]!.rest).toBeCloseTo(rest, 8);
    expect(v.combos).toEqual([]);
  });
});

describe('uraian bertahap', () => {
  const fields = { values: [measure('x')], category: [col('usia'), col('kerja'), col('warna')] };
  it('langkah otomatis memilih faktor dengan nilai terbesar', () => {
    const { queries, results } = run(visual('breakdown', fields, { breakdown: [{ by: 'max' }] }));
    const v = breakdownColumns(queries, results, env);
    expect(v.all).toBe(170);
    expect(v.columns).toHaveLength(1);
    expect([v.columns[0]!.factor, v.columns[0]!.items[0]!.label, v.columns[0]!.auto]).toEqual([1, 'paruh', true]);
  });
  it('pilihan pembaca menyaring langkah berikutnya', () => {
    const { queries, results } = run(visual('breakdown', fields), { breakdown: [{ by: 0, value: '60+' }, { by: 2 }] });
    const v = breakdownColumns(queries, results, env);
    expect(v.columns.map((c) => c.factor)).toEqual([0, 2]);
    expect(v.columns[1]!.items.reduce((s, i) => s + (i.amount ?? 0), 0)).toBe(100);
  });
});

describe('kelompok yang mirip', () => {
  it('memisahkan yang bergaji tinggi, dan menyebut cirinya', () => {
    const { queries, results } = run(visual('groups', { details: [col('id')], values: [{ kind: 'aggregate', tableId: 'orang', column: 'gaji', agg: 'avg' }, measure('n')] }));
    const v = groupsView(queries, results, env, { clusters: 2 })!;
    expect(v.k).toBe(2);
    expect(v.sizes.reduce((a, b) => a + b, 0)).toBe(1000);
    // Ukuran kedua sama untuk semua orang, jadi tidak pernah disebut sebagai ciri.
    expect(v.centers.flatMap((c) => traits(c)).every((x) => x.measure === 0)).toBe(true);
    const high = v.means.findIndex((m) => m[0]! === Math.max(...v.means.map((x) => x[0]!)));
    expect(traits(v.centers[high]!)[0]).toEqual({ measure: 0, high: true });
  });
});

describe('kohor', () => {
  it('bulan pertama menentukan baris, dan bulan yang belum terjadi tetap kosong', () => {
    const { results } = run(visual('cohort', { details: [col('siapa', 'kunjungan')], when: [col('tanggal', 'kunjungan')] }));
    const v = cohortView(results)!;
    const jan = 2026 * 12;
    expect(v.rows.map((r) => [r.start - jan, r.size, r.kept.map((k) => Math.round(k * 100))])).toEqual([[0, 3, [100, 33, 67]], [1, 1, [100, 100]], [2, 1, [100]]]);
    // Sebulan kemudian: 1 dari 3 dan 1 dari 1 = 2 dari 4.
    expect(v.average.map((a) => Math.round(a * 100))).toEqual([100, 50, 67]);
    expect(v.entities).toBe(5);
  });
  it('data yang sudah dijumlah memberi hasil yang sama', () => {
    db.run(`CREATE TABLE t_ringkas AS WITH m AS (SELECT DISTINCT siapa, date_trunc('month', tanggal)::DATE b FROM t_kunjungan WHERE siapa IS NOT NULL), s AS (SELECT siapa, min(b) mulai FROM m GROUP BY 1)
      SELECT mulai, b AS bulan, count(*) AS orang FROM m JOIN s USING (siapa) GROUP BY 1, 2`);
    const ringkas: ModelSnapshot = {
      ...model,
      tables: [{ id: 'r', name: 'Ringkas', sqlName: 't_ringkas', rowCount: 5, source: { format: 'csv', fileName: 'r.csv' }, columns: [{ name: 'mulai', sqlType: 'DATE', dataType: 'date' }, { name: 'bulan', sqlType: 'DATE', dataType: 'date' }, { name: 'orang', sqlType: 'BIGINT', dataType: 'integer' }] }],
      measures: [],
    };
    const q = new VisualQueryBuilder(ringkas).build(visual('cohort', { start: [col('mulai', 'r')], when: [col('bulan', 'r')], values: [{ kind: 'aggregate', tableId: 'r', column: 'orang', agg: 'sum' }] }), [], undefined);
    const people = cohortView({ main: db.run(q.plans.main!.sql) }, { summed: true })!;
    const single = cohortView(run(visual('cohort', { details: [col('siapa', 'kunjungan')], when: [col('tanggal', 'kunjungan')] })).results)!;
    expect(people).toEqual(single);
  });
  it('kolom bukan tanggal ditolak', () => {
    expect(() => run(visual('cohort', { details: [col('siapa', 'kunjungan')], when: [col('siapa', 'kunjungan')] }))).toThrow('needsDate');
  });
});

describe('grafik kecil', () => {
  it('satu grafik per kelompok, urut dari nilai terakhir terbesar, sumbu bersama', () => {
    const { queries, results } = run(visual('multiples', { group: [col('warna')], axis: [col('usia')], values: [measure('n')] }));
    const v = smallCharts(queries, results, env, { maxCategories: 2 });
    expect(v.axis).toEqual(['60+', 'di bawah 60']);
    expect(v.charts).toHaveLength(2);
    expect(v.rest).toBe(1);
    expect(v.charts[0]!.series[0]!.reduce((a, b) => a! + b!, 0)! > 300).toBe(true);
    expect(v.low).toBe(0);
  });
});

describe('kepekaan dan target', () => {
  it('menghitung ulang hasil untuk setiap penggeser dan mencari nilai yang mencapai target', () => {
    const { queries, results } = run(visual('sensitivity', { values: [measure('biaya')] }));
    const v = swings(queries, results, 121_000);
    // Sekarang (1000 + 100) × 100 × 1,05 = 115.500.
    expect(v.now).toBeCloseTo(115_500, 6);
    expect(v.items.map((i) => i.name)).toEqual(['Orang baru', 'Kenaikan gaji']);
    expect([v.items[0]!.first.value, v.items[0]!.last.value]).toEqual([105_000, 147_000]);
    // 121.000 = 110.000 × (1 + 0,1), atau (1000 + 152,38) × 105.
    expect(v.items[1]!.reach).toBeCloseTo(0.1, 10);
    expect(v.items[0]!.reach).toBeCloseTo(152.38, 1);
    expect(swings(queries, results, 500_000).items.every((i) => i.reach === null)).toBe(true);
  });
  it('measure biasa bukan penggeser', () => {
    expect(() => run(visual('parameter', { values: [measure('n')] }))).toThrow('needsParameter');
  });
});
