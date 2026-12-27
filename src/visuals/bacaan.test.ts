import { describe, expect, it } from 'vitest';
import { fewest, median, readItems, type ReadingItem } from './readingData';

const items = (...v: Array<[string, number]>): ReadingItem[] => v.map(([name, value]) => ({ name, value }));
const plain = { total: null, ratio: false, time: false };

describe('bacaan otomatis', () => {
  it('menyebut satu item yang mencakup sebagian besar nilai, lalu dua berikutnya', () => {
    const out = readItems(items(['A', 56], ['B', 10], ['C', 9], ['D', 9], ['E', 8], ['F', 8]), plain);
    expect(out.map((s) => s.key)).toEqual(['top', 'total', 'next']);
    expect(out[0]).toMatchObject({ names: { name: 'A' }, shares: { share: 0.56 } });
    expect(out[2]!.names).toEqual({ a: 'B', b: 'C' });
  });
  it('memakai total dari engine, bukan jumlah item yang tampil', () => {
    expect(readItems(items(['A', 50], ['B', 25]), { ...plain, total: 200 })[0]).toMatchObject({ key: 'even', shares: { share: 0.25 } });
  });
  it('membedakan dua besar, sedikit dari banyak, dan sebaran merata', () => {
    expect(readItems(items(['A', 30], ['B', 28], ['C', 22], ['D', 20]), plain)[0]!.key).toBe('pair');
    const many = items(['a', 20], ['b', 20], ['c', 20], ['d', 20], ...Array.from({ length: 20 }, (_, i): [string, number] => [`x${i}`, 1]));
    expect(readItems(many, plain)[0]).toMatchObject({ key: 'few', counts: { k: 4, n: 24 } });
    expect(readItems(items(['a', 11], ['b', 10], ['c', 10], ['d', 10], ['e', 10]), plain)[0]!.key).toBe('even');
  });
  it('membaca waktu: puncak dan titik terakhir terhadap sebelumnya', () => {
    const out = readItems(items(['2020', 10], ['2021', 90], ['2022', 12], ['2023', 9]), { ...plain, time: true });
    expect(out.map((s) => s.key)).toEqual(['peak', 'total', 'later']);
    expect(out[0]).toMatchObject({ names: { name: '2021' }, values: { value: 90, usual: 10 } });
    expect(out[2]).toMatchObject({ names: { name: '2023', before: '2022' }, shares: { change: 0.25 }, up: false });
  });
  it('tidak menghitung bagian dari total untuk rasio', () => {
    const out = readItems(items(['2024', 0.96], ['2025', 0.81], ['2026', 0.9]), { total: 0.9, ratio: true, time: true });
    expect(out.map((s) => s.key)).toEqual(['range', 'latePoints']);
    expect(out[1]).toMatchObject({ counts: { points: 9 }, up: true });
  });
  it('tidak menjumlahkan item yang tumpang tindih', () => {
    expect(readItems(items(['A', 60], ['B', 50], ['C', 40]), { ...plain, overlap: true }).map((s) => s.key)).toEqual(['high', 'next']);
  });
  it('item yang jumlahnya melebihi angka keseluruhan tidak disebut sebagai bagiannya', () => {
    const say = (total: number) => readItems([{ name: 'A', value: 50 }, { name: 'B', value: 40 }, { name: 'C', value: 30 }], { total, ratio: false, time: false }).map((s) => s.key);
    expect(say(120)).toEqual(['top', 'total', 'next']);
    expect(say(110)).toEqual(['high', 'next']);
  });
  it('jujur bila kosong, tersisa satu, atau bernilai negatif', () => {
    expect(readItems([], plain)).toEqual([{ key: 'none' }]);
    expect(readItems(items(['A', 5], ['B', 0]), plain)[0]).toMatchObject({ key: 'single', names: { name: 'A' } });
    expect(readItems(items(['A', 5], ['B', -3]), plain).map((s) => s.key)).toEqual(['high']);
  });
  it('median dan jumlah item paling sedikit', () => {
    expect(median([5, 1, 9, 3])).toBe(4);
    expect(fewest([50, 30, 10, 10], 0.8)).toEqual({ k: 2, share: 0.8 });
  });
});
