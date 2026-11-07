import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { TI_MODEL, TI_SQL } from '../test/timeFixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';
import type { ModelSnapshot } from './types';

/**
 * Context transition pada iterasi atas satu kolom, atas fixture Fase 1 (src/test/fixtures.ts):
 * id  produk (kategori)     toko (kota, pulau)       qty  nilai
 *  1  1 Laptop (Elektronik) 1 Jakarta, Jawa          2    20
 *  2  2 Ponsel (Elektronik) 1 Jakarta, Jawa          1     5
 *  3  3 Kemeja (Pakaian)    2 Surabaya, Jawa         5    10
 *  4  1 Laptop (Elektronik) 3 Medan, Sumatra         1    10
 *  5  2 Ponsel (Elektronik) 2 Surabaya, Jawa         3    15
 *  6  99 (yatim)            1 Jakarta, Jawa          1     7
 *  7  3 Kemeja (Pakaian)    NULL                     2  NULL
 * Produk Celana (Pakaian) tanpa penjualan. Per produk: Laptop 30, Ponsel 20, Kemeja 10, Celana BLANK,
 * baris BLANK virtual (produk 99) 7. Per kategori: Elektronik 50, Pakaian 10, BLANK 7.
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const sql of [FIXTURE_SQL, TI_SQL]) for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const K = {
  kategori: { tableId: 'produk', column: 'kategori' } as FieldTarget,
  nama: { tableId: 'produk', column: 'nama' } as FieldTarget,
  kota: { tableId: 'toko', column: 'kota' } as FieldTarget,
  pulau: { tableId: 'toko', column: 'pulau' } as FieldTarget,
};

function run(keys: FieldTarget[], measures: string[], filters: ColumnFilter[] = [], model: ModelSnapshot = MODEL): Scalar[][] {
  const compiler = new MeasureCompiler(model);
  const compiled = measures.map((m) => compiler.compile(m));
  return db.run(new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters }).sql).rows;
}

const total = (expr: string, filters: ColumnFilter[] = [], model: ModelSnapshot = MODEL) => run([], [expr], filters, model)[0]![0];
const only = (target: FieldTarget, ...values: Scalar[]): ColumnFilter => ({ target, predicate: { kind: 'in', values } });

describe('iterasi atas VALUES dengan measure', () => {
  it('SUMX/MAXX/MINX/COUNTX atas kategori memuat baris BLANK virtual (produk yatim)', () => {
    expect(total('SUMX(VALUES(Produk[kategori]), [Total Penjualan])')).toBe(67);
    expect(total('MAXX(VALUES(Produk[kategori]), [Total Penjualan])')).toBe(50);
    // Baris BLANK (7) lebih kecil dari Pakaian (10).
    expect(total('MINX(VALUES(Produk[kategori]), [Total Penjualan])')).toBe(7);
    expect(total('COUNTX(VALUES(Produk[kategori]), [Total Penjualan])')).toBe(3);
  });

  it('AVERAGEX melewati nilai BLANK, tetapi menghitung nilai yang bukan BLANK (mis. [M] + 0)', () => {
    // Laptop 30, Ponsel 20, Kemeja 10, BLANK 7 (Celana BLANK dilewati).
    expect(total('AVERAGEX(VALUES(Produk[nama]), [Total Penjualan])')).toBeCloseTo(67 / 4, 12);
    // Celana bernilai 0 ikut dihitung: (30 + 20 + 10 + 0 + 7) / 5.
    expect(total('AVERAGEX(VALUES(Produk[nama]), [Total Penjualan] + 0)')).toBeCloseTo(67 / 5, 12);
  });

  it('per baris visual: domain mengikuti konteks baris', () => {
    const rows = run([K.kategori], ['AVERAGEX(VALUES(Produk[nama]), [Total Penjualan] + 0)']);
    // Elektronik: Laptop 30, Ponsel 20; Pakaian: Kemeja 10, Celana 0; BLANK: baris BLANK 7.
    expect(rows).toEqual([
      ['Elektronik', 25],
      ['Pakaian', 5],
      [null, 7],
    ]);
  });

  it('slicer pada dimensi lain tidak mengubah domain, hanya nilai measure', () => {
    // Jawa: Laptop 20, Ponsel 20, Kemeja 10, Celana 0, BLANK 7 (toko 1 di Jawa).
    expect(total('AVERAGEX(VALUES(Produk[nama]), [Total Penjualan] + 0)', [only(K.pulau, 'Jawa')])).toBeCloseTo(57 / 5, 12);
    // Slicer kategori Pakaian: domain Kemeja dan Celana; baris BLANK tidak lolos filter kategori.
    expect(total('AVERAGEX(VALUES(Produk[nama]), [Total Penjualan] + 0)', [only(K.kategori, 'Pakaian')])).toBe(5);
    // Slicer yang memuat BLANK meloloskan baris BLANK.
    expect(total('COUNTX(VALUES(Produk[nama]), [Total Penjualan])', [only(K.kategori, 'Pakaian', null)])).toBe(2);
  });

  it('ALL(kolom): semua nilai kolom, filter kolom ditimpa context transition', () => {
    const rows = run([K.kategori], ['SUMX(ALL(Produk[kategori]), [Total Penjualan])']);
    expect(rows.map((r) => r[1])).toEqual([67, 67, 67]);
  });

  it('kolom yang diiterasi dapat dibaca di ekspresi', () => {
    // Transaksi per toko: 1 → 3, 2 → 2, 3 → 1; baris BLANK (toko NULL): BLANK × 1 = BLANK.
    expect(total('SUMX(VALUES(Toko[id_toko]), Toko[id_toko] * [Jumlah Transaksi])')).toBe(10);
    expect(total('MAXX(VALUES(Produk[kategori]), Produk[kategori])')).toBe('Pakaian');
  });

  it('CALCULATE di luar dan di dalam iterasi', () => {
    // Sumatra: hanya id4 (Laptop 10).
    expect(total('CALCULATE(SUMX(VALUES(Produk[kategori]), [Total Penjualan]), Toko[pulau] = "Sumatra")')).toBe(10);
    // ALL(Produk) di dalam membatalkan context transition: 67 untuk tiap nilai (Elektronik, Pakaian, BLANK).
    expect(total('SUMX(VALUES(Produk[kategori]), CALCULATE([Total Penjualan], ALL(Produk)))')).toBe(201);
  });

  it('measure dari tabel fakta lain yang tidak terhubung ke kolom iterasi', () => {
    // Target hanya berelasi ke Toko: sama untuk setiap kategori (60) → 3 nilai.
    expect(total('SUMX(VALUES(Produk[kategori]), [Target])')).toBe(180);
  });

  it('kolom tabel fakta (tanpa baris BLANK virtual)', () => {
    // Toko 1: 32, 2: 25, 3: 10, NULL: BLANK.
    expect(total('SUMX(VALUES(Penjualan[id_toko]), [Total Penjualan])')).toBe(67);
    expect(total('COUNTX(VALUES(Penjualan[id_toko]), [Total Penjualan])')).toBe(3);
  });
});

describe('FILTER dengan measure atas VALUES', () => {
  it('COUNTROWS(FILTER(VALUES(…), [M] > x))', () => {
    expect(total('COUNTROWS(FILTER(VALUES(Produk[kategori]), [Total Penjualan] > 8))')).toBe(2);
    // Per kota: Jakarta (Elektronik 25, BLANK 7), Surabaya (Elektronik 15, Pakaian 10), Medan (Elektronik 10).
    const rows = run([K.kota], ['COUNTROWS(FILTER(VALUES(Produk[kategori]), [Total Penjualan] >= 10))']);
    expect(rows).toEqual([
      ['Jakarta', 1],
      ['Medan', 1],
      ['Surabaya', 2],
    ]);
  });

  it('iterator atas FILTER(VALUES(…), kondisi)', () => {
    expect(total('SUMX(FILTER(VALUES(Produk[nama]), [Total Penjualan] >= 20), [Total Penjualan])')).toBe(50);
    expect(total('SUMX(FILTER(VALUES(Produk[kategori]), Produk[kategori] <> "Pakaian"), [Total Penjualan])')).toBe(50);
  });
});

describe('variabel dari konteks luar di dalam iterasi', () => {
  it('nilai variabel konstan selama iterasi, per baris visual', () => {
    const expr = 'VAR batas = [Total Penjualan] / 4 RETURN COUNTROWS(FILTER(VALUES(Produk[nama]), [Total Penjualan] > batas))';
    // Total: 67 / 4 = 16,75 → Laptop 30 dan Ponsel 20.
    expect(total(expr)).toBe(2);
    // Elektronik: 12,5 → Laptop, Ponsel; Pakaian: 2,5 → Kemeja; BLANK: 1,75 → baris BLANK (7).
    expect(run([K.kategori], [expr])).toEqual([
      ['Elektronik', 2],
      ['Pakaian', 1],
      [null, 1],
    ]);
  });

  it('variabel berisi iterasi lain (rata-rata) dipakai di kondisi FILTER', () => {
    const expr = 'VAR rata = AVERAGEX(VALUES(Produk[nama]), [Total Penjualan]) RETURN COUNTROWS(FILTER(VALUES(Produk[nama]), [Total Penjualan] > rata))';
    // Rata-rata (30 + 20 + 10 + 7) / 4 = 16,75 → 2 produk.
    expect(total(expr)).toBe(2);
    // Elektronik: rata-rata 25 → Laptop; Pakaian: rata-rata 10 → tidak ada; BLANK: 7 → tidak ada.
    expect(run([K.kategori], [expr])).toEqual([['Elektronik', 1]]);
  });
});

describe('time intelligence', () => {
  it('rata-rata bulanan dengan AVERAGEX(VALUES(Kalender[bulan]), …)', () => {
    const tahun: FieldTarget = { tableId: 'kal', column: 'tahun' };
    const rows = run([tahun], ['AVERAGEX(VALUES(Kalender[bulan]), [Sales])'], [], TI_MODEL);
    expect(rows[0]![1]).toBeCloseTo(7835 / 12, 9);
    expect(rows[1]![1]).toBeCloseTo(78044 / 12, 9);
    // Total: 12 bulan, setiap bulan menjumlah dua tahun.
    expect(total('AVERAGEX(VALUES(Kalender[bulan]), [Sales])', [], TI_MODEL)).toBeCloseTo((7835 + 78044) / 12, 9);
    // YTD per bulan lalu diambil maksimumnya = YTD akhir tahun.
    expect(rows.length).toBe(2);
    expect(total('MAXX(VALUES(Kalender[bulan]), CALCULATE([Sales YTD], Kalender[tahun] = 2024))', [], TI_MODEL)).toBe(78044);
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
    ['SUMX(Penjualan, [Total Penjualan])', 'measureInRowContext'],
    ['CALCULATE([Total Penjualan], FILTER(VALUES(Produk[kategori]), [Total Penjualan] > 10))', 'measureInRowContext'],
    ['SUMX(VALUES(Produk[kategori]), SUMX(VALUES(Toko[kota]), [Total Penjualan]))', 'nestedContextTransition'],
    ['SUMX(VALUES(Produk[kategori]), Produk[harga])', 'columnOutsideRowContext'],
    ['SUMX(ALLSELECTED(Produk[kategori]), [Total Penjualan])', 'iteratorTableUnsupported'],
  ])('%s → %s', (expr, code) => {
    expect(errorOf(expr).code).toBe(code);
  });
});
