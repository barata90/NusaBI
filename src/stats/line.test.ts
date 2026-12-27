import { describe, expect, it } from 'vitest';
import { onStep, withScenario } from '../report/scenario';
import { fitLine, medianOf, roundStep } from './line';

describe('garis tren', () => {
  it('kemiringan, titik potong, dan bagian keragaman yang dijelaskan', () => {
    // Dihitung tangan: rata-rata x = 2 dan y = 10/3; Sxy = 3, Sxx = 2, Syy = 14/3.
    const f = fitLine([[1, 2], [2, 3], [3, 5]])!;
    expect(f.slope).toBeCloseTo(1.5, 12);
    expect(f.intercept).toBeCloseTo(1 / 3, 12);
    expect(f.r2).toBeCloseTo(9 / (2 * (14 / 3)), 12);
  });
  it('tidak ada garis bila semua x sama atau titiknya kurang dari tiga', () => {
    expect(fitLine([[1, 2], [1, 3], [1, 5]])).toBeNull();
    expect(fitLine([[1, 2], [2, 3]])).toBeNull();
  });
  it('median dan langkah bulat', () => {
    expect([medianOf([5, 1, 3]), medianOf([4, 1, 3, 2])]).toEqual([3, 2.5]);
    expect([roundStep(30), roundStep(0.4), roundStep(85_000)]).toEqual([10, 0.1, 10_000]);
  });
});

describe('penggeser skenario', () => {
  const measures = [
    { id: 'a', name: 'A', tableId: 't', expression: '0.1', format: { kind: 'percent' as const }, parameter: { min: 0, max: 1, step: 0.1 } },
    { id: 'b', name: 'B', tableId: 't', expression: 'SUM(T[x])', format: { kind: 'auto' as const } },
  ];
  it('mengganti nilai penggeser tanpa menyentuh measure lain', () => {
    const next = withScenario(measures, { a: 0.3, b: 5 });
    expect(next.map((m) => m.expression)).toEqual(['0.3', 'SUM(T[x])']);
    expect(withScenario(measures, {})).toBe(measures);
  });
  it('nilai jatuh pada langkah, di dalam rentang, tanpa sisa pembulatan', () => {
    const p = { min: 0, max: 1, step: 0.1 };
    expect([onStep(0.31, p), onStep(0.1 + 0.2, p), onStep(7, p), onStep(-3, p)]).toEqual([0.3, 0.3, 1, 0]);
  });
});
