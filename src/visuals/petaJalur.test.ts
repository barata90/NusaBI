import { describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { FieldRef, VisualConfig } from '../report/types';
import { calendarYears, robustDomain } from './calendarData';
import { isMarked, lineRows, namedStops } from './linesData';
import { VisualQueryBuilder } from './query';

const col = (column: string): FieldRef => ({ kind: 'column', tableId: 's', column });
const sum = (column: string): FieldRef => ({ kind: 'aggregate', tableId: 's', column, agg: 'sum' });
const TABLE = {
  id: 's',
  name: 'Stasiun',
  sqlName: 'tbl_s',
  rowCount: 0,
  source: { format: 'csv', fileName: 's.csv' },
  columns: [
    ...['Titik', 'Jalur', 'Status'].map((name) => ({ name, sqlType: 'VARCHAR', dataType: 'text' })),
    ...['Masuk', 'Keluar', 'Wajar'].map((name) => ({ name, sqlType: 'BIGINT', dataType: 'integer' })),
    { name: 'Hari', sqlType: 'DATE', dataType: 'date' },
  ],
};
const make = (type: VisualConfig['type'], fields: VisualConfig['fields']): VisualConfig => ({ id: 'v', type, layout: { x: 0, y: 0, w: 24, h: 10 }, fields, options: {} });
const builder = new VisualQueryBuilder({ tables: [TABLE], relationships: [], measures: [] } as never);
const env = { keyText: (_f: unknown, v: unknown) => String(v ?? '') } as never;
const result = (rows: unknown[][]) => ({ main: { rows } as unknown as QueryResult });

describe('Peta jalur', () => {
  const q = builder.build(make('lines', { details: [col('Titik')], group: [col('Jalur')], legend: [col('Status')], values: [sum('Masuk')], y: [sum('Keluar')], target: [sum('Wajar')] }), [], undefined);
  const { lines, max, calm } = lineRows(
    q,
    result([
      ['B02 Dua', 'Biru', 'Lihat', 50, 0, 40],
      ['B01 Satu', 'Biru', 'Aman', 30, 31, 30],
      ['A01 Awal', 'Abu', 'Aman', 90, 80, 85],
    ]),
    env,
  );

  it('menyusun jalur dan titik menurut urutan kode, dengan skala yang sama', () => {
    expect(lines.map((l) => l.name)).toEqual(['Abu', 'Biru']);
    expect(lines[1]!.stops.map((s) => s.short)).toEqual(['Satu', 'Dua']);
    expect(max).toBe(90);
    expect(calm).toBe('Aman');
    expect(lines[1]!.stops[1]).toMatchObject({ above: 50, below: 0, normal: 40, status: 'Lihat' });
  });

  it('selalu menulis nama titik yang ditandai dan tidak menumpuk nama', () => {
    const stops = lines[1]!.stops;
    expect([...namedStops(stops, calm, 20)]).toEqual([1]);
    expect(namedStops(stops, calm, 60).size).toBe(2);
  });

  it('masalah yang sudah diketahui tidak ditandai', () => {
    expect(isMarked('Aman, keluar tidak dihitung', 'Aman')).toBe(false);
    expect(isMarked('Lihat', 'Aman')).toBe(true);
    expect(isMarked('Lihat', null)).toBe(false);
  });

  it('tetap berjalan tanpa jalur, status, dan ukuran bawah', () => {
    const bare = builder.build(make('lines', { details: [col('Titik')], values: [sum('Masuk')] }), [], undefined);
    const out = lineRows(bare, result([['X', 5]]), env);
    expect(out.calm).toBeNull();
    expect(out.lines[0]!.stops[0]).toMatchObject({ above: 5, below: null, normal: null });
    expect(() => builder.build(make('lines', { details: [col('Titik')] }), [], undefined)).toThrow();
  });
});

describe('Kalender', () => {
  const q = builder.build(make('calendar', { when: [col('Hari')], legend: [col('Status')], values: [sum('Masuk')] }), [], undefined);
  it('menempatkan hari pada minggu dan hari yang benar', () => {
    const { years, calm } = calendarYears(q, result([['2026-01-01', 'Biasa', 0.1], ['2026-01-05', 'Libur', -0.4], ['2025-12-31', 'Biasa', 0.2]]), env, true);
    expect(years.map((y) => y.year)).toEqual([2026, 2025]);
    expect(years[0]!.days.map((d) => [d.weekday, d.week])).toEqual([[3, 0], [0, 1]]);
    expect(calm).toBe('Biasa');
  });
  it('batas warna simetris dan tahan terhadap satu nilai ekstrem', () => {
    const d = robustDomain([...Array.from({ length: 98 }, (_, i) => (i - 49) / 490), 9, -0.1], true)!;
    expect(d.min).toBe(-d.max);
    expect(d.max).toBeLessThan(1);
    expect(robustDomain([], true)).toBeNull();
  });
});
