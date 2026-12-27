import { beforeAll, describe, expect, it } from 'vitest';
import { MeasureCompiler } from '../engine/measure/compiler';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { FIXTURE_SQL, MODEL } from '../test/fixtures';
import type { ColumnFilter, FieldTarget, Scalar } from './filters';
import { PlanError, QueryPlanner, type PlanRequest } from './planner';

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
  tahun: { tableId: 'penjualan', column: 'tanggal', datePart: 'year' } as FieldTarget,
  bulan: { tableId: 'penjualan', column: 'tanggal', datePart: 'month' } as FieldTarget,
};

function run(
  keys: FieldTarget[],
  measures: string[],
  filters: ColumnFilter[] = [],
  extra: Partial<PlanRequest> = {},
): Scalar[][] {
  const compiler = new MeasureCompiler(MODEL);
  const compiled = measures.map((m) => compiler.compile(m));
  const planner = new QueryPlanner(compiler.graph);
  const plan = planner.plan({ keys, measures: compiled, filters, ...extra });
  return db.run(plan.sql).rows;
}

const round = (rows: Scalar[][]) =>
  rows.map((r) => r.map((v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v)));

describe('agregasi dasar tanpa kunci (card)', () => {
  it('SUM, COUNTROWS, AVERAGE, MIN, MAX, COUNT', () => {
    const rows = run(
      [],
      [
        'SUM(Penjualan[nilai])',
        'COUNTROWS(Penjualan)',
        'AVERAGE(Penjualan[nilai])',
        'MIN(Penjualan[nilai])',
        'MAX(Penjualan[tanggal])',
        'COUNT(Penjualan[nilai])',
      ],
    );
    expect(round(rows)).toEqual([[67, 7, 11.166667, 5, '2024-04-05', 6]]);
  });

  it('DISTINCTCOUNT menghitung BLANK sebagai satu nilai (semantik DAX)', () => {
    expect(run([], ['DISTINCTCOUNT(Penjualan[id_toko])', 'DISTINCTCOUNTNOBLANK(Penjualan[id_toko])'])).toEqual([[4, 3]]);
  });

  it('MEDIAN, PERCENTILE.INC, simpangan baku, dan ragam (dihitung manual dari 5, 7, 10, 10, 15, 20)', () => {
    const rows = run([], ['MEDIAN(Penjualan[nilai])', 'PERCENTILE.INC(Penjualan[nilai], 0.9)', 'STDEV.S(Penjualan[nilai])', 'STDEV.P(Penjualan[nilai])', 'VAR.S(Penjualan[nilai])', 'VAR.P(Penjualan[nilai])']);
    expect(round(rows)).toEqual([[10, 17.5, 5.492419, 5.01387, 30.166667, 25.138889]]);
  });

  it('fungsi statistik per baris, dengan RELATED, dan per nilai kolom', () => {
    // Baris: qty × harga = 20, 5, 10, 10, 15, (tanpa harga), 4. Kota: Jakarta 32, Surabaya 25, Medan 10.
    expect(run([], ['MEDIANX(Penjualan, Penjualan[qty] * RELATED(Produk[harga]))', 'PERCENTILEX.INC(Penjualan, Penjualan[qty], 0.5)', 'MEDIANX(VALUES(Toko[kota]), [Total Penjualan])'])).toEqual([[10, 2, 25]]);
    expect(run([K.kategori], ['MEDIAN(Penjualan[nilai])'], [], { sort: [{ kind: 'key', index: 0, dir: 'asc' }] })).toEqual([['Elektronik', 12.5], ['Pakaian', 10], [null, 7]]);
  });

  it('fungsi statistik di dalam YTD memakai baris yang tepat, bukan jumlah parsial', () => {
    expect(round(run([K.tahun], ['MEDIAN(Penjualan[nilai])', 'CALCULATE(STDEV.S(Penjualan[nilai]), Produk[kategori] = "Elektronik")'], [], { sort: [{ kind: 'key', index: 0, dir: 'asc' }] }))).toEqual([[2023, 15, null], [2024, 10, 7.637626]]);
  });

  it('bagian persentil harus angka tetap dari 0 sampai 1', () => {
    for (const bad of ['PERCENTILE.INC(Penjualan[nilai], 90)', 'PERCENTILE.INC(Penjualan[nilai], [Total Penjualan])', 'PERCENTILE.INC(Penjualan[nilai])']) expect(() => run([], [bad]), bad).toThrow('percentileShare');
  });

  it('agregasi atas nol baris menghasilkan BLANK, bukan 0', () => {
    const filters: ColumnFilter[] = [{ target: K.kota, predicate: { kind: 'in', values: ['Tidak Ada'] } }];
    expect(run([], ['SUM(Penjualan[nilai])', 'COUNTROWS(Penjualan)'], filters)).toEqual([[null, null]]);
  });

  it('DIVIDE aman terhadap pembagian dengan nol', () => {
    expect(run([], ['DIVIDE(1, 0)', 'DIVIDE(1, 0, 99)', 'DIVIDE(7, 2)', '1 / 0'])).toEqual([[null, 99, 3.5, null]]);
  });

  it('SUMX dengan RELATED', () => {
    expect(run([], ['SUMX(Penjualan, Penjualan[qty] * RELATED(Produk[harga]))'])).toEqual([[64]]);
  });

  it('aritmetika BLANK mengikuti DAX: BLANK + 5 = 5, BLANK * 5 = BLANK', () => {
    const filters: ColumnFilter[] = [{ target: K.kota, predicate: { kind: 'in', values: ['Tidak Ada'] } }];
    expect(run([], ['[Total Penjualan] + 5', '[Total Penjualan] * 5', 'BLANK() + BLANK()'], filters, { includeEmpty: true })).toEqual([
      [5, null, null],
    ]);
  });
});

describe('pengelompokan melalui relasi', () => {
  it('total per kategori, termasuk baris BLANK dari kunci yatim', () => {
    const rows = run([K.kategori], ['[Total Penjualan]', '[Jumlah Transaksi]']);
    expect(rows).toEqual([
      ['Elektronik', 50, 4],
      ['Pakaian', 10, 2],
      [null, 7, 1],
    ]);
  });

  it('produk tanpa penjualan tidak muncul (semua measure BLANK)', () => {
    const rows = run([K.nama], ['[Total Penjualan]']);
    expect(rows.map((r) => r[0])).not.toContain('Celana');
  });

  it('dua tabel fakta berbagi dimensi Toko', () => {
    const rows = round(run([K.kota], ['[Total Penjualan]', '[Target]', '[Realisasi]']));
    expect(rows).toEqual([
      ['Jakarta', 32, 30, 1.066667],
      ['Medan', 10, 10, 1],
      ['Surabaya', 25, 20, 1.25],
    ]);
  });

  it('dimensi yang tidak terhubung ke suatu fakta membuat nilai measure berulang', () => {
    // Target tidak berelasi dengan Produk, sehingga nilainya sama untuk setiap kategori (perilaku Power BI).
    const rows = run([K.kategori], ['[Target]']);
    expect(rows).toEqual([
      ['Elektronik', 60],
      ['Pakaian', 60],
    ]);
  });

  it('kunci dari dua dimensi berbeda', () => {
    const rows = run([K.pulau, K.kategori], ['[Total Penjualan]']);
    expect(rows).toEqual([
      ['Jawa', 'Elektronik', 40],
      ['Jawa', 'Pakaian', 10],
      ['Jawa', null, 7],
      ['Sumatra', 'Elektronik', 10],
    ]);
  });

  it('hierarki tanggal (tahun → bulan)', () => {
    const rows = run([K.tahun, K.bulan], ['[Total Penjualan]']);
    expect(rows).toEqual([
      [2023, 12, 15],
      [2024, 1, 25],
      [2024, 2, 17],
      [2024, 4, 10],
    ]);
  });
});

describe('propagasi filter (slicer / cross-filter)', () => {
  it('filter dimensi mengalir ke fakta', () => {
    const filters: ColumnFilter[] = [{ target: K.pulau, predicate: { kind: 'in', values: ['Jawa'] } }];
    expect(run([], ['[Total Penjualan]', '[Target]'], filters)).toEqual([[57, 50]]);
  });

  it('filter pada fakta tidak mengalir ke fakta lain (arah tunggal)', () => {
    const filters: ColumnFilter[] = [{ target: K.tahun, predicate: { kind: 'in', values: [2024] } }];
    expect(run([], ['[Total Penjualan]', '[Target]'], filters)).toEqual([[52, 60]]);
  });

  it('filter fakta tidak mengalir ke dimensi', () => {
    const filters: ColumnFilter[] = [{ target: K.tahun, predicate: { kind: 'in', values: [2023] } }];
    expect(run([], ['COUNTROWS(Produk)'], filters)).toEqual([[4]]);
  });

  it('BLANK dapat dipilih secara eksplisit', () => {
    const filters: ColumnFilter[] = [{ target: K.kategori, predicate: { kind: 'in', values: [null] } }];
    expect(run([], ['[Total Penjualan]'], filters)).toEqual([[7]]);
  });

  it('notIn mempertahankan baris BLANK', () => {
    const filters: ColumnFilter[] = [{ target: K.kategori, predicate: { kind: 'notIn', values: ['Elektronik'] } }];
    expect(run([], ['[Total Penjualan]'], filters)).toEqual([[17]]);
  });

  it('rentang tanggal inklusif', () => {
    const filters: ColumnFilter[] = [
      { target: { tableId: 'penjualan', column: 'tanggal' }, predicate: { kind: 'range', min: '2024-01-20', max: '2024-02-10' } },
    ];
    expect(run([], ['[Total Penjualan]'], filters)).toEqual([[15]]);
  });

  it('rentang angka', () => {
    const filters: ColumnFilter[] = [
      { target: { tableId: 'penjualan', column: 'qty' }, predicate: { kind: 'range', min: 2, max: 3 } },
    ];
    expect(run([], ['[Total Penjualan]', '[Jumlah Transaksi]'], filters)).toEqual([[35, 3]]);
  });
});

describe('CALCULATE', () => {
  it('filter boolean menimpa kunci pada kolom yang sama', () => {
    const rows = run([K.kategori], ['[Total Penjualan]', '[Penjualan Elektronik]']);
    expect(rows).toEqual([
      ['Elektronik', 50, 50],
      ['Pakaian', 10, 50],
      [null, 7, 50],
    ]);
  });

  it('filter boolean berlaku bersama kunci dari dimensi lain', () => {
    expect(run([K.kota], ['[Penjualan Elektronik]'])).toEqual([
      ['Jakarta', 25],
      ['Medan', 10],
      ['Surabaya', 15],
    ]);
  });

  it('KEEPFILTERS memotong (intersect) alih-alih menimpa', () => {
    const rows = run([K.kategori], ['[Total Penjualan]', 'CALCULATE([Total Penjualan], KEEPFILTERS(Produk[kategori] = "Elektronik"))']);
    expect(rows).toEqual([
      ['Elektronik', 50, 50],
      ['Pakaian', 10, null],
      [null, 7, null],
    ]);
  });

  it('ALL(tabel) menghitung porsi terhadap total', () => {
    const rows = round(run([K.kategori], ['[Porsi]']));
    expect(rows).toEqual([
      ['Elektronik', 0.746269],
      ['Pakaian', 0.149254],
      [null, 0.104478],
    ]);
  });

  it('ALL(tabel) tetap menghormati filter dari dimensi lain', () => {
    const filters: ColumnFilter[] = [{ target: K.pulau, predicate: { kind: 'in', values: ['Sumatra'] } }];
    expect(run([K.kategori], ['[Porsi]'], filters)).toEqual([['Elektronik', 1]]);
  });

  it('ALL(fakta) menghapus filter dimensinya juga (tabel diperluas)', () => {
    const filters: ColumnFilter[] = [{ target: K.pulau, predicate: { kind: 'in', values: ['Sumatra'] } }];
    expect(run([], ['CALCULATE([Total Penjualan], ALL(Penjualan))'], filters)).toEqual([[67]]);
  });

  it('ALL(kolom) hanya menghapus filter kolom tersebut', () => {
    const filters: ColumnFilter[] = [
      { target: K.pulau, predicate: { kind: 'in', values: ['Jawa'] } },
      { target: K.kategori, predicate: { kind: 'in', values: ['Elektronik'] } },
    ];
    expect(run([], ['CALCULATE([Total Penjualan], ALL(Produk[kategori]))'], filters)).toEqual([[57]]);
  });

  it('CALCULATE bertingkat: lapisan dalam menimpa lapisan luar', () => {
    const expr = 'CALCULATE(CALCULATE([Total Penjualan], Produk[kategori] = "Pakaian"), Produk[kategori] = "Elektronik")';
    expect(run([], [expr])).toEqual([[10]]);
  });

  it('filter IN dan || pada satu tabel', () => {
    expect(
      run([], [
        'CALCULATE([Total Penjualan], Toko[kota] IN {"Jakarta", "Medan"})',
        'CALCULATE([Total Penjualan], Toko[kota] = "Jakarta" || Toko[kota] = "Medan")',
      ]),
    ).toEqual([[42, 42]]);
  });

  it('filter CALCULATE pada tabel yang tidak terhubung diabaikan', () => {
    expect(run([], ['CALCULATE([Target], Produk[kategori] = "Pakaian")'])).toEqual([[60]]);
  });
});

describe('fungsi skalar', () => {
  it('IF dan SWITCH per baris kunci (baris kota BLANK ikut tampil karena IF tidak BLANK)', () => {
    const rows = run([K.kota], [
      'IF([Total Penjualan] > 30, "Tinggi", "Rendah")',
      'SWITCH(TRUE(), [Total Penjualan] >= 30, "A", [Total Penjualan] >= 20, "B", "C")',
    ]);
    expect(rows).toEqual([
      ['Jakarta', 'Tinggi', 'A'],
      ['Medan', 'Rendah', 'C'],
      ['Surabaya', 'Rendah', 'B'],
      [null, 'Rendah', 'C'],
    ]);
  });

  it('ROUND, ABS, MOD, INT, POWER', () => {
    expect(run([], ['ROUND(2.345, 2)', 'ABS(-3)', 'MOD(-7, 3)', 'INT(-2.5)', 'POWER(2, 10)', 'ROUNDUP(1.21, 1)', 'ROUNDDOWN(-1.29, 1)'])).toEqual([
      [2.35, 3, 2, -3, 1024, 1.3, -1.2],
    ]);
  });

  it('teks & penggabungan', () => {
    expect(run([], ['"Total: " & [Jumlah Transaksi]', 'UPPER("abc")', 'LEN("abcd")'])).toEqual([['Total: 7', 'ABC', 4]]);
  });
});

describe('visual tanpa measure', () => {
  it('nilai unik dari satu tabel', () => {
    expect(run([K.kategori], [])).toEqual([['Elektronik'], ['Pakaian']]);
  });

  it('kombinasi dari dua dimensi lewat tabel fakta penghubung', () => {
    expect(run([K.pulau, K.kategori], [])).toEqual([
      ['Jawa', 'Elektronik'],
      ['Jawa', 'Pakaian'],
      ['Jawa', null],
      ['Sumatra', 'Elektronik'],
      [null, 'Pakaian'],
    ]);
  });

  it('galat bila tidak ada tabel penghubung', () => {
    const compiler = new MeasureCompiler({ ...MODEL, relationships: [] });
    const planner = new QueryPlanner(compiler.graph);
    expect(() => planner.plan({ keys: [K.kategori, K.kota], measures: [], filters: [] })).toThrow(PlanError);
  });
});

describe('urutan dan batas', () => {
  it('urut berdasarkan measure menurun lalu batasi', () => {
    const rows = run([K.kota], ['[Total Penjualan]'], [], { sort: [{ kind: 'measure', index: 0, dir: 'desc' }], limit: 2 });
    expect(rows).toEqual([
      ['Jakarta', 32],
      ['Surabaya', 25],
    ]);
  });
});
