import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { TI_MODEL, TI_SQL } from '../test/timeFixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';

/**
 * STARTOF…/ENDOF… dan NEXT… atas fixture time intelligence (src/test/timeFixtures.ts):
 * Kalender kontinu 2023-01-01 s.d. 2024-12-31. Penjualan Toko A tanggal 15 (2023: 100·m, 2024: 1000·m),
 * Toko B: 2023-02-28 → 7, 2023-03-31 → 11, 2023-12-31 → 17, 2024-01-01 → 19, 2024-02-28 → 3,
 * 2024-02-29 → 9, 2024-03-01 → 13.
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of TI_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const K = {
  tahun: { tableId: 'kal', column: 'tahun' } as FieldTarget,
  bulan: { tableId: 'kal', column: 'bulan' } as FieldTarget,
  tanggal: { tableId: 'kal', column: 'tanggal' } as FieldTarget,
};

function run(keys: FieldTarget[], measures: string[], filters: ColumnFilter[] = []): Scalar[][] {
  const compiler = new MeasureCompiler(TI_MODEL);
  const compiled = measures.map((m) => compiler.compile(m));
  return db.run(new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters, includeEmpty: true }).sql).rows;
}

/** Nilai per kunci; kunci tanpa baris (measure BLANK, tidak ada baris fakta) dibaca sebagai null. */
const byKey = (rows: Scalar[][], n: number, m = 0): Record<string, Scalar> => {
  const map = new Map(rows.map((r) => [r.slice(0, n).join('-'), r[n + m] ?? null]));
  return new Proxy({} as Record<string, Scalar>, { get: (_t, k) => map.get(String(k)) ?? null });
};
const total = (expr: string, filters: ColumnFilter[] = []) => run([], [expr], filters)[0]![0];

describe('STARTOF… / ENDOF… sebagai nilai', () => {
  it('bulan: per tahun-bulan dan per tahun (rentang memakai tanggal pertama/terakhir)', () => {
    const rows = run([K.tahun, K.bulan], ['STARTOFMONTH(Kalender[tanggal])', 'ENDOFMONTH(Kalender[tanggal])']);
    expect(byKey(rows, 2, 0)['2024-2']).toBe('2024-02-01');
    expect(byKey(rows, 2, 1)['2024-2']).toBe('2024-02-29');
    expect(byKey(rows, 2, 1)['2023-2']).toBe('2023-02-28');
    const years = run([K.tahun], ['STARTOFMONTH(Kalender[tanggal])', 'ENDOFMONTH(Kalender[tanggal])']);
    expect(years).toEqual([
      [2023, '2023-01-01', '2023-12-31'],
      [2024, '2024-01-01', '2024-12-31'],
    ]);
    // Total tanpa filter: seluruh kolom.
    expect(run([], ['STARTOFMONTH(Kalender[tanggal])', 'ENDOFMONTH(Kalender[tanggal])'])).toEqual([['2023-01-01', '2024-12-31']]);
  });

  it('kuartal dan tahun, termasuk tahun fiskal berakhir 30 Juni', () => {
    const rows = run([K.tahun, K.bulan], [
      'STARTOFQUARTER(Kalender[tanggal])',
      'ENDOFQUARTER(Kalender[tanggal])',
      'STARTOFYEAR(Kalender[tanggal])',
      'ENDOFYEAR(Kalender[tanggal])',
      'STARTOFYEAR(Kalender[tanggal], "06-30")',
      'ENDOFYEAR(Kalender[tanggal], "06-30")',
    ]);
    const may = rows.find((r) => r[0] === 2024 && r[1] === 5)!;
    expect(may.slice(2)).toEqual(['2024-04-01', '2024-06-30', '2024-01-01', '2024-12-31', '2023-07-01', '2024-06-30']);
    const aug23 = rows.find((r) => r[0] === 2023 && r[1] === 8)!;
    // Tahun fiskal Jul 2023 – Jun 2024; awal tahun fiskal sebelum data (Jul 2022) tidak ada di kolom.
    expect(aug23.slice(6)).toEqual(['2023-07-01', '2024-06-30']);
    const feb23 = rows.find((r) => r[0] === 2023 && r[1] === 2)!;
    // Tahun fiskal Jul 2022 – Jun 2023 hanya memuat Jan–Jun 2023 di kolom.
    expect(feb23.slice(6)).toEqual(['2023-01-01', '2023-06-30']);
  });
});

describe('STARTOF… / ENDOF… sebagai filter (saldo awal/akhir)', () => {
  it('penjualan pada tanggal awal dan akhir bulan', () => {
    const rows = run([K.tahun, K.bulan], ['CALCULATE([Sales], STARTOFMONTH(Kalender[tanggal]))', 'CALCULATE([Sales], ENDOFMONTH(Kalender[tanggal]))']);
    const start = byKey(rows, 2, 0);
    const end = byKey(rows, 2, 1);
    expect(start['2024-1']).toBe(19);
    expect(start['2024-3']).toBe(13);
    expect(start['2023-5']).toBeNull();
    expect(end['2023-2']).toBe(7);
    expect(end['2023-3']).toBe(11);
    expect(end['2024-2']).toBe(9);
    expect(end['2024-1']).toBeNull();
    // Per tahun: akhir tahun 2023 = 31 Des (17); awal tahun 2024 = 1 Jan (19).
    const endYear = byKey(run([K.tahun], ['CALCULATE([Sales], ENDOFYEAR(Kalender[tanggal]))']), 1);
    expect([endYear[2023], endYear[2024]]).toEqual([17, null]);
    const startYear = byKey(run([K.tahun], ['CALCULATE([Sales], STARTOFYEAR(Kalender[tanggal]))']), 1);
    expect([startYear[2023], startYear[2024]]).toEqual([null, 19]);
  });

  it('variabel berisi ENDOFMONTH dipakai sebagai nilai dan filter', () => {
    const rows = run([K.tahun, K.bulan], ['VAR e = ENDOFMONTH(Kalender[tanggal]) RETURN CALCULATE([Sales], e)']);
    expect(byKey(rows, 2)['2023-12']).toBe(17);
  });
});

describe('NEXTDAY / NEXTMONTH / NEXTQUARTER / NEXTYEAR', () => {
  it('bulan berikutnya dari tanggal terakhir yang terlihat', () => {
    const next = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], NEXTMONTH(Kalender[tanggal]))']), 2);
    expect(next['2024-1']).toBe(2012);
    expect(next['2023-12']).toBe(1019);
    // Januari 2025 tidak ada di tabel tanggal.
    expect(next['2024-12']).toBeNull();
    // Per tahun: tanggal terakhir 2023 = 31 Des → Januari 2024.
    const perYear = byKey(run([K.tahun], ['CALCULATE([Sales], NEXTMONTH(Kalender[tanggal]))']), 1);
    expect([perYear[2023], perYear[2024]]).toEqual([1019, null]);
    expect(total('CALCULATE([Sales], NEXTMONTH(Kalender[tanggal]))')).toBeNull();
    expect(byKey(run([K.tahun, K.bulan], ['COUNTROWS(NEXTMONTH(Kalender[tanggal]))']), 2)['2024-1']).toBe(29);
  });

  it('hari berikutnya per tanggal dan per bulan', () => {
    const range: ColumnFilter = { target: K.tanggal, predicate: { kind: 'range', min: '2024-02-27', max: '2024-02-29' } };
    const day = byKey(run([K.tanggal], ['CALCULATE([Sales], NEXTDAY(Kalender[tanggal]))'], [range]), 1);
    expect([day['2024-02-27'], day['2024-02-28'], day['2024-02-29']]).toEqual([3, 9, 13]);
    expect(byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], NEXTDAY(Kalender[tanggal]))']), 2)['2023-12']).toBe(19);
  });

  it('kuartal dan tahun berikutnya, termasuk tahun fiskal', () => {
    const q = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], NEXTQUARTER(Kalender[tanggal]))']), 2);
    expect(q['2023-2']).toBe(400 + 500 + 600);
    expect(q['2024-12']).toBeNull();
    const ny = byKey(run([K.tahun], ['CALCULATE([Sales], NEXTYEAR(Kalender[tanggal]))']), 1);
    expect([ny[2023], ny[2024]]).toEqual([78044, null]);
    // Fiskal Jul–Jun: Agustus 2023 → tahun fiskal berikutnya Jul 2024 – Jun 2025 → Jul–Des 2024.
    const fy = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], NEXTYEAR(Kalender[tanggal], "06-30"))']), 2);
    expect(fy['2023-8']).toBe(7000 + 8000 + 9000 + 10000 + 11000 + 12000);
  });

  it('bertingkat dengan fungsi tabel tanggal lain', () => {
    // Bulan sesudah akhir tahun berjalan (Des 2023 → Jan 2024) untuk setiap bulan 2023.
    const rows = byKey(run([K.tahun, K.bulan], ['CALCULATE([Sales], NEXTMONTH(ENDOFYEAR(Kalender[tanggal])))']), 2);
    expect(rows['2023-3']).toBe(1019);
  });
});

describe('galat yang jelas', () => {
  const errorOf = (expr: string): MeasureError => {
    try {
      new MeasureCompiler(TI_MODEL).compile(expr);
    } catch (e) {
      if (e instanceof MeasureError) return e;
      throw e;
    }
    throw new Error(`tidak ada galat: ${expr}`);
  };
  it.each([
    ['NEXTMONTH(Kalender[tanggal])', 'tableFunctionAsValue'],
    ['STARTOFYEAR(Kalender[tanggal], "13-45")', 'tiInvalidYearEnd'],
    ['ENDOFMONTH(Kalender[tahun])', 'tiNeedsDateColumn'],
    ['STARTOFMONTH(Kalender[tanggal], "06-30")', 'wrongArgCount'],
  ])('%s → %s', (expr, code) => {
    expect(errorOf(expr).code).toBe(code);
  });
});
