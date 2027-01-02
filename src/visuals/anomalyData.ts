import type { TFunction } from '../i18n';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { ANOMALY_PLAN, MAX_SERIES_POINTS } from '../insights/queries';
import { MIN_SERIES_POINTS, readSeriesStats, type RobustOptions, type SeriesPoint, type SeriesStats } from '../insights/stats';
import { formatNumber } from './format';
import type { VisualQueries } from './query';

/**
 * Penghubung murni deteksi anomali grafik garis/area (Sub-fase 3A): mencocokkan statistik deret
 * (query `anomaly`) dengan kategori yang tampil (baris query utama), dipakai renderer, tampilan
 * tabel, dan test. Anomali di luar kategori yang tampil (batas kategori) dilaporkan, bukan dibuang.
 */

export type AnomalyStatus = 'ok' | 'short' | 'tooLong' | 'legend' | 'nonNumeric' | 'percent';

export interface AnomalyView {
  status: AnomalyStatus;
  options: RobustOptions;
  stats: SeriesStats | null;
  /** Statistik per kategori yang tampil (urutan kategori grafik); null bila kategori tidak ada di deret (BLANK). */
  byCategory: Array<SeriesPoint | null>;
  /** Jumlah anomali di seluruh deret. */
  anomalies: number;
  /** Anomali yang kategorinya tidak tampil (melebihi batas kategori). */
  hidden: number;
}

const keyOf = (v: Scalar) => JSON.stringify([v]);

/** Kategori yang tampil pada grafik tanpa legenda: kunci baris query utama sampai batas kategori. */
export function shownCategories(queries: VisualQueries, results: Record<string, QueryResult>): Scalar[] {
  const main = results.main;
  if (!main) return [];
  return main.rows.slice(0, queries.limit ?? 100).map((r) => r[0] ?? null);
}

export function anomalyView(queries: VisualQueries, results: Record<string, QueryResult>, stacking?: string): AnomalyView | null {
  const info = queries.anomaly;
  if (!info) return null;
  const empty = (status: AnomalyStatus): AnomalyView => ({ status, options: info.options, stats: null, byCategory: [], anomalies: 0, hidden: 0 });
  if (info.unavailable) return empty(info.unavailable);
  // Area 100%: nilai yang digambar berupa persentase, sedangkan rentang harapan dalam satuan measure.
  if (stacking === 'percent') return empty('percent');
  const res = results[ANOMALY_PLAN];
  if (!res) return null;
  const stats = readSeriesStats(res, 1);
  if (stats.points.length > MAX_SERIES_POINTS) return { ...empty('tooLong'), stats };
  const byKey = new Map(stats.points.map((p) => [keyOf(p.keys[0] ?? null), p]));
  const categories = shownCategories(queries, results);
  const byCategory = categories.map((c) => byKey.get(keyOf(c)) ?? null);
  const anomalies = stats.points.filter((p) => p.anomaly !== null).length;
  const shown = byCategory.filter((p) => p?.anomaly != null).length;
  return {
    status: stats.residual.n < MIN_SERIES_POINTS ? 'short' : 'ok',
    options: info.options,
    stats,
    byCategory,
    anomalies,
    hidden: anomalies - shown,
  };
}

/** Catatan di bawah grafik: metode, ambang, jumlah anomali, atau alasan tidak dinilai. */
export function anomalyNotes(view: AnomalyView, t: TFunction, locale: string): string[] {
  const k = formatNumber(view.options.threshold, locale);
  const w = view.options.window;
  const n = view.stats?.residual.n ?? 0;
  switch (view.status) {
    case 'legend':
      return [t('anomaly.note.legend')];
    case 'nonNumeric':
      return [t('anomaly.note.nonNumeric')];
    case 'percent':
      return [t('anomaly.note.percent')];
    case 'tooLong':
      return [t('anomaly.note.tooLong', { limit: formatNumber(MAX_SERIES_POINTS, locale) })];
    case 'short':
      return [t('anomaly.note.short', { min: MIN_SERIES_POINTS, n })];
    case 'ok':
      return [
        view.anomalies ? t('anomaly.note.found', { count: view.anomalies, n, k, w }) : t('anomaly.note.none', { n, k, w }),
        ...(view.options.weekday ? [t('anomaly.note.weekday')] : []),
        ...(view.hidden ? [t('anomaly.note.hidden', { count: view.hidden })] : []),
      ];
  }
}
