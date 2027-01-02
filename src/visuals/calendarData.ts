import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { ChartEnv } from './chartEnv';
import { selectionKey } from './common';
import type { ScaleDomain } from './colorScale';
import { keyComparator, type VisualQueries } from './query';
import { toDay } from './rowReader';

export interface Day {
  key: string;
  value: Scalar;
  day: number;
  date: Date;
  /** 0 = Senin. */
  weekday: number;
  /** Kolom minggu di dalam tahun. */
  week: number;
  measure: number | null;
  kind: string;
  tips: Scalar[];
}

/** Tempat sebuah hari di kisi tahunnya: baris Senin sampai Minggu, kolom minggu. */
export function placeDay(day: number): Pick<Day, 'date' | 'weekday' | 'week'> & { year: number } {
  const date = new Date(day * 86_400_000);
  const year = date.getUTCFullYear();
  const first = new Date(Date.UTC(year, 0, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const index = Math.round((date.getTime() - first.getTime()) / 86_400_000);
  return { date, year, weekday: (date.getUTCDay() + 6) % 7, week: Math.floor((index + lead) / 7) };
}

/** Hari-hari di antara hari pertama dan terakhir datanya yang tidak punya baris, mis. hari tanpa kejadian. */
export function emptyDays(days: Day[], start: number, end: number): Array<ReturnType<typeof placeDay> & { day: number }> {
  const seen = new Set(days.map((d) => d.day));
  const out = [];
  for (let day = start; day <= end; day++) if (!seen.has(day)) out.push({ day, ...placeDay(day) });
  return out;
}

/** Batas warna: persentil ke-2 dan ke-98 supaya satu hari luar biasa tidak memudarkan hari lain. */
export function robustDomain(values: number[], diverging: boolean): ScaleDomain | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]!;
  const [lo, hi] = [at(0.02), at(0.98)];
  if (!diverging) return { min: lo, max: hi, mid: (lo + hi) / 2 };
  const edge = Math.max(Math.abs(lo), Math.abs(hi));
  return { min: -edge, max: edge, mid: 0 };
}

export function calendarYears(queries: Pick<VisualQueries, 'fields'>, results: Record<string, QueryResult>, env: Pick<ChartEnv, 'keyText'>, diverging: boolean): { years: Array<{ year: number; days: Day[] }>; domain: ScaleDomain | null; calm: string | null } {
  const legend = queries.fields.legend?.[0];
  const m = legend ? 2 : 1;
  const years = new Map<number, Day[]>();
  const nums: number[] = [];
  for (const row of results.main!.rows) {
    const day = toDay(row[0] ?? null);
    if (day === null) continue;
    const { year, ...place } = placeDay(day);
    const v = row[m];
    const measure = typeof v === 'number' && Number.isFinite(v) ? v : null;
    if (measure !== null) nums.push(measure);
    const d: Day = { key: selectionKey(row.slice(0, m)), value: row[0] ?? null, day, ...place, measure, kind: legend ? env.keyText(legend, row[1] ?? null) : '', tips: row.slice(m + 1) };
    if (!years.has(year)) years.set(year, []);
    years.get(year)!.push(d);
  }
  const sorted = [...years.entries()].sort((a, b) => b[0] - a[0]).map(([year, days]) => ({ year, days: days.sort((a, b) => a.day - b.day) }));
  let calm: string | null = null;
  if (legend) {
    const all = [...new Set(results.main!.rows.map((r) => r[1] ?? null))].sort(keyComparator(results, 1));
    calm = env.keyText(legend, results['order:1']?.rows[0]?.[0] ?? all[0] ?? null);
  }
  return { years: sorted, domain: robustDomain(nums, diverging), calm };
}
