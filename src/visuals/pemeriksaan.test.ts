import { describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { dotGroups, dotSize, niceUnit } from './dotsData';
import { mergeOrder, processPaths } from './processData';
import type { ResolvedField } from './query';

const field = (name: string): ResolvedField => ({ name, dataType: 'text' }) as ResolvedField;
const result = (rows: Scalar[][]): QueryResult => ({ columns: [], rows }) as unknown as QueryResult;
const env = { keyText: (_: ResolvedField, v: Scalar) => String(v) };

describe('titik satuan', () => {
  const fields = { legend: [field('Status')], values: [field('Baris')] };
  const order = result([['Stopped'], ['Open'], ['Fine']]);

  it('memilih satuan bulat terkecil yang masih muat', () => {
    expect(niceUnit(3_258_830, 3600)).toBe(1000);
    expect(niceUnit(900, 3600)).toBe(1);
    expect(niceUnit(7300, 3600)).toBe(5);
  });

  it('tidak pernah menghilangkan bagian yang kecil', () => {
    const { groups, unit } = dotGroups({ fields }, { main: result([['Fine', 3_000_000], ['Open', 3], ['Stopped', 250_000]]), 'order:0': order }, env, undefined, 3600);
    expect(unit).toBe(1000);
    expect(groups[0]!.parts.map((p) => [p.label, p.dots])).toEqual([['Stopped', 250], ['Open', 1], ['Fine', 3000]]);
    expect(groups[0]!.amount).toBe(3_250_003);
  });

  it('memakai nomor warna dari urutan model walaupun sebuah status tidak muncul', () => {
    const { legend } = dotGroups({ fields }, { main: result([['Fine', 10]]), 'order:0': order }, env, 1, 3600);
    expect(legend[0]!.rank).toBe(2);
  });

  it('membagi per kelompok dan menjumlahkan legenda atas semua kelompok', () => {
    const f = { ...fields, group: [field('Tahun')] };
    const { groups, legend } = dotGroups({ fields: f }, { main: result([['Fine', '2025', 40], ['Open', '2025', 2], ['Fine', '2026', 10]]), 'order:0': order }, env, 1, 3600);
    expect(groups.map((g) => [g.label, g.dots])).toEqual([['2025', 42], ['2026', 10]]);
    expect(legend.map((l) => [l.label, l.amount])).toEqual([['Open', 2], ['Fine', 50]]);
  });

  it('memberi titik terbesar yang muat di bidangnya', () => {
    const s = dotSize(3259, 1000, 300);
    expect(Math.ceil(3259 / Math.floor(1000 / s)) * s).toBeLessThanOrEqual(300);
    expect(dotSize(50, 1000, 300)).toBe(16);
  });
});

describe('alur proses', () => {
  const fields = { start: [field('Dari')], end: [field('Ke')], values: [field('Baris')] };
  const main = result([['Pesan', 'Terima', 900], ['Terima', 'Faktur', 880], ['Faktur', 'Bayar', 860], ['Faktur', 'Pesan', 35], ['Pesan', 'Faktur', 20], ['Pesan', 'Pesan', 5]]);
  const orders = { 'order:0': result([['Pesan'], ['Terima'], ['Faktur']]), 'order:1': result([['Pesan'], ['Terima'], ['Faktur'], ['Bayar']]) };

  it('menggabungkan urutan dua kolom', () => {
    expect(mergeOrder(['a', 'c'], ['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
    expect(mergeOrder([], ['x', 'y'])).toEqual(['x', 'y']);
  });

  it('menandai langkah mundur dan membuang jalur ke langkah yang sama', () => {
    const { steps, paths, max } = processPaths({ fields }, { main, ...orders }, env);
    expect(steps.map((s) => s.label)).toEqual(['Pesan', 'Terima', 'Faktur', 'Bayar']);
    expect(paths.filter((p) => p.marked).map((p) => [p.from, p.to, p.amount])).toEqual([[2, 0, 35]]);
    expect(paths).toHaveLength(5);
    expect(max).toBe(900);
  });

  it('memakai legenda sebagai penentu bila ada: nilai pertama berarti sesuai rencana', () => {
    const f = { ...fields, legend: [field('Jenis')] };
    const rows = result([['Pesan', 'Terima', 'Sesuai', 900], ['Pesan', 'Faktur', 'Terbalik', 20]]);
    const { paths, kinds } = processPaths({ fields: f }, { main: rows, 'order:0': result([['Pesan']]), 'order:1': result([['Terima'], ['Faktur']]), 'order:2': result([['Sesuai'], ['Terbalik']]) }, env);
    expect(paths.map((p) => p.marked)).toEqual([false, true]);
    expect(kinds).toEqual(['Terbalik']);
  });
});
