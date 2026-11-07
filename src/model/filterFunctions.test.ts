import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler, MULTIPLE_VALUES_ERROR } from '../engine/measure/compiler';
import { MeasureError } from '../engine/measure/errors';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { QueryPlanner } from './planner';

/**
 * Fungsi konteks filter Sub-fase 2B diuji atas fixture Fase 1 (src/test/fixtures.ts):
 * Penjualan id1..id7 dengan nilai 20, 5, 10, 10, 15, 7 (produk yatim), NULL (toko NULL).
 */
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const stmt of FIXTURE_SQL.split(';').map((s) => s.trim()).filter(Boolean)) db.run(stmt);
});

const K = {
  kategori: { tableId: 'produk', column: 'kategori' } as FieldTarget,
  nama: { tableId: 'produk', column: 'nama' } as FieldTarget,
  kota: { tableId: 'toko', column: 'kota' } as FieldTarget,
  pulau: { tableId: 'toko', column: 'pulau' } as FieldTarget,
};

function run(keys: FieldTarget[], measures: string[], filters: ColumnFilter[] = []): Scalar[][] {
  const compiler = new MeasureCompiler(MODEL);
  const compiled = measures.map((m) => compiler.compile(m));
  return db.run(new QueryPlanner(compiler.graph).plan({ keys, measures: compiled, filters }).sql).rows;
}

const round = (rows: Scalar[][]) => rows.map((r) => r.map((v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));
const jawa: ColumnFilter = { target: K.pulau, predicate: { kind: 'in', values: ['Jawa'] } };

describe('CALCULATE: beberapa filter pada kolom yang sama diiriskan', () => {
  it('Penjualan[qty] >= 2 dan Penjualan[qty] <= 3 → baris qty 2..3 saja', () => {
    // id1 (qty 2, 20), id5 (qty 3, 15), id7 (qty 2, NULL) → 35.
    expect(run([], ['CALCULATE([Total Penjualan], Penjualan[qty] >= 2, Penjualan[qty] <= 3)'])).toEqual([[35]]);
  });
});

describe('FILTER', () => {
  it('di dalam iterator dan COUNTROWS', () => {
    // qty >= 2: id1 (20), id3 (10), id5 (15), id7 (NULL).
    expect(run([], ['SUMX(FILTER(Penjualan, Penjualan[qty] >= 2), Penjualan[nilai])', 'COUNTROWS(FILTER(Penjualan, Penjualan[qty] >= 2))'])).toEqual([[45, 4]]);
  });

  it('FILTER bertingkat dan RELATED di dalam kondisi', () => {
    // qty >= 2 dan Elektronik: id1 (Laptop, 20) dan id5 (Ponsel, 15).
    const expr = 'SUMX(FILTER(FILTER(Penjualan, Penjualan[qty] >= 2), RELATED(Produk[kategori]) = "Elektronik"), Penjualan[nilai])';
    expect(run([], [expr])).toEqual([[35]]);
  });

  it('sebagai filter CALCULATE mempertahankan konteks luar (per kategori)', () => {
    const rows = run([K.kategori], ['CALCULATE([Total Penjualan], FILTER(Penjualan, Penjualan[qty] >= 2))']);
    expect(rows).toEqual([
      ['Elektronik', 35],
      ['Pakaian', 10],
    ]);
  });

  it('FILTER(Produk, …) dengan ALL(Produk) di lapisan yang sama tetap memakai konteks luar', () => {
    const rows = run([K.kategori], ['CALCULATE([Total Penjualan], ALL(Produk), FILTER(Produk, Produk[harga] > 4))']);
    expect(rows).toEqual([['Elektronik', 50]]);
  });

  it('FILTER(ALL(Produk), …) menghapus konteks produk', () => {
    const rows = run([K.kategori], ['CALCULATE([Total Penjualan], FILTER(ALL(Produk), Produk[harga] > 4))']);
    expect(rows).toEqual([
      ['Elektronik', 50],
      ['Pakaian', 50],
    ]);
  });

  it('FILTER atas tabel fakta pada agregasi tabel dimensi ditolak dengan galat yang jelas', () => {
    expect(() => new MeasureCompiler(MODEL).compile('CALCULATE(COUNTROWS(Produk), FILTER(Penjualan, Penjualan[qty] > 1))')).toThrowError(MeasureError);
    try {
      new MeasureCompiler(MODEL).compile('CALCULATE(COUNTROWS(Produk), FILTER(Penjualan, Penjualan[qty] > 1))');
    } catch (e) {
      expect((e as MeasureError).code).toBe('tableFilterOnDimension');
    }
  });

  it('measure di dalam kondisi FILTER (context transition) ditolak', () => {
    try {
      new MeasureCompiler(MODEL).compile('CALCULATE([Total Penjualan], FILTER(Produk, [Total Penjualan] > 10))');
      throw new Error('tidak ada galat');
    } catch (e) {
      expect((e as MeasureError).code).toBe('measureInRowContext');
    }
  });
});

describe('ALLEXCEPT, VALUES sebagai filter, ALLSELECTED', () => {
  it('ALLEXCEPT(Produk, Produk[kategori]) mempertahankan filter kategori yang ada', () => {
    const rows = run([K.kategori, K.nama], ['CALCULATE([Total Penjualan], ALLEXCEPT(Produk, Produk[kategori]))']);
    // Hanya kombinasi kategori–nama yang ada di Produk (auto-exist), ditambah baris BLANK produk yatim.
    expect(rows).toEqual([
      ['Elektronik', 'Laptop', 50],
      ['Elektronik', 'Ponsel', 50],
      ['Pakaian', 'Celana', 10],
      ['Pakaian', 'Kemeja', 10],
      [null, null, 7],
    ]);
    // Tanpa filter pada kategori (kunci hanya nama), ALLEXCEPT menghapus semua filter produk (DAX).
    expect(run([K.nama], ['CALCULATE([Total Penjualan], ALLEXCEPT(Produk, Produk[kategori]))']).map((r) => r[1])).toEqual([67, 67, 67, 67]);
  });

  it('ALL(Produk) + VALUES(Produk[kategori]) = himpunan kategori yang terlihat', () => {
    const rows = run([K.nama], ['CALCULATE([Total Penjualan], ALL(Produk), VALUES(Produk[kategori]))']);
    expect(rows).toEqual([
      ['Celana', 10],
      ['Kemeja', 10],
      ['Laptop', 50],
      ['Ponsel', 50],
    ]);
  });

  it('ALLSELECTED(): porsi terhadap total visual dengan slicer tetap berlaku', () => {
    // Slicer pulau = Jawa: total 57 (Jakarta 32 + Surabaya 25).
    const rows = round(run([K.kategori], ['DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALLSELECTED()))'], [jawa]));
    expect(rows).toEqual([
      ['Elektronik', Math.round((40 / 57) * 1e6) / 1e6],
      ['Pakaian', Math.round((10 / 57) * 1e6) / 1e6],
      [null, Math.round((7 / 57) * 1e6) / 1e6],
    ]);
    // ALL() mengabaikan slicer: penyebut 67.
    const all = round(run([K.kategori], ['DIVIDE([Total Penjualan], CALCULATE([Total Penjualan], ALL()))'], [jawa]));
    expect(all[0]).toEqual(['Elektronik', Math.round((40 / 67) * 1e6) / 1e6]);
  });

  it('ALLSELECTED(kolom) hanya melepas pengelompokan kolom itu', () => {
    const rows = run([K.pulau, K.kategori], ['CALCULATE([Total Penjualan], ALLSELECTED(Produk[kategori]))'], [jawa]);
    expect(rows).toEqual([
      ['Jawa', 'Elektronik', 57],
      ['Jawa', 'Pakaian', 57],
    ]);
  });

  it('ALLSELECTED() memulihkan slicer walau CALCULATE luar menimpa filternya', () => {
    expect(run([], ['CALCULATE(CALCULATE([Total Penjualan], ALLSELECTED()), Toko[pulau] = "Sumatra")'], [jawa])).toEqual([[57]]);
  });
});

describe('SELECTEDVALUE, HASONEVALUE, VALUES, ISBLANK', () => {
  it('SELECTEDVALUE dan HASONEVALUE per baris dan di total', () => {
    const rows = run([K.kategori], ['[Total Penjualan]', 'SELECTEDVALUE(Produk[kategori], "Banyak")', 'HASONEVALUE(Produk[kategori])']);
    expect(rows).toEqual([
      ['Elektronik', 50, 'Elektronik', true],
      ['Pakaian', 10, 'Pakaian', true],
      [null, 7, 'Banyak', false],
    ]);
    expect(run([], ['SELECTEDVALUE(Produk[kategori], "Banyak")', 'HASONEVALUE(Produk[kategori])', 'SELECTEDVALUE(Produk[kategori])'])).toEqual([
      ['Banyak', false, null],
    ]);
  });

  it('SELECTEDVALUE kolom dimensi dari baris produk', () => {
    const rows = run([K.nama], ['SELECTEDVALUE(Produk[kategori])']);
    expect(rows).toEqual([
      ['Celana', 'Pakaian'],
      ['Kemeja', 'Pakaian'],
      ['Laptop', 'Elektronik'],
      ['Ponsel', 'Elektronik'],
    ]);
  });

  it('COUNTROWS(VALUES(...)) dan VALUES sebagai nilai tunggal', () => {
    expect(run([], ['COUNTROWS(VALUES(Produk[kategori]))', 'COUNTROWS(VALUES(Penjualan[id_toko]))'])).toEqual([[2, 4]]);
    expect(run([K.kategori], ['VALUES(Produk[kategori])'])).toEqual([
      ['Elektronik', 'Elektronik'],
      ['Pakaian', 'Pakaian'],
    ]);
    // Lebih dari satu nilai di tempat yang membutuhkan satu nilai → galat saat dijalankan (seperti DAX).
    expect(() => run([], ['VALUES(Produk[kategori])'])).toThrowError(MULTIPLE_VALUES_ERROR);
  });

  it('ISBLANK pada measure', () => {
    const none: ColumnFilter = { target: K.kota, predicate: { kind: 'in', values: ['Tidak Ada'] } };
    expect(run([], ['ISBLANK([Total Penjualan])'], [none])).toEqual([[true]]);
    expect(run([], ['ISBLANK([Total Penjualan])'])).toEqual([[false]]);
    expect(run([K.kategori], ['[Total Penjualan]', 'IF(ISBLANK(CALCULATE([Total Penjualan], Toko[kota] = "Medan")), "kosong", "ada")'])).toEqual([
      ['Elektronik', 50, 'ada'],
      ['Pakaian', 10, 'kosong'],
      [null, 7, 'kosong'],
    ]);
  });
});
