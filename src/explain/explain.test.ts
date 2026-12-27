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
    expect(keys(out)).toEqual(['label', 'above', 'largest']);
    expect(out[1]!.counts!.points).toBe(3);
  });
  it('rata-rata tidak pernah disebut sebagai bagian dari jumlahnya', () => {
    const say = (index: number, total: number | null) => explainPoint({ items: items(200, 100, 120, 100), index, total, ratio: false, additive: false, time: false });
    expect(keys(say(0, 125))).toEqual(['label', 'higher', 'largest', 'times']);
    expect(say(0, 125)[1]!.shares!.change).toBeCloseTo(0.6);
    expect(say(0, 125)[1]!.values).toEqual({ total: 125 });
    expect(keys(say(1, 125))).toEqual(['label', 'lower', 'rank', 'usual']);
    expect(keys(say(2, 120.2))).toEqual(['label', 'whole', 'rank', 'usual']);
    expect(keys(say(0, null))).toEqual(['label', 'largest', 'times']);
  });
  it('bagian yang bersama-sama menjadi 100% tidak dibandingkan dengan 100%', () => {
    const say = (total: number) => explainPoint({ items: items(0.5, 0.3, 0.2), index: 0, total, ratio: true, time: false });
    expect(keys(say(1))).toEqual(['label', 'largest']);
    expect(keys(say(0.4))).toEqual(['label', 'above', 'largest']);
  });
  it('selisih yang sangat kecil disebut hampir sama, dan nilai negatif tidak diberi persen', () => {
    const say = (...v: number[]) => explainPoint({ items: items(...v), index: 1, total: null, ratio: false, time: true });
    expect(keys(say(2_313_216, 2_313_562))).toEqual(['value', 'nearly']);
    expect(say(71, -86)).toEqual([{ key: 'label', names: { name: 'U2' }, values: { value: -86 } }, { key: 'was', names: { before: 'U1' }, values: { was: 71 } }]);
    expect(keys(say(-86, 71))).toEqual(['value', 'was']);
  });
  it('kelipatan yang besar ditulis tanpa desimal', () => {
    expect(explainPoint({ items: items(2831, 10, 10, 10), index: 0, total: null, ratio: false, time: false }).at(-1)!.counts!.times).toBe(283);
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
    expect(keys(explainPoint({ items: items(-5, 10, 3), index: 0, total: 8, ratio: false, time: false }))).toEqual(['label', 'smallest']);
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
