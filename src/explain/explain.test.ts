import { describe, expect, it } from 'vitest';
import { explainPoint } from './explain';

const items = (...v: number[]) => v.map((value, i) => ({ name: `U${i + 1}`, value }));
const keys = (x: ReturnType<typeof explainPoint>) => x.map((s) => s.key);

describe('penjelasan klik', () => {
  it('menyebut bagian, urutan, dan jarak dari nilai yang biasa', () => {
    const out = explainPoint({ items: items(50, 10, 10, 10, 20), index: 0, total: 100, ratio: false, time: false });
    expect(keys(out)).toEqual(['value', 'share', 'largest', 'times']);
    expect(out[1]!.shares!.share).toBe(0.5);
    expect(out[3]!.counts!.times).toBe(5);
  });
  it('rasio dibandingkan dengan angka semua orang, bukan dibagi total', () => {
    const out = explainPoint({ items: items(0.12, 0.05, 0.08), index: 0, total: 0.09, ratio: true, time: false });
    expect(keys(out)).toEqual(['value', 'above', 'largest']);
    expect(out[1]!.counts!.points).toBe(3);
  });
  it('waktu dibandingkan dengan titik sebelumnya', () => {
    const out = explainPoint({ items: items(100, 102, 98, 101, 99, 100, 600), index: 6, total: null, ratio: false, time: true });
    expect(keys(out)).toEqual(['value', 'more', 'record', 'times']);
    expect(out[1]!.shares!.change).toBe(5);
  });
  it('titik pertama tanpa pembanding sebelumnya tetap mendapat kalimat', () => {
    expect(keys(explainPoint({ items: items(5, 6), index: 0, total: null, ratio: false, time: true }))).toEqual(['value']);
  });
  it('nilai negatif tidak pernah disebut sebagai bagian dari total', () => {
    expect(keys(explainPoint({ items: items(-5, 10, 3), index: 0, total: 8, ratio: false, time: false }))).toEqual(['value', 'smallest']);
  });
  it('perubahan dibandingkan dengan jumlah awal, bukan dengan nilai yang biasa', () => {
    const list = [{ name: 'Awal', value: 2000 }, { name: 'Masuk', value: 30 }, { name: 'Keluar', value: -50 }, { name: 'Pindah', value: 10 }];
    const say = (index: number) => explainPoint({ items: list, index, total: null, ratio: false, time: false, kind: 'change', levels: [true, false, false, false] });
    expect(keys(say(2))).toEqual(['removed', 'ofStart', 'biggest']);
    expect(say(2)[0]!.values!.value).toBe(50);
    expect(say(2)[1]!.shares!.share).toBe(0.025);
    expect(say(1)[2]!.counts).toEqual({ rank: 2, n: 3 });
    expect(keys(say(0))).toEqual(['level']);
  });
  it('titik yang tidak sejenis tidak dibandingkan', () => {
    expect(keys(explainPoint({ items: items(5, 60, 7), index: 1, total: 72, ratio: false, time: false, kind: 'single' }))).toEqual(['value']);
  });
});
