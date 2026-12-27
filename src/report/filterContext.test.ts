import { describe, expect, it } from 'vitest';
import { effectiveDrill, filtersForVisual } from './filterContext';
import type { Page, VisualConfig } from './types';

const tahun = { kind: 'column', tableId: 'p', column: 'tanggal', datePart: 'year' } as const;
const bulan = { kind: 'column', tableId: 'p', column: 'tanggal', datePart: 'month' } as const;

const chart: VisualConfig = {
  id: 'chart',
  type: 'column',
  layout: { x: 0, y: 0, w: 4, h: 4 },
  fields: { axis: [tahun, bulan], values: [{ kind: 'measure', measureId: 'm' }] },
  options: {},
};
const slicer: VisualConfig = {
  id: 'slicer',
  type: 'slicer',
  layout: { x: 0, y: 0, w: 4, h: 4 },
  fields: { field: [{ kind: 'column', tableId: 'toko', column: 'kota' }] },
  options: {},
  selection: { kind: 'in', values: ['Medan'] },
};
const page: Page = { id: 'pg', name: 'P', visuals: [chart, slicer] };

describe('konteks filter visual', () => {
  it('menerapkan slicer lain, tetapi slicer tidak memfilter dirinya sendiri', () => {
    expect(filtersForVisual(page, chart, null, undefined)).toEqual([
      { target: { tableId: 'toko', column: 'kota' }, predicate: { kind: 'in', values: ['Medan'] } },
    ]);
    expect(filtersForVisual(page, slicer, null, undefined)).toEqual([]);
  });

  it('cross-filter berlaku untuk visual lain, tidak untuk sumbernya', () => {
    const cf = { sourceVisualId: 'chart', tuples: [[2024]], filters: [{ target: { tableId: 'p', column: 'tanggal', datePart: 'year' as const }, values: [2024] }] };
    expect(filtersForVisual(page, chart, cf, undefined)).toHaveLength(1);
    expect(filtersForVisual(page, slicer, cf, undefined)).toEqual([
      { target: { tableId: 'p', column: 'tanggal', datePart: 'year' }, predicate: { kind: 'in', values: [2024] } },
    ]);
  });

  it('visual yang mengabaikan slicer atau grafik lain tidak ikut tersaring', () => {
    const cf = { sourceVisualId: 'chart', tuples: [[2024]], filters: [{ target: { tableId: 'p', column: 'tanggal', datePart: 'year' as const }, values: [2024] }] };
    const other = (ignores?: string[]): VisualConfig => ({ ...chart, id: 'lain', options: { ignores } });
    const count = (v: VisualConfig) => filtersForVisual({ ...page, visuals: [...page.visuals, v] }, v, cf, undefined).length;
    expect(count(other())).toBe(2);
    expect(count(other(['slicer']))).toBe(1);
    expect(count(other(['chart']))).toBe(1);
    expect(count(other(['chart', 'slicer']))).toBe(0);
  });

  it('jalur drill menjadi filter pada level induk', () => {
    const drill = { level: 1, path: [{ value: 2024 }] };
    const filters = filtersForVisual({ ...page, visuals: [chart] }, chart, null, drill);
    expect(filters).toEqual([{ target: { tableId: 'p', column: 'tanggal', datePart: 'year' }, predicate: { kind: 'in', values: [2024] } }]);
  });

  it('"level berikutnya" tanpa nilai induk tidak menambah filter', () => {
    const filters = filtersForVisual({ ...page, visuals: [chart] }, chart, null, { level: 1, path: [null] });
    expect(filters).toEqual([]);
  });

  it('level drill dibatasi jumlah level hierarki', () => {
    expect(effectiveDrill(chart, { level: 5, path: [{ value: 1 }, { value: 2 }, { value: 3 }] })).toEqual({
      level: 1,
      path: [{ value: 1 }],
    });
  });
});
