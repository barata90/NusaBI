import { Type, type Table } from 'apache-arrow';
import type { Scalar } from '../model/filters';

export interface QueryResult {
  columns: string[];
  rows: Scalar[][];
}

/** Antarmuka minimal mesin query; diimplementasikan oleh DuckDB-WASM (browser) dan DuckDB Node (test). */
export interface QueryEngine {
  query(sql: string): Promise<QueryResult>;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function isoDateTime(ms: number): string {
  const d = new Date(ms);
  const base = `${isoDate(ms)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const millis = d.getUTCMilliseconds();
  return millis ? `${base}.${pad(millis, 3)}` : base;
}

export function timeFromMicros(us: bigint | number): string {
  const totalMs = Number(us) / 1000;
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

type Converter = (v: unknown) => Scalar;

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);

/**
 * Bilangan bulat 64-bit: angka JavaScript bila dapat diwakili persis (|n| ≤ 2^53 − 1), selain itu
 * teks digit yang persis (T04, T21). `Number(9171172360065937n)` menjadi 9171172360065936, sehingga
 * ID panjang tampil salah dan literal filternya tidak cocok lagi dengan data.
 */
export function exactInteger(v: bigint): number | string {
  return v >= MIN_SAFE && v <= MAX_SAFE ? Number(v) : v.toString();
}

function converterFor(typeId: Type, type: { scale?: number; unit?: number }): Converter {
  switch (typeId) {
    case Type.Int:
    case Type.Int8:
    case Type.Int16:
    case Type.Int32:
    case Type.Int64:
    case Type.Uint8:
    case Type.Uint16:
    case Type.Uint32:
    case Type.Uint64:
      return (v) => (typeof v === 'bigint' ? exactInteger(v) : (v as number));
    case Type.Float:
    case Type.Float16:
    case Type.Float32:
    case Type.Float64:
      return (v) => v as number;
    case Type.Decimal: {
      const scale = type.scale ?? 0;
      return (v) => Number(String(v)) / 10 ** scale;
    }
    case Type.Bool:
      return (v) => v as boolean;
    case Type.Utf8:
    case Type.LargeUtf8:
      return (v) => v as string;
    case Type.Date:
    case Type.DateDay:
    case Type.DateMillisecond:
      return (v) => isoDate(Number(v));
    case Type.Timestamp:
    case Type.TimestampSecond:
    case Type.TimestampMillisecond:
    case Type.TimestampMicrosecond:
    case Type.TimestampNanosecond:
      return (v) => isoDateTime(Number(v));
    case Type.Time:
    case Type.TimeMicrosecond:
      return (v) => timeFromMicros(v as bigint);
    default:
      return (v) => {
        if (v != null && typeof (v as { toJSON?: () => unknown }).toJSON === 'function') {
          return JSON.stringify((v as { toJSON: () => unknown }).toJSON(), (_k, x) =>
            typeof x === 'bigint' ? Number(x) : x,
          );
        }
        return String(v);
      };
  }
}

/**
 * Mengonversi tabel Arrow menjadi baris berorientasi array dengan nilai kanonis:
 * bilangan JS, string ISO untuk tanggal/waktu, dan null untuk BLANK.
 */
export function arrowToResult(table: Table): QueryResult {
  const fields = table.schema.fields;
  const columns = fields.map((f) => f.name);
  const vectors = fields.map((_, i) => table.getChildAt(i)!);
  const converters = fields.map((f) => converterFor(f.type.typeId, f.type as { scale?: number }));
  const rows: Scalar[][] = new Array(table.numRows);
  for (let r = 0; r < table.numRows; r++) {
    const row: Scalar[] = new Array(fields.length);
    for (let c = 0; c < fields.length; c++) {
      const v = vectors[c]!.get(r);
      row[c] = v == null ? null : converters[c]!(v);
    }
    rows[r] = row;
  }
  return { columns, rows };
}
