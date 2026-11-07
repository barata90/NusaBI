import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { VisualConfig } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { pieView, treemapView } from './models2c2';
import { othersConfig, rankRows, selectOthers } from './othersData';
import { VisualQueryBuilder } from './query';

/**
 * Kategori "Lainnya" (pai/donat dan treemap) diuji atas fixture Fase 1. Total Penjualan per produk:
 * Laptop 30, Ponsel 20, Kemeja 10, produk yatim (nama BLANK) 7, Celana tanpa penjualan; total 67.
 */
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const builder = new VisualQueryBuilder(MODEL);
const sales = { kind: 'measure', measureId: 'm_sales' } as const;
const nama = { kind: 'column', tableId: 'produk', column: 'nama' } as const;
const kategori = { kind: 'column', tableId: 'produk', column: 'kategori' } as const;

/** Menjalankan query visual seperti aplikasi: query utama lalu query lanjutan. */
function run(visual: VisualConfig) {
  const queries = builder.build(visual, [], undefined);
  let results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, p]) => [k, db.run(p.sql)]));
  const more = queries.followUp?.(results) ?? {};
  results = { ...results, ...Object.fromEntries(Object.entries(more).map(([k, p]) => [k, db.run(p.sql)])) };
  return { queries, results, followUps: Object.keys(more) };
}

const pie = (others: VisualConfig['options']['others'], values: VisualConfig['fields']['values'] = [sales], sort: VisualConfig['options']['sort'] = 'valueDesc'): VisualConfig => ({
  id: 'pie',
  type: 'pie',
  layout: { x: 0, y: 0, w: 8, h: 8 },
  fields: { category: [nama], values },
  options: { others, sort },
});

describe('pemilihan kategori (murni)', () => {
  const rows = rankRows([
    { key: 'B', value: 20 },
    { key: 'A', value: 20 },
    { key: 'C', value: 5 },
    { key: null, value: 3 },
    { key: 'D', value: -2 },
  ]);

  it('peringkat menurun, seri menurut kunci, BLANK pada kunci tetap kategori biasa', () => {
    expect(rows.map((r) => r.key)).toEqual(['A', 'B', 'C', null, 'D']);
  });

  it('N teratas hanya memilih nilai positif; sisanya digabung', () => {
    const s = selectOthers(rows, othersConfig({ mode: 'topN', n: 3 })!, 46, false);
    expect(s.shown).toEqual(['A', 'B', 'C']);
    expect(s).toMatchObject({ grouped: true, groupedFetched: 2, more: false });
    expect(selectOthers(rows, othersConfig({ mode: 'topN', n: 10 })!, 46, false)).toMatchObject({ shown: ['A', 'B', 'C', null], grouped: true, groupedFetched: 1 });
  });

  it('ambang persen dari total engine; batas inklusif', () => {
    // 5 / 46 = 10,87% → tampil pada ambang 10%, digabung pada ambang 11%.
    expect(selectOthers(rows, othersConfig({ mode: 'percent', percent: 10 })!, 46, false).shown).toEqual(['A', 'B', 'C']);
    expect(selectOthers(rows, othersConfig({ mode: 'percent', percent: 11 })!, 46, false).shown).toEqual(['A', 'B']);
    // Tepat di ambang (20 / 40 = 50%) tetap tampil.
    expect(selectOthers(rows, othersConfig({ mode: 'percent', percent: 50 })!, 40, false).shown).toEqual(['A', 'B']);
    expect(othersConfig({ mode: 'off' })).toBeNull();
  });

  it('tanpa sisa: tidak ada "Lainnya"; baris terpotong: ada sisa di luar baris yang diambil', () => {
    const two = rankRows([
      { key: 'A', value: 2 },
      { key: 'B', value: 1 },
    ]);
    expect(selectOthers(two, othersConfig({ mode: 'topN', n: 2 })!, 3, false).grouped).toBe(false);
    expect(selectOthers(two, othersConfig({ mode: 'topN', n: 2 })!, 3, true)).toMatchObject({ grouped: true, more: true, groupedFetched: 0 });
  });
});

describe('pai/donat dengan "Lainnya" (angka dari engine)', () => {
  it('N teratas: Lainnya = Kemeja + produk BLANK; jumlah irisan = total', () => {
    const { queries, results } = run(pie({ mode: 'topN', n: 2 }));
    const v = pieView(pie({ mode: 'topN', n: 2 }), queries, results);
    expect(v.rows.map((r) => [r[0], r[1]])).toEqual([
      ['Laptop', 30],
      ['Ponsel', 20],
    ]);
    expect(v.others).toEqual({ value: 17, count: 2, atLeast: false });
    expect(30 + 20 + v.others!.value!).toBe(results.total!.rows[0]![0]);
  });

  it('ambang persen: kategori di bawah 15% digabung', () => {
    // Porsi: Laptop 44,8%, Ponsel 29,9%, Kemeja 14,9%, BLANK 10,4%.
    const { queries, results } = run(pie({ mode: 'percent', percent: 15 }));
    const v = pieView(pie({ mode: 'percent', percent: 15 }), queries, results);
    expect(v.rows.map((r) => r[0])).toEqual(['Laptop', 'Ponsel']);
    expect(v.others!.value).toBe(17);
    const ten = run(pie({ mode: 'percent', percent: 10 }));
    const all = pieView(pie({ mode: 'percent', percent: 10 }), ten.queries, ten.results);
    expect(all.rows.map((r) => r[0])).toEqual(['Laptop', 'Ponsel', 'Kemeja', null]);
    expect(all.others).toBeNull();
  });

  it('measure tidak aditif: Lainnya dihitung ulang engine, bukan dijumlah', () => {
    // Hitung unik toko per produk: Kemeja 2 (toko 2 dan BLANK), Laptop 2, Ponsel 2, BLANK 1.
    const distinct = [{ kind: 'aggregate', tableId: 'penjualan', column: 'id_toko', agg: 'distinctcount' }] as VisualConfig['fields']['values'];
    const visual = pie({ mode: 'topN', n: 1 }, distinct);
    const { queries, results } = run(visual);
    const v = pieView(visual, queries, results);
    // Seri tiga produk bernilai 2: kunci terkecil (Kemeja) yang tampil.
    expect(v.rows.map((r) => [r[0], r[1]])).toEqual([['Kemeja', 2]]);
    // Toko pada transaksi Laptop, Ponsel, dan produk yatim: {1, 2, 3} = 3 (bukan 2 + 2 + 1).
    expect(v.others).toEqual({ value: 3, count: 3, atLeast: false });
  });

  it('urutan tampilan mengikuti pengaturan; tanpa "Lainnya" perilaku lama tetap', () => {
    const visual = pie({ mode: 'topN', n: 2 }, [sales], 'axisAsc');
    const { queries, results } = run(visual);
    expect(pieView(visual, queries, results).rows.map((r) => r[0])).toEqual(['Laptop', 'Ponsel']);
    const off = pie(undefined);
    const r = run(off);
    expect(r.queries.others).toBeUndefined();
    expect(r.followUps).toEqual([]);
    expect(Object.keys(r.queries.plans)).toEqual(['main']);
  });
});

describe('treemap dengan "Lainnya" pada level teratas', () => {
  const tm = (category: VisualConfig['fields']['category'], others: VisualConfig['options']['others']): VisualConfig => ({
    id: 'tm',
    type: 'treemap',
    layout: { x: 0, y: 0, w: 8, h: 8 },
    fields: { category, values: [sales] },
    options: { others, maxCategories: 100 },
  });

  it('satu level: N teratas kategori', () => {
    const visual = tm([kategori], { mode: 'topN', n: 1 });
    const { queries, results } = run(visual);
    const v = treemapView(queries, results);
    expect(v.model.nodes.map((n) => [n.key, n.value])).toEqual([['Elektronik', 50]]);
    // Pakaian 10 + kategori BLANK 7.
    expect(v.others).toEqual({ value: 17, count: 2, atLeast: false });
    expect(v.groupedRows).toBe(2);
  });

  it('bertingkat (kategori → produk): peringkat dari nilai engine level induk', () => {
    const visual: VisualConfig = { ...tm([kategori, nama], { mode: 'topN', n: 1 }) };
    const queries = builder.build(visual, [], { level: 1, path: [null] });
    let results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, p]) => [k, db.run(p.sql)]));
    results = { ...results, ...Object.fromEntries(Object.entries(queries.followUp!(results)).map(([k, p]) => [k, db.run(p.sql)])) };
    const v = treemapView(queries, results);
    expect(v.model.nodes.map((n) => [n.key, n.value, n.children!.map((c) => c.key).sort()])).toEqual([['Elektronik', 50, ['Laptop', 'Ponsel']]]);
    expect(v.others!.value).toBe(17);
  });
});
