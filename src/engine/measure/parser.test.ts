import { describe, expect, it } from 'vitest';
import { MeasureError } from './errors';
import { tokenize } from './lexer';
import { parseMeasure } from './parser';

function errorOf(fn: () => unknown): MeasureError {
  try {
    fn();
  } catch (e) {
    if (e instanceof MeasureError) return e;
    throw e;
  }
  throw new Error('tidak ada galat');
}

describe('lexer', () => {
  it('mengenali referensi kolom, string, dan komentar', () => {
    const tokens = tokenize(`'Data Penjualan'[Nilai Bersih] // komentar\n + "a""b" -- lagi\n/* blok */ [x]]y]`);
    expect(tokens.map((t) => [t.type, t.value])).toEqual([
      ['quoted', 'Data Penjualan'],
      ['bracket', 'Nilai Bersih'],
      ['op', '+'],
      ['string', 'a"b'],
      ['bracket', 'x]y'],
      ['eof', ''],
    ]);
  });

  it('menerima titik koma sebagai pemisah argumen', () => {
    expect(tokenize('DIVIDE(1; 2)').filter((t) => t.type === 'comma')).toHaveLength(1);
  });

  it('melaporkan string yang tidak ditutup beserta posisinya', () => {
    const e = errorOf(() => tokenize('SUM(T[a]) & "abc'));
    expect(e.code).toBe('unterminatedString');
    expect(e.span.start).toBe(12);
  });

  it('melaporkan karakter tidak dikenal', () => {
    const e = errorOf(() => tokenize('1 # 2'));
    expect(e.code).toBe('unexpectedChar');
    expect(e.params.char).toBe('#');
  });
});

describe('parser', () => {
  it('mengikuti presedensi operator DAX', () => {
    const ast = parseMeasure('1 + 2 * 3 ^ 2');
    expect(ast).toMatchObject({
      type: 'binary',
      op: '+',
      left: { type: 'number', value: 1 },
      right: { type: 'binary', op: '*', right: { type: 'binary', op: '^' } },
    });
  });

  it('tanda negatif berlaku setelah pangkat (-2^2 = -(2^2))', () => {
    expect(parseMeasure('-2^2')).toMatchObject({ type: 'unary', op: '-', operand: { type: 'binary', op: '^' } });
  });

  it('&& lebih kuat dari ||', () => {
    expect(parseMeasure('a[x] = 1 || a[y] = 2 && a[z] = 3')).toMatchObject({
      type: 'binary',
      op: '||',
      right: { type: 'binary', op: '&&' },
    });
  });

  it('mem-parse pemanggilan fungsi bertingkat dan nama fungsi menjadi huruf besar', () => {
    const ast = parseMeasure('calculate(sum(Penjualan[nilai]), ALL(Produk), Produk[kategori] IN {"A", "B"})');
    expect(ast).toMatchObject({
      type: 'call',
      name: 'CALCULATE',
      args: [
        { type: 'call', name: 'SUM', args: [{ type: 'column', table: 'Penjualan', column: 'nilai' }] },
        { type: 'call', name: 'ALL', args: [{ type: 'table', table: 'Produk' }] },
        { type: 'in', operand: { type: 'column' }, list: [{ value: 'A' }, { value: 'B' }] },
      ],
    });
  });

  it('mengenali NOT sebagai operator dan sebagai fungsi', () => {
    expect(parseMeasure('NOT T[a] = 1')).toMatchObject({ type: 'unary', op: 'NOT' });
    expect(parseMeasure('NOT(T[a] = 1)')).toMatchObject({ type: 'call', name: 'NOT' });
  });

  it('TRUE/FALSE tanpa kurung adalah literal boolean', () => {
    expect(parseMeasure('TRUE')).toMatchObject({ type: 'boolean', value: true });
  });

  it('menolak ekspresi kosong', () => {
    expect(errorOf(() => parseMeasure('  // hanya komentar')).code).toBe('emptyExpression');
  });

  it('melaporkan kurung tutup yang hilang di akhir ekspresi', () => {
    const e = errorOf(() => parseMeasure('SUM(Penjualan[nilai]'));
    expect(e.code).toBe('unexpectedEnd');
    expect(e.params.expected).toBe(')');
  });

  it('melaporkan token tak terduga beserta posisinya', () => {
    const e = errorOf(() => parseMeasure('SUM(Penjualan[nilai])) + 1'));
    expect(e.code).toBe('unexpectedToken');
    expect(e.span).toEqual({ start: 21, end: 22 });
  });

  it('melaporkan operator tanpa operand kanan', () => {
    expect(errorOf(() => parseMeasure('1 +')).code).toBe('unexpectedEnd');
  });

  it('IN harus diikuti daftar { … }', () => {
    expect(errorOf(() => parseMeasure('T[a] IN "x"')).code).toBe('expectedToken');
  });
});
