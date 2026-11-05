import { describe, expect, it } from 'vitest';
import { renameInExpression } from './rename';

describe('ganti nama di ekspresi', () => {
  it('mengganti nama tabel tanpa menyentuh string dan fungsi', () => {
    expect(renameInExpression('SUM(Penjualan[nilai]) & "Penjualan"', 'table', 'Penjualan', 'Data Jual')).toBe(
      `SUM('Data Jual'[nilai]) & "Penjualan"`,
    );
    expect(renameInExpression("COUNTROWS('penjualan')", 'table', 'Penjualan', 'Jual')).toBe('COUNTROWS(Jual)');
  });

  it('mengganti referensi measure tetapi tidak kolom bernama sama', () => {
    expect(renameInExpression('[Total] + Penjualan[Total]', 'measure', 'Total', 'Total Bersih')).toBe(
      '[Total Bersih] + Penjualan[Total]',
    );
  });

  it('ekspresi rusak dikembalikan apa adanya', () => {
    expect(renameInExpression('SUM("abc', 'table', 'abc', 'x')).toBe('SUM("abc');
  });
});
