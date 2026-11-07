import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { TI_MODEL, TI_SQL } from '../test/timeFixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';
import { buildQuickMeasure, defaultDateColumn, QUICK_KINDS, uniqueMeasureName, type QuickKind, type QuickOptions } from './quickMeasures';

/** Measure dari galeri dihitung atas fixture time intelligence dan dicocokkan dengan hitungan manual. */
let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of TI_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const tahun: FieldTarget = { tableId: 'kal', column: 'tahun' };
const bulan: FieldTarget = { tableId: 'kal', column: 'bulan' };
const toko: FieldTarget = { tableId: 'toko', column: 'id_toko' };
const base: QuickOptions = { base: { kind: 'measure', measureId: 'm_sales' }, date: { tableId: 'kal', column: 'tanggal' } };

function values(kind: QuickKind, opts: QuickOptions, keys: FieldTarget[] = [tahun, bulan], filters: ColumnFilter[] = []): Record<string, Scalar> {
  const q = buildQuickMeasure(kind, opts, TI_MODEL);
  const compiler = new MeasureCompiler(TI_MODEL);
  const plan = new QueryPlanner(compiler.graph).plan({ keys, measures: [compiler.compile(q.expression)], filters });
  return Object.fromEntries(db.run(plan.sql).rows.map((r) => [r.slice(0, keys.length).join('-'), r[keys.length]!]));
}

describe('galeri measure', () => {
  it('setiap pola menghasilkan ekspresi yang valid', () => {
    const compiler = new MeasureCompiler(TI_MODEL);
    for (const kind of QUICK_KINDS) {
      const q = buildQuickMeasure(kind, { ...base, period: 'month', months: 3, scope: 'selected' }, TI_MODEL);
      expect(() => compiler.compile(q.expression), kind).not.toThrow();
      expect(q.tableId).toBe('pj');
    }
  });

  it('YTD dan MTD', () => {
    expect(values('ytd', base)['2024-3']).toBe(6044);
    expect(values('mtd', base)['2024-2']).toBe(2012);
  });

  it('periode sebelumnya: bulan, kuartal, tahun', () => {
    expect(values('previous', { ...base, period: 'month' })['2024-3']).toBe(2012);
    expect(values('previous', { ...base, period: 'quarter' })['2024-4']).toBe(1019);
    expect(values('previous', { ...base, period: 'year' })['2024-2']).toBe(207);
  });

  it('pertumbuhan YoY dan MoM (%), BLANK bila periode berjalan kosong atau pembanding kosong', () => {
    const yoy = values('yoy', base);
    expect(yoy['2024-5']).toBe(9);
    expect(yoy['2023-5']).toBeUndefined();
    const mom = values('mom', base);
    expect(mom['2024-3']).toBeCloseTo((3013 - 2012) / 2012, 12);
    expect(mom['2023-1']).toBeUndefined();
    // Toko B tidak punya penjualan di April 2024: pertumbuhan BLANK, bukan -100%.
    expect(values('mom', base, [toko, tahun, bulan])['B-2024-4']).toBeUndefined();
  });

  it('rata-rata bergerak 3 bulan', () => {
    const avg = values('moving', { ...base, months: 3 });
    expect(avg['2024-3']).toBeCloseTo(6044 / 3, 9);
    expect(avg['2024-1']).toBeCloseTo((1100 + 1217 + 1019) / 3, 9);
    expect(avg['2023-2']).toBe(307 / 2);
  });

  it('kontribusi terhadap total visual dan total keseluruhan', () => {
    const filters: ColumnFilter[] = [{ target: tahun, predicate: { kind: 'in', values: [2024] } }];
    const sel = values('share', { ...base, scope: 'selected' }, [toko], filters);
    expect(sel['A']).toBeCloseTo(78000 / 78044, 12);
    expect(sel['B']).toBeCloseTo(44 / 78044, 12);
    const all = values('share', { ...base, scope: 'all' }, [toko], filters);
    expect(all['A']).toBeCloseTo(78000 / (78044 + 7835), 12);
  });

  it('dasar berupa kolom angka (SUM) dan nama unik', () => {
    const q = buildQuickMeasure('ytd', { base: { kind: 'column', tableId: 'pj', column: 'nilai' }, date: base.date }, TI_MODEL);
    expect(q.expression).toBe('TOTALYTD(SUM(Penjualan[nilai]), Kalender[tanggal])');
    expect(uniqueMeasureName('Sales', TI_MODEL.measures)).toBe('Sales 2');
    expect(uniqueMeasureName('Baru', TI_MODEL.measures)).toBe('Baru');
  });

  it('kolom tanggal bawaan mengutamakan tabel tanggal yang ditandai', () => {
    expect(defaultDateColumn(TI_MODEL)).toEqual({ tableId: 'kal', column: 'tanggal' });
    const unmarked = { ...TI_MODEL, tables: TI_MODEL.tables.map((t) => ({ ...t, dateTable: undefined })) };
    expect(defaultDateColumn(unmarked)).toEqual({ tableId: 'kal', column: 'tanggal' });
  });
});
