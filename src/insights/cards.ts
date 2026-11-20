import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { contributionPlanName, INSIGHT_PLAN, insightPair, MAX_CATEGORY_ROWS, MAX_CONTRIB_ROWS, MAX_SERIES_POINTS, type InsightPair, type InsightQueryInfo } from './queries';
import {
  MIN_CATEGORIES,
  MIN_SERIES_POINTS,
  readCategoryStats,
  readContributions,
  readSeriesStats,
  type CategoryStats,
  type CategoryValue,
  type ContributionRow,
  type SeriesPoint,
  type SeriesStats,
} from './stats';

/**
 * Model kartu visual Insight: fungsi murni dari hasil query (angka engine dan statistik DuckDB) ke
 * daftar kartu dan catatan. Tidak ada angka yang dijumlahkan di sini; pembagian hanya untuk porsi
 * dan persentase tampilan.
 */

export const MAX_ANOMALY_CARDS = 3;
export const MAX_CHANGE_CARDS = 3;
export const MAX_DRIVER_DIMS = 3;
export const MAX_DRIVER_ROWS = 3;
export const MAX_OUTLIER_VALUES = 3;

export interface DriverRow extends ContributionRow {
  /** Porsi terhadap selisih total (bertanda: positif = searah perubahan). */
  share: number;
}

export interface DriverDim {
  /** Indeks dimensi di sumur Dimensi. */
  dim: number;
  /** Nilai yang searah perubahan, menurun menurut porsi (maks. `MAX_DRIVER_ROWS`). */
  rows: DriverRow[];
  /** Porsi terbesar satu nilai searah perubahan (0 bila tidak ada). */
  topShare: number;
  /** Jumlah selisih semua nilai sama dengan selisih total (measure aditif terhadap dimensi ini). */
  additive: boolean;
  sumDelta: number;
  /** Jumlah nilai dimensi pada kedua periode. */
  count: number;
}

export type InsightCard =
  | { kind: 'latest'; to: SeriesPoint; from: SeriesPoint | null; lastYear: { keys: Scalar[]; value: number } | null }
  /** `pending`: hasil kontribusi untuk pasangan ini belum tersedia (query sedang berjalan). */
  | { kind: 'drivers'; pair: InsightPair; total: number; dims: DriverDim[]; pending: boolean }
  | { kind: 'anomaly'; point: SeriesPoint }
  | { kind: 'change'; point: SeriesPoint; from: SeriesPoint }
  | { kind: 'outlier'; dim: number; values: CategoryValue[]; count: number; stats: CategoryStats }
  | { kind: 'quiet'; n: number };

export type InsightNote =
  | { kind: 'noTime' }
  | { kind: 'noDims' }
  | { kind: 'shortSeries'; n: number; min: number }
  | { kind: 'blankPeriods'; rows: number; value: number | null }
  | { kind: 'gaps'; periods: number }
  | { kind: 'seriesTooLong'; limit: number }
  | { kind: 'moreAnomalies'; count: number }
  | { kind: 'moreChanges'; count: number }
  | { kind: 'fewCategories'; dim: number; n: number; min: number }
  | { kind: 'tooManyCategories'; dim: number; limit: number }
  | { kind: 'contribTooMany'; dim: number; limit: number }
  | { kind: 'noChange'; pair: InsightPair };

export interface InsightView {
  cards: InsightCard[];
  notes: InsightNote[];
  series: SeriesStats | null;
  pair: InsightPair | null;
  /** Nilai measure seluruh konteks (engine). */
  total: number | null;
  /** Tidak ada titik deret maupun nilai dimensi. */
  empty: boolean;
}

const num = (v: Scalar | undefined): number | null => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** Kunci periode yang sama tahun sebelumnya (bulan/kuartal: tahun − 1). */
function lastYearKeys(keys: Scalar[]): Scalar[] {
  const year = num(keys[0]);
  return year === null ? keys : [year - 1, ...keys.slice(1)];
}

function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Penyumbang perubahan per dimensi, diurutkan menurut porsi terbesar satu nilai searah perubahan. */
export function driverDims(info: InsightQueryInfo, results: Record<string, QueryResult>, pair: InsightPair, notes: InsightNote[]): { dims: DriverDim[]; pending: boolean } {
  const total = pair.to.value - pair.from.value;
  const sign = Math.sign(total);
  const dims: DriverDim[] = [];
  let pending = false;
  info.dims.forEach((_, i) => {
    const res = results[contributionPlanName(i, pair)];
    if (!res) {
      pending = true;
      return;
    }
    const c = readContributions(res);
    if (c.sourceRows > MAX_CONTRIB_ROWS) {
      notes.push({ kind: 'contribTooMany', dim: i, limit: MAX_CONTRIB_ROWS });
      return;
    }
    const aligned = c.rows
      .filter((r) => r.delta * sign > 0)
      .map((r) => ({ ...r, share: r.delta / total }))
      .sort((a, b) => b.share - a.share);
    dims.push({
      dim: i,
      rows: aligned.slice(0, MAX_DRIVER_ROWS),
      topShare: aligned[0]?.share ?? 0,
      additive: sameNumber(c.sumDelta, total),
      sumDelta: c.sumDelta,
      count: c.rows.length,
    });
  });
  return { dims: dims.sort((a, b) => b.topShare - a.topShare || a.dim - b.dim), pending };
}

export function buildInsightView(info: InsightQueryInfo, results: Record<string, QueryResult>): InsightView {
  const cards: InsightCard[] = [];
  const notes: InsightNote[] = [];
  const total = num(results[INSIGHT_PLAN.total]?.rows[0]?.[0]);
  let series: SeriesStats | null = null;
  let pair: InsightPair | null = null;

  if (!info.time) notes.push({ kind: 'noTime' });
  const seriesRes = info.time ? results[INSIGHT_PLAN.series] : undefined;
  if (info.time && seriesRes) {
    const stats = readSeriesStats(seriesRes, info.time.keys.length);
    if (stats.points.length > MAX_SERIES_POINTS) {
      notes.push({ kind: 'seriesTooLong', limit: MAX_SERIES_POINTS });
    } else {
      series = stats;
    }
  }

  if (series && series.points.length) {
    const pts = series.points;
    if (series.blankKeyRows > 0) notes.push({ kind: 'blankPeriods', rows: series.blankKeyRows, value: series.blankKeyValue });
    const skipped = pts.reduce((s, p) => s + Math.max(0, p.gap ?? 0), 0);
    if (skipped > 0) notes.push({ kind: 'gaps', periods: skipped });

    const last = pts[pts.length - 1]!;
    const prev = pts.length > 1 ? pts[pts.length - 2]! : null;
    cards.push({ kind: 'latest', to: last, from: prev, lastYear: last.lastYear !== null ? { keys: lastYearKeys(last.keys), value: last.lastYear } : null });

    pair = insightPair(series, info.focus);
    if (pair && info.dims.length) {
      if (pair.to.value === pair.from.value) notes.push({ kind: 'noChange', pair });
      else {
        const d = driverDims(info, results, pair, notes);
        cards.push({ kind: 'drivers', pair, total: pair.to.value - pair.from.value, dims: d.dims.slice(0, MAX_DRIVER_DIMS), pending: d.pending });
      }
    }

    if (!series.enough) {
      notes.push({ kind: 'shortSeries', n: series.residual.n, min: MIN_SERIES_POINTS });
    } else {
      const anomalies = pts.filter((p) => p.anomaly !== null).sort((a, b) => Math.abs(b.z) - Math.abs(a.z) || a.index - b.index);
      const changes = pts.filter((p) => p.bigChange !== null).sort((a, b) => Math.abs(b.zDelta ?? 0) - Math.abs(a.zDelta ?? 0) || a.index - b.index);
      anomalies.slice(0, MAX_ANOMALY_CARDS).forEach((point) => cards.push({ kind: 'anomaly', point }));
      if (anomalies.length > MAX_ANOMALY_CARDS) notes.push({ kind: 'moreAnomalies', count: anomalies.length - MAX_ANOMALY_CARDS });
      changes.slice(0, MAX_CHANGE_CARDS).forEach((point) => cards.push({ kind: 'change', point, from: pts[point.index - 2]! }));
      if (changes.length > MAX_CHANGE_CARDS) notes.push({ kind: 'moreChanges', count: changes.length - MAX_CHANGE_CARDS });
      if (!anomalies.length && !changes.length) cards.push({ kind: 'quiet', n: pts.length });
    }
  }

  let anyCategory = false;
  info.dims.forEach((_, i) => {
    const res = results[`${INSIGHT_PLAN.category}${i}`];
    if (!res) return;
    const stats = readCategoryStats(res, 1);
    if (stats.values.length) anyCategory = true;
    if (stats.sourceRows > MAX_CATEGORY_ROWS) {
      notes.push({ kind: 'tooManyCategories', dim: i, limit: MAX_CATEGORY_ROWS });
      return;
    }
    if (!stats.enough) {
      if (stats.values.length) notes.push({ kind: 'fewCategories', dim: i, n: stats.summary.n, min: MIN_CATEGORIES });
      return;
    }
    const outliers = stats.values.filter((v) => v.outlier !== null);
    if (outliers.length) cards.push({ kind: 'outlier', dim: i, values: outliers.slice(0, MAX_OUTLIER_VALUES), count: outliers.length, stats });
  });
  if (!info.dims.length) notes.push({ kind: 'noDims' });

  const empty = !(series && series.points.length) && !anyCategory;
  return { cards, notes, series, pair, total, empty };
}
