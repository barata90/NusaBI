import { expect, it } from 'vitest';
import { addsUp } from './additive';

const measures = [
  { name: 'Orang', expression: 'COUNTROWS(Pegawai)' },
  { name: 'Keluar', expression: 'CALCULATE([Orang], Pegawai[status] = "keluar")' },
  { name: 'Porsi keluar', expression: 'DIVIDE([Keluar], [Orang])' },
  { name: 'Bulan', expression: '3' },
  { name: 'Putar A', expression: '[Putar B]' },
  { name: 'Putar B', expression: '[Putar A]' },
];

it.each([
  'SUM(Penjualan[nilai])',
  'SUMX(Penjualan, Penjualan[jumlah] * Penjualan[harga])',
  '[Orang]',
  '[Orang] - [Keluar]',
  '-[Keluar]',
  '[Keluar] * [Bulan] / 12',
  'COALESCE([Keluar], 0)',
  'VAR akhir = MAX(Kalender[tanggal]) RETURN CALCULATE([Orang], Kalender[tanggal] = akhir)',
])('dapat dijumlahkan: %s', (expression) => {
  expect(addsUp(expression, measures)).toBe(true);
});

it.each([
  'AVERAGE(Gaji[jumlah])',
  'MEDIAN(Gaji[jumlah])',
  'DISTINCTCOUNT(Penjualan[pelanggan])',
  '[Porsi keluar]',
  '[Orang] + 1',
  '[Orang] / [Keluar]',
  '[Orang] * [Keluar]',
  'CALCULATE([Orang], ALL(Pegawai))',
  'COALESCE([Keluar], 1)',
  '[Putar A]',
  '[Tidak ada]',
  '3',
  'SUM(',
])('tidak dapat dijumlahkan: %s', (expression) => {
  expect(addsUp(expression, measures)).toBe(false);
});
