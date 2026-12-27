import { BIGINT, BOOLEAN, DATE, DOUBLE, DuckDBDataChunk, DuckDBDateValue, DuckDBTimestampValue, DuckDBTimeValue, TIME, TIMESTAMP, VARCHAR, type DuckDBType, type DuckDBValue } from '@duckdb/node-api';
import { quoteIdent } from '../../src/engine/sql';
import type { Source, SourceColumn, SourceType, SourceValue } from './databases/types';
import type { NativeDb } from './native';

/** Memasukkan baris dari sebuah database ke tabel DuckDB, per 2.048 baris, tanpa menyimpan semuanya di memori. */

const CHUNK = 2048;
const DAY = 86_400_000;

const TYPES: Record<SourceType, DuckDBType> = { BIGINT, DOUBLE, VARCHAR, BOOLEAN, DATE, TIMESTAMP, TIME };

const DATE_TEXT = /^(\d{4,5})-(\d\d)-(\d\d)/;
const TIME_TEXT = /(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,9}))?)?/;

/** Hari sejak 1970 dari teks ISO; null bila teksnya bukan tanggal yang ada. */
export function daysOf(text: string): number | null {
  const m = DATE_TEXT.exec(text);
  if (!m || text.endsWith('BC')) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date.getTime() / DAY : null;
}

export function microsOf(text: string): bigint | null {
  const m = TIME_TEXT.exec(text);
  if (!m) return null;
  const [h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (h > 23 || mi > 59 || s > 59) return null;
  return BigInt((h * 60 + mi) * 60 + s) * 1_000_000n + BigInt((m[4] ?? '').padEnd(6, '0').slice(0, 6));
}

/** Nilai DuckDB; undefined berarti nilainya ada tetapi tidak dapat dibaca sebagai tipe itu. */
function convert(type: SourceType, v: NonNullable<SourceValue>): DuckDBValue | undefined {
  switch (type) {
    case 'VARCHAR':
      return typeof v === 'string' ? v : String(v);
    case 'DOUBLE': {
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'BIGINT':
      try {
        const n = BigInt(typeof v === 'boolean' ? Number(v) : v);
        return n >= -9223372036854775808n && n <= 9223372036854775807n ? n : undefined;
      } catch {
        return undefined;
      }
    case 'BOOLEAN':
      return typeof v === 'boolean' ? v : v === 1 || v === 1n || v === 't' || v === '1' || v === 'true';
    case 'DATE': {
      const days = daysOf(String(v));
      return days === null ? undefined : new DuckDBDateValue(days);
    }
    case 'TIME': {
      const micros = microsOf(String(v));
      return micros === null ? undefined : new DuckDBTimeValue(micros);
    }
    case 'TIMESTAMP': {
      const text = String(v);
      const days = daysOf(text);
      if (days === null) return undefined;
      const rest = text.slice(10);
      const micros = rest.trim() ? microsOf(rest) : 0n;
      return micros === null ? undefined : new DuckDBTimestampValue(BigInt(days) * 86_400_000_000n + micros);
    }
  }
}

export interface LoadResult {
  rows: number;
  /** Banyaknya nilai per kolom yang tidak dapat dibaca dan menjadi kosong. */
  lost: Record<string, number>;
}

/** Nama kolom yang sama atau kosong diberi nomor, sehingga setiap kolom dapat dirujuk. */
export function uniqueNames(columns: SourceColumn[]): SourceColumn[] {
  const seen = new Set<string>();
  return columns.map((c, i) => {
    const base = c.name.trim() || `Column ${i + 1}`;
    let name = base;
    for (let k = 2; seen.has(name.toLowerCase()); k++) name = `${base} ${k}`;
    seen.add(name.toLowerCase());
    return { ...c, name };
  });
}

export async function loadSource(db: NativeDb, table: string, source: Source): Promise<LoadResult> {
  const columns = uniqueNames(source.columns);
  await db.exec(`CREATE OR REPLACE TABLE ${quoteIdent(table)} (${columns.map((c) => `${quoteIdent(c.name)} ${c.type}`).join(', ')})`);
  const types = columns.map((c) => TYPES[c.type]);
  const lost: Record<string, number> = {};
  let rows = 0;
  const appender = await db.connection.createAppender(table);
  try {
    for await (const batch of source.batches) {
      for (let from = 0; from < batch.length; from += CHUNK) {
        const part = batch.slice(from, from + CHUNK);
        const chunk = DuckDBDataChunk.create(types, part.length);
        columns.forEach((c, i) => {
          const values = new Array<DuckDBValue>(part.length);
          for (let r = 0; r < part.length; r++) {
            const v = part[r]![i] ?? null;
            const out = v === null ? null : convert(c.type, v);
            if (out === undefined) lost[c.name] = (lost[c.name] ?? 0) + 1;
            values[r] = out ?? null;
          }
          chunk.setColumnValues(i, values);
        });
        appender.appendDataChunk(chunk);
        rows += part.length;
      }
      appender.flushSync();
    }
  } finally {
    appender.closeSync();
  }
  await narrowColumns(db, table, columns);
  return { rows, lost };
}

/** Angka tanpa keterangan desimal yang selalu bulat menjadi bilangan bulat, dan tanggal yang tidak pernah berjam menjadi tanggal. */
async function narrowColumns(db: NativeDb, table: string, columns: SourceColumn[]): Promise<void> {
  const open = columns.filter((c) => c.narrow);
  if (!open.length) return;
  const name = quoteIdent(table);
  const checks = open.map((c) => {
    const col = quoteIdent(c.name);
    return c.narrow === 'DATE' ? `bool_and(${col} = date_trunc('day', ${col}))` : `bool_and(${col} = trunc(${col}) AND abs(${col}) <= 9007199254740991)`;
  });
  const [row] = (await db.query(`SELECT ${checks.join(', ')} FROM ${name}`)).rows;
  for (const [i, c] of open.entries()) if (row?.[i] !== false && row?.[i] !== null) await db.exec(`ALTER TABLE ${name} ALTER ${quoteIdent(c.name)} TYPE ${c.narrow}`);
}
