import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ChartEnv } from './chartEnv';
import { colorRank, keyComparator, type VisualQueries } from './query';

export interface DotPart {
  value: Scalar;
  label: string;
  rank: number;
  amount: number;
  dots: number;
}

export interface DotGroup {
  value: Scalar;
  label: string;
  amount: number;
  dots: number;
  parts: DotPart[];
}

const STEPS = [1, 2, 5];

/** Satuan bulat (1, 2, 5, 10, …) terkecil yang membuat jumlah titik tidak melebihi `most`. */
export function niceUnit(total: number, most: number): number {
  for (let p = 0; p < 15; p++) for (const s of STEPS) if (total / (s * 10 ** p) <= most) return s * 10 ** p;
  return 1;
}

/**
 * Titik per kelompok dan per status. Bagian yang ada isinya selalu mendapat sedikitnya satu titik: tiga
 * baris bermasalah di antara tiga juta tidak boleh hilang karena pembulatan.
 */
export function dotGroups(queries: Pick<VisualQueries, 'fields'>, results: Record<string, QueryResult>, env: Pick<ChartEnv, 'keyText'>, unit: number | undefined, most: number): { groups: DotGroup[]; legend: DotPart[]; unit: number } {
  const [status, group] = [queries.fields.legend![0]!, queries.fields.group?.[0]];
  const at = group ? 2 : 1;
  const rows = results.main!.rows.filter((r) => typeof r[at] === 'number' && (r[at] as number) > 0);
  const total = rows.reduce((s, r) => s + (r[at] as number), 0);
  const size = unit && unit > 0 ? unit : niceUnit(total, most);
  const rank = colorRank(results, 0);
  const names = [...new Set(rows.map((r) => r[0] ?? null))].sort(keyComparator(results, 0));
  const part = (value: Scalar, amount: number): DotPart => ({ value, label: env.keyText(status, value), rank: rank(value, names.indexOf(value)), amount, dots: Math.max(1, Math.round(amount / size)) });
  const keys = group ? [...new Set(rows.map((r) => r[1] ?? null))].sort(keyComparator(results, 1)) : [null];
  const groups = keys.map((k) => {
    const own = group ? rows.filter((r) => (r[1] ?? null) === k) : rows;
    const parts = names.map((n) => part(n, own.filter((r) => (r[0] ?? null) === n).reduce((s, r) => s + (r[at] as number), 0))).filter((p) => p.amount > 0);
    return { value: k, label: group ? env.keyText(group, k) : '', amount: parts.reduce((s, p) => s + p.amount, 0), dots: parts.reduce((s, p) => s + p.dots, 0), parts };
  });
  const legend = names.map((n) => part(n, rows.filter((r) => (r[0] ?? null) === n).reduce((s, r) => s + (r[at] as number), 0)));
  return { groups, legend, unit: size };
}

/** Ukuran titik terbesar yang masih muat: satu blok (`rows` kosong) atau `rows` baris titik per kelompok. */
export function dotSize(dots: number, width: number, height: number, rows?: number): number {
  for (let s = 16; s > 2; s -= 0.5) {
    if (rows ? Math.ceil(dots / rows) * s <= width && rows * s <= height : Math.ceil(dots / Math.max(1, Math.floor(width / s))) * s <= height) return s;
  }
  return 2;
}
