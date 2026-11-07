import type { ColumnFilter, FieldTarget, FilterPredicate } from '../model/filters';
import { conditionComplete } from '../model/filters';
import type { DataType } from '../model/types';
import type { FieldRef, FilterCard, FilterLevel, FilterSpec, Page, RelativeUnit, VisualConfig } from './types';

/**
 * Panel Filter (Sub-fase 2D-1): kartu filter pada tingkat laporan, halaman, dan visual.
 * Modul ini murni: menerjemahkan kartu menjadi predikat filter kolom yang dipakai planner,
 * menghitung rentang tanggal relatif, dan mengumpulkan kartu yang berlaku untuk sebuah visual.
 * Top N tidak dapat dinyatakan sebagai predikat tetap; nilainya dihitung engine lebih dulu
 * (lihat `src/visuals/topN.ts`) lalu menjadi filter `in`.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** Tanggal hari ini menurut jam perangkat (YYYY-MM-DD). */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = ISO.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function parse(iso: string): Date {
  const m = ISO.exec(iso)!;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function fmt(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * 86_400_000);
}

/** Geser bulan; tanggal yang tidak ada di bulan tujuan dijepit ke akhir bulan (seperti EDATE). */
function addMonths(d: Date, n: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const target = new Date(Date.UTC(y, m, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d.getUTCDate(), last)));
}

const MONTHS: Partial<Record<RelativeUnit, number>> = { month: 1, quarter: 3, year: 12 };

/** Awal periode kalender yang memuat `d`. Minggu dimulai Senin (ISO 8601, sama dengan tabel tanggal). */
function periodStart(d: Date, unit: RelativeUnit): Date {
  switch (unit) {
    case 'day':
      return d;
    case 'week': {
      const dow = (d.getUTCDay() + 6) % 7; // Senin = 0
      return addDays(d, -dow);
    }
    case 'month':
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    case 'quarter':
      return new Date(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1));
    case 'year':
      return new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  }
}

function shift(d: Date, unit: RelativeUnit, n: number): Date {
  if (unit === 'day') return addDays(d, n);
  if (unit === 'week') return addDays(d, 7 * n);
  return addMonths(d, MONTHS[unit]! * n);
}

/**
 * Rentang tanggal inklusif filter tanggal relatif, dihitung dari `today` (YYYY-MM-DD) atau
 * tanggal acuan kartu:
 * - `last` (bergulir): N unit sampai hari ini, mis. 3 bulan terakhir per 15 Mei = 16 Feb – 15 Mei;
 *   tanpa hari ini = 15 Feb – 14 Mei (seperti Power BI);
 * - `this`: periode kalender berjalan penuh (bulan ini = tanggal 1 s.d. akhir bulan);
 * - `previous`: N periode kalender penuh sebelum periode berjalan (bulan lalu, 3 bulan kalender terakhir).
 */
export function relativeDateRange(spec: Extract<FilterSpec, { kind: 'relativeDate' }>, today: string): { min: string; max: string } {
  const ref = parse(isIsoDate(spec.anchor) ? spec.anchor : today);
  const n = Math.max(1, Math.floor(spec.n || 1));
  switch (spec.period) {
    case 'last': {
      const end = spec.includeToday === false ? addDays(ref, -1) : ref;
      return { min: fmt(addDays(shift(end, spec.unit, -n), 1)), max: fmt(end) };
    }
    case 'this': {
      const start = periodStart(ref, spec.unit);
      return { min: fmt(start), max: fmt(addDays(shift(start, spec.unit, 1), -1)) };
    }
    case 'previous': {
      const current = periodStart(ref, spec.unit);
      return { min: fmt(shift(current, spec.unit, -n)), max: fmt(addDays(current, -1)) };
    }
  }
}

/** Apakah kartu sedang memfilter (kartu tanpa pilihan tidak memengaruhi angka). */
export function cardActive(card: FilterCard): boolean {
  const f = card.filter;
  switch (f.kind) {
    case 'basic':
      return f.values.length > 0;
    case 'advanced':
      return f.conditions.some(conditionComplete);
    case 'range':
      return f.min != null || f.max != null;
    case 'topN':
      return !!f.by && Number.isFinite(f.n) && f.n >= 1;
    case 'relativeDate':
      return true;
  }
}

/** Predikat kolom kartu non-Top N; null bila kartu tidak aktif. */
export function cardPredicate(card: FilterCard, today: string): FilterPredicate | null {
  if (!cardActive(card)) return null;
  const f = card.filter;
  switch (f.kind) {
    case 'basic':
      return { kind: f.mode === 'exclude' ? 'notIn' : 'in', values: f.values };
    case 'advanced':
      return { kind: 'conditions', join: f.join, conditions: f.conditions.filter(conditionComplete) };
    case 'range':
      return {
        kind: 'range',
        min: f.min ?? null,
        max: f.max ?? null,
        ...(f.minExclusive ? { minExclusive: true } : {}),
        ...(f.maxExclusive ? { maxExclusive: true } : {}),
      };
    case 'relativeDate': {
      const r = relativeDateRange(f, today);
      return { kind: 'range', min: r.min, max: r.max };
    }
    case 'topN':
      return null;
  }
}

/** Kartu Top N aktif pada visual (Top N hanya tersedia di tingkat visual). */
export interface TopNRequest {
  cardId: string;
  target: FieldTarget;
  by: FieldRef;
  n: number;
  direction: 'top' | 'bottom';
}

export function topNRequests(visual: VisualConfig): TopNRequest[] {
  const out: TopNRequest[] = [];
  for (const card of visual.filters ?? []) {
    const f = card.filter;
    if (f.kind !== 'topN' || !cardActive(card)) continue;
    out.push({ cardId: card.id, target: card.field, by: f.by!, n: Math.floor(f.n), direction: f.direction });
  }
  return out;
}

/** Filter kolom dari kartu laporan, halaman, dan visual (tanpa Top N), berurutan dari laporan ke visual. */
export function paneFilters(reportFilters: FilterCard[] | undefined, page: Page, visual: VisualConfig | null, today: string): ColumnFilter[] {
  const out: ColumnFilter[] = [];
  const add = (cards: FilterCard[] | undefined) => {
    for (const card of cards ?? []) {
      const predicate = cardPredicate(card, today);
      if (predicate) out.push({ target: card.field, predicate });
    }
  };
  add(reportFilters);
  add(page.filters);
  if (visual) add(visual.filters);
  return out;
}

/** Jenis filter yang dapat dipakai untuk tipe data dan tingkat tertentu. */
export function allowedKinds(dataType: DataType, datePart: boolean, level: FilterLevel): Array<FilterSpec['kind']> {
  const kinds: Array<FilterSpec['kind']> = ['basic', 'advanced'];
  const numeric = dataType === 'integer' || dataType === 'decimal' || datePart;
  const temporal = (dataType === 'date' || dataType === 'datetime') && !datePart;
  if (numeric || temporal) kinds.push('range');
  if (temporal) kinds.push('relativeDate');
  if (level === 'visual') kinds.push('topN');
  return kinds;
}

/** Spesifikasi awal untuk jenis filter yang dipilih. */
export function defaultSpec(kind: FilterSpec['kind']): FilterSpec {
  switch (kind) {
    case 'basic':
      return { kind, mode: 'include', values: [] };
    case 'advanced':
      return { kind, join: 'and', conditions: [{ op: 'eq', value: null }] };
    case 'range':
      return { kind, min: null, max: null };
    case 'topN':
      return { kind, direction: 'top', n: 5, by: null };
    case 'relativeDate':
      return { kind, period: 'last', n: 3, unit: 'month', includeToday: true, anchor: null };
  }
}

/** Kartu filter di semua tingkat, untuk bookmark dan pemeriksaan. */
export function cardsAt(level: FilterLevel, reportFilters: FilterCard[], page: Page | undefined, visual: VisualConfig | undefined): FilterCard[] {
  if (level === 'report') return reportFilters;
  if (level === 'page') return page?.filters ?? [];
  return visual?.filters ?? [];
}
