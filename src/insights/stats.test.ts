import { beforeAll, describe, expect, it } from 'vitest';
import type { Scalar } from '../model/filters';
import type { PlannedQuery } from '../model/planner';
import type { DataType } from '../model/types';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { closeTo, referenceSeries } from '../test/robustReference';
import {
  categoryStatsSql,
  contributionSql,
  MIN_CATEGORIES,
  MIN_SERIES_POINTS,
  readCategoryStats,
  readContributions,
  readSeriesStats,
  robustOptions,
  seriesStatsSql,
  type PeriodKind,
  type RobustOptions,
} from './stats';

/**
 * Statistik robust di DuckDB dibandingkan dengan angka yang dihitung manual (di komentar) dan dengan
 * implementasi acuan JavaScript yang ditulis terpisah (`src/test/robustReference.ts`).
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

const ORD = '__nusabi_ord';

/** Query dasar tiruan hasil planner: VALUES (kunci…, nilai, ordinal). */
function base(keys: string[], keyTypes: DataType[], rows: Array<[...Scalar[]]>): PlannedQuery {
  const lit = (v: Scalar, t: DataType | 'decimal') =>
    v === null ? (t === 'date' ? 'CAST(NULL AS DATE)' : t === 'text' ? 'CAST(NULL AS VARCHAR)' : 'CAST(NULL AS DOUBLE)') : t === 'date' ? `DATE '${String(v)}'` : t === 'text' ? `'${String(v)}'` : String(v);
  const values = rows.map((r, i) => `(${[...keys.map((_, j) => lit(r[j] ?? null, keyTypes[j]!)), lit(r[keys.length] ?? null, 'decimal'), String(i + 1)].join(', ')})`);
  return {
    sql: `SELECT * FROM (VALUES ${values.join(', ')}) AS t(${[...keys.map((k) => `"${k}"`), '"m0"', `"${ORD}"`].join(', ')}) ORDER BY "${ORD}"`,
    keyColumns: keys,
    measureColumns: ['m0'],
    keyTypes,
    ordinalColumn: ORD,
  };
}

const opts = (threshold = 3.5, window = 3): RobustOptions => ({ threshold, window });

function series(values: Array<number | null>, o: RobustOptions, period?: PeriodKind, keys?: Scalar[][]) {
  const keyNames = period === 'month' || period === 'quarter' ? ['tahun', 'periode'] : ['periode'];
  const types: DataType[] = period === 'day' ? ['date'] : keyNames.map(() => 'integer');
  const rows = values.map((v, i) => [...(keys ? keys[i]! : keyNames.length === 2 ? [2024, i + 1] : [i + 1]), v] as Scalar[]);
  const sql = seriesStatsSql({ base: base(keyNames, types, rows), measureIndex: 0, options: o, period });
  return readSeriesStats(db.run(sql), keyNames.length);
}

// -------------------------------------------------------------------------------------------------

/** PRNG deterministik (mulberry32). */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const close = closeTo;

// -------------------------------------------------------------------------------------------------

describe('opsi statistik', () => {
  it('ambang dibatasi 1–10, jendela ganjil 3–51, nilai tidak sah memakai bawaan', () => {
    expect(robustOptions(undefined)).toEqual({ threshold: 3.5, window: 5 });
    expect(robustOptions({ threshold: 0.2, window: 4 })).toEqual({ threshold: 1, window: 5 });
    expect(robustOptions({ threshold: 12, window: 100 })).toEqual({ threshold: 10, window: 51 });
    expect(robustOptions({ threshold: Number.NaN, window: 1 })).toEqual({ threshold: 3.5, window: 3 });
    expect(robustOptions({ threshold: 2.5, window: 7 })).toEqual({ threshold: 2.5, window: 7 });
  });
});

describe('anomali deret waktu: median bergerak + skor-z termodifikasi', () => {
  /*
   * y = 10 12 11 13 12 40 12 11 13 12, jendela 3 (terpotong di ujung):
   * median bergerak = 11 11 12 12 13 12 12 12 12 12,5
   * residual        = −1  1 −1  1 −1 28  0 −1  1 −0,5 → median −0,25
   * |r − (−0,25)|   = 0,75 1,25 0,75 1,25 0,75 28,25 0,25 0,75 1,25 0,25 → MAD 0,75
   * skala = 0,75 / 0,6745 = 1,111934766; z₆ = 28,25 / 1,111934766 = 25,40617…
   * harapan₆ = 12 − 0,25 = 11,75; rentang = 11,75 ± 3,5 × 1,111934766 = [7,858228; 15,641772]
   * Selisih: 2 −1 2 −1 28 −28 −1 2 −1 → median −1; |d + 1| = 3 0 3 0 29 27 0 3 0 → MAD 3
   * skala selisih = 3 / 0,6745 = 4,447739; z(+28) = 29 × 0,6745 / 3 = 6,520167; z(−28) = −27 × 0,6745 / 3 = −6,0705
   */
  const ys = [10, 12, 11, 13, 12, 40, 12, 11, 13, 12];

  it('angka manual: harapan, rentang, skor-z, anomali, selisih, dan perubahan besar', () => {
    const s = series(ys, opts());
    expect(s.enough).toBe(true);
    expect(s.points).toHaveLength(10);
    expect(s.residual).toMatchObject({ n: 10, center: -0.25, mad: 0.75, kind: 'mad' });
    expect(s.residual.scale).toBeCloseTo(0.75 / 0.6745, 12);
    const p6 = s.points[5]!;
    expect(p6.expected).toBeCloseTo(11.75, 12);
    expect(p6.lower).toBeCloseTo(7.858228, 6);
    expect(p6.upper).toBeCloseTo(15.641772, 6);
    expect(p6.z).toBeCloseTo(25.40617, 5);
    expect(s.points.map((p) => p.anomaly)).toEqual([null, null, null, null, null, 1, null, null, null, null]);
    expect(s.points[9]!.expected).toBeCloseTo(12.25, 12);
    expect(s.change).toMatchObject({ n: 9, center: -1, mad: 3, kind: 'mad' });
    expect(s.points.map((p) => p.delta)).toEqual([null, 2, -1, 2, -1, 28, -28, -1, 2, -1]);
    expect(p6.zDelta).toBeCloseTo((29 * 0.6745) / 3, 12);
    expect(s.points[6]!.zDelta).toBeCloseTo((-27 * 0.6745) / 3, 12);
    expect(s.points.map((p) => p.bigChange)).toEqual([null, null, null, null, null, 1, -1, null, null, null]);
    expect(p6.pct).toBeCloseTo(28 / 12, 12);
    expect(s.points[6]!.pct).toBeCloseTo(-28 / 40, 12);
    expect(s.points[0]!.prev).toBeNull();
    // Tanpa satuan periode: celah dan tahun lalu tidak dihitung.
    expect(s.points.every((p) => p.gap === null && p.lastYear === null)).toBe(true);
  });

  it('anomali setara dengan nilai di luar rentang harapan; ambang yang sama persis dengan |z| tidak menandai', () => {
    const s = series(ys, opts());
    for (const p of s.points) expect(p.anomaly !== null).toBe(p.value < p.lower || p.value > p.upper);
    const exact = series(ys, opts(s.points[5]!.z));
    expect(exact.points[5]!.anomaly).toBeNull();
    const below = series(ys, opts(s.points[5]!.z - 1e-9));
    expect(below.points[5]!.anomaly).toBe(1);
  });

  it('penurunan tajam ditandai sebagai anomali bawah', () => {
    const s = series([10, 12, 11, 13, 12, -20, 12, 11, 13, 12], opts());
    expect(s.points[5]!.anomaly).toBe(-1);
    expect(s.points[5]!.value).toBeLessThan(s.points[5]!.lower);
  });

  it('MAD = 0: skala dari MeanAD × 1,253314', () => {
    // Median bergerak: 5 … 5, ujung [5, 9] → 7; residual 0 … 0, 2 → median 0, MAD 0, MeanAD 0,2.
    const s = series([5, 5, 5, 5, 5, 5, 5, 5, 5, 9], opts());
    expect(s.residual.kind).toBe('meanad');
    expect(s.residual.mad).toBe(0);
    expect(s.residual.scale).toBeCloseTo(0.2 * 1.253314, 12);
    expect(s.points[9]!.expected).toBeCloseTo(7, 12);
    expect(s.points[9]!.z).toBeCloseTo(2 / (0.2 * 1.253314), 9);
    expect(s.points[9]!.anomaly).toBe(1);
  });

  it('deret konstan: skala 0, skor-z 0, tanpa anomali', () => {
    const s = series(new Array(12).fill(7), opts());
    expect(s.residual).toMatchObject({ kind: 'zero', scale: 0 });
    expect(s.points.every((p) => p.z === 0 && p.anomaly === null && p.lower === 7 && p.upper === 7)).toBe(true);
    expect(s.change.kind).toBe('zero');
    expect(s.points.every((p) => p.bigChange === null)).toBe(true);
  });

  it(`kurang dari ${MIN_SERIES_POINTS} titik bernilai: statistik dihitung, anomali dan perubahan besar tidak dinilai`, () => {
    const s = series([10, 12, 11, 13, 12, 40, 12, 11, 13], opts());
    expect(s.enough).toBe(false);
    expect(s.points[5]!.z).toBeGreaterThan(3.5);
    expect(s.points.every((p) => p.anomaly === null && p.bigChange === null)).toBe(true);
  });

  it('nilai BLANK dan kunci BLANK tidak masuk deret; titik dinomori ulang; kunci BLANK dilaporkan', () => {
    const keys: Scalar[][] = [[1], [2], [3], [null], [4], [5], [6], [7], [8], [9], [10], [11]];
    const values = [10, 12, null, 99, 11, 13, 12, 40, 12, 11, 13, 12];
    const s = series(values, opts(), undefined, keys);
    expect(s.points.map((p) => p.keys[0])).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(s.points.map((p) => p.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(s.points.map((p) => p.value)).toEqual(ys);
    expect(s.blankKeyRows).toBe(1);
    expect(s.blankKeyValue).toBe(99);
    // Statistik sama dengan deret tanpa kedua baris itu.
    expect(s.points[5]!.z).toBeCloseTo(series(ys, opts()).points[5]!.z, 12);
  });

  it('deret kosong: tanpa titik dan ringkasan nol', () => {
    const s = series([null, null], opts());
    expect(s.points).toEqual([]);
    expect(s.residual).toEqual({ n: 0, center: null, mad: null, scale: 0, kind: 'zero' });
    expect(s.enough).toBe(false);
  });

  it('bulanan: periode terlewati dan periode yang sama tahun lalu', () => {
    const keys: Scalar[][] = [...Array.from({ length: 12 }, (_, m) => [2023, m + 1]), [2024, 1], [2024, 3], [2024, 4]];
    const values = [...Array.from({ length: 12 }, (_, m) => 100 + m), 150, 170, null];
    const s = series(values, opts(), 'month', keys);
    expect(s.points).toHaveLength(14);
    const jan24 = s.points[12]!;
    const mar24 = s.points[13]!;
    expect(jan24.keys).toEqual([2024, 1]);
    expect(jan24.gap).toBe(0);
    expect(jan24.lastYear).toBe(100);
    // Februari 2024 tidak ada: satu periode terlewati; selisih dihitung terhadap Januari 2024.
    expect(mar24.gap).toBe(1);
    expect(mar24.prev).toBe(150);
    expect(mar24.delta).toBe(20);
    expect(mar24.lastYear).toBe(102);
    expect(s.points[0]!.lastYear).toBeNull();
    expect(s.points[0]!.gap).toBeNull();
  });

  it('kuartal dan hari: indeks periode', () => {
    const q = series([1, 2, 3, 4, 5, 6], opts(), 'quarter', [[2023, 1], [2023, 2], [2023, 3], [2023, 4], [2024, 1], [2024, 3]]);
    expect(q.points.map((p) => p.gap)).toEqual([null, 0, 0, 0, 0, 1]);
    expect(q.points.map((p) => p.lastYear)).toEqual([null, null, null, null, 1, 3]);
    const d = series([1, 2, 3], opts(), 'day', [['2024-02-28'], ['2024-02-29'], ['2024-03-02']]);
    expect(d.points.map((p) => p.gap)).toEqual([null, 0, 1]);
    expect(d.points.map((p) => p.lastYear)).toEqual([null, null, null]);
  });

  it('acuan independen: 300 deret acak (panjang, jendela, ambang, nilai seri) identik', () => {
    const rand = rng(20261120);
    for (let t = 0; t < 300; t++) {
      const n = 1 + Math.floor(rand() * 40);
      const w = 3 + 2 * Math.floor(rand() * 4);
      const k = [2.5, 3, 3.5, 5][Math.floor(rand() * 4)]!;
      // Sebagian deret bernilai bulat kecil agar banyak nilai seri dan MAD = 0 ikut teruji.
      const ints = rand() < 0.4;
      const ys = Array.from({ length: n }, () => (ints ? Math.floor(rand() * 3) : Math.round((rand() * 100 + (rand() < 0.08 ? 400 : 0)) * 100) / 100));
      const s = series(ys, opts(k, w));
      const ref = referenceSeries(ys, opts(k, w));
      expect(s.points).toHaveLength(n);
      s.points.forEach((p, i) => {
        const r = ref[i]!;
        const label = `deret ${t} titik ${i}`;
        expect(close(p.expected, r.expected), label).toBe(true);
        expect(close(p.lower, r.lower), label).toBe(true);
        expect(close(p.upper, r.upper), label).toBe(true);
        expect(close(p.z, r.z), label).toBe(true);
        expect(p.anomaly, label).toBe(r.anomaly);
        expect(close(p.delta, r.delta), label).toBe(true);
        expect(close(p.zDelta, r.zDelta), label).toBe(true);
        expect(p.bigChange, label).toBe(r.big);
      });
    }
  });
});

describe('pencilan kategori', () => {
  /*
   * Nilai: A 10, B 12, C 11, D 13, E 50, F 12, (BLANK) 11 → median 12;
   * |y − 12| = 2 0 1 1 38 0 1 → MAD 1; skala = 1 / 0,6745 = 1,482580; z(E) = 38 × 0,6745 = 25,631.
   */
  const rows: Array<[Scalar, Scalar]> = [
    ['A', 10],
    ['B', 12],
    ['C', 11],
    ['D', 13],
    ['E', 50],
    ['F', 12],
    [null, 11],
  ];

  it('angka manual: skor-z, urutan menurut |z|, BLANK sebagai kategori', () => {
    const res = db.run(categoryStatsSql(base(['kat'], ['text'], rows), 0, opts()));
    const s = readCategoryStats(res, 1);
    expect(s.summary).toMatchObject({ n: 7, center: 12, mad: 1, kind: 'mad' });
    expect(s.enough).toBe(true);
    expect(s.sourceRows).toBe(7);
    expect(s.values[0]).toMatchObject({ keys: ['E'], value: 50, outlier: 1 });
    expect(s.values[0]!.z).toBeCloseTo(38 * 0.6745, 9);
    expect(s.values[1]!.keys).toEqual(['A']);
    expect(s.values[1]!.z).toBeCloseTo(-2 * 0.6745, 9);
    expect(s.values.filter((v) => v.outlier !== null).map((v) => v.keys[0])).toEqual(['E']);
    expect(s.values.some((v) => v.keys[0] === null)).toBe(true);
  });

  it(`kurang dari ${MIN_CATEGORIES} kategori: tidak dinilai`, () => {
    const s = readCategoryStats(db.run(categoryStatsSql(base(['kat'], ['text'], rows.slice(2, 6)), 0, opts())), 1);
    expect(s.enough).toBe(false);
    expect(s.values.every((v) => v.outlier === null)).toBe(true);
  });
});

describe('kontribusi per dimensi', () => {
  /*
   * Jan 2024 → Feb 2024: A 10 → 15 (+5), B 20 → BLANK (−20), C BLANK → 7 (+7); D hanya Maret.
   * Jumlah selisih = −8.
   */
  const q = base(
    ['tahun', 'bulan', 'kat'],
    ['integer', 'integer', 'text'],
    [
      [2024, 1, 'A', 10],
      [2024, 1, 'B', 20],
      [2024, 2, 'A', 15],
      [2024, 2, 'C', 7],
      [2024, 3, 'D', 99],
      [2023, 2, 'B', 1000],
    ],
  );

  it('selisih per nilai dengan BLANK sebagai 0, urut menurun, jumlah selisih', () => {
    const sql = contributionSql(q, 0, 2, [2024, 1], [2024, 2])!;
    const c = readContributions(db.run(sql));
    expect(c.rows).toEqual([
      { key: 'C', from: null, to: 7, delta: 7 },
      { key: 'A', from: 10, to: 15, delta: 5 },
      { key: 'B', from: 20, to: null, delta: -20 },
    ]);
    expect(c.sumDelta).toBe(-8);
    expect(c.sourceRows).toBe(6);
  });

  it('periode tanggal dan nilai dimensi BLANK', () => {
    const d = base(
      ['tanggal', 'kat'],
      ['date', 'text'],
      [
        ['2024-01-01', null, 3],
        ['2024-01-02', null, 5],
        ['2024-01-02', 'X', 1],
      ],
    );
    const c = readContributions(db.run(contributionSql(d, 0, 1, ['2024-01-01'], ['2024-01-02'])!));
    expect(c.rows).toEqual([
      { key: null, from: 3, to: 5, delta: 2 },
      { key: 'X', from: null, to: 1, delta: 1 },
    ]);
  });

  it('literal periode yang tidak sah: tidak ada query', () => {
    expect(contributionSql(q, 0, 2, ['bukan angka', 1], [2024, 2])).toBeNull();
  });
});
