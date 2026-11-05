import { Bool, DateDay, Float64, Int64, Table, TimestampMillisecond, Utf8, vectorFromArray, type DataType as ArrowType, type Vector } from 'apache-arrow';
import type { DataType } from '../../model/types';

/**
 * Inferensi tipe kolom untuk sumber yang diparse di JavaScript (Excel, JSON, Parquet).
 * Aturan konservatif: kolom hanya bertipe angka/tanggal/boolean bila SEMUA nilai
 * non-kosong cocok; jika bercampur, kolom menjadi teks agar tidak ada nilai yang hilang.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/;

function isMidnightUtc(d: Date): boolean {
  return d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0 && d.getUTCMilliseconds() === 0;
}

export function isBlankValue(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

export function inferColumnType(values: readonly unknown[]): DataType {
  let seen = 0;
  let allBool = true;
  let allNumber = true;
  let allInteger = true;
  let allDate = true;
  let allMidnight = true;
  let allIsoDate = true;
  let allIsoDateTime = true;
  for (const v of values) {
    if (isBlankValue(v)) continue;
    seen++;
    if (typeof v !== 'boolean') allBool = false;
    if (typeof v === 'number' || typeof v === 'bigint') {
      if (typeof v === 'number' && (!Number.isInteger(v) || !Number.isSafeInteger(v))) allInteger = false;
    } else {
      allNumber = false;
    }
    if (v instanceof Date && !Number.isNaN(v.getTime())) {
      if (!isMidnightUtc(v)) allMidnight = false;
    } else {
      allDate = false;
    }
    if (typeof v === 'string') {
      const s = v.trim();
      if (!ISO_DATE.test(s)) allIsoDate = false;
      if (!ISO_DATETIME.test(s) && !ISO_DATE.test(s)) allIsoDateTime = false;
    } else {
      allIsoDate = false;
      allIsoDateTime = false;
    }
  }
  if (seen === 0) return 'text';
  if (allBool) return 'boolean';
  if (allNumber) return allInteger ? 'integer' : 'decimal';
  if (allDate) return allMidnight ? 'date' : 'datetime';
  if (allIsoDate) return 'date';
  if (allIsoDateTime) return 'datetime';
  return 'text';
}

/** Membersihkan nama kolom: kosong → "Kolom N", duplikat → "Nama (2)". */
export function cleanColumnNames(raw: readonly unknown[]): string[] {
  const used = new Map<string, number>();
  return raw.map((r, i) => {
    let name = r == null ? '' : String(r instanceof Date ? r.toISOString().slice(0, 10) : r).trim().replace(/\s+/g, ' ');
    if (!name) name = `Kolom ${i + 1}`;
    const key = name.toLowerCase();
    const count = used.get(key) ?? 0;
    used.set(key, count + 1);
    if (count > 0) {
      let n = count + 1;
      while (used.has(`${key} (${n})`)) n++;
      name = `${name} (${n})`;
      used.set(name.toLowerCase(), 1);
    }
    return name;
  });
}

function toDate(v: unknown): Date | null {
  if (isBlankValue(v)) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'string') {
    const s = v.trim();
    const iso = ISO_DATE.test(s) ? `${s}T00:00:00Z` : /Z|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s.replace(' ', 'T')}Z`;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function stringify(v: unknown): string | null {
  if (isBlankValue(v)) return null;
  if (v instanceof Date) return isMidnightUtc(v) ? v.toISOString().slice(0, 10) : v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));
  return String(v);
}

export function convertValue(v: unknown, type: DataType): unknown {
  if (isBlankValue(v)) return null;
  switch (type) {
    case 'integer':
      return typeof v === 'bigint' ? v : BigInt(Math.trunc(Number(v)));
    case 'decimal':
      return Number(v);
    case 'boolean':
      return Boolean(v);
    case 'date':
    case 'datetime':
      return toDate(v);
    default:
      return stringify(v);
  }
}

function arrowTypeFor(type: DataType): ArrowType {
  switch (type) {
    case 'integer':
      return new Int64();
    case 'decimal':
      return new Float64();
    case 'boolean':
      return new Bool();
    case 'date':
      return new DateDay();
    case 'datetime':
      return new TimestampMillisecond();
    default:
      return new Utf8();
  }
}

export interface InferredColumn {
  name: string;
  dataType: DataType;
}

/** Membangun tabel Arrow dari baris berorientasi array dengan tipe kolom yang sudah ditetapkan. */
export function buildArrowTable(columns: InferredColumn[], rows: readonly (readonly unknown[])[]): Table {
  const vectors: Record<string, Vector> = {};
  columns.forEach((col, ci) => {
    const values = rows.map((r) => convertValue(r[ci], col.dataType));
    vectors[col.name] = vectorFromArray(values, arrowTypeFor(col.dataType));
  });
  return new Table(vectors);
}

/** Inferensi tipe untuk tiap kolom dari baris data (array of arrays). */
export function inferColumns(names: string[], rows: readonly (readonly unknown[])[]): InferredColumn[] {
  return names.map((name, ci) => ({ name, dataType: inferColumnType(rows.map((r) => r[ci])) }));
}
