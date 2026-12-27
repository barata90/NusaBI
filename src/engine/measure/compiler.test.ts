import { describe, expect, it } from 'vitest';
import { MODEL } from '../../test/fixtures';
import { CANONICAL, MeasureCompiler, columnRefText, measureRefText } from './compiler';
import { MeasureError } from './errors';

function compile(expr: string, selfId?: string) {
  return new MeasureCompiler(MODEL).compile(expr, selfId);
}

function errorOf(expr: string, selfId?: string): MeasureError {
  try {
    compile(expr, selfId);
  } catch (e) {
    if (e instanceof MeasureError) return e;
    throw e;
  }
  throw new Error(`tidak ada galat untuk: ${expr}`);
}

describe('kompilator measure: atom', () => {
  it('SUM menjadi satu atom pada tabel rumahnya', () => {
    const c = compile('SUM(Penjualan[nilai])');
    expect(c.atoms).toHaveLength(1);
    expect(c.atoms[0]).toMatchObject({ homeTableId: 'penjualan', agg: 'sum', layers: [] });
    expect(c.type).toBe('number');
  });

  it('nama tabel, kolom, dan fungsi tidak peka huruf besar/kecil', () => {
    const c = compile("sum('penjualan'[NILAI])");
    expect(c.atoms[0]!.value!.render(CANONICAL)).toContain('"nilai"');
  });

  it('referensi measure di-inline dan atom yang sama dipakai ulang', () => {
    const c = compile('[Total Penjualan] + [Total Penjualan] * 2');
    expect(c.atoms).toHaveLength(1);
  });

  it('measure dari dua tabel fakta menghasilkan dua atom', () => {
    const c = compile('[Realisasi]');
    expect(c.atoms.map((a) => a.homeTableId).sort()).toEqual(['penjualan', 'target']);
  });

  it('CALCULATE menambah lapisan konteks pada atom', () => {
    const c = compile('CALCULATE(SUM(Penjualan[nilai]), Produk[kategori] = "Elektronik", ALL(Toko))');
    const layers = c.atoms[0]!.layers;
    expect(layers).toHaveLength(1);
    expect(layers[0]!.removals).toEqual([{ kind: 'table', tableId: 'toko' }]);
    expect(layers[0]!.filters[0]).toMatchObject({ tableId: 'produk', columns: ['kategori'], keep: false });
  });

  it('KEEPFILTERS menandai filter agar tidak menimpa', () => {
    const c = compile('CALCULATE([Total Penjualan], KEEPFILTERS(Produk[kategori] = "Pakaian"))');
    expect(c.atoms[0]!.layers[0]!.filters[0]!.keep).toBe(true);
  });

  it('REMOVEFILTERS tanpa argumen menghapus semua filter', () => {
    const c = compile('CALCULATE([Total Penjualan], REMOVEFILTERS())');
    expect(c.atoms[0]!.layers[0]!.removals).toEqual([{ kind: 'all' }]);
  });

  it('SUMX dengan RELATED merujuk kolom dimensi', () => {
    const c = compile('SUMX(Penjualan, Penjualan[qty] * RELATED(Produk[harga]))');
    const cols = c.atoms[0]!.value!.cols.map((x) => x.tableId).sort();
    expect(cols).toEqual(['penjualan', 'produk']);
  });

  it('[kolom] di dalam iterator dibaca sebagai kolom tabel yang diiterasi', () => {
    const c = compile('SUMX(Penjualan, [qty] * 2)');
    expect(c.atoms[0]!.value!.cols).toEqual([{ tableId: 'penjualan', column: 'qty' }]);
  });

  it('IF dengan cabang teks dan angka diseragamkan menjadi teks', () => {
    const c = compile('IF([Total Penjualan] > 10, "Tinggi", 0)');
    expect(c.type).toBe('text');
  });

  it('perbandingan dengan BLANK() menjadi IS NULL', () => {
    const c = compile('IF([Total Penjualan] = BLANK(), 1, 2)');
    expect(c.frag.render({ col: () => 'x', atom: () => 'A' })).toContain('A IS NULL');
  });
});

describe('kompilator measure: galat yang jelas', () => {
  const cases: Array<[string, string, Record<string, unknown>?]> = [
    ['SUM(Penjualn[nilai])', 'unknownTable', { table: 'Penjualn' }],
    ['SUM(Penjualan[nilaii])', 'unknownColumn', { column: 'nilaii' }],
    ['[Tidak Ada]', 'unknownMeasure', { name: 'Tidak Ada' }],
    ['JUMLAH(Penjualan[nilai])', 'unknownFunction', { name: 'JUMLAH' }],
    ['DIVIDE(1)', 'wrongArgCount', { name: 'DIVIDE', min: 2, max: 3, found: 1 }],
    ['SUM(Penjualan)', 'expectedColumn'],
    ['COUNTROWS(Penjualan[id])', 'expectedTable'],
    ['SUM(Produk[nama])', 'expectedNumeric'],
    ['Penjualan[nilai] * 2', 'columnOutsideRowContext'],
    ['SUMX(Penjualan, SUM(Penjualan[nilai]))', 'aggregateInRowContext'],
    ['SUMX(Penjualan, [Total Penjualan])', 'measureInRowContext'],
    ['SUMX(Penjualan, Produk[harga])', 'columnNotInRowContext'],
    ['SUMX(Produk, RELATED(Penjualan[qty]))', 'relatedNotReachable'],
    ['CALCULATE([Total Penjualan], Produk[kategori] = "A" && Toko[kota] = "B")', 'filterMultipleTables'],
    ['CALCULATE([Total Penjualan], 1 = 1)', 'filterNeedsColumn'],
    ['CALCULATE([Total Penjualan], Produk[kategori] = [Target])', 'measureInRowContext'],
    ['ALL(Produk)', 'invalidFilterArgument'],
    ['Produk', 'tableAsValue'],
    ['[Total Penjualan] > "abc"', 'incompatibleTypes'],
    ['[Siklus A]', 'circularReference'],
    ['"a" * 2', 'expectedNumeric'],
  ];

  it.each(cases)('%s → %s', (expr, code, params) => {
    const e = errorOf(expr);
    expect(e.code).toBe(code);
    if (params) expect(e.params).toMatchObject(params);
  });

  it('referensi diri langsung terdeteksi sebagai siklus', () => {
    expect(errorOf('[Total Penjualan] + 1', 'm_sales').code).toBe('circularReference');
  });

  it('rentang galat menunjuk bagian ekspresi yang salah', () => {
    const e = errorOf('1 + SUM(Penjualan[nilaii])');
    expect(e.span).toEqual({ start: 8, end: 25 });
  });
});

describe('teks referensi', () => {
  it('mengutip nama tabel yang mengandung spasi', () => {
    expect(columnRefText('Target Toko', 'target')).toBe("'Target Toko'[target]");
    expect(columnRefText('Penjualan', 'a]b')).toBe('Penjualan[a]]b]');
    expect(measureRefText('Laba [kotor]')).toBe('[Laba [kotor]]]');
  });

  it('teks yang dihasilkan dapat dikompilasi kembali', () => {
    expect(() => compile(`SUM(${columnRefText('Target Toko', 'target')})`)).not.toThrow();
  });
});

describe('perbandingan tanggal dengan teks (T22)', () => {
  it('teks yang bukan tanggal ditolak saat validasi; tanggal ISO tetap diterima', () => {
    expect(errorOf('CALCULATE([Total Penjualan], Penjualan[tanggal] > "kemarin")')).toMatchObject({ code: 'invalidDateText', params: { value: 'kemarin' } });
    expect(errorOf('IF(MAX(Penjualan[tanggal]) > "31/01/2024", 1, 0)')).toMatchObject({ code: 'invalidDateText' });
    expect(() => compile('CALCULATE([Total Penjualan], Penjualan[tanggal] >= "2024-01-31")')).not.toThrow();
    expect(() => compile('IF(MAX(Penjualan[tanggal]) > "2024-01-31 08:00", 1, 0)')).not.toThrow();
  });
});

describe('kompilator measure: aturan kelompok kecil', () => {
  const guarded = { ...MODEL.measures[0]!, id: 'terjaga', name: 'Terjaga', expression: 'AVERAGE(Penjualan[nilai])', smallest: { of: MODEL.measures[0]!.id, min: 10 } };
  const model = { ...MODEL, measures: [...MODEL.measures, guarded] };

  it('membungkus measure dengan syarat jumlah orang', () => {
    const plain = new MeasureCompiler(model).compile(`IF([${MODEL.measures[0]!.name}] >= 10, AVERAGE(Penjualan[nilai]))`);
    const c = new MeasureCompiler(model).compileMeasure(guarded);
    expect(c.frag.render(CANONICAL)).toBe(plain.frag.render(CANONICAL));
    expect(c.atoms.length).toBeGreaterThan(1);
  });

  it('measure tanpa aturan tidak berubah', () => {
    const { smallest: _rule, ...free } = guarded;
    expect(new MeasureCompiler(model).compileMeasure(free).atoms).toHaveLength(1);
  });
});
