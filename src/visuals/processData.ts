import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ChartEnv } from './chartEnv';
import { keyComparator, ORDER_PLAN_PREFIX, type VisualQueries } from './query';

export interface Step {
  value: Scalar;
  label: string;
  /** Yang terbesar di antara jumlah yang datang dan yang pergi. */
  amount: number;
}

export interface Path {
  key: string;
  from: number;
  to: number;
  fromValue: Scalar;
  toValue: Scalar;
  amount: number;
  /** Jalur yang menyimpang dari urutan yang direncanakan. */
  marked: boolean;
  kind: string;
  tips: Scalar[];
}

/** Gabungkan dua daftar yang masing-masing sudah terurut: nama baru ditaruh sesudah pendahulunya. */
export function mergeOrder(a: Scalar[], b: Scalar[]): Scalar[] {
  const out = [...a];
  let at = 0;
  for (const v of b) {
    const i = out.indexOf(v);
    if (i >= 0) at = i + 1;
    else out.splice(at++, 0, v);
  }
  return out;
}

export function processPaths(queries: Pick<VisualQueries, 'fields'>, results: Record<string, QueryResult>, env: Pick<ChartEnv, 'keyText'>): { steps: Step[]; paths: Path[]; max: number; kinds: string[] } {
  const [from, legend] = [queries.fields.start![0]!, queries.fields.legend?.[0]];
  const at = legend ? 3 : 2;
  const rows = results.main!.rows.filter((r) => typeof r[at] === 'number' && (r[at] as number) > 0 && r[0] !== r[1]);
  const sorted = (c: 0 | 1) => {
    const used = new Set(rows.map((r) => r[c] ?? null));
    const known = results[`${ORDER_PLAN_PREFIX}${c}`]?.rows.map((r) => r[0] ?? null).filter((v) => used.has(v));
    return known ?? [...used].sort(keyComparator(results, c));
  };
  const order = mergeOrder(sorted(0), sorted(1));
  // Nilai pertama legenda berarti "sesuai rencana"; tanpa legenda, langkah mundur dianggap menyimpang.
  const kinds = legend ? [...new Set(rows.map((r) => r[2] ?? null))].sort(keyComparator(results, 2)) : [];
  const calm = legend ? (results[`${ORDER_PLAN_PREFIX}2`]?.rows[0]?.[0] ?? kinds[0] ?? null) : null;
  const paths = rows
    .map((r) => {
      const [a, b] = [order.indexOf(r[0] ?? null), order.indexOf(r[1] ?? null)];
      return { key: JSON.stringify(r.slice(0, at)), from: a, to: b, fromValue: r[0] ?? null, toValue: r[1] ?? null, amount: r[at] as number, marked: legend ? (r[2] ?? null) !== calm : b < a, kind: legend ? env.keyText(legend, r[2] ?? null) : '', tips: r.slice(at + 1) };
    })
    .sort((x, y) => Number(x.marked) - Number(y.marked) || y.amount - x.amount);
  const steps = order.map((value, i) => {
    const sum = (k: 'from' | 'to') => paths.filter((p) => p[k] === i).reduce((s, p) => s + p.amount, 0);
    return { value, label: env.keyText(from, value), amount: Math.max(sum('from'), sum('to')) };
  });
  return { steps, paths, max: Math.max(1, ...paths.map((p) => p.amount)), kinds: kinds.filter((k) => k !== calm).map((k) => env.keyText(legend!, k)) };
}
