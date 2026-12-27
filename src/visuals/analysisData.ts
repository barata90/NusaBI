/** Bentuk data untuk visual analisis (Sub-fase 4A): Uji beda, Faktor yang membedakan, Kelompok yang mirip, Kohor, dan Grafik kecil. */
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { VisualOptions } from '../report/types';
import { compareAverages, compareShares, falseDiscovery, holm, meanInterval, meanSampleSize, sameShares, shareSampleSize, wilson, type Average, type Difference, type Share } from '../stats/compare';
import { bestClusters, cluster, standardise } from '../stats/kmeans';
import { growTree, simplify, type Cell } from '../stats/tree';
import type { ChartEnv } from './chartEnv';
import { keyComparator, type OutcomeKind, type VisualQueries } from './query';

type Results = Record<string, QueryResult>;
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

/** Hasil satu kelompok: bagian (x dari n) atau rata-rata dengan simpangan baku. */
interface Outcome {
  n: number;
  rate: number;
  share?: Share;
  average?: Average;
}

/** Kolom hasil query: bagian = [x, n]; rata-rata = [rata-rata, simpangan baku, n]. */
function outcome(kind: OutcomeKind, cells: Scalar[]): Outcome | null {
  if (kind === 'share') {
    const [x, n] = [num(cells[0]) ?? 0, num(cells[1]) ?? 0];
    return n > 0 ? { n, rate: x / n, share: { x, n } } : null;
  }
  const [mean, sd, n] = [num(cells[0]), num(cells[1]) ?? 0, num(cells[2]) ?? 0];
  return n > 0 && mean !== null ? { n, rate: mean, average: { mean, sd, n } } : null;
}

const against = (a: Outcome, b: Outcome, level: number): Difference => (a.share && b.share ? compareShares(a.share, b.share, level) : compareAverages(a.average!, b.average!, level));

/** Semua yang lain: seluruh data dikurangi satu kelompok. */
function others(all: Outcome, one: Outcome): Outcome | null {
  const n = all.n - one.n;
  if (n <= 0) return null;
  if (all.share && one.share) {
    const x = Math.max(0, all.share.x - one.share.x);
    return { n, rate: x / n, share: { x: Math.min(x, n), n } };
  }
  const [a, o] = [all.average!, one.average!];
  const mean = (a.mean * a.n - o.mean * o.n) / n;
  const square = (g: Average) => g.sd ** 2 * (g.n - 1) + g.n * g.mean ** 2;
  const sd = n > 1 ? Math.sqrt(Math.max(0, (square(a) - square(o) - n * mean ** 2) / (n - 1))) : 0;
  return { n, rate: mean, average: { mean, sd, n } };
}

// ---------------------------------------------------------------- Uji beda

export interface CompareGroup {
  value: Scalar;
  label: string;
  n: number;
  rate: number;
  low: number;
  high: number;
  /** Selisih terhadap kelompok pembanding; kosong untuk pembanding itu sendiri. */
  versus?: Difference & { sure: boolean; need: number };
}

export interface CompareView {
  kind: OutcomeKind;
  level: number;
  groups: CompareGroup[];
  base: number;
  /** Peluang bahwa semua kelompok sebenarnya sama (hanya untuk bagian, tiga kelompok atau lebih). */
  same: number | null;
  /** Kelompok yang terlalu kecil untuk dinilai (kurang dari sepuluh). */
  small: number;
}

export function compareView(queries: VisualQueries, results: Results, env: ChartEnv, options: VisualOptions): CompareView {
  const kind = queries.outcome!;
  const level = (options.level ?? 95) / 100;
  const order = keyComparator(results, 0);
  const all = [...results.main!.rows]
    .sort((a, b) => order(a[0] ?? null, b[0] ?? null))
    .map((r) => ({ value: r[0] ?? null, label: env.keyText(queries.mainKeys[0]!, r[0] ?? null), o: outcome(kind, r.slice(1)) }))
    .filter((g): g is { value: Scalar; label: string; o: Outcome } => !!g.o);
  const used = all.filter((g) => g.o.n >= 10);
  const wanted = used.findIndex((g) => options.compareWith !== undefined && String(g.value) === options.compareWith);
  const base = Math.max(0, wanted);
  const differences = used.map((g, i) => (i === base ? null : against(used[base]!.o, g.o, level)));
  const fixed = holm(differences.filter((d) => d !== null).map((d) => (Number.isNaN(d.p) ? 1 : d.p)));
  let at = 0;
  const groups = used.map((g, i): CompareGroup => {
    const range = g.o.share ? wilson(g.o.share, level) : meanInterval(g.o.average!, level);
    const d = differences[i];
    if (!d) return { value: g.value, label: g.label, n: g.o.n, rate: g.o.rate, ...range };
    const p = fixed[at++]!;
    const b = used[base]!.o;
    const need = g.o.share ? shareSampleSize(b.rate, g.o.rate) : meanSampleSize(d.diff, b.average!.sd, g.o.average!.sd);
    return { value: g.value, label: g.label, n: g.o.n, rate: g.o.rate, ...range, versus: { ...d, p, sure: p < 1 - level, need } };
  });
  return { kind, level, groups, base, same: kind === 'share' && used.length > 2 ? sameShares(used.map((g) => g.o.share!)).p : null, small: all.length - used.length };
}

// ---------------------------------------------------------------- Faktor yang membedakan

export interface Driver {
  factor: number;
  value: Scalar;
  label: string;
  n: number;
  rate: number;
  rest: number;
  /** Berapa kali lipat dibanding semua yang lain. */
  ratio: number;
  diff: number;
  p: number;
  /** Beda tetap jelas setelah koreksi untuk banyaknya kelompok yang diperiksa. */
  sure: boolean;
}

export interface Combo {
  parts: Array<{ factor: number; is?: string; not?: string[] }>;
  n: number;
  rate: number;
  ratio: number;
}

export interface DriversView {
  kind: OutcomeKind;
  all: { n: number; rate: number };
  up: Driver[];
  down: Driver[];
  /** Semua kelompok yang diperiksa, termasuk yang tidak menonjol. */
  every: Driver[];
  /** Kelompok yang diperiksa, yang terlalu kecil, dan yang bedanya dapat dijelaskan oleh kebetulan. */
  tested: number;
  small: number;
  unsure: number;
  combos: Combo[];
}

export function driversView(queries: VisualQueries, results: Results, env: ChartEnv, most = 6): DriversView | null {
  const kind = queries.outcome!;
  const all = outcome(kind, results.total?.rows[0] ?? []);
  if (!all) return null;
  const least = Math.max(30, all.n * 0.001);
  const found: Driver[] = [];
  let small = 0;
  queries.mainKeys.forEach((field, factor) => {
    for (const r of results[`f${factor}`]?.rows ?? []) {
      const one = outcome(kind, r.slice(1));
      const rest = one && others(all, one);
      if (!one || !rest || one.n < least || rest.n < least) {
        small++;
        continue;
      }
      const d = against(rest, one, 0.95);
      found.push({ factor, value: r[0] ?? null, label: env.keyText(field, r[0] ?? null), n: one.n, rate: one.rate, rest: rest.rate, ratio: rest.rate !== 0 ? one.rate / rest.rate : Infinity, diff: d.diff, p: d.p, sure: false });
    }
  });
  const fixed = falseDiscovery(found.map((d) => (Number.isNaN(d.p) ? 1 : d.p)));
  found.forEach((d, i) => (d.sure = fixed[i]! < 0.05 && d.diff !== 0));
  const sure = found.filter((d) => d.sure);
  const strength = (d: Driver) => (kind === 'share' ? Math.abs(Math.log(d.ratio || 1e-6)) : Math.abs(d.diff));
  const pick = (up: boolean) => sure.filter((d) => d.diff > 0 === up).sort((a, b) => strength(b) - strength(a)).slice(0, most);
  const cells: Cell[] = (results.combo?.rows ?? []).map((r) => {
    const k = queries.mainKeys.length;
    return { keys: queries.mainKeys.map((f, i) => env.keyText(f, r[i] ?? null)), x: num(r[k]) ?? 0, n: num(r[k + 1]) ?? 0 };
  });
  const leaves = kind === 'share' && cells.length > 1 ? growTree(cells.filter((c) => c.n > 0)) : [];
  return {
    kind,
    all: { n: all.n, rate: all.rate },
    up: pick(true),
    down: pick(false),
    every: found,
    tested: found.length,
    small,
    unsure: found.length - sure.length,
    combos: leaves.length > 2 ? leaves.map((l) => ({ parts: simplify(l.rules), n: l.n, rate: l.x / l.n, ratio: all.rate ? l.x / l.n / all.rate : 0 })) : [],
  };
}

// ---------------------------------------------------------------- Kelompok yang mirip

export interface GroupPoint {
  value: Scalar;
  label: string;
  of: number;
  raw: number[];
}

export interface GroupsView {
  points: GroupPoint[];
  k: number;
  score: number;
  /** Rata-rata setiap ukuran per kelompok, dalam satuan aslinya. */
  means: number[][];
  overall: number[];
  /** Pusat kelompok dalam simpangan baku; dipakai untuk menyebut ciri yang menonjol. */
  centers: number[][];
  sizes: number[];
  /** Dua ukuran yang paling memisahkan kelompok: sumbu gambar. */
  axes: [number, number];
  /** Nama data yang angkanya tidak lengkap, sehingga tidak ikut dikelompokkan. */
  missing: string[];
}

export function groupsView(queries: VisualQueries, results: Results, env: ChartEnv, options: VisualOptions): GroupsView | null {
  const m = queries.mainMeasures.length;
  const rows = results.main!.rows.slice(0, queries.limit ?? 5000);
  const read = rows.map((r) => ({ value: r[0] ?? null, raw: r.slice(1, 1 + m).map((v) => num(v)) }));
  const full = read.filter((r): r is { value: Scalar; raw: number[] } => r.raw.every((v) => v !== null));
  if (full.length < 4 || new Set(full.map((r) => r.raw.join('|'))).size < 3) return null;
  const { z, mean, sd } = standardise(full.map((r) => r.raw));
  const c = options.clusters ? cluster(z, Math.min(options.clusters, full.length - 1)) : bestClusters(z);
  const between = mean.map((_, j) => c.centers.reduce((s, center, g) => s + c.sizes[g]! * center[j]! ** 2, 0));
  const ranked = between.map((_, j) => j).sort((a, b) => between[b]! - between[a]!);
  const axes = ranked.slice(0, 2).sort((a, b) => a - b);
  return {
    points: full.map((r, i) => ({ value: r.value, label: env.keyText(queries.mainKeys[0]!, r.value), of: c.of[i]!, raw: r.raw })),
    k: c.k,
    score: c.score,
    means: c.centers.map((center) => center.map((v, j) => mean[j]! + v * sd[j]!)),
    overall: mean,
    centers: c.centers,
    sizes: c.sizes,
    axes: [axes[0]!, axes[1] ?? axes[0]!],
    missing: read.filter((r) => r.raw.some((v) => v === null)).map((r) => env.keyText(queries.mainKeys[0]!, r.value)),
  };
}

/** Ciri kelompok yang menonjol: ukuran yang jauh di atas atau di bawah rata-rata, terkuat lebih dulu. */
export const traits = (center: number[], least = 0.45): Array<{ measure: number; high: boolean }> =>
  center
    .map((v, measure) => ({ measure, v }))
    .filter((x) => Math.abs(x.v) >= least)
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
    .map(({ measure, v }) => ({ measure, high: v > 0 }));

// ---------------------------------------------------------------- Kohor

export interface CohortRow {
  /** Bulan pertama, tahun × 12 + bulan − 1. */
  start: number;
  size: number;
  /** Bagian yang terlihat lagi 0, 1, 2, … bulan kemudian; berhenti di bulan data terakhir. */
  kept: number[];
}

export interface CohortView {
  rows: CohortRow[];
  /** Rata-rata tertimbang per bulan, dari kohor yang sudah selama itu diamati. */
  average: number[];
  months: number;
  entities: number;
}

/**
 * Baris hasil: benda, tahun, bulan (bulan pertama setiap benda menentukan kohornya), atau data yang sudah dijumlah:
 * tahun dan bulan mulai, tahun dan bulan pengamatan, banyaknya orang.
 */
export function cohortView(results: Results, { rows: most = 13, months: wide = 13, summed = false }: { rows?: number; months?: number; summed?: boolean } = {}): CohortView | null {
  const seen = new Map<string, Set<number>>();
  let last = -Infinity;
  const cohorts = new Map<number, { size: number; back: Map<number, number> }>();
  if (summed)
    for (const r of results.main!.rows) {
      const [y0, m0, y, m, n] = r.map(num);
      if (y0 == null || m0 == null || y == null || m == null || n == null) continue;
      const [start, at] = [y0 * 12 + m0 - 1, y * 12 + m - 1];
      if (at < start) continue;
      last = Math.max(last, at);
      const c = cohorts.get(start) ?? cohorts.set(start, { size: 0, back: new Map() }).get(start)!;
      c.back.set(at - start, (c.back.get(at - start) ?? 0) + n);
    }
  // Banyaknya orang pada bulan pertama adalah ukuran kohor; kohor tanpa bulan pertama tidak dapat dibandingkan.
  for (const [start, c] of cohorts) if (!(c.size = c.back.get(0) ?? 0)) cohorts.delete(start);
  for (const r of summed ? [] : results.main!.rows) {
    const [y, m] = [num(r[1]), num(r[2])];
    if (r[0] === null || y === null || m === null) continue;
    const at = y * 12 + m - 1;
    last = Math.max(last, at);
    const key = String(r[0]);
    (seen.get(key) ?? seen.set(key, new Set()).get(key)!).add(at);
  }
  for (const months of seen.values()) {
    const start = Math.min(...months);
    const c = cohorts.get(start) ?? { size: 0, back: new Map<number, number>() };
    c.size++;
    for (const at of months) c.back.set(at - start, (c.back.get(at - start) ?? 0) + 1);
    cohorts.set(start, c);
  }
  if (cohorts.size === 0) return null;
  const rows = [...cohorts]
    .sort((a, b) => a[0] - b[0])
    .slice(-most)
    .map(([start, c]): CohortRow => ({ start, size: c.size, kept: Array.from({ length: Math.min(wide, last - start + 1) }, (_, k) => (c.back.get(k) ?? 0) / c.size) }));
  const months = Math.max(...rows.map((r) => r.kept.length));
  const average = Array.from({ length: months }, (_, k) => {
    const old = rows.filter((r) => r.kept.length > k);
    const people = old.reduce((s, r) => s + r.size, 0);
    return people ? old.reduce((s, r) => s + r.kept[k]! * r.size, 0) / people : NaN;
  });
  return { rows, average, months, entities: summed ? [...cohorts.values()].reduce((s, c) => s + c.size, 0) : seen.size };
}

// ---------------------------------------------------------------- Grafik kecil

export interface SmallChart {
  value: Scalar;
  label: string;
  /** Satu deret per measure, sepanjang sumbu bersama; kosong bila tidak ada nilai. */
  series: Array<Array<number | null>>;
  last: number | null;
  /** Perubahan dari nilai pertama ke nilai terakhir, sebagai bagian dari nilai pertama. */
  change: number | null;
}

export interface SmallCharts {
  axis: Scalar[];
  charts: SmallChart[];
  low: number;
  high: number;
  /** Kelompok yang tidak digambar karena batas jumlah. */
  rest: number;
}

export function smallCharts(queries: VisualQueries, results: Results, env: ChartEnv, options: VisualOptions): SmallCharts {
  const [group, axisField] = [queries.mainKeys[0]!, queries.mainKeys[1]!];
  void axisField;
  const m = queries.mainMeasures.length;
  const byAxis = keyComparator(results, 1);
  const axis = [...new Map(results.main!.rows.map((r) => [JSON.stringify(r[1] ?? null), r[1] ?? null])).values()].sort(byAxis);
  const place = new Map(axis.map((v, i) => [JSON.stringify(v), i]));
  const groups = new Map<string, SmallChart>();
  for (const r of results.main!.rows) {
    const key = JSON.stringify(r[0] ?? null);
    let g = groups.get(key);
    if (!g) {
      g = { value: r[0] ?? null, label: env.keyText(group, r[0] ?? null), series: Array.from({ length: m }, () => new Array<number | null>(axis.length).fill(null)), last: null, change: null };
      groups.set(key, g);
    }
    for (let j = 0; j < m; j++) g.series[j]![place.get(JSON.stringify(r[1] ?? null))!] = num(r[2 + j]);
  }
  for (const g of groups.values()) {
    const seen = g.series[0]!.filter((v): v is number => v !== null);
    g.last = seen.at(-1) ?? null;
    g.change = seen.length > 1 && seen[0] ? (g.last! - seen[0]) / Math.abs(seen[0]) : null;
  }
  const byGroup = keyComparator(results, 0);
  const sort = options.sort ?? 'valueDesc';
  const charts = [...groups.values()].sort((a, b) =>
    sort === 'axisAsc' ? byGroup(a.value, b.value) : sort === 'axisDesc' ? byGroup(b.value, a.value) : (sort === 'valueAsc' ? 1 : -1) * ((a.last ?? -Infinity) - (b.last ?? -Infinity)) || byGroup(a.value, b.value),
  );
  const shown = charts.slice(0, options.maxCategories ?? 12);
  const values = shown.flatMap((g) => g.series.flat()).filter((v): v is number => v !== null);
  return { axis, charts: shown, low: Math.min(0, ...values), high: Math.max(0, ...values), rest: charts.length - shown.length };
}

// ---------------------------------------------------------------- Uraian bertahap

export interface BreakdownItem {
  value: Scalar;
  label: string;
  amount: number | null;
}

export interface BreakdownColumn {
  factor: number;
  /** Faktor dipilih dari data, bukan oleh pembaca. */
  auto: boolean;
  items: BreakdownItem[];
  /** Nilai yang dipilih untuk dibuka. */
  picked?: Scalar;
}

/** Kolom berurutan dari kiri ke kanan. Pada langkah otomatis dipakai faktor yang nilai teratasnya paling besar (atau paling kecil). */
export function breakdownColumns(queries: VisualQueries, results: Results, env: ChartEnv): { all: number | null; columns: BreakdownColumn[] } {
  const columns: BreakdownColumn[] = [];
  for (const step of queries.steps ?? []) {
    const first = (plan: string) => num(results[plan]?.rows.find((r) => num(r[1]) !== null)?.[1]);
    const known = step.options.filter((o) => first(o.plan) !== null);
    // Faktor dengan satu nilai saja tidak menguraikan apa pun.
    const useful = known.filter((o) => (results[o.plan]?.rows.length ?? 0) > 1);
    const from = useful.length ? useful : known;
    const best = step.pick === 'given' ? step.options[0] : [...from].sort((a, b) => (step.pick === 'max' ? 1 : -1) * (first(b.plan)! - first(a.plan)!))[0];
    if (!best || !results[best.plan]) break;
    const field = queries.mainKeys[best.factor]!;
    columns.push({
      factor: best.factor,
      auto: step.pick !== 'given',
      items: results[best.plan]!.rows.map((r) => ({ value: r[0] ?? null, label: env.keyText(field, r[0] ?? null), amount: num(r[1]) })),
      ...(step.value !== undefined ? { picked: step.value } : {}),
    });
  }
  return { all: num(results.total?.rows[0]?.[0]), columns };
}

// ---------------------------------------------------------------- Kepekaan dan target

export interface Swing {
  measureId: string;
  name: string;
  /** Nilai penggeser sekarang. */
  now: number;
  /** Hasil pada nilai terkecil dan terbesar penggeser. */
  first: { at: number; value: number };
  last: { at: number; value: number };
  span: number;
  /** Nilai penggeser yang mencapai target: terdekat dari nilai sekarang; `null` bila tidak tercapai. */
  reach?: number | null;
}

export function swings(queries: VisualQueries, results: Results, goal?: number): { now: number | null; items: Swing[] } {
  const items = (queries.tried ?? []).flatMap((p, i): Swing[] => {
    const points = p.at.map((at, j) => ({ at, value: num(results[`p${i}:${j}`]?.rows[0]?.[0]) })).filter((x): x is { at: number; value: number } => x.value !== null);
    if (points.length < 2) return [];
    const [first, last] = [points[0]!, points.at(-1)!];
    const values = points.map((x) => x.value);
    const swing: Swing = { measureId: p.measureId, name: p.name, now: p.now, first, last, span: Math.max(...values) - Math.min(...values) };
    if (goal !== undefined) {
      // Di antara dua titik yang dicoba, hasil dianggap berubah lurus.
      let best: number | null = null;
      for (let j = 1; j < points.length; j++) {
        const [a, b] = [points[j - 1]!, points[j]!];
        if ((a.value - goal) * (b.value - goal) > 0) continue;
        const at = a.value === b.value ? a.at : a.at + ((goal - a.value) / (b.value - a.value)) * (b.at - a.at);
        if (best === null || Math.abs(at - p.now) < Math.abs(best - p.now)) best = at;
      }
      swing.reach = best;
    }
    return [swing];
  });
  return { now: num(results.total?.rows[0]?.[0]), items: items.sort((a, b) => b.span - a.span) };
}
