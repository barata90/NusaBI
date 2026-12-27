import pg from 'pg';
import Cursor from 'pg-cursor';
import { BATCH, limited, selectOf, type Database, type ReadRequest, type Source, type SourceColumn, type SourceValue, type TableInfo } from './types';

/** PostgreSQL dan semua yang memakai protokolnya: Amazon Redshift, Supabase, Neon, Timescale, CockroachDB. */
export interface PostgresSettings {
  host: string;
  port?: number;
  database: string;
  user: string;
  password?: string;
  /** `true`: sambungan terenkripsi dan sertifikatnya diperiksa; `"unchecked"`: terenkripsi tanpa memeriksa sertifikat. */
  encrypt?: boolean | 'unchecked';
  /** Zona waktu untuk kolom yang menyimpan zona waktu, mis. Asia/Jakarta. */
  timezone?: string;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Tipe dari nomor tipe PostgreSQL (`pg_type.oid`). */
function typeOf(oid: number, modifier: number): SourceColumn['type'] {
  switch (oid) {
    case 16:
      return 'BOOLEAN';
    case 20:
    case 21:
    case 23:
    case 26:
      return 'BIGINT';
    case 700:
    case 701:
    case 790:
      return 'DOUBLE';
    case 1700: {
      const precision = ((modifier - 4) >> 16) & 0xffff;
      const scale = (modifier - 4) & 0x7ff;
      return modifier >= 4 && scale === 0 && precision <= 18 ? 'BIGINT' : 'DOUBLE';
    }
    case 1082:
      return 'DATE';
    case 1114:
    case 1184:
      return 'TIMESTAMP';
    case 1083:
      return 'TIME';
    default:
      return 'VARCHAR';
  }
}

export function postgres(settings: PostgresSettings): Database {
  const connect = async () => {
    const client = new pg.Client({
      host: settings.host,
      port: settings.port ?? 5432,
      database: settings.database,
      user: settings.user,
      password: settings.password,
      ssl: settings.encrypt ? { rejectUnauthorized: settings.encrypt !== 'unchecked' } : false,
      application_name: 'NusaBI',
      connectionTimeoutMillis: 15_000,
      // Semua nilai diterima sebagai teks, lalu dibaca menurut tipe kolomnya (lihat load.ts).
      types: { getTypeParser: () => (v: string) => v },
    });
    // Putusnya sambungan saat menganggur tidak boleh menghentikan server.
    client.on('error', () => undefined);
    await client.connect();
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query("SET LOCAL DateStyle = 'ISO, YMD'");
    await client.query(`SELECT set_config('TimeZone', $1, true)`, [settings.timezone ?? 'UTC']);
    return client;
  };

  return {
    partly: true,
    async tables() {
      const client = await connect();
      try {
        const { rows } = await client.query<{ schema: string; name: string; kind: string; rows: string }>(
          `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, c.reltuples AS rows
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'
             AND NOT c.relispartition AND has_schema_privilege(n.oid, 'USAGE') AND has_table_privilege(c.oid, 'SELECT')
           ORDER BY 1, 2`,
        );
        return rows.map((r): TableInfo => ({ schema: r.schema, name: r.name, kind: r.kind === 'v' ? 'view' : 'table', rows: r.kind === 'v' || Number(r.rows) < 0 ? null : Number(r.rows) }));
      } finally {
        await client.end();
      }
    },

    async read(request: ReadRequest): Promise<Source> {
      const sql = selectOf(request, quote);
      const client = await connect();
      const close = async () => {
        await client.end().catch(() => undefined);
      };
      const cursor = client.query(new Cursor<SourceValue[]>(sql, [], { rowMode: 'array' }));
      const next = () =>
        new Promise<{ rows: SourceValue[][]; fields: pg.FieldDef[] }>((resolve, reject) =>
          cursor.read(BATCH, (error, rows, result?: pg.QueryResult) => (error ? reject(error) : resolve({ rows, fields: result?.fields ?? [] }))),
        );
      try {
        const first = await next();
        const columns = first.fields.map((f): SourceColumn => ({ name: f.name, type: typeOf(f.dataTypeID, f.dataTypeModifier) }));
        const money = new Set(first.fields.flatMap((f, i) => (f.dataTypeID === 790 ? [i] : [])));
        const clean = (rows: SourceValue[][]) => {
          if (money.size) for (const row of rows) for (const i of money) row[i] = typeof row[i] === 'string' ? row[i].replace(/[^\d.-]/g, '') : row[i]!;
          return rows;
        };
        const batches = async function* () {
          for (let rows = first.rows; rows.length; rows = (await next()).rows) yield clean(rows);
        };
        return { columns, batches: limited(batches(), request.limit, close) };
      } catch (e) {
        await close();
        throw e;
      }
    },
  };
}
