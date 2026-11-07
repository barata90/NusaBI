import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { ConditionalFormat, VisualConfig } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { chartCf, CF_SYMBOL } from './chartCf';
import { gradientColor } from './conditionalFormat';
import { VisualQueryBuilder } from './query';
import { CF_COLORS } from './theme';

/**
 * Format kondisional grafik atas fixture Fase 1: Total Penjualan per kategori Elektronik 50, Pakaian 10,
 * BLANK 7; Jumlah Transaksi Elektronik 4, Pakaian 2, BLANK 1.
 */
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const sales = { kind: 'measure', measureId: 'm_sales' } as const;
const rows = { kind: 'measure', measureId: 'm_rows' } as const;
const kategori = { kind: 'column', tableId: 'produk', column: 'kategori' } as const;

const rules: ConditionalFormat = {
  id: 'cf_r',
  target: sales,
  kind: 'rules',
  thresholds: 'number',
  rules: [
    { op: 'gte', value: 20, color: 'green', icon: 'circle' },
    { op: 'notBlank', color: 'orange', icon: 'triangle' },
  ],
};
const gradient: ConditionalFormat = {
  id: 'cf_g',
  target: sales,
  basis: rows,
  kind: 'gradient',
  gradient: { min: { kind: 'auto' }, max: { kind: 'auto' }, colors: ['neutral', 'blue'], blank: 'none' },
};

function run(visual: VisualConfig) {
  const queries = new VisualQueryBuilder(MODEL).build(visual, [], undefined);
  const results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, p]) => [k, db.run(p.sql)]));
  return { queries, results };
}

const column = (formats: ConditionalFormat[], extra: Partial<VisualConfig['fields']> = {}): VisualConfig => ({
  id: 'v',
  type: 'column',
  layout: { x: 0, y: 0, w: 6, h: 6 },
  fields: { axis: [kategori], values: [sales], ...extra },
  options: { sort: 'axisAsc' },
  conditionalFormats: formats,
});

describe('format kondisional grafik', () => {
  it('aturan: warna isi dan penanda bentuk per batang', () => {
    const { queries, results } = run(column([rules]));
    // Tanpa measure dasar lain, tidak ada query cf tambahan.
    expect(Object.keys(queries.plans).some((k) => k.startsWith('cf:'))).toBe(false);
    const cf = chartCf(column([rules]), queries, results, 'light')!;
    const byKey = Object.fromEntries(results.main!.rows.map((r) => [String(r[0]), cf.style(r, 0)]));
    expect(byKey.Elektronik).toMatchObject({ color: CF_COLORS.light.green.scale, mark: { icon: 'circle' } });
    expect(byKey.Pakaian).toMatchObject({ color: CF_COLORS.light.orange.scale, mark: { icon: 'triangle' } });
    expect(byKey.null).toMatchObject({ color: CF_COLORS.light.orange.scale, mark: { icon: 'triangle' } });
    // Bentuk penanda berbeda di grafik.
    expect(CF_SYMBOL.circle).not.toBe(CF_SYMBOL.triangle);
    expect(cf.formats(0).map((b) => b.format.id)).toEqual(['cf_r']);
  });

  it('gradasi dari measure lain lewat query cf:main, rentang dari semua titik', () => {
    const v = column([gradient]);
    const { queries, results } = run(v);
    expect(Object.keys(queries.plans)).toContain('cf:main');
    const cf = chartCf(v, queries, results, 'dark')!;
    const domain = { min: 1, max: 4 };
    expect(cf.domain(cf.formats(0)[0]!)).toEqual(domain);
    for (const r of results.main!.rows) {
      const n = { Elektronik: 4, Pakaian: 2, null: 1 }[String(r[0])]!;
      const st = cf.style(r, 0)!;
      expect(st.color).toBe(gradientColor(gradient.gradient!, n, domain, 'dark', 'background'));
      expect(st.mark).toBeNull();
      expect(st.basis?.value).toBe(n);
    }
  });

  it('format berikutnya menimpa warna sebelumnya; format nonaktif diabaikan', () => {
    const v = column([rules, gradient]);
    const { queries, results } = run(v);
    const cf = chartCf(v, queries, results, 'light')!;
    const el = results.main!.rows.find((r) => r[0] === 'Elektronik')!;
    expect(cf.style(el, 0)!.mark).toBeNull();
    const off = column([rules, { ...gradient, enabled: false }]);
    const q2 = run(off);
    expect(chartCf(off, q2.queries, q2.results, 'light')!.style(el, 0)!.mark?.icon).toBe('circle');
  });

  it('grafik dengan legenda: gaya per baris (kategori × kota)', () => {
    const v = column([rules], { legend: [{ kind: 'column', tableId: 'toko', column: 'kota' }] });
    const { queries, results } = run(v);
    const cf = chartCf(v, queries, results, 'light')!;
    // Elektronik × Jakarta = 25 (≥ 20), Elektronik × Medan = 10.
    const jkt = results.main!.rows.find((r) => r[0] === 'Elektronik' && r[1] === 'Jakarta')!;
    const mdn = results.main!.rows.find((r) => r[0] === 'Elektronik' && r[1] === 'Medan')!;
    expect(cf.style(jkt, 0)!.mark?.icon).toBe('circle');
    expect(cf.style(mdn, 0)!.mark?.icon).toBe('triangle');
  });

  it('sebar: format pada sumbu Y', () => {
    const v: VisualConfig = {
      id: 's',
      type: 'scatter',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      fields: { details: [kategori], x: [rows], y: [sales] },
      options: {},
      conditionalFormats: [{ ...rules, target: sales }],
    };
    const { queries, results } = run(v);
    const cf = chartCf(v, queries, results, 'light')!;
    const el = results.main!.rows.find((r) => r[0] === 'Elektronik')!;
    expect(cf.style(el, 0)).toBeNull();
    expect(cf.style(el, 1)!.mark?.icon).toBe('circle');
  });

  it('visual tanpa format atau jenis lain tidak membentuk format grafik', () => {
    const { queries, results } = run(column([]));
    expect(chartCf(column([]), queries, results, 'light')).toBeNull();
    const pie = { ...column([rules]), type: 'pie' as const, fields: { category: [kategori], values: [sales] } };
    const p = run(pie);
    expect(chartCf(pie, p.queries, p.results, 'light')).toBeNull();
  });
});
