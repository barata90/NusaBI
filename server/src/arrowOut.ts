import { Bool, DateDay, Field, Float64, Int64, makeBuilder, RecordBatch, RecordBatchStreamWriter, Schema, Struct, Table, TimeMicrosecond, TimestampMicrosecond, Utf8, makeData, type DataType } from 'apache-arrow';
import { daysOf, microsOf, uniqueNames } from './load';
import type { Source, SourceType, SourceValue } from './databases/types';

/** Baris dari database sebagai aliran Arrow, bentuk yang dapat dimuat mesin di browser tanpa diuraikan lagi. */

const ARROW: Record<SourceType, () => DataType> = {
  BIGINT: () => new Int64(),
  DOUBLE: () => new Float64(),
  VARCHAR: () => new Utf8(),
  BOOLEAN: () => new Bool(),
  DATE: () => new DateDay(),
  TIMESTAMP: () => new TimestampMicrosecond(),
  TIME: () => new TimeMicrosecond(),
};

/** Nilai untuk penyusun kolom Arrow; null bila tidak dapat dibaca. */
function valueFor(type: SourceType, v: SourceValue): unknown {
  if (v === null) return null;
  switch (type) {
    case 'VARCHAR':
      return typeof v === 'string' ? v : String(v);
    case 'DOUBLE':
      return Number.isFinite(Number(v)) ? Number(v) : null;
    case 'BIGINT':
      try {
        return BigInt(typeof v === 'boolean' ? Number(v) : v);
      } catch {
        return null;
      }
    case 'BOOLEAN':
      return typeof v === 'boolean' ? v : v === 1 || v === 1n || v === 't' || v === '1' || v === 'true';
    case 'DATE': {
      const days = daysOf(String(v));
      return days === null ? null : days * 86_400_000;
    }
    case 'TIME':
      return microsOf(String(v));
    case 'TIMESTAMP': {
      const days = daysOf(String(v));
      const rest = String(v).slice(10);
      const micros = rest.trim() ? microsOf(rest) : 0n;
      // Penyusun Arrow menerima milidetik; mikrodetiknya ditambahkan langsung ke larik sesudahnya (lihat `batchOf`).
      return days === null || micros === null ? null : BigInt(days) * 86_400_000_000n + micros;
    }
  }
}

function batchOf(schema: Schema, types: SourceType[], rows: SourceValue[][]): RecordBatch {
  const children = types.map((type, c) => {
    const values = rows.map((r) => valueFor(type, r[c] ?? null));
    if (type === 'TIMESTAMP' || type === 'TIME') {
      const data = new BigInt64Array(rows.length);
      const valid = new Uint8Array(Math.ceil(rows.length / 8));
      let empty = 0;
      values.forEach((v, i) => {
        if (v === null) empty++;
        else {
          data[i] = v as bigint;
          valid[i >> 3]! |= 1 << (i & 7);
        }
      });
      return makeData({ type: ARROW[type]() as TimestampMicrosecond, length: rows.length, nullCount: empty, nullBitmap: valid, data });
    }
    const builder = makeBuilder({ type: ARROW[type](), nullValues: [null] });
    for (const v of values) builder.append(v);
    return builder.finish().flush();
  });
  return new RecordBatch(schema, makeData({ type: new Struct(schema.fields), length: rows.length, nullCount: 0, children }));
}

/** Penutup sebuah aliran Arrow. */
const END = 8;

/**
 * Setiap kumpulan baris ditulis sebagai aliran kecil, lalu kepala dan penutupnya dibuang sehingga semuanya menjadi satu aliran.
 * Kumpulan berikutnya baru dibaca dari database sesudah yang sebelumnya terkirim, jadi tabel besar tidak menumpuk di memori.
 */
export function arrowStream(source: Source): ReadableStream<Uint8Array> {
  const columns = uniqueNames(source.columns);
  const schema = new Schema(columns.map((c) => new Field(c.name, ARROW[c.type](), true)));
  const types = columns.map((c) => c.type);
  const write = (rows: SourceValue[][]) => RecordBatchStreamWriter.writeAll(new Table(schema, [batchOf(schema, types, rows)])).toUint8Array(true);
  const head = RecordBatchStreamWriter.writeAll(new Table(schema)).toUint8Array(true);
  const start = head.length - END;
  const parts = (async function* () {
    yield head.slice(0, start);
    for await (const rows of source.batches) yield write(rows).slice(start, -END);
    yield head.slice(start);
  })();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await parts.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await parts.return?.(undefined);
    },
  });
}
