import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareAverages, compareShares, falseDiscovery, holm, meanInterval, sameShares, shareSampleSize, wilson } from './compare';
import { chi2Upper, normalInv, normalTwoSided, tCritical, tTwoSided } from './dist';
import { bestClusters, cluster, silhouette, standardise } from './kmeans';
import { growTree, simplify, type Cell } from './tree';

// Dibuat dengan SciPy, statsmodels, dan scikit-learn (scripts/stats/acuan_scipy.py).
const ref = JSON.parse(readFileSync(new URL('../test/fixtures/stats-scipy.json', import.meta.url), 'utf8')) as Record<string, never> & {
  [k in 'normal' | 'normalInv' | 't' | 'tCritical' | 'chi2' | 'wilson' | 'shares' | 'averages' | 'sample']: number[][];
} & { same: { groups: number[][]; chi2: number; df: number; p: number }; many: { p: number[]; holm: number[]; bh: number[] }; clusters: { rows: number[][]; runs: Array<{ k: number; cost: number; labels: number[]; score: number }> } };

/** Beda relatif, karena peluang dapat sangat kecil. */
const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b) / Math.max(Math.abs(b), 1e-300)).toBeLessThan(tol);

describe('sebaran peluang sama dengan SciPy', () => {
  it('normal, juga di ekor yang sangat jauh', () => ref.normal.forEach(([z, p]) => near(normalTwoSided(z!), p!)));
  it('kebalikan normal', () => ref.normalInv.forEach(([p, z]) => expect(normalInv(p!)).toBeCloseTo(z!, 8)));
  it('t dan nilai kritisnya', () => {
    ref.t.forEach(([t, df, p]) => near(tTwoSided(t!, df!), p!, 1e-8));
    ref.tCritical.forEach(([a, df, t]) => near(tCritical(a!, df!), t!, 1e-8));
  });
  it('khi-kuadrat', () => ref.chi2.forEach(([x, df, p]) => near(chi2Upper(x!, df!), p!, 1e-8)));
});

describe('membandingkan kelompok sama dengan statsmodels', () => {
  it('selang Wilson, termasuk nol dan semua', () =>
    ref.wilson.forEach(([x, n, level, lo, hi]) => {
      const w = wilson({ x: x!, n: n! }, level);
      expect(w.low).toBeCloseTo(lo!, 9);
      expect(w.high).toBeCloseTo(hi!, 9);
    }));
  it('dua proporsi: selisih, selang Newcombe, dan peluang', () =>
    ref.shares.forEach(([x1, n1, x2, n2, d, lo, hi, p]) => {
      const r = compareShares({ x: x1!, n: n1! }, { x: x2!, n: n2! });
      expect(r.diff).toBeCloseTo(d!, 12);
      expect(r.low).toBeCloseTo(lo!, 9);
      expect(r.high).toBeCloseTo(hi!, 9);
      near(r.p, p!, 1e-8);
    }));
  it('dua rata-rata (Welch)', () =>
    ref.averages.forEach(([ma, sa, na, mb, sb, nb, d, lo, hi, p]) => {
      const r = compareAverages({ mean: ma!, sd: sa!, n: na! }, { mean: mb!, sd: sb!, n: nb! });
      near(r.diff, d!);
      near(r.low, lo!, 1e-7);
      near(r.high, hi!, 1e-7);
      near(r.p, p!, 1e-7);
    }));
  it('semua kelompok sekaligus', () => {
    const r = sameShares(ref.same.groups.map(([x, n]) => ({ x: x!, n: n! })));
    near(r.chi2, ref.same.chi2);
    expect(r.df).toBe(ref.same.df);
    near(r.p, ref.same.p, 1e-8);
  });
  it('koreksi banyak perbandingan: Holm dan Benjamini–Hochberg', () => {
    holm(ref.many.p).forEach((p, i) => expect(p).toBeCloseTo(ref.many.holm[i]!, 12));
    falseDiscovery(ref.many.p).forEach((p, i) => expect(p).toBeCloseTo(ref.many.bh[i]!, 12));
  });
  it('ukuran sampel', () => ref.sample.forEach(([a, b, n]) => expect(Math.abs(shareSampleSize(a!, b!) - n!)).toBeLessThanOrEqual(1)));
  it('kelompok terlalu kecil tidak memberi angka palsu', () => {
    expect(wilson({ x: 0, n: 0 }).low).toBeNaN();
    expect(meanInterval({ mean: 5, sd: 0, n: 1 }).low).toBeNaN();
    expect(compareAverages({ mean: 1, sd: 0, n: 1 }, { mean: 2, sd: 0, n: 1 }).p).toBeNaN();
    expect(sameShares([{ x: 0, n: 10 }, { x: 0, n: 20 }]).p).toBe(1);
  });
});

describe('mengelompokkan', () => {
  const { z } = standardise(ref.clusters.rows);
  it('sama baiknya dengan scikit-learn, dan silhouette sama', () =>
    ref.clusters.runs.forEach(({ k, cost, labels, score }) => {
      const c = cluster(z, k);
      const mine = z.reduce((s, r, i) => s + r.reduce((a, v, j) => a + (v - c.centers[c.of[i]!]![j]!) ** 2, 0), 0);
      expect(mine).toBeLessThanOrEqual(cost * 1.0005);
      expect(silhouette(z, labels, k)).toBeCloseTo(score, 10);
    }));
  it('hasilnya sama setiap kali, dan kelompok urut dari yang terbesar', () => {
    const [a, b] = [bestClusters(z), bestClusters(z)];
    expect(a).toEqual(b);
    expect(a.k).toBe(2);
    expect([...a.sizes].sort((x, y) => y - x)).toEqual(a.sizes);
  });
  it('ukuran tanpa keragaman tidak mengganggu', () => {
    const s = standardise([[1, 5], [2, 5], [3, 5]]);
    expect(s.z.map((r) => r[1])).toEqual([0, 0, 0]);
    expect(s.z[0]![0]).toBeCloseTo(-1.2247, 4);
  });
});

describe('pohon keputusan', () => {
  const cell = (a: string, b: string, x: number, n: number): Cell => ({ keys: [a, b], x, n });
  it('menemukan kombinasi yang ditanam di data', () => {
    // Usia 60+ berhenti 10%, dan 50% bila juga paruh waktu; yang lain 5%.
    const leaves = growTree([cell('60+', 'part', 500, 1000), cell('60+', 'full', 100, 1000), cell('<60', 'part', 100, 2000), cell('<60', 'full', 300, 6000)]);
    const top = leaves[0]!;
    expect(simplify(top.rules).sort((a, b) => a.factor - b.factor)).toEqual([{ factor: 0, is: '60+' }, { factor: 1, is: 'part' }]);
    expect([top.x, top.n]).toEqual([500, 1000]);
    expect(leaves.reduce((s, l) => s + l.n, 0)).toBe(10000);
    expect(leaves.reduce((s, l) => s + l.x, 0)).toBe(1000);
  });
  it('tidak membagi bila bedanya hanya kebetulan', () => {
    expect(growTree([cell('A', 'x', 50, 1000), cell('B', 'x', 52, 1000)])).toHaveLength(1);
  });
  it('aturan yang berulang diringkas', () => {
    expect(simplify([{ factor: 0, value: 'A', is: false }, { factor: 0, value: 'B', is: false }, { factor: 1, value: 'x', is: true }])).toEqual([{ factor: 0, not: ['A', 'B'] }, { factor: 1, is: 'x' }]);
    expect(simplify([{ factor: 0, value: 'A', is: false }, { factor: 0, value: 'B', is: true }])).toEqual([{ factor: 0, is: 'B' }]);
  });
});
