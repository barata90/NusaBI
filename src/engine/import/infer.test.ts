import { describe, expect, it } from 'vitest';
import { arrowToResult } from '../result';
import { buildArrowTable, cleanColumnNames, inferColumnType, inferColumns } from './infer';

describe('inferensi tipe kolom', () => {
  it('bilangan bulat vs desimal', () => {
    expect(inferColumnType([1, 2, null, 3])).toBe('integer');
    expect(inferColumnType([1, 2.5])).toBe('decimal');
    expect(inferColumnType([2 ** 60])).toBe('decimal');
    expect(inferColumnType([10n, 20n])).toBe('integer');
  });

  it('nilai bercampur menjadi teks agar tidak ada data hilang', () => {
    expect(inferColumnType([1, 'dua', 3])).toBe('text');
    expect(inferColumnType([true, 1])).toBe('text');
  });

  it('tanggal: tengah malam UTC → date, selain itu datetime', () => {
    expect(inferColumnType([new Date(Date.UTC(2024, 0, 1)), null])).toBe('date');
    expect(inferColumnType([new Date(Date.UTC(2024, 0, 1, 10, 30))])).toBe('datetime');
  });

  it('string ISO dikenali sebagai tanggal', () => {
    expect(inferColumnType(['2024-01-02', '2024-12-31'])).toBe('date');
    expect(inferColumnType(['2024-01-02T10:00:00Z', '2024-01-03'])).toBe('datetime');
    expect(inferColumnType(['02/01/2024'])).toBe('text');
  });

  it('kolom kosong seluruhnya menjadi teks', () => {
    expect(inferColumnType([null, '', '  '])).toBe('text');
  });

  it('boolean', () => {
    expect(inferColumnType([true, false, null])).toBe('boolean');
  });
});

describe('nama kolom', () => {
  it('mengisi nama kosong dan menghilangkan duplikat', () => {
    expect(cleanColumnNames(['Nama', '', 'nama', ' Nilai  Bersih ', null, 'Nama'])).toEqual([
      'Nama',
      'Kolom 2',
      'nama (2)',
      'Nilai Bersih',
      'Kolom 5',
      'Nama (3)',
    ]);
  });
});

describe('pembentukan tabel Arrow', () => {
  it('nilai dikonversi sesuai tipe dan dapat dibaca kembali', () => {
    const names = ['id', 'nilai', 'tgl', 'aktif', 'ket'];
    const rows = [
      [1, 1.5, new Date(Date.UTC(2024, 1, 29)), true, 'a'],
      [2, null, null, false, 7],
    ];
    const cols = inferColumns(names, rows);
    expect(cols.map((c) => c.dataType)).toEqual(['integer', 'decimal', 'date', 'boolean', 'text']);
    const result = arrowToResult(buildArrowTable(cols, rows));
    expect(result.rows).toEqual([
      [1, 1.5, '2024-02-29', true, 'a'],
      [2, null, null, false, '7'],
    ]);
  });
});
