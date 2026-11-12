import { quoteString, sqlNumber } from '../engine/sql';
import type { DataType, DatePart, TableMeta } from './types';

/** Nilai skalar kanonis di seluruh aplikasi. Tanggal disimpan sebagai string ISO. */
export type Scalar = string | number | boolean | null;

export interface FieldTarget {
  tableId: string;
  column: string;
  datePart?: DatePart;
}

export type FilterPredicate =
  /** Nilai `null` di dalam daftar berarti BLANK. */
  | { kind: 'in'; values: Scalar[] }
  | { kind: 'notIn'; values: Scalar[] }
  /**
   * Rentang; batas inklusif kecuali ditandai eksklusif. Untuk tanggal gunakan string ISO (YYYY-MM-DD);
   * pada kolom tanggal-waktu, batas berupa tanggal mencakup seluruh hari itu.
   */
  | { kind: 'range'; min?: number | string | null; max?: number | string | null; minExclusive?: boolean; maxExclusive?: boolean }
  /** Kondisi panel Filter (lanjutan), digabung DAN/ATAU. */
  | { kind: 'conditions'; join: 'and' | 'or'; conditions: PredicateCondition[] };

export type ConditionOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'notContains' | 'startsWith' | 'notStartsWith' | 'blank' | 'notBlank';

export interface PredicateCondition {
  op: ConditionOp;
  value?: string | number | null;
}

/** Kondisi yang lengkap (punya nilai bila operatornya membutuhkan). */
export function conditionComplete(c: PredicateCondition): boolean {
  if (c.op === 'blank' || c.op === 'notBlank') return true;
  return c.value !== undefined && c.value !== null && String(c.value).trim() !== '';
}

export interface ColumnFilter {
  target: FieldTarget;
  predicate: FilterPredicate;
}

export function targetKey(t: FieldTarget): string {
  return `${t.tableId}::${t.column}::${t.datePart ?? ''}`;
}

export function sameTarget(a: FieldTarget, b: FieldTarget): boolean {
  return a.tableId === b.tableId && a.column === b.column && (a.datePart ?? null) === (b.datePart ?? null);
}

/** Tipe data hasil sebuah target (bagian tanggal selalu bilangan bulat). */
export function targetDataType(target: FieldTarget, tables: TableMeta[]): DataType {
  if (target.datePart) return 'integer';
  const table = tables.find((t) => t.id === target.tableId);
  return table?.columns.find((c) => c.name === target.column)?.dataType ?? 'other';
}

/** Ekspresi SQL untuk target, diberi ekspresi kolom dasar. */
export function targetExpr(target: FieldTarget, columnSql: string): string {
  switch (target.datePart) {
    case 'year':
      return `year(${columnSql})`;
    case 'quarter':
      return `quarter(${columnSql})`;
    case 'month':
      return `month(${columnSql})`;
    case 'day':
      return `day(${columnSql})`;
    default:
      return columnSql;
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

function toIsoDate(value: Scalar): string | null {
  if (typeof value === 'number') return new Date(value).toISOString().slice(0, 10);
  if (typeof value === 'string' && (ISO_DATE.test(value) || ISO_DATETIME.test(value))) return value.slice(0, 10);
  return null;
}

function toIsoDateTime(value: Scalar): string | null {
  if (typeof value === 'number') return new Date(value).toISOString().replace('T', ' ').replace('Z', '');
  if (typeof value === 'string') {
    if (ISO_DATETIME.test(value)) return value.replace('T', ' ');
    if (ISO_DATE.test(value)) return `${value} 00:00:00`;
  }
  return null;
}

/** Literal SQL untuk nilai sesuai tipe data target. Mengembalikan null bila nilai tidak valid. */
export function sqlLiteral(value: Scalar, dataType: DataType): string | null {
  if (value === null) return 'NULL';
  switch (dataType) {
    case 'integer':
    case 'decimal': {
      // Bilangan bulat di luar 2^53 dibawa sebagai teks digit (lihat engine/result.ts) dan ditulis apa
      // adanya agar literalnya persis sama dengan nilai BIGINT di data (T21).
      if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
        const digits = value.trim().replace(/^(-?)0+(?=\d)/, '$1');
        if (!Number.isSafeInteger(Number(digits))) return digits;
      }
      const n = typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : Number(value);
      return Number.isFinite(n) ? sqlNumber(n) : null;
    }
    case 'boolean':
      if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
      if (value === 'true' || value === 'false') return value.toUpperCase();
      return null;
    case 'date': {
      const iso = toIsoDate(value);
      return iso ? `DATE ${quoteString(iso)}` : null;
    }
    case 'datetime': {
      const iso = toIsoDateTime(value);
      return iso ? `TIMESTAMP ${quoteString(iso)}` : null;
    }
    default:
      return quoteString(String(value));
  }
}

/** Merender predikat filter menjadi kondisi SQL atas `expr`. */
export function renderPredicate(predicate: FilterPredicate, expr: string, dataType: DataType): string {
  switch (predicate.kind) {
    case 'in':
    case 'notIn': {
      const hasNull = predicate.values.some((v) => v === null);
      const literals = predicate.values
        .filter((v) => v !== null)
        .map((v) => sqlLiteral(v, dataType))
        .filter((v): v is string => v !== null);
      const parts: string[] = [];
      if (literals.length) parts.push(`${expr} IN (${literals.join(', ')})`);
      if (hasNull) parts.push(`${expr} IS NULL`);
      const positive = parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
      if (predicate.kind === 'in') return positive;
      // NOT IN tetap mempertahankan BLANK kecuali BLANK secara eksplisit dikecualikan.
      return hasNull ? `(NOT ${positive})` : `(NOT COALESCE(${positive}, FALSE))`;
    }
    case 'range': {
      const parts: string[] = [];
      const { min, max } = predicate;
      const minEx = !!predicate.minExclusive;
      const maxEx = !!predicate.maxExclusive;
      if (dataType === 'datetime') {
        if (min != null) {
          if (typeof min === 'string' && ISO_DATE.test(min)) {
            // Batas bawah berupa tanggal: inklusif = sejak awal hari itu; eksklusif = sesudah hari itu.
            parts.push(minEx ? `${expr} >= TIMESTAMP ${quoteString(`${min} 00:00:00`)} + INTERVAL 1 DAY` : `${expr} >= TIMESTAMP ${quoteString(`${min} 00:00:00`)}`);
          } else {
            const lo = toIsoDateTime(min);
            if (lo) parts.push(`${expr} ${minEx ? '>' : '>='} TIMESTAMP ${quoteString(lo)}`);
          }
        }
        if (max != null) {
          // Batas atas berupa tanggal: inklusif mencakup seluruh hari itu; eksklusif = sebelum hari itu.
          if (typeof max === 'string' && ISO_DATE.test(max)) {
            parts.push(maxEx ? `${expr} < TIMESTAMP ${quoteString(`${max} 00:00:00`)}` : `${expr} < TIMESTAMP ${quoteString(`${max} 00:00:00`)} + INTERVAL 1 DAY`);
          } else {
            const hi = toIsoDateTime(max);
            if (hi) parts.push(`${expr} ${maxEx ? '<' : '<='} TIMESTAMP ${quoteString(hi)}`);
          }
        }
      } else {
        const lo = min != null ? sqlLiteral(min, dataType) : null;
        const hi = max != null ? sqlLiteral(max, dataType) : null;
        if (lo) parts.push(`${expr} ${minEx ? '>' : '>='} ${lo}`);
        if (hi) parts.push(`${expr} ${maxEx ? '<' : '<='} ${hi}`);
      }
      return parts.length ? `(${parts.join(' AND ')})` : 'TRUE';
    }
    case 'conditions': {
      const parts = predicate.conditions.filter(conditionComplete).map((c) => renderCondition(c, expr, dataType));
      if (!parts.length) return 'TRUE';
      return `(${parts.join(predicate.join === 'or' ? ' OR ' : ' AND ')})`;
    }
  }
}

const isText = (t: DataType) => t === 'text' || t === 'other';

/**
 * Satu kondisi panel Filter. Semantik BLANK mengikuti filter transformasi (ASSUMPTIONS 30):
 * kondisi negatif (tidak sama dengan, tidak berisi, tidak diawali) mempertahankan BLANK; kondisi
 * lain tidak pernah cocok dengan BLANK. Teks kosong dianggap kosong. Teks dibandingkan tanpa
 * membedakan huruf besar/kecil, seperti DAX.
 */
export function renderCondition(c: PredicateCondition, expr: string, dataType: DataType): string {
  const text = isText(dataType);
  const blank = text ? `(${expr} IS NULL OR ${expr} = '')` : `(${expr} IS NULL)`;
  if (c.op === 'blank') return blank;
  if (c.op === 'notBlank') return `(NOT ${blank})`;
  const asText = `lower(CAST(${expr} AS VARCHAR))`;
  const needle = quoteString(String(c.value ?? '').toLowerCase());
  switch (c.op) {
    case 'contains':
      return `COALESCE(contains(${asText}, ${needle}), FALSE)`;
    case 'notContains':
      return `(${expr} IS NULL OR NOT contains(${asText}, ${needle}))`;
    case 'startsWith':
      return `COALESCE(starts_with(${asText}, ${needle}), FALSE)`;
    case 'notStartsWith':
      return `(${expr} IS NULL OR NOT starts_with(${asText}, ${needle}))`;
    default:
      break;
  }
  const lit = text ? needle : sqlLiteral(c.value ?? null, dataType);
  // Nilai yang tidak sah untuk tipe kolom (mis. teks pada kolom angka) tidak pernah cocok.
  if (lit === null || lit === 'NULL') return c.op === 'neq' ? 'TRUE' : 'FALSE';
  const lhs = text ? `lower(${expr})` : expr;
  const op = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[c.op];
  if (c.op === 'neq') return `(${expr} IS NULL OR ${lhs} <> ${lit})`;
  return `COALESCE(${lhs} ${op} ${lit}, FALSE)`;
}

export function isEmptyPredicate(p: FilterPredicate): boolean {
  if (p.kind === 'range') return p.min == null && p.max == null;
  if (p.kind === 'conditions') return !p.conditions.some(conditionComplete);
  if (p.kind === 'notIn') return p.values.length === 0;
  return false;
}
