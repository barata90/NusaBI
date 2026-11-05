import { describe, expect, it } from 'vitest';
import { renderPredicate, sqlLiteral, targetExpr } from './filters';

describe('literal SQL sesuai tipe', () => {
  it('meng-escape teks', () => {
    expect(sqlLiteral("D'Arc", 'text')).toBe("'D''Arc'");
  });

  it('tanggal dari string ISO maupun epoch ms', () => {
    expect(sqlLiteral('2024-03-01', 'date')).toBe("DATE '2024-03-01'");
    expect(sqlLiteral(Date.UTC(2024, 2, 1), 'date')).toBe("DATE '2024-03-01'");
    expect(sqlLiteral('bukan tanggal', 'date')).toBeNull();
  });

  it('angka tidak valid ditolak', () => {
    expect(sqlLiteral('abc', 'integer')).toBeNull();
    expect(sqlLiteral('12', 'integer')).toBe('12');
  });
});

describe('predikat filter', () => {
  it('IN dengan BLANK', () => {
    expect(renderPredicate({ kind: 'in', values: ['A', null] }, 'x', 'text')).toBe("(x IN ('A') OR x IS NULL)");
  });

  it('IN kosong tidak meloloskan baris apa pun', () => {
    expect(renderPredicate({ kind: 'in', values: [] }, 'x', 'text')).toBe('FALSE');
  });

  it('NOT IN tanpa BLANK tetap meloloskan BLANK', () => {
    expect(renderPredicate({ kind: 'notIn', values: ['A'] }, 'x', 'text')).toBe("(NOT COALESCE((x IN ('A')), FALSE))");
  });

  it('rentang datetime dengan batas atas tanggal mencakup seluruh hari', () => {
    expect(renderPredicate({ kind: 'range', min: '2024-01-01', max: '2024-01-31' }, 'ts', 'datetime')).toBe(
      "(ts >= TIMESTAMP '2024-01-01 00:00:00' AND ts < TIMESTAMP '2024-01-31 00:00:00' + INTERVAL 1 DAY)",
    );
  });

  it('rentang terbuka di satu sisi', () => {
    expect(renderPredicate({ kind: 'range', min: 10 }, 'v', 'decimal')).toBe('(v >= 10)');
    expect(renderPredicate({ kind: 'range' }, 'v', 'decimal')).toBe('TRUE');
  });

  it('ekspresi bagian tanggal', () => {
    expect(targetExpr({ tableId: 't', column: 'd', datePart: 'quarter' }, 't0."d"')).toBe('quarter(t0."d")');
  });
});
