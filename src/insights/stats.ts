import type { QueryResult } from '../engine/result';
import { quoteIdent, sqlNumber } from '../engine/sql';
import { sqlLiteral, type Scalar } from '../model/filters';
import type { PlannedQuery } from '../model/planner';

/**
 * Statistik robust untuk deteksi anomali dan *insight* otomatis (Sub-fase 3A), dihitung di DuckDB
 * atas hasil query *planner* (nilai *measure* selalu dari engine, termasuk *measure* non-aditif).
 * Setiap fungsi `…Sql` membungkus `PlannedQuery` sebagai subquery dan menghasilkan satu query;
 * fungsi `read…` mengubah hasilnya menjadi objek bertipe.
 *
 * Metode (DECISIONS.md butir 64, ASSUMPTIONS.md bagian Sub-fase 3A):
 * - Deret waktu: nilai harapan = median bergerak terpusat selebar `window` titik (terpotong di ujung
 *   deret) ditambah median residual; residual = nilai − median bergerak. Skor-z termodifikasi
 *   (Iglewicz & Hoaglin, 1993) = (residual − median residual) / skala, dengan skala = MAD / 0,6745.
 *   Bila MAD = 0, skala = 1,253314 × MeanAD (rata-rata simpangan absolut terhadap median); bila
 *   MeanAD juga 0 (semua residual sama), skor-z = 0 dan tidak ada anomali.
 * - Dengan `weekday`, median residual setiap hari dalam minggu ditambahkan ke nilai harapan lebih dulu.
 * - Titik anomali bila |skor-z| > ambang (bawaan 3,5); setara dengan nilai di luar rentang harapan
 *   [harapan − ambang × skala, harapan + ambang × skala].
 * - Perubahan antarperiode: selisih nilai berurutan (titik bernilai sebelumnya) dan skor-z
 *   termodifikasi selisih itu terhadap semua selisih (median dan MAD seluruh selisih).
 * - Pencilan kategori: skor-z termodifikasi nilai setiap kategori terhadap median semua kategori.
 */

export interface RobustOptions {
  /** Ambang |skor-z termodifikasi|; titik dengan |z| > ambang ditandai. */
  threshold: number;
  /** Lebar jendela median bergerak deret waktu (bilangan ganjil). */
  window: number;
  /** Deret harian: selisih yang selalu ada pada hari tertentu (akhir pekan lebih sepi) tidak dihitung sebagai anomali. */
  weekday?: boolean;
}

/** Ambang bawaan Iglewicz & Hoaglin untuk skor-z termodifikasi. */
export const DEFAULT_THRESHOLD = 3.5;
export const DEFAULT_WINDOW = 5;
export const THRESHOLD_MIN = 1;
export const THRESHOLD_MAX = 10;
export const WINDOW_MIN = 3;
export const WINDOW_MAX = 51;
/** Jumlah minimal titik bernilai agar anomali dan perubahan besar deret waktu dinilai. */
export const MIN_SERIES_POINTS = 10;
/** Jumlah minimal kategori bernilai agar pencilan kategori dinilai. */
export const MIN_CATEGORIES = 5;
/** Φ⁻¹(0,75): MAD / 0,6745 menaksir simpangan baku untuk data normal. */
export const MAD_CONSTANT = 0.6745;
/** √(π/2): MeanAD × 1,253314 menaksir simpangan baku untuk data normal. */
export const MEANAD_CONSTANT = 1.253314;

/** Opsi yang dirapikan: ambang dalam [1, 10] dan jendela ganjil dalam [3, 51]. */
export function robustOptions(partial: Partial<RobustOptions> | undefined): RobustOptions {
  const t = Number(partial?.threshold);
  const threshold = Number.isFinite(t) ? Math.min(THRESHOLD_MAX, Math.max(THRESHOLD_MIN, t)) : DEFAULT_THRESHOLD;
  const w = Math.round(Number(partial?.window));
  let window = Number.isFinite(w) ? Math.min(WINDOW_MAX, Math.max(WINDOW_MIN, w)) : DEFAULT_WINDOW;
  if (window % 2 === 0) window += window === WINDOW_MAX ? -1 : 1;
  return { threshold, window, ...(partial?.weekday ? { weekday: true } : {}) };
}

/** Jenis skala robust yang dipakai: MAD, MeanAD (bila MAD = 0), atau nol (semua nilai sama). */
export type ScaleKind = 'mad' | 'meanad' | 'zero';

export interface RobustSummary {
  /** Jumlah nilai yang dinilai. */
  n: number;
  /** Median nilai (residual, selisih, atau nilai kategori). */
  center: number | null;
  mad: number | null;
  /** Skala skor-z (MAD / 0,6745, MeanAD × 1,253314, atau 0). */
  scale: number;
  kind: ScaleKind;
}

/**
 * Satuan periode deret waktu. Indeks periode (bilangan bulat berurutan) dipakai untuk mendeteksi
 * periode yang terlewati dan mencari periode yang sama tahun sebelumnya.
 * - `month`: kunci [tahun, bulan]; `quarter`: kunci [tahun, kuartal]; `year`: kunci [tahun];
 * - `day`: kunci [tanggal] (tipe DATE).
 */
export type PeriodKind = 'day' | 'month' | 'quarter' | 'year';

function periodIndexSql(kind: PeriodKind, keys: string[]): string {
  const k = keys.map((c) => `CAST(${c} AS BIGINT)`);
  switch (kind) {
    case 'month':
      return `(${k[0]} * 12 + ${k[1]} - 1)`;
    case 'quarter':
      return `(${k[0]} * 4 + ${k[1]} - 1)`;
    case 'year':
      return k[0]!;
    case 'day':
      return `date_diff('day', DATE '1970-01-01', CAST(${keys[0]} AS DATE))`;
  }
}

/** Jarak indeks periode ke periode yang sama tahun sebelumnya (tidak ada untuk hari dan tahun). */
export function seasonalLag(kind: PeriodKind | undefined): number | null {
  return kind === 'month' ? 12 : kind === 'quarter' ? 4 : null;
}

/** Kunci periode per jenis (jumlah kolom kunci di awal query). */
export function periodKeyCount(kind: PeriodKind | undefined): number {
  return kind === 'month' || kind === 'quarter' ? 2 : 1;
}

/** Skala robust dalam SQL dari kolom MAD dan MeanAD. */
function scaleSql(mad: string, meanad: string): string {
  return `CASE WHEN ${mad} > 0 THEN ${mad} / ${MAD_CONSTANT} WHEN ${meanad} > 0 THEN ${meanad} * ${MEANAD_CONSTANT} ELSE 0 END`;
}

function scaleKindSql(mad: string, meanad: string): string {
  return `CASE WHEN ${mad} > 0 THEN 'mad' WHEN ${meanad} > 0 THEN 'meanad' ELSE 'zero' END`;
}

/** Ambang sebagai DOUBLE (literal desimal DuckDB bertipe DECIMAL), agar perbandingan dengan skor-z persis. */
function thresholdSql(threshold: number): string {
  return `CAST(${sqlNumber(threshold)} AS DOUBLE)`;
}

function requireOrdinal(base: PlannedQuery): string {
  if (!base.ordinalColumn) throw new Error('PlannedQuery tanpa kolom ordinal');
  return quoteIdent(base.ordinalColumn);
}

export interface SeriesSqlSpec {
  /** Query deret dengan kunci periode (urut naik) dan kolom ordinal. */
  base: PlannedQuery;
  /** Indeks measure yang dianalisis dalam `base.measureColumns`. */
  measureIndex: number;
  options: RobustOptions;
  /** Satuan periode bila kunci berupa periode tanggal; tanpa ini celah dan tahun lalu tidak dihitung. */
  period?: PeriodKind;
}

/**
 * Statistik deret waktu per titik: nilai harapan, rentang, skor-z residual, anomali, selisih dari
 * titik sebelumnya, skor-z selisih, perubahan besar, periode terlewati, dan nilai tahun lalu.
 * Baris yang kunci periodenya BLANK tidak masuk deret; jumlahnya (dan nilainya bila hanya satu)
 * dikembalikan di setiap baris (`bk_rows`, `bk_y`). Baris yang measure-nya BLANK tidak termasuk
 * (planner sudah membuangnya).
 */
export function seriesStatsSql(spec: SeriesSqlSpec): string {
  const { base, options } = spec;
  const ord = requireOrdinal(base);
  const keyAliases = base.keyColumns.map((_, i) => `k${i}`);
  const keySelect = base.keyColumns.map((c, i) => `${quoteIdent(c)} AS k${i}`);
  const measure = quoteIdent(base.measureColumns[spec.measureIndex]!);
  const blankKey = keyAliases.length ? keyAliases.map((k) => `${k} IS NULL`).join(' OR ') : 'FALSE';
  const h = (options.window - 1) / 2;
  const k = thresholdSql(options.threshold);
  const pidx = spec.period ? periodIndexSql(spec.period, keyAliases) : 'CAST(NULL AS BIGINT)';
  const lag = seasonalLag(spec.period);
  const keyOut = keyAliases.map((a) => `res.${a}`);
  return `WITH src AS (
${base.sql}
),
all_rows AS (
  SELECT ${ord} AS ord, ${[...keySelect, `CAST(${measure} AS DOUBLE) AS y`].join(', ')} FROM src
),
pts AS (
  SELECT row_number() OVER (ORDER BY ord) AS i, ${[...keyAliases, 'y'].join(', ')}, ${pidx} AS pidx
  FROM all_rows WHERE NOT (${blankKey}) AND y IS NOT NULL
),
win${options.weekday ? '0' : ''} AS (
  SELECT *,
    median(y) OVER (ORDER BY i ROWS BETWEEN ${h} PRECEDING AND ${h} FOLLOWING) AS mm,
    lag(y) OVER (ORDER BY i) AS prev_y,
    lag(pidx) OVER (ORDER BY i) AS prev_pidx
  FROM pts
),${options.weekday ? `
win AS (
  SELECT win0.* REPLACE (mm + median(y - mm) OVER (PARTITION BY isodow(CAST(k0 AS DATE))) AS mm) FROM win0
),` : ''}
res AS (SELECT *, y - mm AS r, y - prev_y AS d FROM win),
rc AS (SELECT median(r) AS c_r, median(d) AS c_d, count(*) AS n, count(d) AS n_d FROM res),
rs AS (
  SELECT median(abs(r - c_r)) AS mad_r, avg(abs(r - c_r)) AS meanad_r, median(abs(d - c_d)) AS mad_d, avg(abs(d - c_d)) AS meanad_d
  FROM res CROSS JOIN rc
),
sc AS (
  SELECT rc.*, rs.mad_r, rs.mad_d,
    ${scaleSql('rs.mad_r', 'rs.meanad_r')} AS s_r, ${scaleKindSql('rs.mad_r', 'rs.meanad_r')} AS kind_r,
    ${scaleSql('rs.mad_d', 'rs.meanad_d')} AS s_d, ${scaleKindSql('rs.mad_d', 'rs.meanad_d')} AS kind_d
  FROM rc CROSS JOIN rs
),
bk AS (SELECT count(*) AS bk_rows, CASE WHEN count(*) = 1 THEN max(y) END AS bk_y FROM all_rows WHERE ${blankKey}),
scored AS (
  SELECT res.*, sc.*, bk.*,
    CASE WHEN sc.s_r > 0 THEN (res.r - sc.c_r) / sc.s_r ELSE 0 END AS z,
    CASE WHEN res.d IS NULL THEN NULL WHEN sc.s_d > 0 THEN (res.d - sc.c_d) / sc.s_d ELSE 0 END AS z_d
  FROM res CROSS JOIN sc CROSS JOIN bk
)
SELECT res.i, ${keyOut.length ? `${keyOut.join(', ')}, ` : ''}res.y,
  res.mm + res.c_r AS expected,
  res.mm + res.c_r - ${k} * res.s_r AS lower,
  res.mm + res.c_r + ${k} * res.s_r AS upper,
  res.z,
  CASE WHEN res.n >= ${MIN_SERIES_POINTS} AND res.z > ${k} THEN 1 WHEN res.n >= ${MIN_SERIES_POINTS} AND res.z < -${k} THEN -1 ELSE 0 END AS anomaly,
  res.prev_y, res.d AS delta,
  CASE WHEN res.prev_y IS NOT NULL AND res.prev_y <> 0 THEN res.d / abs(res.prev_y) END AS pct,
  res.z_d,
  CASE WHEN res.n >= ${MIN_SERIES_POINTS} AND res.z_d > ${k} THEN 1 WHEN res.n >= ${MIN_SERIES_POINTS} AND res.z_d < -${k} THEN -1 ELSE 0 END AS big,
  res.pidx - res.prev_pidx - 1 AS gap,
  ${lag ? `ly.y` : 'CAST(NULL AS DOUBLE)'} AS ly_y,
  res.n, res.c_r, res.mad_r, res.s_r, res.kind_r, res.n_d, res.c_d, res.mad_d, res.s_d, res.kind_d, res.bk_rows, res.bk_y
FROM scored AS res${lag ? `\nLEFT JOIN pts AS ly ON ly.pidx = res.pidx - ${lag}` : ''}
ORDER BY res.i`;
}

export type Direction = 1 | -1;

export interface SeriesPoint {
  /** Urutan titik bernilai (1, 2, …). */
  index: number;
  keys: Scalar[];
  value: number;
  expected: number;
  lower: number;
  upper: number;
  /** Skor-z termodifikasi residual. */
  z: number;
  /** 1 = di atas rentang harapan, −1 = di bawah, null = tidak. */
  anomaly: Direction | null;
  /** Nilai titik bernilai sebelumnya. */
  prev: number | null;
  delta: number | null;
  /** Selisih relatif terhadap |nilai sebelumnya|; null bila nilai sebelumnya 0 atau tidak ada. */
  pct: number | null;
  /** Skor-z termodifikasi selisih. */
  zDelta: number | null;
  /** 1 = kenaikan besar, −1 = penurunan besar, null = tidak. */
  bigChange: Direction | null;
  /** Jumlah periode tanpa nilai di antara titik sebelumnya dan titik ini (hanya deret periode tanggal). */
  gap: number | null;
  /** Nilai periode yang sama tahun sebelumnya (bulan/kuartal), null bila tidak ada di deret. */
  lastYear: number | null;
}

export interface SeriesStats {
  points: SeriesPoint[];
  residual: RobustSummary;
  change: RobustSummary;
  /** Deret cukup panjang untuk menilai anomali dan perubahan besar. */
  enough: boolean;
  /** Baris dengan kunci periode BLANK (tidak masuk deret) dan nilainya bila hanya satu baris. */
  blankKeyRows: number;
  blankKeyValue: number | null;
}

const num = (v: Scalar | undefined): number | null => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const dir = (v: Scalar | undefined): Direction | null => (num(v) === 1 ? 1 : num(v) === -1 ? -1 : null);
const kind = (v: Scalar | undefined): ScaleKind => (v === 'mad' || v === 'meanad' ? v : 'zero');

function column(result: QueryResult, name: string): number {
  const i = result.columns.indexOf(name);
  if (i < 0) throw new Error(`kolom ${name} tidak ada`);
  return i;
}

/** Membaca hasil `seriesStatsSql` dengan `keyCount` kolom kunci. */
export function readSeriesStats(result: QueryResult, keyCount: number): SeriesStats {
  const c = (name: string) => column(result, name);
  const at = {
    i: c('i'),
    y: c('y'),
    expected: c('expected'),
    lower: c('lower'),
    upper: c('upper'),
    z: c('z'),
    anomaly: c('anomaly'),
    prev: c('prev_y'),
    delta: c('delta'),
    pct: c('pct'),
    zd: c('z_d'),
    big: c('big'),
    gap: c('gap'),
    ly: c('ly_y'),
  };
  const points: SeriesPoint[] = result.rows.map((r) => ({
    index: num(r[at.i]) ?? 0,
    keys: Array.from({ length: keyCount }, (_, j) => r[c(`k${j}`)] ?? null),
    value: num(r[at.y]) ?? 0,
    expected: num(r[at.expected]) ?? 0,
    lower: num(r[at.lower]) ?? 0,
    upper: num(r[at.upper]) ?? 0,
    z: num(r[at.z]) ?? 0,
    anomaly: dir(r[at.anomaly]),
    prev: num(r[at.prev]),
    delta: num(r[at.delta]),
    pct: num(r[at.pct]),
    zDelta: num(r[at.zd]),
    bigChange: dir(r[at.big]),
    gap: num(r[at.gap]),
    lastYear: num(r[at.ly]),
  }));
  const first = result.rows[0];
  const summary = (n: string, center: string, mad: string, scale: string, k: string): RobustSummary =>
    first
      ? { n: num(first[c(n)]) ?? 0, center: num(first[c(center)]), mad: num(first[c(mad)]), scale: num(first[c(scale)]) ?? 0, kind: kind(first[c(k)]) }
      : { n: 0, center: null, mad: null, scale: 0, kind: 'zero' };
  // Ringkasan dan jumlah baris berkunci BLANK diulang di setiap baris; tanpa titik bernilai keduanya 0.
  const residual = summary('n', 'c_r', 'mad_r', 's_r', 'kind_r');
  return {
    points,
    residual,
    change: summary('n_d', 'c_d', 'mad_d', 's_d', 'kind_d'),
    enough: residual.n >= MIN_SERIES_POINTS,
    blankKeyRows: first ? (num(first[c('bk_rows')]) ?? 0) : 0,
    blankKeyValue: first ? num(first[c('bk_y')]) : null,
  };
}

/**
 * Pencilan kategori: skor-z termodifikasi nilai setiap kategori (kunci query, termasuk BLANK)
 * terhadap median semua kategori. Diurutkan menurut |z| menurun lalu nilai menurun.
 */
export function categoryStatsSql(base: PlannedQuery, measureIndex: number, options: RobustOptions): string {
  const keyAliases = base.keyColumns.map((_, i) => `k${i}`);
  const keySelect = base.keyColumns.map((c, i) => `${quoteIdent(c)} AS k${i}`);
  const measure = quoteIdent(base.measureColumns[measureIndex]!);
  const k = thresholdSql(options.threshold);
  return `WITH src AS (
${base.sql}
),
pts AS (SELECT ${[...keySelect, `CAST(${measure} AS DOUBLE) AS y`].join(', ')} FROM src),
v AS (SELECT * FROM pts WHERE y IS NOT NULL),
c AS (SELECT median(y) AS c, count(*) AS n FROM v),
s AS (SELECT median(abs(y - c)) AS mad, avg(abs(y - c)) AS meanad FROM v CROSS JOIN c),
sc AS (SELECT c.*, s.mad, ${scaleSql('s.mad', 's.meanad')} AS s, ${scaleKindSql('s.mad', 's.meanad')} AS kind FROM c CROSS JOIN s),
scored AS (SELECT v.*, sc.*, CASE WHEN sc.s > 0 THEN (v.y - sc.c) / sc.s ELSE 0 END AS z FROM v CROSS JOIN sc)
SELECT ${keyAliases.length ? `${keyAliases.join(', ')}, ` : ''}y, z,
  CASE WHEN n >= ${MIN_CATEGORIES} AND z > ${k} THEN 1 WHEN n >= ${MIN_CATEGORIES} AND z < -${k} THEN -1 ELSE 0 END AS outlier,
  n, c, mad, s, kind, (SELECT count(*) FROM src) AS src_rows
FROM scored
ORDER BY abs(z) DESC, y DESC, ${keyAliases.map((a) => `${a} ASC NULLS LAST`).join(', ') || '1'}`;
}

export interface CategoryValue {
  keys: Scalar[];
  value: number;
  z: number;
  outlier: Direction | null;
}

export interface CategoryStats {
  values: CategoryValue[];
  summary: RobustSummary;
  enough: boolean;
  /** Jumlah baris query sumber (untuk mendeteksi batas baris). */
  sourceRows: number;
}

export function readCategoryStats(result: QueryResult, keyCount: number): CategoryStats {
  const c = (name: string) => column(result, name);
  const values = result.rows.map((r) => ({
    keys: Array.from({ length: keyCount }, (_, j) => r[c(`k${j}`)] ?? null),
    value: num(r[c('y')]) ?? 0,
    z: num(r[c('z')]) ?? 0,
    outlier: dir(r[c('outlier')]),
  }));
  const first = result.rows[0];
  const summary: RobustSummary = first
    ? { n: num(first[c('n')]) ?? 0, center: num(first[c('c')]), mad: num(first[c('mad')]), scale: num(first[c('s')]) ?? 0, kind: kind(first[c('kind')]) }
    : { n: 0, center: null, mad: null, scale: 0, kind: 'zero' };
  return { values, summary, enough: summary.n >= MIN_CATEGORIES, sourceRows: first ? (num(first[c('src_rows')]) ?? 0) : 0 };
}

/**
 * Kontribusi per nilai dimensi terhadap perubahan dari periode `from` ke periode `to`. Query `base`
 * memiliki kunci [...kunci periode, dimensi] tanpa filter tambahan, sehingga setiap nilai dihitung
 * dalam konteks yang sama dengan titik deret ditambah nilai dimensi. Selisih = nilai `to` − nilai
 * `from` dengan BLANK sebagai 0 (aritmetika BLANK DAX). `sum_delta` (jumlah selisih semua nilai)
 * dipakai untuk memeriksa apakah measure aditif terhadap dimensi ini.
 */
export function contributionSql(base: PlannedQuery, measureIndex: number, periodKeys: number, from: Scalar[], to: Scalar[]): string | null {
  const keyCols = base.keyColumns;
  const dim = quoteIdent(keyCols[periodKeys]!);
  const measure = quoteIdent(base.measureColumns[measureIndex]!);
  const match = (values: Scalar[]): string | null => {
    const parts: string[] = [];
    for (let i = 0; i < periodKeys; i++) {
      const lit = sqlLiteral(values[i] ?? null, base.keyTypes[i] ?? 'text');
      if (lit === null) return null;
      parts.push(`${quoteIdent(keyCols[i]!)} IS NOT DISTINCT FROM ${lit}`);
    }
    return parts.join(' AND ') || 'TRUE';
  };
  const a = match(from);
  const b = match(to);
  if (!a || !b) return null;
  return `WITH src AS (
${base.sql}
),
a AS (SELECT ${dim} AS dkey, CAST(${measure} AS DOUBLE) AS y FROM src WHERE ${a}),
b AS (SELECT ${dim} AS dkey, CAST(${measure} AS DOUBLE) AS y FROM src WHERE ${b}),
j AS (
  SELECT COALESCE(a.dkey, b.dkey) AS dkey, a.y AS ya, b.y AS yb, COALESCE(b.y, 0) - COALESCE(a.y, 0) AS delta
  FROM a FULL OUTER JOIN b ON a.dkey IS NOT DISTINCT FROM b.dkey
)
SELECT dkey, ya, yb, delta, sum(delta) OVER () AS sum_delta, count(*) OVER () AS n, (SELECT count(*) FROM src) AS src_rows
FROM j
ORDER BY delta DESC, dkey ASC NULLS LAST`;
}

export interface ContributionRow {
  key: Scalar;
  from: number | null;
  to: number | null;
  delta: number;
}

export interface Contributions {
  rows: ContributionRow[];
  /** Jumlah selisih semua nilai dimensi (pemeriksaan aditivitas). */
  sumDelta: number;
  sourceRows: number;
}

export function readContributions(result: QueryResult): Contributions {
  const c = (name: string) => column(result, name);
  const rows = result.rows.map((r) => ({ key: r[c('dkey')] ?? null, from: num(r[c('ya')]), to: num(r[c('yb')]), delta: num(r[c('delta')]) ?? 0 }));
  const first = result.rows[0];
  return { rows, sumDelta: first ? (num(first[c('sum_delta')]) ?? 0) : 0, sourceRows: first ? (num(first[c('src_rows')]) ?? 0) : 0 };
}
