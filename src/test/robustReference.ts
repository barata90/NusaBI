import { MAD_CONSTANT, MEANAD_CONSTANT, MIN_SERIES_POINTS, MIN_CATEGORIES, type RobustOptions } from '../insights/stats';

/**
 * Implementasi acuan statistik robust untuk test (ditulis terpisah dari SQL di `src/insights/stats.ts`):
 * median bergerak terpusat, skor-z termodifikasi dengan MAD (atau MeanAD bila MAD = 0), dan skor-z
 * selisih antarperiode. Dipakai sebagai oracle untuk deret acak dan laporan contoh.
 */

export function medianOf(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function robustScale(xs: number[]): { center: number; scale: number; kind: 'mad' | 'meanad' | 'zero' } {
  const center = medianOf(xs);
  const dev = xs.map((x) => Math.abs(x - center));
  const mad = medianOf(dev);
  if (mad > 0) return { center, scale: mad / MAD_CONSTANT, kind: 'mad' };
  const meanad = dev.reduce((a, b) => a + b, 0) / dev.length;
  if (meanad > 0) return { center, scale: meanad * MEANAD_CONSTANT, kind: 'meanad' };
  return { center, scale: 0, kind: 'zero' };
}

export interface ReferencePoint {
  expected: number;
  lower: number;
  upper: number;
  z: number;
  anomaly: 1 | -1 | null;
  delta: number | null;
  zDelta: number | null;
  big: 1 | -1 | null;
}

export function referenceSeries(ys: number[], o: RobustOptions): ReferencePoint[] {
  const h = (o.window - 1) / 2;
  const mm = ys.map((_, i) => medianOf(ys.slice(Math.max(0, i - h), i + h + 1)));
  const r = ys.map((y, i) => y - mm[i]!);
  const rs = robustScale(r);
  const d = ys.slice(1).map((y, i) => y - ys[i]!);
  const ds = d.length ? robustScale(d) : { center: 0, scale: 0, kind: 'zero' as const };
  const enough = ys.length >= MIN_SERIES_POINTS;
  return ys.map((_, i) => {
    const z = rs.scale > 0 ? (r[i]! - rs.center) / rs.scale : 0;
    const delta = i > 0 ? d[i - 1]! : null;
    const zd = delta === null ? null : ds.scale > 0 ? (delta - ds.center) / ds.scale : 0;
    return {
      expected: mm[i]! + rs.center,
      lower: mm[i]! + rs.center - o.threshold * rs.scale,
      upper: mm[i]! + rs.center + o.threshold * rs.scale,
      z,
      anomaly: enough && z > o.threshold ? 1 : enough && z < -o.threshold ? -1 : null,
      delta,
      zDelta: zd,
      big: enough && zd !== null && zd > o.threshold ? 1 : enough && zd !== null && zd < -o.threshold ? -1 : null,
    };
  });
}

/** Skor-z termodifikasi nilai kategori dan tanda pencilan. */
export function referenceCategories(values: number[], o: RobustOptions): Array<{ z: number; outlier: 1 | -1 | null }> {
  const s = robustScale(values);
  const enough = values.length >= MIN_CATEGORIES;
  return values.map((v) => {
    const z = s.scale > 0 ? (v - s.center) / s.scale : 0;
    return { z, outlier: enough && z > o.threshold ? 1 : enough && z < -o.threshold ? -1 : null };
  });
}

/** Kesamaan angka dengan toleransi relatif 1e-9. */
export function closeTo(a: number | null, b: number | null): boolean {
  if (a === null || b === null) return a === b;
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}
