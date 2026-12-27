import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ChartEnv } from './chartEnv';
import { selectionKey } from './common';
import { keyComparator, type VisualQueries } from './query';

export interface Stop {
  key: string;
  value: Scalar;
  label: string;
  /** Nama tanpa kode di depannya: "KG25 Taman Mutiara" menjadi "Taman Mutiara". */
  short: string;
  status: string;
  above: number | null;
  below: number | null;
  normal: number | null;
}

export interface Line {
  name: string;
  stops: Stop[];
}

const num = (v: Scalar | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Baris query menjadi jalur dan titiknya. Kolom hasil: titik, jalur (opsional), status (opsional), lalu
 * ukuran atas, bawah, dan wajar. Status tenang adalah status pertama menurut urutan di model.
 */
export function lineRows(queries: Pick<VisualQueries, 'fields'>, results: Record<string, QueryResult>, env: Pick<ChartEnv, 'keyText'>): { lines: Line[]; max: number; calm: string | null } {
  const { details, group, legend, y, target } = queries.fields;
  const g = group?.length ? 1 : -1;
  const l = legend?.length ? (g > 0 ? 2 : 1) : -1;
  const m = 1 + (g > 0 ? 1 : 0) + (l > 0 ? 1 : 0);
  const b = y?.length ? m + 1 : -1;
  const n = target?.length ? m + 1 + (b > 0 ? 1 : 0) : -1;
  const rows = results.main!.rows;
  const byName = new Map<string, { raw: Scalar; stops: Stop[] }>();
  let max = 1;
  for (const row of rows) {
    const value = row[0] ?? null;
    const label = env.keyText(details![0]!, value);
    const raw = g > 0 ? (row[g] ?? null) : null;
    const name = g > 0 ? env.keyText(group![0]!, raw) : '';
    const stop: Stop = {
      key: selectionKey(row.slice(0, m)),
      value,
      label,
      short: label.replace(/^[A-Z]{1,4}\d{1,3}\s+/, ''),
      status: l > 0 ? env.keyText(legend![0]!, row[l] ?? null) : '',
      above: num(row[m]),
      below: b > 0 ? num(row[b]) : null,
      normal: n > 0 ? num(row[n]) : null,
    };
    max = Math.max(max, stop.above ?? 0, stop.below ?? 0, stop.normal ?? 0);
    if (!byName.has(name)) byName.set(name, { raw, stops: [] });
    byName.get(name)!.stops.push(stop);
  }
  const sorted = [...byName.entries()].sort((a, c) => (g > 0 ? keyComparator(results, g)(a[1].raw, c[1].raw) : 0));
  const lines = sorted.map(([name, { stops }]) => ({
    name,
    stops: stops.sort((p, q) => (p.label < q.label ? -1 : p.label > q.label ? 1 : 0)),
  }));
  let calm: string | null = null;
  if (l > 0) {
    const all = [...new Set(rows.map((r) => r[l] ?? null))].sort(keyComparator(results, l));
    const order = results[`order:${l}`]?.rows[0]?.[0];
    calm = env.keyText(legend![0]!, order ?? all[0] ?? null);
  }
  return { lines, max, calm };
}

/**
 * Status yang tidak perlu dilihat: status pertama, dan status yang diawali teks yang sama, mis. "Wajar" dan
 * "Wajar, keluar tidak dihitung", sehingga masalah yang sudah diketahui tetap terbaca tanpa ikut berteriak.
 */
export const isMarked = (status: string, calm: string | null): boolean => calm !== null && !status.startsWith(calm);

/** Titik yang namanya ditulis: yang ditandai lebih dulu, lalu ujung jalur, selama tidak saling menutupi. */
export function namedStops(stops: Stop[], calm: string | null, step: number): Set<number> {
  const out = new Set<number>();
  const room = Math.max(1, Math.ceil(24 / step));
  const free = (i: number) => ![...out].some((j) => Math.abs(i - j) < room);
  const marked = stops.map((s, i) => ({ s, i })).filter(({ s }) => isMarked(s.status, calm));
  marked.sort((a, b) => Math.abs((b.s.above ?? 0) - (b.s.normal ?? 0)) - Math.abs((a.s.above ?? 0) - (a.s.normal ?? 0)));
  for (const { i } of marked) if (free(i)) out.add(i);
  for (const i of [0, stops.length - 1]) if (stops.length && free(i)) out.add(i);
  if (step >= 40) stops.forEach((_, i) => free(i) && out.add(i));
  return out;
}
