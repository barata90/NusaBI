import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { ConditionalFormat, FieldRef, VisualConfig } from '../report/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { matrixCf, singleValueCf, tableCf } from './cfData';
import { gradientColor } from './conditionalFormat';
import { buildMatrixData } from './matrixData';
import { VisualQueryBuilder } from './query';

/**
 * Format kondisional atas hasil query sungguhan (DuckDB) dari fixture yang angkanya dihitung manual:
 * Total Penjualan per kategori/produk: Elektronik 50 (Laptop 30, Ponsel 20), Pakaian 10 (Kemeja 10,
 * satu baris BLANK), kategori BLANK 7 (produk yatim), total 67. Per kota: Jakarta 32, Surabaya 25,
 * Medan 10.
 */
let db: TestDb;
const builder = new VisualQueryBuilder(MODEL);
const mSales: FieldRef = { kind: 'measure', measureId: 'm_sales' };
const mRows: FieldRef = { kind: 'measure', measureId: 'm_rows' };
const col = (tableId: string, column: string): FieldRef => ({ kind: 'column', tableId, column });

beforeAll(async () => {
  db = await createTestDb();
  db.run(FIXTURE_SQL);
});

function run(visual: VisualConfig) {
  const queries = builder.build(visual, [], undefined);
  const results: Record<string, QueryResult> = {};
  for (const [name, plan] of Object.entries(queries.plans)) results[name] = db.run(plan.sql);
  return { queries, results };
}

const visual = (type: VisualConfig['type'], fields: VisualConfig['fields'], conditionalFormats: ConditionalFormat[]): VisualConfig => ({
  id: 'v',
  type,
  layout: { x: 0, y: 0, w: 1, h: 1 },
  fields,
  options: { totals: true },
  conditionalFormats,
});

const gradient = (scope: ConditionalFormat['scope']): ConditionalFormat => ({
  id: 'g',
  target: mSales,
  kind: 'gradient',
  apply: 'background',
  scope,
  gradient: { min: { kind: 'auto' }, max: { kind: 'auto' }, colors: ['neutral', 'blue'], blank: 'none' },
});

describe('format kondisional matriks: nilai, subtotal, dan total', () => {
  const rows = { rows: [col('produk', 'kategori'), col('produk', 'nama')], values: [mSales] };

  it('bawaan hanya sel nilai; rentang dari sel nilai (7..30), subtotal dan total tidak diformat', () => {
    const v = visual('matrix', rows, [gradient(undefined)]);
    const { queries, results } = run(v);
    const data = buildMatrixData(results, 2, 0, 20000);
    const cf = matrixCf(v, queries, results, data, 'light')!;
    const g = v.conditionalFormats![0]!.gradient!;
    const leaf = (kat: string | null, nama: string | null) => cf.cell({ level: 2, prefix: [kat, nama], combo: [], grand: false }, 0)!.style;
    expect(leaf('Elektronik', 'Laptop')?.background).toBe(gradientColor(g, 30, { min: 7, max: 30 }, 'light'));
    expect(leaf('Pakaian', 'Kemeja')?.background).toBe(gradientColor(g, 10, { min: 7, max: 30 }, 'light'));
    expect(leaf(null, null)?.background).toBe(gradientColor(g, 7, { min: 7, max: 30 }, 'light'));
    expect(cf.cell({ level: 1, prefix: ['Elektronik'], combo: [], grand: false }, 0)!.style).toBeNull();
    expect(cf.cell({ level: 0, prefix: [], combo: [], grand: true }, 0)!.style).toBeNull();
  });

  it('subtotal dan total bila diaktifkan, dengan rentang terpisah per kelompok', () => {
    const v = visual('matrix', rows, [gradient({ values: true, subtotals: true, totals: true })]);
    const { queries, results } = run(v);
    const cf = matrixCf(v, queries, results, buildMatrixData(results, 2, 0, 20000), 'light')!;
    const g = v.conditionalFormats![0]!.gradient!;
    // Subtotal level 1: Elektronik 50, Pakaian 10, BLANK 7 → rentang 7..50.
    const sub = (kat: string | null) => cf.cell({ level: 1, prefix: [kat], combo: [], grand: false }, 0)!;
    expect(sub('Elektronik').vec[0]).toBe(50);
    expect(sub('Elektronik').style?.background).toBe(gradientColor(g, 50, { min: 7, max: 50 }, 'light'));
    expect(sub('Pakaian').style?.background).toBe(gradientColor(g, 10, { min: 7, max: 50 }, 'light'));
    // Total keseluruhan berdiri sendiri (satu nilai) → posisi tengah skala.
    const grand = cf.cell({ level: 0, prefix: [], combo: [], grand: true }, 0)!;
    expect(grand.vec[0]).toBe(67);
    expect(grand.style?.background).toBe(gradientColor(g, 67, { min: 67, max: 67 }, 'light'));
  });

  it('dasar nilai measure lain (Jumlah Transaksi) dihitung lewat query terpisah', () => {
    const rule: ConditionalFormat = {
      id: 'r',
      target: mSales,
      basis: mRows,
      kind: 'rules',
      apply: 'font',
      rules: [{ op: 'gte', value: 2, color: 'teal', icon: 'check' }],
    };
    const v = visual('matrix', rows, [rule]);
    const { queries, results } = run(v);
    expect(queries.cfBasis.map((f) => f.name)).toEqual(['Jumlah Transaksi']);
    expect(Object.keys(queries.plans).filter((k) => k.startsWith('cf:')).sort()).toEqual(['cf:g', 'cf:r1', 'cf:r2']);
    // Baris matriks tidak berubah karena format kondisional.
    expect(results.r2!.rows.map((r) => r.slice(0, 3))).toEqual(run(visual('matrix', rows, [])).results.r2!.rows.map((r) => r.slice(0, 3)));
    const cf = matrixCf(v, queries, results, buildMatrixData(results, 2, 0, 20000), 'light')!;
    const leaf = (kat: string | null, nama: string | null) => cf.cell({ level: 2, prefix: [kat, nama], combo: [], grand: false }, 0)!;
    // Laptop 2 transaksi, Ponsel 2, Kemeja 2 (termasuk baris bernilai BLANK), produk yatim 1.
    expect(leaf('Elektronik', 'Laptop').vec).toEqual([30, 2]);
    expect(leaf('Pakaian', 'Kemeja').vec).toEqual([10, 2]);
    expect(leaf(null, null).vec).toEqual([7, 1]);
    expect(leaf('Elektronik', 'Laptop').style?.marks.map((m) => m.icon)).toEqual(['check']);
    expect(leaf(null, null).style).toBeNull();
  });

  it('kolom matriks: kolom Total per baris dan baris Total per kolom memakai kelompok sendiri', () => {
    const f: ConditionalFormat = {
      id: 'b',
      target: mSales,
      kind: 'dataBar',
      scope: { values: true, subtotals: true, totals: true },
      bar: { min: { kind: 'auto' }, max: { kind: 'auto' }, positive: 'blue', negative: 'orange' },
    };
    const v = visual('matrix', { rows: [col('produk', 'kategori')], columns: [col('toko', 'pulau')], values: [mSales] }, [f]);
    const { queries, results } = run(v);
    const cf = matrixCf(v, queries, results, buildMatrixData(results, 1, 1, 20000), 'light')!;
    // Sel nilai: Elektronik×Jawa 40 adalah maksimum → batang penuh; Elektronik×Sumatra 10 → 25%.
    expect(cf.cell({ level: 1, prefix: ['Elektronik'], combo: ['Jawa'], grand: false }, 0)!.style?.bar?.end).toBe(100);
    expect(cf.cell({ level: 1, prefix: ['Elektronik'], combo: ['Sumatra'], grand: false }, 0)!.style?.bar?.end).toBe(25);
    // Kolom Total: Elektronik 50 (maks) dan Pakaian 10 → 20%.
    expect(cf.cell({ level: 1, prefix: ['Elektronik'], combo: null, grand: false }, 0)!.style?.bar?.end).toBe(100);
    expect(cf.cell({ level: 1, prefix: ['Pakaian'], combo: null, grand: false }, 0)!.style?.bar?.end).toBe(20);
    // Baris Total per kolom: Jawa 57 (maks), Sumatra 10.
    const jawa = cf.cell({ level: 0, prefix: [], combo: ['Jawa'], grand: true }, 0)!;
    expect(jawa.vec[0]).toBe(57);
    expect(jawa.style?.bar?.end).toBe(100);
    expect(cf.cell({ level: 0, prefix: [], combo: ['Sumatra'], grand: true }, 0)!.style?.bar?.end).toBeCloseTo((10 / 57) * 100, 10);
  });
});

describe('format kondisional tabel dan kartu', () => {
  it('ikon ambang persen per baris; baris total tidak diformat secara bawaan', () => {
    const f: ConditionalFormat = {
      id: 'i',
      target: mSales,
      kind: 'icons',
      thresholds: 'percent',
      rules: [
        { op: 'gte', value: 67, color: 'blue', icon: 'up' },
        { op: 'gte', value: 33, color: 'gray', icon: 'right' },
        { op: 'notBlank', color: 'orange', icon: 'down' },
      ],
    };
    const v = visual('table', { columns: [col('toko', 'kota')], values: [mSales] }, [f]);
    const { queries, results } = run(v);
    const cf = tableCf(v, queries, results, 'light', 5000)!;
    const byKota = new Map(results.main!.rows.map((r, i) => [r[0], cf.cell(i, 1)!.style?.marks.map((m) => m.icon) ?? []]));
    // Rentang 10..32: ambang 67% = 24,74, 33% = 17,26.
    expect(byKota.get('Jakarta')).toEqual(['up']);
    expect(byKota.get('Surabaya')).toEqual(['up']);
    expect(byKota.get('Medan')).toEqual(['down']);
    // Baris yang semua measure-nya BLANK (toko NULL) tidak tampil, sama dengan Power BI.
    expect(byKota.has(null)).toBe(false);
    expect(cf.total(1)!.vec[1]).toBe(67);
    expect(cf.total(1)!.style).toBeNull();
    // Kolom kunci tanpa format.
    expect(cf.cell(0, 0)).toBeNull();
  });

  it('aturan teks pada kolom kunci tabel', () => {
    const f: ConditionalFormat = { id: 't', target: col('toko', 'kota'), kind: 'rules', apply: 'background', rules: [{ op: 'contains', value: 'BAYA', color: 'purple', icon: 'star' }] };
    const v = visual('table', { columns: [col('toko', 'kota')], values: [mSales] }, [f]);
    const { queries, results } = run(v);
    const cf = tableCf(v, queries, results, 'light', 5000)!;
    const marked = results.main!.rows.filter((_, i) => cf.cell(i, 0)?.style).map((r) => r[0]);
    expect(marked).toEqual(['Surabaya']);
  });

  it('kartu: aturan dengan dasar measure lain dan batas manual', () => {
    const f: ConditionalFormat = { id: 'c', target: mSales, basis: mRows, kind: 'rules', apply: 'background', rules: [{ op: 'between', value: 5, value2: 7, color: 'green', icon: 'check' }] };
    const v = visual('card', { values: [mSales] }, [f]);
    const { queries, results } = run(v);
    const cf = singleValueCf(v, queries, results, 'light')!;
    expect(cf.cell!.vec).toEqual([67, 7]);
    expect(cf.cell!.style?.marks.map((m) => m.icon)).toEqual(['check']);
    const exclusive = { ...f, rules: [{ ...f.rules![0]!, upperInclusive: false }] };
    const v2 = { ...v, conditionalFormats: [exclusive] };
    const r2 = run(v2);
    expect(singleValueCf(v2, r2.queries, r2.results, 'light')!.cell!.style).toBeNull();
  });
});
