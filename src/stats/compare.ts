/** Membandingkan kelompok: proporsi dan rata-rata, selang kepercayaan, dan koreksi untuk banyak perbandingan. */
import { chi2Upper, normalInv, normalTwoSided, tCritical, tTwoSided } from './dist';

/** Kelompok dengan hasil ya/tidak: `x` dari `n`. */
export interface Share {
  x: number;
  n: number;
}

/** Kelompok dengan hasil angka. */
export interface Average {
  mean: number;
  sd: number;
  n: number;
}

export interface Interval {
  low: number;
  high: number;
}

export interface Difference extends Interval {
  diff: number;
  /** Peluang melihat selisih sebesar ini atau lebih bila sebenarnya tidak ada beda. */
  p: number;
}

/** Selang Wilson untuk satu proporsi: tidak pernah keluar dari 0 sampai 1. */
export function wilson({ x, n }: Share, level = 0.95): Interval {
  if (n <= 0) return { low: NaN, high: NaN };
  const z = normalInv(1 - (1 - level) / 2);
  const p = x / n;
  const mid = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { low: x === 0 ? 0 : Math.max(0, mid - half), high: x === n ? 1 : Math.min(1, mid + half) };
}

/** Selang t untuk satu rata-rata. */
export function meanInterval({ mean, sd, n }: Average, level = 0.95): Interval {
  if (n < 2) return { low: NaN, high: NaN };
  const half = tCritical(1 - level, n - 1) * (sd / Math.sqrt(n));
  return { low: mean - half, high: mean + half };
}

/** Selisih dua proporsi (b − a): uji z dengan proporsi gabungan, selang Newcombe dari dua selang Wilson. */
export function compareShares(a: Share, b: Share, level = 0.95): Difference {
  const [pa, pb] = [a.x / a.n, b.x / b.n];
  const pool = (a.x + b.x) / (a.n + b.n);
  const se = Math.sqrt(pool * (1 - pool) * (1 / a.n + 1 / b.n));
  const diff = pb - pa;
  const [ia, ib] = [wilson(a, level), wilson(b, level)];
  return {
    diff,
    low: diff - Math.sqrt((pb - ib.low) ** 2 + (ia.high - pa) ** 2),
    high: diff + Math.sqrt((ib.high - pb) ** 2 + (pa - ia.low) ** 2),
    p: se > 0 ? normalTwoSided(diff / se) : 1,
  };
}

/** Selisih dua rata-rata (b − a) tanpa menganggap keragamannya sama (Welch). */
export function compareAverages(a: Average, b: Average, level = 0.95): Difference {
  const [va, vb] = [a.sd ** 2 / a.n, b.sd ** 2 / b.n];
  const se = Math.sqrt(va + vb);
  const diff = b.mean - a.mean;
  if (!(se > 0) || a.n < 2 || b.n < 2) return { diff, low: diff, high: diff, p: diff === 0 ? 1 : NaN };
  const df = (va + vb) ** 2 / (va ** 2 / (a.n - 1) + vb ** 2 / (b.n - 1));
  const half = tCritical(1 - level, df) * se;
  return { diff, low: diff - half, high: diff + half, p: tTwoSided(diff / se, df) };
}

/** Uji khi-kuadrat: apakah proporsi semua kelompok sama? */
export function sameShares(groups: Share[]): { chi2: number; df: number; p: number } {
  const n = groups.reduce((s, g) => s + g.n, 0);
  const x = groups.reduce((s, g) => s + g.x, 0);
  const p = x / n;
  const used = groups.filter((g) => g.n > 0);
  if (p <= 0 || p >= 1 || used.length < 2) return { chi2: 0, df: Math.max(0, used.length - 1), p: 1 };
  const chi2 = used.reduce((s, g) => s + (g.x - g.n * p) ** 2 / (g.n * p * (1 - p)), 0);
  return { chi2, df: used.length - 1, p: chi2Upper(chi2, used.length - 1) };
}

/** Holm: peluang yang sudah dikoreksi, untuk beberapa perbandingan yang semuanya ingin dapat dipercaya. */
export function holm(ps: number[]): number[] {
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(ps.length);
  let top = 0;
  order.forEach(([p, i], k) => {
    top = Math.max(top, Math.min(1, p * (ps.length - k)));
    out[i] = top;
  });
  return out;
}

/** Benjamini–Hochberg: untuk daftar panjang, sebagian kecil temuan boleh keliru. */
export function falseDiscovery(ps: number[]): number[] {
  const order = ps.map((p, i) => [p, i] as const).sort((a, b) => b[0] - a[0]);
  const out = new Array<number>(ps.length);
  let low = 1;
  order.forEach(([p, i], k) => {
    low = Math.min(low, (p * ps.length) / (ps.length - k));
    out[i] = low;
  });
  return out;
}

/** Banyaknya orang per kelompok agar selisih ini terlihat dengan peluang `power` (uji dua sisi). */
export function shareSampleSize(pa: number, pb: number, alpha = 0.05, power = 0.8): number {
  if (pa === pb) return Infinity;
  const [za, zb] = [normalInv(1 - alpha / 2), normalInv(power)];
  const mid = (pa + pb) / 2;
  return Math.ceil((za * Math.sqrt(2 * mid * (1 - mid)) + zb * Math.sqrt(pa * (1 - pa) + pb * (1 - pb))) ** 2 / (pa - pb) ** 2);
}

export function meanSampleSize(diff: number, sdA: number, sdB: number, alpha = 0.05, power = 0.8): number {
  if (diff === 0) return Infinity;
  return Math.ceil(((normalInv(1 - alpha / 2) + normalInv(power)) ** 2 * (sdA ** 2 + sdB ** 2)) / diff ** 2);
}
