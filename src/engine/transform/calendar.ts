import type { CalendarSpec, ColumnMeta, TableMeta } from '../../model/types';
import type { QueryEngine } from '../result';
import { quoteIdent, quoteString } from '../sql';
import { RN } from './compile';
import { TransformError } from './errors';
import type { PipelineSource } from './pipeline';

/**
 * Tabel tanggal otomatis (seperti CALENDAR/CALENDARAUTO di DAX). Rentangnya diambil dari
 * nilai minimum–maksimum kolom tanggal sumber, opsional diperluas ke tahun penuh, lalu
 * setiap hari menjadi satu baris. Nama kolom, bulan, dan hari mengikuti bahasa saat dibuat
 * (disimpan di `CalendarSpec.locale`) agar nama kolom yang dirujuk measure tetap stabil.
 */

/** Batas rentang (± 200 tahun) agar nilai tanggal janggal tidak menghasilkan tabel raksasa. */
export const MAX_CALENDAR_DAYS = 73_050;

export type CalendarLocale = CalendarSpec['locale'];

export const CALENDAR_TEXT: Record<
  CalendarLocale,
  {
    columns: { date: string; year: string; quarter: string; month: string; monthName: string; week: string; dayOfWeek: string; dayName: string; yearMonth: string };
    months: string[];
    days: string[];
  }
> = {
  id: {
    columns: {
      date: 'Tanggal',
      year: 'Tahun',
      quarter: 'Kuartal',
      month: 'Bulan',
      monthName: 'Nama Bulan',
      week: 'Minggu',
      dayOfWeek: 'Hari dalam Minggu',
      dayName: 'Nama Hari',
      yearMonth: 'Tahun-Bulan',
    },
    months: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
    days: ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'],
  },
  en: {
    columns: {
      date: 'Date',
      year: 'Year',
      quarter: 'Quarter',
      month: 'Month',
      monthName: 'Month Name',
      week: 'Week',
      dayOfWeek: 'Day of Week',
      dayName: 'Day Name',
      yearMonth: 'Year-Month',
    },
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  },
};

/** Skema tabel tanggal (urutan kolom hasil). */
export function calendarColumns(locale: CalendarLocale): ColumnMeta[] {
  const c = CALENDAR_TEXT[locale].columns;
  return [
    { name: c.date, sqlType: 'DATE', dataType: 'date' },
    { name: c.year, sqlType: 'BIGINT', dataType: 'integer' },
    { name: c.quarter, sqlType: 'BIGINT', dataType: 'integer' },
    { name: c.month, sqlType: 'BIGINT', dataType: 'integer' },
    { name: c.monthName, sqlType: 'VARCHAR', dataType: 'text' },
    { name: c.week, sqlType: 'BIGINT', dataType: 'integer' },
    { name: c.dayOfWeek, sqlType: 'BIGINT', dataType: 'integer' },
    { name: c.dayName, sqlType: 'VARCHAR', dataType: 'text' },
    { name: c.yearMonth, sqlType: 'VARCHAR', dataType: 'text' },
  ];
}

export interface CalendarRange {
  start: string | null;
  end: string | null;
  days: number;
}

/** Tanggal pertama dan terakhir tabel tanggal sebagai SQL atas tabel sumbernya. */
function calendarBounds(spec: CalendarSpec, tables: TableMeta[]): { lo: string; hi: string; from: string } {
  const source = tables.find((t) => t.id === spec.tableId);
  if (!source) throw new TransformError('tableNotFound', { table: spec.tableId });
  const column = source.columns.find((c) => c.name === spec.column);
  if (!column) throw new TransformError('columnNotFound', { column: `${source.name}[${spec.column}]` });
  if (column.dataType !== 'date' && column.dataType !== 'datetime') throw new TransformError('notDateColumn', { column: column.name });
  const c = `CAST(${quoteIdent(column.name)} AS DATE)`;
  const lo = spec.fullYears ? `make_date(year(MIN(${c})), 1, 1)` : `MIN(${c})`;
  const hi = spec.fullYears ? `make_date(year(MAX(${c})), 12, 31)` : `MAX(${c})`;
  return { lo, hi, from: quoteIdent(source.sqlName) };
}

/** Rentang tabel tanggal dari kolom sumber (ISO yyyy-mm-dd; null bila kolom kosong). */
export async function calendarRange(engine: QueryEngine, spec: CalendarSpec, tables: TableMeta[]): Promise<CalendarRange> {
  const { lo, hi, from } = calendarBounds(spec, tables);
  const res = await engine.query(`SELECT CAST(${lo} AS VARCHAR), CAST(${hi} AS VARCHAR) FROM ${from}`);
  const [start, end] = res.rows[0] ?? [null, null];
  if (start === null || end === null || start === undefined || end === undefined) return { start: null, end: null, days: 0 };
  const days = Math.round((Date.parse(`${String(end)}T00:00:00Z`) - Date.parse(`${String(start)}T00:00:00Z`)) / 86_400_000) + 1;
  return { start: String(start), end: String(end), days };
}

/**
 * Sumber pipeline tabel tanggal: satu baris per hari dalam rentang, berurutan. Dengan `live`, rentangnya dihitung di
 * dalam SQL, sehingga tabelnya ikut memanjang saat datanya bertambah (dipakai proyek dbt).
 */
export async function calendarSource(engine: QueryEngine, spec: CalendarSpec, tables: TableMeta[], live = false): Promise<PipelineSource> {
  const range = await calendarRange(engine, spec, tables);
  if (range.days > MAX_CALENDAR_DAYS) throw new TransformError('calendarTooLarge', { start: range.start ?? '', end: range.end ?? '', max: MAX_CALENDAR_DAYS });
  const text = CALENDAR_TEXT[spec.locale];
  const c = text.columns;
  const list = (items: string[]) => `[${items.map(quoteString).join(', ')}]`;
  const { lo, hi, from } = calendarBounds(spec, tables);
  const ends = live ? `(SELECT ${lo} FROM ${from}), (SELECT ${hi} FROM ${from})` : `DATE ${quoteString(range.start ?? '')}, DATE ${quoteString(range.end ?? '')}`;
  const series =
    range.start && range.end
      ? `SELECT CAST(unnest(generate_series(${ends}, INTERVAL 1 DAY)) AS DATE) AS d`
      : 'SELECT CAST(NULL AS DATE) AS d WHERE FALSE';
  const select = [
    `row_number() OVER (ORDER BY d) AS ${RN}`,
    `d AS ${quoteIdent(c.date)}`,
    `CAST(year(d) AS BIGINT) AS ${quoteIdent(c.year)}`,
    `CAST(quarter(d) AS BIGINT) AS ${quoteIdent(c.quarter)}`,
    `CAST(month(d) AS BIGINT) AS ${quoteIdent(c.month)}`,
    `${list(text.months)}[month(d)] AS ${quoteIdent(c.monthName)}`,
    // Minggu ISO 8601 (minggu dimulai Senin); hari dalam minggu 1 = Senin … 7 = Minggu.
    `CAST(weekofyear(d) AS BIGINT) AS ${quoteIdent(c.week)}`,
    `CAST(isodow(d) AS BIGINT) AS ${quoteIdent(c.dayOfWeek)}`,
    `${list(text.days)}[isodow(d)] AS ${quoteIdent(c.dayName)}`,
    `strftime(d, '%Y-%m') AS ${quoteIdent(c.yearMonth)}`,
  ];
  return { sql: `SELECT ${select.join(', ')} FROM (${series})`, columns: calendarColumns(spec.locale) };
}

// -----------------------------------------------------------------------------
// Validasi tabel tanggal

export type DateTableProblem =
  | { kind: 'notDate' }
  | { kind: 'empty' }
  | { kind: 'blank'; count: number }
  | { kind: 'duplicate'; count: number; examples: string[] }
  | { kind: 'gaps'; count: number; examples: string[] }
  | { kind: 'hasTime'; count: number };

export interface DateTableCheck {
  ok: boolean;
  /** Masalah yang membuat kolom tidak dapat ditandai sebagai tabel tanggal. */
  problems: DateTableProblem[];
  start: string | null;
  end: string | null;
  rows: number;
  /** Rentang tidak dimulai 1 Januari atau tidak berakhir 31 Desember (disarankan, tidak wajib). */
  partialYears: boolean;
}

/**
 * Memeriksa syarat tabel tanggal (sama dengan Power BI): kolom bertipe tanggal, tanpa BLANK,
 * nilai unik, dan kontinu (tidak ada tanggal yang terlewat antara minimum dan maksimum).
 */
export async function checkDateTable(engine: QueryEngine, table: TableMeta, column: string): Promise<DateTableCheck> {
  const meta = table.columns.find((c) => c.name === column);
  const base: DateTableCheck = { ok: false, problems: [], start: null, end: null, rows: 0, partialYears: false };
  if (!meta || (meta.dataType !== 'date' && meta.dataType !== 'datetime')) return { ...base, problems: [{ kind: 'notDate' }] };
  const T = quoteIdent(table.sqlName);
  const x = quoteIdent(column);
  const d = `CAST(${x} AS DATE)`;
  const timeCheck = meta.dataType === 'datetime' ? `COUNT(*) FILTER (WHERE CAST(${x} AS TIME) <> TIME '00:00:00')` : '0';
  const stats = await engine.query(
    `SELECT COUNT(*), COUNT(*) FILTER (WHERE ${x} IS NULL), COUNT(${x}) - COUNT(DISTINCT ${d}), COUNT(DISTINCT ${d}),
       CAST(MIN(${d}) AS VARCHAR), CAST(MAX(${d}) AS VARCHAR), datediff('day', MIN(${d}), MAX(${d})) + 1, ${timeCheck}
     FROM ${T}`,
  );
  const [rows, blanks, dupes, distinct, start, end, span, timed] = (stats.rows[0] ?? []).map((v) => v ?? null);
  const n = (v: unknown) => Number(v ?? 0);
  const result: DateTableCheck = { ...base, rows: n(rows), start: start === null ? null : String(start), end: end === null ? null : String(end) };
  if (n(rows) === 0 || n(distinct) === 0) {
    result.problems.push({ kind: 'empty' });
    return result;
  }
  if (n(blanks) > 0) result.problems.push({ kind: 'blank', count: n(blanks) });
  if (n(dupes) > 0) {
    const ex = await engine.query(
      `SELECT CAST(${d} AS VARCHAR) FROM ${T} WHERE ${x} IS NOT NULL GROUP BY ${d} HAVING COUNT(*) > 1 ORDER BY ${d} LIMIT 5`,
    );
    result.problems.push({ kind: 'duplicate', count: n(dupes), examples: ex.rows.map((r) => String(r[0])) });
  }
  const missing = n(span) - n(distinct);
  if (missing > 0) {
    const ex = await engine.query(
      `SELECT CAST(g AS VARCHAR) FROM (SELECT CAST(unnest(generate_series(DATE ${quoteString(String(start))}, DATE ${quoteString(String(end))}, INTERVAL 1 DAY)) AS DATE) AS g)
       WHERE g NOT IN (SELECT ${d} FROM ${T} WHERE ${x} IS NOT NULL) ORDER BY g LIMIT 5`,
    );
    result.problems.push({ kind: 'gaps', count: missing, examples: ex.rows.map((r) => String(r[0])) });
  }
  if (n(timed) > 0) result.problems.push({ kind: 'hasTime', count: n(timed) });
  result.ok = result.problems.length === 0;
  result.partialYears = !(String(start).endsWith('-01-01') && String(end).endsWith('-12-31'));
  return result;
}
