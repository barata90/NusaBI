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
  /** Rentang inklusif. Untuk tanggal gunakan string ISO (YYYY-MM-DD). */
  | { kind: 'range'; min?: number | string | null; max?: number | string | null };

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
      if (dataType === 'datetime') {
        const lo = min != null ? toIsoDateTime(min) : null;
        if (lo) parts.push(`${expr} >= TIMESTAMP ${quoteString(lo)}`);
        if (max != null) {
          // Batas atas berupa tanggal mencakup seluruh hari tersebut.
          if (typeof max === 'string' && ISO_DATE.test(max)) {
            parts.push(`${expr} < TIMESTAMP ${quoteString(`${max} 00:00:00`)} + INTERVAL 1 DAY`);
          } else {
            const hi = toIsoDateTime(max);
            if (hi) parts.push(`${expr} <= TIMESTAMP ${quoteString(hi)}`);
          }
        }
      } else {
        const lo = min != null ? sqlLiteral(min, dataType) : null;
        const hi = max != null ? sqlLiteral(max, dataType) : null;
        if (lo) parts.push(`${expr} >= ${lo}`);
        if (hi) parts.push(`${expr} <= ${hi}`);
      }
      return parts.length ? `(${parts.join(' AND ')})` : 'TRUE';
    }
  }
}

export function isEmptyPredicate(p: FilterPredicate): boolean {
  if (p.kind === 'range') return p.min == null && p.max == null;
  if (p.kind === 'notIn') return p.values.length === 0;
  return false;
}
