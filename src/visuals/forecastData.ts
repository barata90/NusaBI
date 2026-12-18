import type { TFunction } from '../i18n';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { axisStep, type AxisStatus, type AxisStep } from '../forecast/axis';
import { isSeasonalFamily, type CandidateResult, type ForecastResult, type ForecastSettings, type IntervalLevel } from '../forecast/select';
import type { ForecastOptions } from '../report/types';
import { formatNumber } from './format';
import type { VisualQueries } from './query';

/**
 * Penghubung murni peramalan grafik garis/area (Sub-fase 3D): membaca deret dari hasil query utama
 * (urutan sumbu naik, kategori yang sama dengan grafik), menyusun pengaturan, lalu menyelaraskan
 * hasil peramalan dengan kategori grafik. Dipakai `useVisualData` (masukan untuk worker), renderer,
 * tampilan tabel, dan test.
 */

/** Batas titik deret yang diramal (sama dengan batas deteksi anomali). */
export const MAX_FORECAST_POINTS = 5000;
export const MAX_HORIZON = 1000;
export const MAX_SEASON = 1000;
export const DEFAULT_LEVEL: IntervalLevel = 95;
/** Horizon otomatis tanpa musiman. */
export const DEFAULT_HORIZON = 5;

/** Alasan tidak tersedia yang diketahui saat query disusun. */
export type ForecastBlock = 'legend' | 'nonNumeric' | 'sort' | 'percent' | 'datePart';

export interface ForecastInfo {
  options: ForecastOptions;
  unavailable?: ForecastBlock;
}

export type ForecastInputStatus = ForecastBlock | 'truncated' | 'blankValue' | 'tooLong' | Exclude<AxisStatus, 'ok'>;

export type ForecastInput =
  | { status: 'ok'; keys: Scalar[]; values: number[]; settings: ForecastSettings; axis: AxisStep }
  | { status: ForecastInputStatus; missing?: number; count?: number };

/** Hasil peramalan yang dihitung sesudah query (di worker), disimpan bersama hasil visual. */
export interface ForecastDerived {
  /** Tanda masukan (nilai dan pengaturan) agar hasil lama tidak dipakai untuk masukan baru. */
  key: string;
  result?: ForecastResult;
  error?: string;
}

export interface VisualDerived {
  forecast?: ForecastDerived;
}

const toNumber = (v: Scalar | undefined): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  // BIGINT di luar 2^53 dibawa sebagai teks digit (lihat engine/result.ts).
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};

const clampInt = (v: number | undefined, lo: number, hi: number): number | undefined => {
  if (v === undefined || !Number.isFinite(v)) return undefined;
  return Math.min(hi, Math.max(lo, Math.round(v)));
};

/** Pengaturan efektif dari opsi visual, langkah sumbu, dan panjang deret. */
export function resolveSettings(options: ForecastOptions, axis: AxisStep, n: number): ForecastSettings {
  const season = clampInt(options.season, 1, MAX_SEASON) ?? axis.season;
  const horizon = clampInt(options.horizon, 1, MAX_HORIZON) ?? Math.max(1, Math.min(season >= 2 ? season : DEFAULT_HORIZON, n));
  const ignoreLast = clampInt(options.ignoreLast, 0, Math.max(0, n - 3)) ?? 0;
  return {
    horizon,
    season,
    model: options.model ?? 'auto',
    scale: options.scale ?? 'auto',
    level: options.level ?? DEFAULT_LEVEL,
    ignoreLast,
  };
}

/** Deret dan pengaturan dari hasil query utama, atau alasan tidak dapat diramal. */
export function forecastInput(queries: VisualQueries, results: Record<string, QueryResult>): ForecastInput | null {
  const info = queries.forecast;
  if (!info) return null;
  if (info.unavailable) return { status: info.unavailable };
  const main = results.main;
  if (!main) return null;
  // Query utama mengambil batas kategori + 1 baris: bila lebih, grafik terpotong dan ujung deret tidak tampil.
  if (main.rows.length > (queries.limit ?? 100)) return { status: 'truncated' };
  if (main.rows.length > MAX_FORECAST_POINTS) return { status: 'tooLong' };
  const keys = main.rows.map((r) => r[0] ?? null);
  const values = main.rows.map((r) => toNumber(r[1]));
  const blanks = values.filter((v) => v === null).length;
  if (blanks) return { status: 'blankValue', count: blanks };
  const axis = axisStep(keys);
  if (axis.status !== 'ok') return { status: axis.status, missing: axis.missing };
  const ys = values as number[];
  return { status: 'ok', keys, values: ys, settings: resolveSettings(info.options, axis, ys.length), axis };
}

/** Tanda masukan peramalan untuk mencocokkan hasil worker. */
export const forecastKey = (input: Extract<ForecastInput, { status: 'ok' }>) => JSON.stringify([input.values, input.settings]);

export type ForecastViewStatus = 'ok' | 'pending' | 'error' | 'short' | 'noModel' | ForecastInputStatus;

export interface ForecastView {
  status: ForecastViewStatus;
  input: Extract<ForecastInput, { status: 'ok' }> | null;
  result: ForecastResult | null;
  /** Jumlah titik celah (status `gaps`) atau nilai BLANK (status `blankValue`). */
  missing: number;
  /** Kunci periode sesudah data terakhir (horizon). */
  futureKeys: Scalar[];
  /** Per kategori grafik (data lalu masa depan): ramalan dan batas; null bila tidak ada. */
  mean: Array<number | null>;
  lower: Array<number | null>;
  upper: Array<number | null>;
  /** Indeks kategori titik latih terakhir (garis ramalan dimulai dari titik ini). */
  trainEnd: number;
}

const emptyView = (status: ForecastViewStatus, missing = 0): ForecastView => ({ status, input: null, result: null, missing, futureKeys: [], mean: [], lower: [], upper: [], trainEnd: -1 });

export function forecastView(queries: VisualQueries, results: Record<string, QueryResult>, derived: VisualDerived | undefined): ForecastView | null {
  const input = forecastInput(queries, results);
  if (!input) return null;
  if (input.status !== 'ok') return emptyView(input.status, input.missing ?? input.count ?? 0);
  const d = derived?.forecast;
  if (!d || d.key !== forecastKey(input)) return { ...emptyView('pending'), input };
  if (d.error || !d.result) return { ...emptyView('error'), input };
  const result = d.result;
  if (result.status !== 'ok') return { ...emptyView(result.status), input, result };
  const n = input.values.length;
  const { horizon } = input.settings;
  const total = n + horizon;
  const mean = new Array<number | null>(total).fill(null);
  const lower = new Array<number | null>(total).fill(null);
  const upper = new Array<number | null>(total).fill(null);
  const trainEnd = result.train - 1;
  // Garis dan pita ramalan disambung dari nilai aktual titik latih terakhir.
  if (trainEnd >= 0) {
    const y = input.values[trainEnd]!;
    mean[trainEnd] = y;
    if (input.settings.level) {
      lower[trainEnd] = y;
      upper[trainEnd] = y;
    }
  }
  for (const p of result.points) {
    const i = trainEnd + p.step;
    if (i >= total) break;
    mean[i] = p.mean;
    lower[i] = p.lower;
    upper[i] = p.upper;
  }
  return { status: 'ok', input, result, missing: 0, futureKeys: input.axis.future(horizon), mean, lower, upper, trainEnd };
}

/** Nama model untuk teks (dengan akhiran skala log). */
export function modelLabel(c: CandidateResult, t: TFunction): string {
  return t(`forecast.model.${c.candidate.family}`) + (c.candidate.log ? t('forecast.logSuffix') : '');
}

/** Parameter pemulusan sebagai teks pendek (α, β*, γ, φ yang dipakai model). */
export function paramsText(c: CandidateResult, locale: string): string {
  const p = c.params;
  if (!p) return '';
  const f = (v: number) => formatNumber(v, locale, { kind: 'number', decimals: 3 });
  const family = c.candidate.family;
  const parts = [`α ${f(p.alpha)}`];
  if (family === 'holt' || family === 'damped' || family === 'hw' || family === 'hwDamped') parts.push(`β* ${f(p.beta)}`);
  if (isSeasonalFamily(family)) parts.push(`γ ${f(p.gamma)}`);
  if (family === 'damped' || family === 'hwDamped') parts.push(`φ ${f(p.phi)}`);
  return parts.join(' · ');
}

const num2 = (v: number, locale: string) => formatNumber(v, locale, { kind: 'number', decimals: 2 });

/**
 * Catatan di bawah grafik: model, cara memilih, akurasi validasi silang, parameter, interval, dan uji
 * balik; atau alasan peramalan tidak tersedia. `value` memformat angka dalam satuan measure.
 */
export function forecastNotes(view: ForecastView, t: TFunction, locale: string, value: (v: number) => string): string[] {
  switch (view.status) {
    case 'pending':
      return [t('forecast.note.pending')];
    case 'error':
      return [t('forecast.note.error')];
    case 'gaps':
      return [t('forecast.note.gaps', { count: view.missing })];
    case 'blankValue':
      return [t('forecast.note.blankValue', { count: view.missing })];
    case 'truncated':
      return [t('forecast.note.truncated')];
    case 'tooLong':
      return [t('forecast.note.tooLong', { limit: formatNumber(MAX_FORECAST_POINTS, locale) })];
    case 'short':
      return [t('forecast.note.short', { min: view.result?.minAuto ?? 0, n: view.result?.train ?? 0 })];
    case 'noModel':
      return [t('forecast.note.noModel')];
    case 'ok':
      break;
    default:
      return [t(`forecast.note.${view.status}`)];
  }
  const r = view.result!;
  const s = r.settings;
  const c = r.chosen!;
  const grain = t(`forecast.grain.${view.input!.axis.grain}`);
  const notes: string[] = [];
  const model = modelLabel(c, t);
  const head = t('forecast.note.head', { h: s.horizon, grain, model });
  const evaluated = r.candidates.filter((x) => x.cv).length;
  if (c.cv) {
    const baseline = r.candidates.find((x) => x.candidate.family === 'snaive' && x.cv) ?? r.candidates.find((x) => x.candidate.family === 'naive' && x.cv);
    const score = c.cv.mase !== null ? t('forecast.note.mase', { v: num2(c.cv.mase, locale) }) : t('forecast.note.mae', { v: value(c.cv.mae) });
    const how =
      s.model === 'auto'
        ? t('forecast.note.chosenAuto', { k: evaluated, folds: r.folds, hcv: r.cvHorizon, score })
        : t('forecast.note.chosenFixed', { folds: r.folds, hcv: r.cvHorizon, score });
    const base =
      baseline && baseline !== c && baseline.cv!.mase !== null && c.cv.mase !== null
        ? t('forecast.note.baseline', { model: modelLabel(baseline, t), v: num2(baseline.cv!.mase, locale) })
        : '';
    notes.push(`${head} ${how}${base}`);
  } else {
    notes.push(`${head} ${t('forecast.note.noCv')}`);
  }
  const params = paramsText(c, locale);
  notes.push(
    [
      params ? t('forecast.note.params', { params }) : '',
      s.season < 2 ? t('forecast.note.noSeason') : t(isSeasonalFamily(c.candidate.family) ? 'forecast.note.season' : 'forecast.note.seasonUnused', { m: s.season }),
    ]
      .filter(Boolean)
      .join(' '),
  );
  if (s.level) notes.push(t(c.candidate.log ? 'forecast.note.intervalLog' : 'forecast.note.interval', { level: s.level }));
  if (s.model === 'auto') {
    // Model musiman yang datanya belum cukup (tanpa estimasi maupun tanpa lipatan): ambang terendah.
    const skipped = r.candidates.filter((x) => (x.status === 'cvShort' || x.status === 'short') && isSeasonalFamily(x.candidate.family));
    if (skipped.length) notes.push(t('forecast.note.seasonalSkipped', { min: Math.min(...skipped.map((x) => x.minPoints)), hcv: r.cvHorizon }));
  }
  if (r.backtest) {
    const b = r.backtest;
    const parts = [t('forecast.note.backtest', { n: b.count, mae: value(b.mae) })];
    if (b.mape !== null) parts.push(t('forecast.note.backtestMape', { v: num2(b.mape, locale) }));
    if (b.covered !== null) parts.push(t('forecast.note.backtestCovered', { covered: b.covered, n: b.count, level: s.level }));
    notes.push(parts.join(' '));
  }
  return notes;
}
