import type { TFunction } from '../i18n';
import type { Scalar } from '../model/filters';
import type {
  CfBound,
  CfColor,
  CfDataBar,
  CfGradient,
  CfIcon,
  CfKind,
  CfRule,
  CfScope,
  ConditionalFormat,
  FieldRef,
} from '../report/types';
import type { ResolvedField } from './query';
import { CF_COLORS, CF_NEUTRAL, colorAlong } from './theme';

/**
 * Format kondisional (Sub-fase 2C-1): evaluasi aturan, skala gradasi, data bar, dan ikon.
 * Modul ini murni (tanpa React) sehingga setiap aturan dapat diuji dengan hitungan manual.
 *
 * Semantik ringkas (rinci di docs/ASSUMPTIONS.md):
 * - Aturan dievaluasi berurutan; aturan pertama yang cocok dipakai.
 * - BLANK hanya cocok dengan kondisi "kosong"; kondisi angka dan teks lain tidak pernah cocok.
 * - Rentang otomatis (min/maks) dihitung dari nilai dasar pada kelompok sel yang setara
 *   (sel nilai, subtotal per level, kolom Total per level, baris Total), tanpa BLANK.
 * - Nilai di luar rentang manual memakai warna ujung (dipotong).
 */

export type Mode = 'light' | 'dark';

export interface Domain {
  min: number;
  max: number;
}

export const DEFAULT_SCOPE: CfScope = { values: true, subtotals: false, totals: false };

/** Kunci kanonis FieldRef (tidak bergantung pada urutan properti objek). */
export function fieldRefKey(ref: FieldRef): string {
  switch (ref.kind) {
    case 'measure':
      return `m|${ref.measureId}`;
    case 'aggregate':
      return `a|${ref.tableId}|${ref.column}|${ref.agg}`;
    default:
      return `c|${ref.tableId}|${ref.column}|${ref.datePart ?? ''}`;
  }
}

export function numericValue(v: Scalar): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function isBlank(v: Scalar): boolean {
  return v === null || v === '';
}

/** Min/maks nilai angka; BLANK dilewati kecuali `blankAsZero`. Null bila tidak ada angka. */
export function computeDomain(values: Iterable<Scalar>, blankAsZero = false): Domain | null {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    const n = numericValue(v) ?? (blankAsZero && v === null ? 0 : null);
    if (n === null) continue;
    if (n < min) min = n;
    if (n > max) max = n;
  }
  return min <= max ? { min, max } : null;
}

function parseNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Ambang aturan sebagai angka; untuk ambang persen, p% dari rentang min..maks kelompok sel. */
export function thresholdNumber(raw: unknown, thresholds: 'number' | 'percent' | undefined, domain: Domain | null): number | null {
  const n = parseNumber(raw);
  if (n === null) return null;
  if (thresholds !== 'percent') return n;
  if (!domain) return null;
  return domain.min + (n / 100) * (domain.max - domain.min);
}

function textOf(v: Scalar): string {
  return typeof v === 'string' ? v : String(v);
}

/** Apakah nilai memenuhi kondisi aturan. Perbandingan teks tidak peka huruf besar/kecil. */
export function ruleMatches(rule: CfRule, value: Scalar, thresholds: 'number' | 'percent' | undefined, domain: Domain | null): boolean {
  if (rule.op === 'blank') return isBlank(value);
  if (rule.op === 'notBlank') return !isBlank(value);
  if (isBlank(value)) return false;
  switch (rule.op) {
    case 'contains':
    case 'notContains': {
      const needle = rule.value === null || rule.value === undefined ? '' : String(rule.value).toLowerCase();
      if (needle === '') return false;
      const has = textOf(value).toLowerCase().includes(needle);
      return rule.op === 'contains' ? has : !has;
    }
    case 'eq':
    case 'neq': {
      const num = numericValue(value);
      let equal: boolean;
      if (num !== null) {
        const target = thresholdNumber(rule.value, thresholds, domain);
        if (target === null) return false;
        equal = num === target;
      } else {
        if (rule.value === null || rule.value === undefined || String(rule.value) === '') return false;
        equal = textOf(value).toLowerCase() === String(rule.value).toLowerCase();
      }
      return rule.op === 'eq' ? equal : !equal;
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const num = numericValue(value);
      const target = thresholdNumber(rule.value, thresholds, domain);
      if (num === null || target === null) return false;
      if (rule.op === 'gt') return num > target;
      if (rule.op === 'gte') return num >= target;
      if (rule.op === 'lt') return num < target;
      return num <= target;
    }
    case 'between': {
      const num = numericValue(value);
      let lo = thresholdNumber(rule.value, thresholds, domain);
      let hi = thresholdNumber(rule.value2, thresholds, domain);
      if (num === null || lo === null || hi === null) return false;
      if (lo > hi) [lo, hi] = [hi, lo];
      const okLo = rule.lowerInclusive === false ? num > lo : num >= lo;
      const okHi = rule.upperInclusive === false ? num < hi : num <= hi;
      return okLo && okHi;
    }
  }
  return false;
}

export function firstMatchingRule(rules: CfRule[], value: Scalar, thresholds: 'number' | 'percent' | undefined, domain: Domain | null): number {
  return rules.findIndex((r) => ruleMatches(r, value, thresholds, domain));
}

function bound(b: CfBound | undefined, auto: number | null): number | null {
  if (b?.kind === 'number') return Number.isFinite(b.value) ? b.value : null;
  return auto;
}

/**
 * Posisi nilai pada skala gradasi (0 = warna min, 1 = warna maks, 0,5 = tengah).
 * Rentang yang hanya berisi satu nilai (min = maks) memberi posisi tengah.
 */
export function gradientPosition(g: CfGradient, value: Scalar, domain: Domain | null): number | null {
  const n = numericValue(value) ?? (g.blank === 'zero' && value === null ? 0 : null);
  if (n === null) return null;
  const min = bound(g.min, domain?.min ?? null);
  const max = bound(g.max, domain?.max ?? null);
  if (min === null || max === null) return null;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  if (max === min) return 0.5;
  if (g.colors.length >= 3) {
    const mid = bound(g.mid, (min + max) / 2);
    if (mid === null) return null;
    const lowSpan = mid - min;
    const highSpan = max - mid;
    if ((n - mid) * (max - min) <= 0) return lowSpan === 0 ? 0.5 : 0.5 * clamp((n - min) / lowSpan);
    return highSpan === 0 ? 0.5 : 0.5 + 0.5 * clamp((n - mid) / highSpan);
  }
  return clamp((n - min) / (max - min));
}

function scaleStop(c: CfColor | 'neutral', mode: Mode, apply: 'background' | 'font'): string {
  if (c === 'neutral') return apply === 'font' ? CF_NEUTRAL[mode].ink : CF_NEUTRAL[mode].scale;
  return apply === 'font' ? CF_COLORS[mode][c].ink : CF_COLORS[mode][c].scale;
}

export function gradientStops(g: CfGradient, mode: Mode, apply: 'background' | 'font' = 'background'): string[] {
  return g.colors.map((c) => scaleStop(c, mode, apply));
}

export function gradientColor(g: CfGradient, value: Scalar, domain: Domain | null, mode: Mode, apply: 'background' | 'font' = 'background'): string | null {
  const t = gradientPosition(g, value, domain);
  return t === null ? null : colorAlong(gradientStops(g, mode, apply), t);
}

export interface BarGeometry {
  /** Posisi awal dan akhir batang, dalam persen lebar sel. */
  start: number;
  end: number;
  /** Posisi sumbu nol, dalam persen. */
  axis: number;
  negative: boolean;
}

/**
 * Data bar tumbuh dari nol. Batas otomatis selalu memuat nol (min ≤ 0 ≤ maks), sehingga
 * panjang batang sebanding dengan nilainya; nilai negatif tumbuh ke kiri dari sumbu.
 */
export function dataBarGeometry(bar: CfDataBar, value: Scalar, domain: Domain | null): BarGeometry | null {
  const n = numericValue(value);
  if (n === null) return null;
  const lo = bar.min.kind === 'number' ? bar.min.value : Math.min(0, domain?.min ?? 0);
  const hi = bar.max.kind === 'number' ? bar.max.value : Math.max(0, domain?.max ?? 0);
  const span = hi - lo;
  if (!(span > 0)) return { start: 0, end: 0, axis: 0, negative: n < 0 };
  const pct = (x: number) => Math.min(100, Math.max(0, ((x - lo) / span) * 100));
  const axis = pct(0);
  const pos = pct(n);
  return { start: Math.min(axis, pos), end: Math.max(axis, pos), axis, negative: n < 0 };
}

export type CellKind = 'value' | 'subtotal' | 'total';

export function inScope(cf: ConditionalFormat, kind: CellKind): boolean {
  const scope = cf.scope ?? DEFAULT_SCOPE;
  return kind === 'value' ? scope.values : kind === 'subtotal' ? scope.subtotals : scope.totals;
}

// -----------------------------------------------------------------------------
// Pengikatan format ke kolom hasil query

/** Susunan vektor nilai satu baris/sel: [...kunci, ...measure, ...dasar format]. */
export interface CfLayout {
  keys: ResolvedField[];
  measures: ResolvedField[];
  basis: ResolvedField[];
}

export interface CfBinding {
  format: ConditionalFormat;
  /** Indeks kolom target dalam vektor nilai. */
  target: number;
  /** Indeks kolom dasar nilai dalam vektor nilai. */
  basis: number;
}

export type CfIssueCode = 'targetMissing' | 'basisMissing' | 'notNumeric';

export interface CfIssue {
  format: ConditionalFormat;
  code: CfIssueCode;
}

/** Jenis yang membutuhkan dasar nilai berupa angka. */
export function needsNumber(kind: CfKind): boolean {
  return kind === 'gradient' || kind === 'dataBar';
}

/**
 * Menghubungkan setiap format dengan indeks kolom target dan dasar nilainya. Format yang
 * target atau dasarnya tidak ada lagi di visual (field dihapus, measure dihapus) tidak
 * diterapkan dan dilaporkan sebagai masalah, tanpa menggagalkan visual.
 */
export function bindFormats(formats: ConditionalFormat[] | undefined, layout: CfLayout): { bindings: CfBinding[]; issues: CfIssue[] } {
  const bindings: CfBinding[] = [];
  const issues: CfIssue[] = [];
  const all = [...layout.keys, ...layout.measures, ...layout.basis];
  const indexOf = (ref: FieldRef, from: number, to: number) => {
    const k = fieldRefKey(ref);
    for (let i = from; i < to; i++) if (fieldRefKey(all[i]!.ref) === k) return i;
    return -1;
  };
  const nk = layout.keys.length;
  const nm = layout.measures.length;
  for (const format of formats ?? []) {
    if (format.enabled === false) continue;
    const target = indexOf(format.target, 0, nk + nm);
    if (target < 0) {
      issues.push({ format, code: 'targetMissing' });
      continue;
    }
    let basis = target;
    if (format.basis) {
      basis = indexOf(format.basis, nk, nk + nm);
      if (basis < 0) basis = indexOf(format.basis, nk + nm, all.length);
      if (basis < 0) {
        issues.push({ format, code: 'basisMissing' });
        continue;
      }
    }
    const basisField = all[basis]!;
    if (needsNumber(format.kind) && basisField.role === 'key' && !['integer', 'decimal'].includes(basisField.dataType)) {
      issues.push({ format, code: 'notNumeric' });
      continue;
    }
    bindings.push({ format, target, basis });
  }
  return { bindings, issues };
}

// -----------------------------------------------------------------------------
// Gaya sel

export interface CfMark {
  formatId: string;
  kind: 'rules' | 'icons';
  icon: CfIcon;
  /** Warna ikon (hex, mengikuti tema). */
  color: string;
  rule: CfRule;
  thresholds?: 'number' | 'percent';
}

export interface CfCellStyle {
  background?: string;
  /** Warna teks; bila latar diwarnai tanpa warna teks, renderer memakai teks utama. */
  color?: string;
  /** Latar dari skala gradasi (teks perlu `readableInk`). */
  scaled?: boolean;
  bar?: BarGeometry & { color: string };
  barOnly?: boolean;
  marks: CfMark[];
}

/**
 * Gaya satu sel dari format yang terikat pada kolom sel itu. `row` adalah vektor nilai
 * (lihat `CfLayout`), `domainOf` memberi rentang kelompok sel untuk format tersebut.
 * Format berikutnya menimpa warna latar/teks format sebelumnya; ikon dan penanda dikumpulkan.
 */
export function styleCell(
  bindings: CfBinding[],
  row: Scalar[],
  kind: CellKind,
  domainOf: (b: CfBinding) => Domain | null,
  mode: Mode,
): CfCellStyle | null {
  let style: CfCellStyle | null = null;
  const get = () => (style ??= { marks: [] });
  for (const b of bindings) {
    const f = b.format;
    if (!inScope(f, kind)) continue;
    const value = row[b.basis] ?? null;
    const domain = domainOf(b);
    if (f.kind === 'rules' || f.kind === 'icons') {
      const rules = f.rules ?? [];
      const i = firstMatchingRule(rules, value, f.thresholds, domain);
      if (i < 0) continue;
      const rule = rules[i]!;
      const s = get();
      if (f.kind === 'rules') {
        if ((f.apply ?? 'background') === 'background') {
          s.background = CF_COLORS[mode][rule.color].soft;
          s.scaled = false;
        } else s.color = CF_COLORS[mode][rule.color].ink;
      }
      s.marks.push({ formatId: f.id, kind: f.kind, icon: rule.icon, color: CF_COLORS[mode][rule.color].ink, rule, thresholds: f.thresholds });
    } else if (f.kind === 'gradient' && f.gradient) {
      const apply = f.apply ?? 'background';
      const color = gradientColor(f.gradient, value, domain, mode, apply);
      if (!color) continue;
      const s = get();
      if (apply === 'background') {
        s.background = color;
        s.scaled = true;
      } else s.color = color;
    } else if (f.kind === 'dataBar' && f.bar) {
      const geo = dataBarGeometry(f.bar, value, domain);
      if (!geo) continue;
      const s = get();
      s.bar = { ...geo, color: CF_COLORS[mode][geo.negative ? f.bar.negative : f.bar.positive].bar };
      s.barOnly = f.bar.barOnly ?? false;
    }
  }
  return style;
}

/** Rentang per format untuk sekelompok vektor nilai yang setara. */
export function groupDomains(bindings: CfBinding[], rows: Scalar[][]): Map<string, Domain | null> {
  const out = new Map<string, Domain | null>();
  for (const b of bindings) {
    const zero = b.format.kind === 'gradient' && b.format.gradient?.blank === 'zero';
    out.set(b.format.id, computeDomain(rows.map((r) => r[b.basis] ?? null), zero));
  }
  return out;
}

// -----------------------------------------------------------------------------
// Pabrik dan teks

export const ICON_SETS: Record<'arrows' | 'shapes' | 'marks', Array<{ icon: CfIcon; color: CfColor }>> = {
  arrows: [
    { icon: 'up', color: 'blue' },
    { icon: 'right', color: 'gray' },
    { icon: 'down', color: 'orange' },
  ],
  shapes: [
    { icon: 'circle', color: 'blue' },
    { icon: 'triangle', color: 'yellow' },
    { icon: 'diamond', color: 'orange' },
  ],
  marks: [
    { icon: 'check', color: 'green' },
    { icon: 'warning', color: 'yellow' },
    { icon: 'cross', color: 'red' },
  ],
};

/** Penanda bentuk bawaan aturan warna ke-i (bentuk berbeda agar makna tidak hanya lewat warna). */
export const RULE_MARKERS: CfIcon[] = ['circle', 'diamond', 'square', 'triangle', 'star', 'flag'];
export const RULE_COLORS: CfColor[] = ['blue', 'orange', 'teal', 'purple', 'yellow', 'gray'];

/** Tiga aturan ikon bawaan: ≥ 67%, ≥ 33%, lainnya (persen dari rentang). */
export function iconSetRules(set: keyof typeof ICON_SETS): CfRule[] {
  const [a, b, c] = ICON_SETS[set];
  return [
    { op: 'gte', value: 67, color: a!.color, icon: a!.icon },
    { op: 'gte', value: 33, color: b!.color, icon: b!.icon },
    { op: 'notBlank', color: c!.color, icon: c!.icon },
  ];
}

export const GRADIENT_PRESETS: Record<string, CfGradient['colors']> = {
  blue: ['neutral', 'blue'],
  teal: ['neutral', 'teal'],
  orange: ['neutral', 'orange'],
  purple: ['neutral', 'purple'],
  orangeBlue: ['orange', 'neutral', 'blue'],
  blueOrange: ['blue', 'neutral', 'orange'],
};

export function newConditionalFormat(id: string, target: FieldRef, kind: CfKind, singleValue: boolean): ConditionalFormat {
  const auto: CfBound = { kind: 'auto' };
  const base = { id, target, kind, scope: { ...DEFAULT_SCOPE }, enabled: true } satisfies ConditionalFormat;
  switch (kind) {
    case 'rules':
      return { ...base, apply: 'background', thresholds: 'number', rules: [{ op: 'gt', value: 0, color: 'blue', icon: 'circle' }] };
    case 'icons':
      return singleValue
        ? {
            ...base,
            thresholds: 'number',
            rules: [
              { op: 'gte', value: 1, color: 'green', icon: 'check' },
              { op: 'notBlank', color: 'red', icon: 'cross' },
            ],
          }
        : { ...base, thresholds: 'percent', rules: iconSetRules('arrows') };
    case 'gradient':
      return {
        ...base,
        apply: 'background',
        gradient: {
          min: singleValue ? { kind: 'number', value: 0 } : auto,
          max: singleValue ? { kind: 'number', value: 100 } : auto,
          colors: [...GRADIENT_PRESETS.blue!],
          blank: 'none',
        },
      };
    case 'dataBar':
      return {
        ...base,
        bar: {
          min: singleValue ? { kind: 'number', value: 0 } : auto,
          max: singleValue ? { kind: 'number', value: 100 } : auto,
          positive: 'blue',
          negative: 'orange',
        },
      };
  }
}

/** Teks pendamping aturan: label pengguna, atau kondisi yang dibentuk otomatis. */
export function describeRule(rule: CfRule, thresholds: 'number' | 'percent' | undefined, t: TFunction, num: (n: number) => string): string {
  if (rule.label?.trim()) return rule.label.trim();
  const fmt = (raw: unknown) => {
    if (typeof raw === 'string' && parseNumber(raw) === null) return `"${raw}"`;
    const n = parseNumber(raw);
    if (n === null) return '?';
    return thresholds === 'percent' ? `${num(n)}%` : num(n);
  };
  switch (rule.op) {
    case 'blank':
    case 'notBlank':
      return t(`cf.op.${rule.op}`);
    case 'between': {
      const lo = rule.lowerInclusive === false ? '>' : '≥';
      const hi = rule.upperInclusive === false ? '<' : '≤';
      return `${lo} ${fmt(rule.value)} ${t('cf.and')} ${hi} ${fmt(rule.value2)}`;
    }
    case 'contains':
    case 'notContains':
      return `${t(`cf.op.${rule.op}`)} "${rule.value ?? ''}"`;
    default: {
      const sym = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', neq: '≠' }[rule.op];
      return `${sym} ${fmt(rule.value)}`;
    }
  }
}
