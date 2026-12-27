import { Connection, Request } from 'tedious';
import { BATCH, limited, selectOf, type Database, type ReadRequest, type Source, type SourceColumn, type SourceValue, type TableInfo } from './types';

/** Microsoft SQL Server, Azure SQL, dan gudang data Fabric. */
export interface SqlServerSettings {
  host: string;
  port?: number;
  database: string;
  user: string;
  password?: string;
  /** Bawaan: terenkripsi dan sertifikatnya diperiksa. */
  encrypt?: boolean | 'unchecked';
}

const quote = (name: string) => `[${name.replaceAll(']', ']]')}]`;

interface Meta {
  colName: string;
  type: { name: string };
  precision?: number;
  scale?: number;
}

function typeOf(c: Meta): SourceColumn['type'] {
  const name = c.type.name;
  if (/^(TinyInt|SmallInt|Int|BigInt|IntN)$/.test(name)) return 'BIGINT';
  if (/^Bit/.test(name)) return 'BOOLEAN';
  if (/^(Float|Real|FloatN|Money|SmallMoney|MoneyN)$/.test(name)) return 'DOUBLE';
  if (/^(Numeric|Decimal)/.test(name)) return c.scale === 0 && (c.precision ?? 38) <= 15 ? 'BIGINT' : 'DOUBLE';
  if (name === 'Date') return 'DATE';
  if (name === 'Time') return 'TIME';
  if (/^(DateTime|SmallDateTime)/.test(name)) return 'TIMESTAMP';
  return 'VARCHAR';
}

function valueOf(v: unknown, type: SourceColumn['type']): SourceValue {
  if (v === null || v === undefined) return null;
  // Tanggal dan waktu datang sebagai saat dalam UTC (`useUTC`), jadi teks ISO-nya adalah nilai yang tersimpan.
  if (v instanceof Date) return type === 'DATE' ? v.toISOString().slice(0, 10) : type === 'TIME' ? v.toISOString().slice(11, 23) : v.toISOString().slice(0, 23).replace('T', ' ');
  if (Buffer.isBuffer(v)) return v.toString('hex');
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean' ? v : JSON.stringify(v);
}

export function sqlServer(settings: SqlServerSettings): Database {
  const connect = () =>
    new Promise<Connection>((resolve, reject) => {
      const connection = new Connection({
        server: settings.host,
        authentication: { type: 'default', options: { userName: settings.user, password: settings.password ?? '' } },
        options: {
          port: settings.port ?? 1433,
          database: settings.database,
          encrypt: settings.encrypt !== false,
          trustServerCertificate: settings.encrypt === 'unchecked',
          readOnlyIntent: true,
          appName: 'NusaBI',
          useUTC: true,
          connectTimeout: 15_000,
          requestTimeout: 0,
        },
      });
      connection.on('error', () => undefined);
      connection.connect((error) => (error ? reject(error) : resolve(connection)));
    });

  /** Semua dibaca di dalam transaksi yang selalu dibatalkan, sehingga tidak ada yang dapat berubah. */
  const ask = async (sql: string): Promise<Source & { close(): void }> => {
    const connection = await connect();
    const close = () => connection.close();
    const ready: SourceValue[][][] = [];
    let batch: SourceValue[][] = [];
    let columns: SourceColumn[] | null = null;
    let done = false;
    let failed: Error | null = null;
    let wake = () => undefined as void;
    const changed = () => new Promise<void>((resolve) => (wake = resolve));
    const request = new Request(`SET XACT_ABORT ON; BEGIN TRANSACTION;\n${sql}\n;ROLLBACK TRANSACTION;`, (error) => {
      failed = error ?? null;
      if (batch.length) ready.push(batch);
      done = true;
      wake();
    });
    request.on('columnMetadata', (meta) => {
      columns = (meta as unknown as Meta[]).map((c) => ({ name: c.colName, type: typeOf(c) }));
      wake();
    });
    request.on('row', (row: Array<{ value: unknown }>) => {
      batch.push(row.map((c, i) => valueOf(c.value, columns![i]!.type)));
      if (batch.length < BATCH) return;
      ready.push(batch);
      batch = [];
      if (ready.length >= 4) request.pause();
      wake();
    });
    connection.execSqlBatch(request);
    try {
      while (!columns && !done) await changed();
      if (!columns) throw failed ?? new Error('The query returned no table.');
    } catch (e) {
      close();
      throw e;
    }
    const batches = async function* () {
      for (;;) {
        const next = ready.shift();
        if (next) {
          if (ready.length < 2) request.resume();
          yield next;
        } else if (failed) throw failed as Error;
        else if (done) return;
        else await changed();
      }
    };
    return { columns, batches: batches(), close };
  };

  return {
    partly: true,
    async tables() {
      const source = await ask(
        `SELECT s.name, o.name, o.type, (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)) AS n
         FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
         WHERE o.type IN ('U', 'V') AND o.is_ms_shipped = 0 AND HAS_PERMS_BY_NAME(QUOTENAME(s.name) + '.' + QUOTENAME(o.name), 'OBJECT', 'SELECT') = 1 ORDER BY 1, 2`,
      );
      const out: TableInfo[] = [];
      try {
        for await (const batch of source.batches) {
          for (const [schema, name, kind, rows] of batch) out.push({ schema: String(schema), name: String(name), kind: String(kind).trim() === 'V' ? 'view' : 'table', rows: rows === null ? null : Number(rows) });
        }
      } finally {
        source.close();
      }
      return out;
    },

    async read(request: ReadRequest): Promise<Source> {
      // Tanpa tanda hubung, tanggalnya dibaca sama di semua pengaturan bahasa SQL Server.
      const source = await ask(selectOf(request, quote, (iso) => `'${iso.replaceAll('-', '')}'`));
      return { columns: source.columns, batches: limited(source.batches, request.limit, source.close) };
    },
  };
}
