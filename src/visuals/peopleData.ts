/** Bentuk data untuk visual data karyawan: Neraca orang, Piramida, Perpindahan, dan Papan status. */
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ChartEnv } from './chartEnv';
import { colorRank, keyComparator, type VisualQueries } from './query';

type Results = Record<string, QueryResult>;
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v ?? 0) || 0);

export interface WalkStep {
  value: Scalar;
  label: string;
  /** 0 = jumlah orang pada satu saat (batang penuh); 1 ke atas = perubahan. */
  kind: number;
  amount: number;
  from: number;
  to: number;
}

/** Langkah berurutan menurut kolom pengurut; perubahan ditumpuk di atas jumlah sebelumnya. */
export function walkSteps(queries: VisualQueries, results: Results, env: ChartEnv): { steps: WalkStep[]; low: number; high: number; kinds: string[] } {
  const [axis, kind] = [queries.mainKeys[0]!, queries.mainKeys[1]];
  const order = keyComparator(results, 0);
  const rank = colorRank(results, 1);
  const rows = [...results.main!.rows].sort((a, b) => order(a[0] ?? null, b[0] ?? null));
  let run = 0;
  const names = new Map<number, string>();
  const steps = rows.map((r): WalkStep => {
    const k = kind ? rank(r[1] ?? null, 0) : 0;
    const amount = num(r[kind ? 2 : 1]);
    if (kind) names.set(k, env.keyText(kind, r[1] ?? null));
    const from = k === 0 ? 0 : run;
    run = k === 0 ? amount : run + amount;
    return { value: r[0] ?? null, label: env.keyText(axis, r[0] ?? null), kind: k, amount, from, to: run };
  });
  const seen = steps.flatMap((s) => (s.kind === 0 ? [s.to] : [s.from, s.to])).filter((v) => v > 0);
  const [min, max] = [Math.min(...seen), Math.max(...seen)];
  // Perubahan jauh lebih kecil daripada jumlah orang. Skala dimulai sedikit di bawah nilai terendah agar perubahan terlihat.
  const pad = Math.max((max - min) * 0.45, max * 0.0005);
  const low = seen.length === 0 || (max - min) / max > 0.6 ? 0 : Math.max(0, min - pad);
  return { steps, low, high: seen.length ? max : 1, kinds: [...names].sort((a, b) => a[0] - b[0]).map((x) => x[1]) };
}

export interface PyramidBand {
  value: Scalar;
  label: string;
  left: number;
  right: number;
}

export function pyramidBands(queries: VisualQueries, results: Results, env: ChartEnv): PyramidBand[] {
  const order = keyComparator(results, 0);
  return [...results.main!.rows].sort((a, b) => order(a[0] ?? null, b[0] ?? null)).map((r) => ({ value: r[0] ?? null, label: env.keyText(queries.mainKeys[0]!, r[0] ?? null), left: num(r[1]), right: num(r[2]) }));
}

export interface FlowNode {
  label: string;
  value: Scalar;
  amount: number;
  y: number;
  h: number;
}

export interface FlowLink {
  key: string;
  from: number;
  to: number;
  amount: number;
  y0: number;
  y1: number;
  h: number;
}

/** Dua kolom: asal di kiri, tujuan di kanan. Hanya perpindahan terbesar yang digambar; sisanya disebut jumlahnya. */
/** Banyaknya nama di sisi yang lebih panjang, untuk paling banyak `most` perpindahan terbesar. */
export function flowNames(results: Results, most = 14): number {
  const rows = results.main!.rows.filter((r) => num(r[2]) > 0).sort((x, y) => num(y[2]) - num(x[2])).slice(0, most);
  return Math.max(1, ...[0, 1].map((k) => new Set(rows.map((r) => JSON.stringify(r[k] ?? null))).size));
}

export function flowLayout(queries: VisualQueries, results: Results, env: ChartEnv, height: number, most = 14, smallest = 22): { left: FlowNode[]; right: FlowNode[]; links: FlowLink[]; rest: { n: number; amount: number } } {
  const [a, b] = queries.mainKeys as [NonNullable<VisualQueries['mainKeys'][0]>, NonNullable<VisualQueries['mainKeys'][0]>];
  const rows = results.main!.rows.map((r) => ({ from: r[0] ?? null, to: r[1] ?? null, amount: num(r[2]) })).filter((r) => r.amount > 0);
  rows.sort((x, y) => y.amount - x.amount);
  const gap = 10;
  // Hanya sebanyak yang muat: setiap nama butuh satu baris di kiri dan di kanan.
  const fits = (n: number) => Math.max(...(['from', 'to'] as const).map((k) => new Set(rows.slice(0, n).map((r) => JSON.stringify(r[k]))).size)) * (smallest + gap) <= height;
  let size = Math.min(most, rows.length);
  while (size > 1 && !fits(size)) size--;
  const kept = rows.slice(0, size);
  const rest = rows.slice(size);
  const side = (key: 'from' | 'to', field: typeof a): FlowNode[] => {
    const sum = new Map<string, FlowNode>();
    for (const r of kept) {
      const id = JSON.stringify(r[key]);
      const node = sum.get(id) ?? { label: env.keyText(field, r[key]), value: r[key], amount: 0, y: 0, h: 0 };
      node.amount += r.amount;
      sum.set(id, node);
    }
    return [...sum.values()].sort((x, y) => y.amount - x.amount);
  };
  const [left, right] = [side('from', a), side('to', b)];
  const total = kept.reduce((s, r) => s + r.amount, 0) || 1;
  // Satu skala untuk semua garis: tebalnya selalu sebanding dengan jumlah orang. Yang kecil hanya diberi ruang untuk namanya.
  const tall = (unit: number) => Math.max(...[left, right].map((nodes) => nodes.reduce((s, n) => s + Math.max(smallest, n.amount * unit), 0) + (nodes.length - 1) * gap));
  let [low, high] = [0, height / total];
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (tall(mid) <= height) low = mid;
    else high = mid;
  }
  const unit = low;
  for (const nodes of [left, right]) {
    const full = nodes.reduce((s, n) => s + Math.max(smallest, n.amount * unit), 0) + (nodes.length - 1) * gap;
    let y = Math.max(0, (height - full) / 2);
    for (const n of nodes) {
      n.y = y;
      n.h = Math.max(smallest, n.amount * unit);
      y += n.h + gap;
    }
  }
  const used = new Map<FlowNode, number>();
  const take = (n: FlowNode, h: number) => {
    const at = used.get(n) ?? (n.h - n.amount * unit) / 2;
    used.set(n, at + h);
    return n.y + at;
  };
  const links = kept.map((r) => {
    const from = left.findIndex((n) => n.value === r.from);
    const to = right.findIndex((n) => n.value === r.to);
    const [f, t] = [left[from]!, right[to]!];
    const h = r.amount * unit;
    return { key: JSON.stringify([r.from, r.to]), from, to, amount: r.amount, y0: take(f, h) + h / 2, y1: take(t, h) + h / 2, h: Math.max(1.5, h) };
  });
  return { left, right, links, rest: { n: rest.length, amount: rest.reduce((s, r) => s + r.amount, 0) } };
}

export interface BoardCell {
  row: Scalar;
  col: Scalar;
  /** 0 = beres, 1 = perlu catatan, 2 ke atas = ditahan. */
  state: number;
  stateText: string;
  amount: number;
  tips: Scalar[];
}

export function boardCells(queries: VisualQueries, results: Results, env: ChartEnv): { rows: Array<{ value: Scalar; label: string }>; cols: Array<{ value: Scalar; label: string }>; cells: Map<string, BoardCell>; states: string[] } {
  const [rowF, colF, stateF] = queries.mainKeys;
  const rank = colorRank(results, 2);
  const cells = new Map<string, BoardCell>();
  const uniq = (i: number) => [...new Map(results.main!.rows.map((r) => [JSON.stringify(r[i] ?? null), r[i] ?? null])).values()].sort(keyComparator(results, i));
  const states = new Map<number, string>();
  for (const r of results.main!.rows) {
    const state = stateF ? rank(r[2] ?? null, 0) : 0;
    const text = stateF ? env.keyText(stateF, r[2] ?? null) : '';
    states.set(state, text);
    cells.set(JSON.stringify([r[0] ?? null, r[1] ?? null]), { row: r[0] ?? null, col: r[1] ?? null, state, stateText: text, amount: num(r[stateF ? 3 : 2]), tips: r.slice(stateF ? 4 : 3) as Scalar[] });
  }
  return {
    rows: uniq(0).map((value) => ({ value, label: env.keyText(rowF!, value) })),
    cols: uniq(1).map((value) => ({ value, label: env.keyText(colF!, value) })),
    cells,
    states: [...states].sort((a, b) => a[0] - b[0]).map((x) => x[1]),
  };
}
