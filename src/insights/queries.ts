import type { CompiledMeasure } from '../engine/measure/compiler';
import type { QueryResult } from '../engine/result';
import type { ColumnFilter, Scalar } from '../model/filters';
import type { PlannedQuery } from '../model/planner';
import { isTemporalType } from '../model/types';
import type { DatePart } from '../model/types';
import type { FieldRef, InsightGrain, VisualConfig } from '../report/types';
import type { ResolvedField } from '../visuals/query';
import {
  categoryStatsSql,
  contributionSql,
  readSeriesStats,
  robustOptions,
  seriesStatsSql,
  type PeriodKind,
  type RobustOptions,
  type SeriesPoint,
  type SeriesStats,
} from './stats';

/**
 * Penyusun query deteksi anomali (grafik garis/area) dan visual "Insight otomatis". Nilai *measure*
 * selalu dari *planner* dengan filter visual yang sama; statistik dihitung di DuckDB (`stats.ts`).
 */

/** Batas titik deret (garis/area dan Insight); deret yang lebih panjang tidak dinilai. */
export const MAX_SERIES_POINTS = 5000;
/** Batas nilai dimensi untuk pencilan kategori. */
export const MAX_CATEGORY_ROWS = 1000;
/** Batas baris (periode × nilai dimensi) query kontribusi. */
export const MAX_CONTRIB_ROWS = 50_000;
/** Jumlah dimensi maksimal visual Insight. */
export const MAX_DIMENSIONS = 6;

/** Nama query visual Insight. */
export const INSIGHT_PLAN = { series: 'series', total: 'total', category: 'cat:', contribution: 'contrib:' } as const;
/** Nama query deteksi anomali grafik. */
export const ANOMALY_PLAN = 'anomaly';

interface PlanExtra {
  sort?: Array<{ kind: 'key' | 'measure'; index: number; dir: 'asc' | 'desc' }>;
  limit?: number;
  ordinal?: boolean;
}

/** Bagian dari VisualQueryBuilder yang dibutuhkan penyusun query insight. */
export interface InsightBuilder {
  resolve(ref: FieldRef): ResolvedField;
  plan(keys: ResolvedField[], measures: CompiledMeasure[], filters: ColumnFilter[], extra?: PlanExtra): PlannedQuery;
}

const ascKeys = (n: number): PlanExtra['sort'] => Array.from({ length: n }, (_, index) => ({ kind: 'key' as const, index, dir: 'asc' as const }));

/** Query deret dengan statistik: kunci urut naik, ordinal, dan batas titik. */
export function seriesPlan(builder: InsightBuilder, keys: ResolvedField[], measure: CompiledMeasure, filters: ColumnFilter[], options: RobustOptions, period?: PeriodKind): PlannedQuery {
  const base = builder.plan(keys, [measure], filters, { sort: ascKeys(keys.length), ordinal: true, limit: MAX_SERIES_POINTS + 1 });
  return { ...base, sql: seriesStatsSql({ base, measureIndex: 0, options, period }) };
}

// -----------------------------------------------------------------------------
// Sumur Waktu visual Insight

export interface InsightTime {
  /** Kunci periode query (mis. [tahun, bulan]). */
  keys: ResolvedField[];
  /** Kolom waktu tanpa bagian tanggal (untuk label). */
  column: ResolvedField;
  /** Satuan periode; null bila kolom waktu bukan tanggal (deret menurut nilai kolom). */
  grain: InsightGrain | null;
  /** Jenis indeks periode untuk celah dan tahun lalu (tidak ada untuk kolom bukan tanggal atau tanggal-waktu harian). */
  period?: PeriodKind;
}

const PART_RANK: Record<DatePart, number> = { year: 0, quarter: 1, month: 2, day: 3 };
const PART_GRAIN: Record<DatePart, InsightGrain> = { year: 'year', quarter: 'quarter', month: 'month', day: 'day' };

/**
 * Satuan periode: pilihan eksplisit, atau bagian tanggal terdalam di sumur Waktu (hierarki otomatis
 * Tahun → Kuartal → Bulan memberi bulan), atau bulan.
 */
export function insightGrain(axis: FieldRef[], explicit: InsightGrain | undefined): InsightGrain {
  if (explicit) return explicit;
  const first = axis[0];
  if (!first || first.kind !== 'column') return 'month';
  let best: DatePart | null = null;
  for (const r of axis) {
    if (r.kind !== 'column' || r.tableId !== first.tableId || r.column !== first.column || !r.datePart) continue;
    if (best === null || PART_RANK[r.datePart] > PART_RANK[best]) best = r.datePart;
  }
  return best ? PART_GRAIN[best] : 'month';
}

export function insightTime(builder: InsightBuilder, axis: FieldRef[], explicit: InsightGrain | undefined): InsightTime | null {
  const first = axis[0];
  if (!first || first.kind !== 'column') return null;
  const base = { kind: 'column' as const, tableId: first.tableId, column: first.column };
  const column = builder.resolve(base);
  if (!isTemporalType(column.dataType)) return { keys: [builder.resolve(first)], column, grain: null };
  const grain = insightGrain(axis, explicit);
  const part = (datePart: DatePart) => builder.resolve({ ...base, datePart });
  switch (grain) {
    case 'year':
      return { keys: [part('year')], column, grain, period: 'year' };
    case 'quarter':
      return { keys: [part('year'), part('quarter')], column, grain, period: 'quarter' };
    case 'month':
      return { keys: [part('year'), part('month')], column, grain, period: 'month' };
    case 'day':
      // Kolom tanggal-waktu: dikelompokkan per nilai waktu tanpa indeks periode (lihat ASSUMPTIONS).
      return { keys: [column], column, grain, ...(column.dataType === 'date' ? { period: 'day' as const } : {}) };
  }
}

// -----------------------------------------------------------------------------
// Visual Insight

export interface InsightQueryInfo {
  measure: ResolvedField;
  time: InsightTime | null;
  dims: ResolvedField[];
  options: RobustOptions;
  /** Kunci periode tujuan yang dijelaskan (pilihan pengguna); null = periode terakhir. */
  focus: Scalar[] | null;
}

export interface InsightPair {
  from: SeriesPoint;
  to: SeriesPoint;
  /** Pasangan dipilih pengguna (bukan periode terakhir bawaan). */
  focused: boolean;
}

/**
 * Nama query kontribusi dimensi ke-i untuk pasangan periode tertentu. Nama memuat kunci kedua periode
 * agar hasil lama (pasangan sebelumnya, selama query baru berjalan) tidak pernah dipakai untuk pasangan baru.
 */
export function contributionPlanName(i: number, pair: { from: { keys: Scalar[] }; to: { keys: Scalar[] } }): string {
  return `${INSIGHT_PLAN.contribution}${i}@${JSON.stringify([pair.from.keys, pair.to.keys])}`;
}

/** Pasangan periode yang dijelaskan: periode fokus dan titik bernilai sebelumnya, atau dua titik terakhir. */
export function insightPair(stats: SeriesStats, focus: Scalar[] | null): InsightPair | null {
  const pts = stats.points;
  if (pts.length < 2) return null;
  if (focus) {
    const key = JSON.stringify(focus);
    const i = pts.findIndex((p) => JSON.stringify(p.keys) === key);
    if (i >= 1) return { from: pts[i - 1]!, to: pts[i]!, focused: true };
  }
  return { from: pts[pts.length - 2]!, to: pts[pts.length - 1]!, focused: false };
}

export interface InsightPlans {
  plans: Record<string, PlannedQuery>;
  info: InsightQueryInfo;
  followUp: (results: Record<string, QueryResult>) => Record<string, PlannedQuery>;
}

/**
 * Query visual Insight: deret dengan statistik (bila sumur Waktu terisi), total konteks, pencilan
 * kategori per dimensi, lalu (query lanjutan) kontribusi per dimensi untuk pasangan periode.
 */
export function insightPlans(
  builder: InsightBuilder,
  visual: VisualConfig,
  measure: ResolvedField,
  compiled: CompiledMeasure,
  dims: ResolvedField[],
  filters: ColumnFilter[],
  focus: Scalar[] | null,
): InsightPlans {
  const opts = visual.options.insight;
  const options = robustOptions(opts);
  const time = insightTime(builder, visual.fields.axis ?? [], opts?.grain);
  const plans: Record<string, PlannedQuery> = {};
  plans[INSIGHT_PLAN.total] = builder.plan([], [compiled], filters);
  if (time) plans[INSIGHT_PLAN.series] = seriesPlan(builder, time.keys, compiled, filters, options, time.period);
  dims.forEach((d, i) => {
    const base = builder.plan([d], [compiled], filters, { sort: ascKeys(1), limit: MAX_CATEGORY_ROWS + 1 });
    plans[`${INSIGHT_PLAN.category}${i}`] = { ...base, sql: categoryStatsSql(base, 0, options) };
  });
  const info: InsightQueryInfo = { measure, time, dims, options, focus };
  const followUp = (results: Record<string, QueryResult>): Record<string, PlannedQuery> => {
    const series = results[INSIGHT_PLAN.series];
    if (!time || !series || !dims.length) return {};
    const pair = insightPair(readSeriesStats(series, time.keys.length), focus);
    if (!pair || pair.to.value === pair.from.value) return {};
    const out: Record<string, PlannedQuery> = {};
    dims.forEach((d, i) => {
      const base = builder.plan([...time.keys, d], [compiled], filters, { sort: ascKeys(time.keys.length + 1), limit: MAX_CONTRIB_ROWS + 1 });
      const sql = contributionSql(base, 0, time.keys.length, pair.from.keys, pair.to.keys);
      if (sql) out[contributionPlanName(i, pair)] = { ...base, sql };
    });
    return out;
  };
  return { plans, info, followUp };
}
