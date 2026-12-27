import { describe, expect, it } from 'vitest';
import { axisNumber, formatKey, formatNumber, formatValue } from './format';

const labels = { blank: '(Kosong)', quarter: (n: number) => `Kuartal ${n}` };

describe('format angka lokal Indonesia', () => {
  it('pemisah ribuan titik dan desimal koma', () => {
    expect(formatNumber(1234567.891, 'id-ID')).toBe('1.234.567,89');
  });

  it('persen dan mata uang', () => {
    expect(formatNumber(0.1234, 'id-ID', { kind: 'percent' })).toBe('12,3%');
    expect(formatNumber(1500000, 'id-ID', { kind: 'currency' }).replace(/\s/g, ' ')).toBe('Rp 1.500.000');
  });

  it('ringkas', () => {
    expect(formatNumber(2_500_000, 'id-ID', { kind: 'number', compact: true }).replace(/\s/g, ' ')).toBe('2,5 jt');
  });

  it('BLANK diformat sebagai teks kosong yang ditentukan', () => {
    expect(formatValue(null, 'decimal', 'id-ID', undefined, '(kosong)')).toBe('(kosong)');
  });
});

describe('label sumbu', () => {
  it('sumbu yang sempit memakai desimal secukupnya, sehingga dua garis tidak pernah bernama sama', () => {
    const write = axisNumber(2_017_000, 2_312_000, 'en-US');
    const names = [2_000_000, 2_050_000, 2_100_000, 2_150_000, 2_200_000].map(write);
    expect(names).toEqual(['2.00M', '2.05M', '2.10M', '2.15M', '2.20M']);
  });
  it('sumbu biasa tetap ringkas', () => {
    expect(axisNumber(0, 600_000, 'en-US')(200_000)).toBe('200K');
    expect(axisNumber(0, 40, 'en-US')(12.5)).toBe('12.5');
  });
});

describe('angka yang tidak ada', () => {
  it('ditulis menurut angkanya sendiri, atau dengan tulisan bawaan', () => {
    expect(formatValue(null, 'decimal', 'id-ID', { kind: 'currency' }, '(Kosong)')).toBe('(Kosong)');
    expect(formatValue(null, 'decimal', 'id-ID', { kind: 'currency', blank: 'tidak diumumkan' }, '(Kosong)')).toBe('tidak diumumkan');
    expect(formatValue(0, 'decimal', 'id-ID', { kind: 'number', blank: 'tidak diumumkan' })).toBe('0');
  });
});

describe('label kunci', () => {
  it('bulan dan kuartal', () => {
    expect(formatKey(3, 'integer', 'month', 'id-ID', labels)).toBe('Maret');
    expect(formatKey(2, 'integer', 'quarter', 'id-ID', labels)).toBe('Kuartal 2');
    expect(formatKey(2024, 'integer', 'year', 'id-ID', labels)).toBe('2024');
  });

  it('tanggal ISO', () => {
    expect(formatKey('2024-02-29', 'date', undefined, 'id-ID', labels)).toBe('29 Feb 2024');
  });

  it('kode bilangan bulat tanpa pemisah ribuan', () => {
    expect(formatKey(10023, 'integer', undefined, 'id-ID', labels)).toBe('10023');
  });

  it('kunci kosong', () => {
    expect(formatKey(null, 'text', undefined, 'id-ID', labels)).toBe('(Kosong)');
  });
});
