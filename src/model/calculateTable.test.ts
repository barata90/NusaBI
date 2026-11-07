import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { TI_MODEL, TI_SQL } from '../test/timeFixtures';
import type { FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';
import type { ModelSnapshot } from './types';

/**
 * CALCULATETABLE atas fixture Fase 1 (src/test/fixtures.ts):
 * id  tanggal     produk (kategori)     toko (pulau)    qty  nilai
 *  1  2024-01-15  1 Laptop (Elektronik) 1 Jakarta Jawa  2    20
 *  2  2024-01-20  2 Ponsel (Elektronik) 1 Jakarta Jawa  1     5
 *  3  2024-02-10  3 Kemeja (Pakaian)    2 Surabaya Jawa 5    10
 *  4  2024-04-05  1 Laptop (Elektronik) 3 Medan Sumatra 1    10
 *  5  2023-12-31  2 Ponsel (Elektronik) 2 Surabaya Jawa 3    15
 *  6  2024-02-11  99 (yatim)            1 Jakarta Jawa  1     7
 *  7  2024-03-01  3 Kemeja (Pakaian)    NULL            2  NULL
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const sql of [FIXTURE_SQL, TI_SQL]) for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const KATEGORI: FieldTarget = { tableId: 'produk', column: 'kategori' };

function run(keys: FieldTarget[], measures: string[], model: ModelSnapshot = MODEL): Scalar[][] {
  const compiler = new MeasureCompiler(model);
  const compiled = measures.map((m) => compiler.compile(m));
  return db.run(new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters: [] }).sql).rows;
}

const total = (expr: string, model: ModelSnapshot = MODEL) => run([], [expr], model)[0]![0];

describe('CALCULATETABLE sebagai tabel', () => {
  it('COUNTROWS sama dengan CALCULATE(COUNTROWS(…)) per baris dan total', () => {
    // Elektronik: id1, id2, id4, id5.
    expect(total('COUNTROWS(CALCULATETABLE(Penjualan, Produk[kategori] = "Elektronik"))')).toBe(4);
    const rows = run([KATEGORI], ['COUNTROWS(CALCULATETABLE(Penjualan, Produk[kategori] = "Elektronik"))', 'CALCULATE(COUNTROWS(Penjualan), Produk[kategori] = "Elektronik")']);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r[1]).toBe(r[2]);
  });

  it('iterator atas tabel yang difilter', () => {
    // Jawa (toko 1, 2): 20 + 5 + 10 + 15 + 7 = 57.
    expect(total('SUMX(CALCULATETABLE(Penjualan, Toko[pulau] = "Jawa"), Penjualan[nilai])')).toBe(57);
  });

  it('FILTER di dalam CALCULATETABLE dengan ALL: konteks kategori dilepas', () => {
    // qty >= 2: id1 20, id3 10, id5 15, id7 NULL → 45 di setiap baris kategori.
    const rows = run([KATEGORI], ['SUMX(CALCULATETABLE(FILTER(Penjualan, Penjualan[qty] >= 2), ALL(Produk)), Penjualan[nilai])']);
    expect(rows.map((r) => r[1])).toEqual(rows.map(() => 45));
  });

  it('COUNTROWS(CALCULATETABLE(VALUES(…))) dan CALCULATETABLE bertingkat', () => {
    // Produk terjual di Jakarta: 1, 2, 99.
    expect(total('COUNTROWS(CALCULATETABLE(VALUES(Penjualan[id_produk]), Toko[kota] = "Jakarta"))')).toBe(3);
    // Jakarta dan Elektronik: produk 1 dan 2.
    expect(total('COUNTROWS(CALCULATETABLE(CALCULATETABLE(VALUES(Penjualan[id_produk]), Produk[kategori] = "Elektronik"), Toko[kota] = "Jakarta"))')).toBe(2);
  });

  it('variabel tabel dari CALCULATETABLE', () => {
    // Pakaian: id3 dan id7.
    expect(total('VAR t = CALCULATETABLE(Penjualan, Produk[kategori] = "Pakaian") RETURN COUNTROWS(t)')).toBe(2);
  });
});

describe('CALCULATETABLE sebagai filter CALCULATE', () => {
  it('VALUES dihitung di konteks yang diubah filter CALCULATETABLE', () => {
    // Filter kategori <> "Pakaian" menimpa kategori baris visual → nilai terlihat {Elektronik} → 50 di setiap baris.
    const expr = 'CALCULATE([Total Penjualan], ALL(Produk), CALCULATETABLE(VALUES(Produk[kategori]), Produk[kategori] <> "Pakaian"))';
    expect(total(expr)).toBe(50);
    const rows = run([KATEGORI], [expr]);
    expect(rows.map((r) => r[1])).toEqual(rows.map(() => 50));
  });

  it('fungsi tabel tanggal: YTD sampai Juni setiap tahun', () => {
    const tahun: FieldTarget = { tableId: 'kal', column: 'tahun' };
    const rows = run([tahun], ['CALCULATE([Sales], CALCULATETABLE(DATESYTD(Kalender[tanggal]), Kalender[bulan] = 6))'], TI_MODEL);
    // 2023: 100 + 207 + 311 + 400 + 500 + 600; 2024: 1019 + 2012 + 3013 + 4000 + 5000 + 6000.
    expect(rows).toEqual([
      [2023, 2118],
      [2024, 21044],
    ]);
  });
});

describe('galat yang jelas', () => {
  const errorOf = (expr: string): MeasureError => {
    try {
      new MeasureCompiler(MODEL).compile(expr);
    } catch (e) {
      if (e instanceof MeasureError) return e;
      throw e;
    }
    throw new Error(`tidak ada galat: ${expr}`);
  };
  it.each([
    ['CALCULATETABLE(Penjualan, Produk[kategori] = "Pakaian")', 'tableExpressionAsValue'],
    ['CALCULATE([Total Penjualan], CALCULATETABLE(Penjualan, Toko[pulau] = "Jawa"))', 'calculateTableFilterUnsupported'],
    ['CALCULATE([Total Penjualan], KEEPFILTERS(CALCULATETABLE(VALUES(Produk[kategori]))))', 'invalidFilterArgument'],
    ['SUMX(Penjualan, COUNTROWS(CALCULATETABLE(Produk)))', 'aggregateInRowContext'],
    ['COUNTROWS(CALCULATETABLE())', 'wrongArgCount'],
  ])('%s → %s', (expr, code) => {
    expect(errorOf(expr).code).toBe(code);
  });
});
