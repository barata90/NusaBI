import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { parseMeasure } from '../engine/measure/parser';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import { TI_MODEL, TI_SQL } from '../test/timeFixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';
import type { ModelSnapshot } from './types';

/**
 * VAR/RETURN diuji atas fixture Fase 1 (src/test/fixtures.ts): Penjualan id1..id7 dengan nilai
 * 20, 5, 10, 10, 15, 7 (produk yatim 99), NULL (toko NULL). Total 67; Elektronik 50, Pakaian 10,
 * kategori BLANK 7. Variabel dievaluasi sekali di konteks definisinya (semantik DAX).
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const sql of [FIXTURE_SQL, TI_SQL]) {
    for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
  }
});

const K = {
  kategori: { tableId: 'produk', column: 'kategori' } as FieldTarget,
  tahun: { tableId: 'kal', column: 'tahun' } as FieldTarget,
  bulan: { tableId: 'kal', column: 'bulan' } as FieldTarget,
};

function run(keys: FieldTarget[], measures: string[], filters: ColumnFilter[] = [], model: ModelSnapshot = MODEL): Scalar[][] {
  const compiler = new MeasureCompiler(model);
  const compiled = measures.map((m) => compiler.compile(m));
  return db.run(new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters }).sql).rows;
}

const total = (expr: string, model: ModelSnapshot = MODEL) => run([], [expr], [], model)[0]![0];
const byKey = (rows: Scalar[][], n: number) => Object.fromEntries(rows.map((r) => [r.slice(0, n).join('-'), r[n]]));

function errorOf(expr: string, model: ModelSnapshot = MODEL): MeasureError {
  try {
    new MeasureCompiler(model).compile(expr);
  } catch (e) {
    if (e instanceof MeasureError) return e;
    throw e;
  }
  throw new Error(`tidak ada galat: ${expr}`);
}

describe('VAR/RETURN: parser', () => {
  it('blok VAR berurutan dengan RETURN', () => {
    const ast = parseMeasure('VAR a = 1 VAR b = a + 1 RETURN b * 2');
    expect(ast.type).toBe('var');
    if (ast.type === 'var') {
      expect(ast.vars.map((v) => v.name)).toEqual(['a', 'b']);
      expect(ast.body.type).toBe('binary');
    }
  });

  it('blok VAR boleh di posisi argumen', () => {
    const ast = parseMeasure('DIVIDE(VAR x = 2 RETURN x, 4)');
    expect(ast.type).toBe('call');
  });

  it('tanpa RETURN atau tanpa nama menghasilkan galat yang jelas', () => {
    expect(() => parseMeasure('VAR a = 1')).toThrowError(/unexpectedEnd/);
    expect(errorOf('VAR 1 = 2 RETURN 1').code).toBe('unexpectedToken');
    try {
      parseMeasure('VAR a 1 RETURN a');
    } catch (e) {
      expect((e as MeasureError).code).toBe('expectedToken');
    }
  });
});

describe('VAR/RETURN: semantik DAX', () => {
  it('konstanta dan rujukan antarvariabel', () => {
    expect(total('VAR a = 3 VAR b = a * 4 RETURN b - a')).toBe(9);
  });

  it('variabel dievaluasi di konteks definisi, tidak dievaluasi ulang di CALCULATE', () => {
    const rows = run([K.kategori], ['VAR s = [Total Penjualan] RETURN CALCULATE(s, ALL(Produk))', 'CALCULATE([Total Penjualan], ALL(Produk))']);
    // Kolom pertama mengikuti kategori (50, 10, 7); kolom kedua selalu total 67.
    expect(rows).toEqual([
      ['Elektronik', 50, 67],
      ['Pakaian', 10, 67],
      [null, 7, 67],
    ]);
  });

  it('pola porsi terhadap total dengan variabel sama dengan measure [Porsi]', () => {
    const rows = run([K.kategori], ['VAR semua = CALCULATE([Total Penjualan], ALL(Produk)) RETURN DIVIDE([Total Penjualan], semua)', '[Porsi]']);
    for (const r of rows) expect(r[1]).toBeCloseTo(r[2] as number, 12);
    expect(rows[0]![1]).toBeCloseTo(50 / 67, 12);
  });

  it('dua variabel dari dua agregasi', () => {
    // 67 / 7 transaksi.
    expect(total('VAR nilai = [Total Penjualan] VAR n = [Jumlah Transaksi] RETURN DIVIDE(nilai, n)')).toBeCloseTo(67 / 7, 12);
  });

  it('variabel konstanta di dalam kondisi FILTER dan filter CALCULATE', () => {
    // qty >= 2: id1, id3, id5, id7 → 4 baris.
    expect(total('VAR batas = 2 RETURN COUNTROWS(FILTER(Penjualan, Penjualan[qty] >= batas))')).toBe(4);
    expect(total('VAR k = "Elektronik" RETURN CALCULATE([Total Penjualan], Produk[kategori] = k)')).toBe(50);
  });

  it('variabel di dalam ekspresi baris iterator', () => {
    // qty × harga: 2·10 + 1·5 + 5·2 + 1·10 + 3·5 + (produk 99: BLANK) + 2·2 = 64.
    expect(total('SUMX(Penjualan, VAR q = Penjualan[qty] RETURN q * RELATED(Produk[harga]))')).toBe(64);
  });

  it('variabel tabel di COUNTROWS dan iterator', () => {
    // 4 baris qty >= 2, nilainya 20 + 10 + 15 + NULL = 45.
    expect(total('VAR t = FILTER(Penjualan, Penjualan[qty] >= 2) RETURN COUNTROWS(t) + SUMX(t, Penjualan[nilai])')).toBe(49);
  });

  it('variabel tabel sebagai filter CALCULATE di konteks yang sama', () => {
    const expr = 'VAR el = FILTER(ALL(Produk[kategori]), Produk[kategori] = "Elektronik") RETURN CALCULATE([Total Penjualan], el)';
    expect(total(expr)).toBe(50);
    // Sama persis dengan ekspresi tanpa variabel (baris BLANK virtual DAX tidak dibentuk, lihat MEASURES.md).
    const plain = 'CALCULATE([Total Penjualan], FILTER(ALL(Produk[kategori]), Produk[kategori] = "Elektronik"))';
    const rows = run([K.kategori], [expr, plain]);
    expect(byKey(rows, 1)).toEqual({ Elektronik: 50, Pakaian: 50 });
    for (const r of rows) expect(r[1]).toBe(r[2]);
  });

  it('variabel yang tidak dipakai tidak menambah atom (juga dari tabel fakta lain)', () => {
    const c = new MeasureCompiler(MODEL).compile("VAR t = SUM('Target Toko'[target]) RETURN [Total Penjualan]");
    expect(c.atoms.map((a) => a.homeTableId)).toEqual(['penjualan']);
    expect(byKey(run([K.kategori], ["VAR t = SUM('Target Toko'[target]) RETURN [Total Penjualan]"]), 1)).toEqual({ Elektronik: 50, Pakaian: 10, '': 7 });
  });

  it('measure yang dirujuk tidak melihat variabel pemanggil', () => {
    const model: ModelSnapshot = {
      ...MODEL,
      measures: [...MODEL.measures, { id: 'm_x', name: 'Pakai X', tableId: 'penjualan', expression: 'x + 1', format: { kind: 'auto' } }],
    };
    expect(errorOf('VAR x = 1 RETURN [Pakai X]', model).code).toBe('referencedMeasureInvalid');
  });
});

describe('VAR/RETURN: time intelligence', () => {
  it('jumlah interval DATEADD dari variabel konstanta', () => {
    const a = run([K.tahun, K.bulan], ['VAR n = -1 RETURN CALCULATE([Sales], DATEADD(Kalender[tanggal], n, MONTH))'], [], TI_MODEL);
    const b = run([K.tahun, K.bulan], ['CALCULATE([Sales], DATEADD(Kalender[tanggal], -1, MONTH))'], [], TI_MODEL);
    expect(a).toEqual(b);
    // Maret 2024 ← Februari 2024 = 2012.
    expect(byKey(a, 2)['2024-3']).toBe(2012);
  });

  it('total berjalan: batas DATESBETWEEN dari variabel MAX tanggal', () => {
    const expr = 'VAR akhir = MAX(Kalender[tanggal]) RETURN CALCULATE([Sales], DATESBETWEEN(Kalender[tanggal], BLANK(), akhir))';
    const rows = byKey(run([K.tahun, K.bulan], [expr], [], TI_MODEL), 2);
    expect(rows['2023-1']).toBe(100);
    expect(rows['2023-2']).toBe(307);
    // Seluruh 2023 (7835) + Januari 2024 (1019).
    expect(rows['2024-1']).toBe(8854);
    expect(rows['2024-12']).toBe(7835 + 78044);
  });

  it('variabel FIRSTDATE/LASTDATE dapat dipakai sebagai nilai dan sebagai filter', () => {
    const rows = run([K.tahun, K.bulan], ['VAR d = LASTDATE(Kalender[tanggal]) RETURN d', 'VAR d = LASTDATE(Kalender[tanggal]) RETURN CALCULATE([Sales], d)'], [], TI_MODEL);
    const feb24 = rows.find((r) => r[0] === 2024 && r[1] === 2)!;
    // Penjualan 29 Februari 2024 (Toko B) = 9.
    expect(feb24.slice(2)).toEqual(['2024-02-29', 9]);
  });
});

describe('VAR/RETURN: galat yang jelas', () => {
  it.each([
    ['VAR s = [Total Penjualan] RETURN SUMX(Penjualan, Penjualan[nilai] / s)', 'varInRowContext'],
    ['VAR m = MAX(Produk[harga]) RETURN CALCULATE([Total Penjualan], Produk[harga] = m)', 'varInRowContext'],
    ['VAR t = VALUES(Produk[kategori]) RETURN CALCULATE(CALCULATE([Total Penjualan], t), ALL(Produk))', 'varTableContext'],
    ['VAR Produk = 1 RETURN Produk', 'varNameConflict'],
    ['VAR a = 1 VAR a = 2 RETURN a', 'varNameConflict'],
    ['VAR month = 1 RETURN month', 'varNameConflict'],
    ['VAR t = FILTER(Penjualan, Penjualan[qty] > 1) RETURN t', 'tableAsValue'],
    ['VAR x = 1 RETURN COUNTROWS(x)', 'varNotTable'],
    ['VAR a = SUM(Penjualan[nilaii]) RETURN 1', 'unknownColumn'],
  ])('%s → %s', (expr, code) => {
    expect(errorOf(expr).code).toBe(code);
  });
});
