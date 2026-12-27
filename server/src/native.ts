import { DuckDBInstance, DuckDBTypeId as T, StatementType, type DuckDBConnection, type DuckDBType, type DuckDBValue } from '@duckdb/node-api';
import { exactInteger, isoDate, isoDateTime, timeFromMicros, type QueryResult } from '../../src/engine/result';
import type { Scalar } from '../../src/model/filters';

/**
 * DuckDB asli di server, versi yang sama dengan DuckDB-WASM di browser. Nilai dikembalikan dalam bentuk yang sama persis
 * dengan `arrowToResult`, sehingga grafik, uji statistik, dan kalimat penjelasannya tidak tahu di mana hitungannya dilakukan.
 */

type Read = (v: DuckDBValue) => Scalar;

/** Nilai bersarang ditulis sebagai JSON, seperti di browser. */
const plain = (v: unknown): unknown => {
  if (typeof v === 'bigint') return Number(v);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') {
    const o = v as { items?: unknown[]; entries?: unknown };
    if (Array.isArray(o.items)) return o.items.map(plain);
    if (Array.isArray(o.entries)) return Object.fromEntries((o.entries as Array<{ key: unknown; value: unknown }>).map((e) => [String(e.key), plain(e.value)]));
    if (o.entries && typeof o.entries === 'object') return Object.fromEntries(Object.entries(o.entries).map(([k, x]) => [k, plain(x)]));
    return String(v);
  }
  return v;
};

function readerFor(type: DuckDBType): Read {
  switch (type.typeId) {
    case T.BIGINT:
    case T.UBIGINT:
      return (v) => exactInteger(v as bigint);
    case T.HUGEINT:
    case T.UHUGEINT:
      return (v) => Number(v);
    case T.DECIMAL:
      return (v) => {
        const d = v as { value: bigint; scale: number };
        return Number(d.value) / 10 ** d.scale;
      };
    case T.DATE:
      return (v) => isoDate((v as { days: number }).days * 86_400_000);
    case T.TIMESTAMP:
    case T.TIMESTAMP_TZ:
      return (v) => isoDateTime(Number((v as { micros: bigint }).micros) / 1000);
    case T.TIMESTAMP_S:
      return (v) => isoDateTime(Number((v as { seconds: bigint }).seconds) * 1000);
    case T.TIMESTAMP_MS:
      return (v) => isoDateTime(Number((v as { millis: bigint }).millis));
    case T.TIMESTAMP_NS:
      return (v) => isoDateTime(Number((v as { nanos: bigint }).nanos) / 1_000_000);
    case T.TIME:
      return (v) => timeFromMicros((v as { micros: bigint }).micros);
    case T.LIST:
    case T.ARRAY:
    case T.STRUCT:
    case T.MAP:
      return (v) => JSON.stringify(plain(v));
    default:
      return (v) => (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : String(v));
  }
}

export class QueryLimitError extends Error {
  constructor(
    readonly code: 'tooManyRows' | 'tooSlow' | 'notSelect',
    readonly limit = 0,
  ) {
    super(code);
  }
}

export interface QueryLimits {
  rows: number;
  seconds: number;
}

/** Menjalankan satu query pada sambungan itu dan menghentikannya bila terlalu lama atau hasilnya terlalu banyak. */
export async function runOn(connection: DuckDBConnection, sql: string, limits?: QueryLimits): Promise<QueryResult> {
  let late = false;
  const timer = limits && setTimeout(() => ((late = true), connection.interrupt()), limits.seconds * 1000);
  try {
    const result = await connection.stream(sql);
    const readers = result.columnTypes().map(readerFor);
    const rows: Scalar[][] = [];
    for (;;) {
      const chunk = await result.fetchChunk();
      if (!chunk || chunk.rowCount === 0) break;
      if (limits && rows.length + chunk.rowCount > limits.rows) throw new QueryLimitError('tooManyRows', limits.rows);
      const start = rows.length;
      for (let r = 0; r < chunk.rowCount; r++) rows.push(new Array<Scalar>(readers.length));
      readers.forEach((read, c) => chunk.visitColumnValues(c, (v, r) => void (rows[start + r]![c] = v === null ? null : read(v))));
    }
    return { columns: [...result.columnNames()], rows };
  } catch (e) {
    if (late) throw new QueryLimitError('tooSlow', limits!.seconds);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export interface NativeOptions {
  /** Hanya baca, tanpa akses berkas dan jaringan, dan pengaturannya tidak dapat diubah lagi. */
  locked?: boolean;
  threads?: number;
  memory?: string;
}

/** Satu berkas DuckDB (atau `:memory:`) dengan antarmuka yang sama seperti mesin di browser. */
export class NativeDb {
  private constructor(
    readonly instance: DuckDBInstance,
    private readonly main: DuckDBConnection,
  ) {}

  static async open(path: string, options: NativeOptions = {}): Promise<NativeDb> {
    const instance = await DuckDBInstance.create(path, {
      autoinstall_known_extensions: 'false',
      autoload_known_extensions: 'false',
      ...(options.locked ? { access_mode: 'READ_ONLY', enable_external_access: 'false', allow_community_extensions: 'false' } : {}),
      ...(options.threads ? { threads: String(options.threads) } : {}),
      ...(options.memory ? { memory_limit: options.memory } : {}),
    });
    const main = await instance.connect();
    if (options.locked) await main.run('SET lock_configuration = true');
    return new NativeDb(instance, main);
  }

  query = (sql: string): Promise<QueryResult> => runOn(this.main, sql);

  exec = async (sql: string): Promise<void> => {
    await this.main.run(sql);
  };

  get connection(): DuckDBConnection {
    return this.main;
  }

  /**
   * Query dari pembaca. Selain hanya satu SELECT yang diterima, basis datanya sendiri sudah terkunci (lihat `locked`):
   * berkasnya hanya berisi baris yang boleh dilihat peran itu, sehingga SQL apa pun tidak dapat menemukan baris lain.
   */
  async ask(sql: string, limits: QueryLimits): Promise<QueryResult> {
    const connection = await this.instance.connect();
    try {
      const statements = await connection.extractStatements(sql);
      if (statements.count !== 1) throw new QueryLimitError('notSelect');
      const prepared = await statements.prepare(0);
      if (prepared.statementType !== StatementType.SELECT) throw new QueryLimitError('notSelect');
      return await runOn(connection, sql, limits);
    } finally {
      connection.closeSync();
    }
  }

  close(): void {
    this.main.closeSync();
    this.instance.closeSync();
  }
}
