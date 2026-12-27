import oracledb from 'oracledb';
import { BATCH, limited, selectOf, type Database, type ReadRequest, type Source, type SourceColumn, type SourceValue, type TableInfo } from './types';

/** Oracle Database 12.1 ke atas. Penghubungnya murni JavaScript, jadi tidak perlu memasang program Oracle. */
export interface OracleSettings {
  host: string;
  port?: number;
  /** Nama layanan (service name). */
  database: string;
  user: string;
  password?: string;
}

const quote = (name: string) => `"${name.replaceAll('"', '')}"`;
const NUMBER = new Set<unknown>([oracledb.DB_TYPE_NUMBER, oracledb.DB_TYPE_BINARY_INTEGER]);
const DATES = new Set<unknown>([oracledb.DB_TYPE_DATE, oracledb.DB_TYPE_TIMESTAMP, oracledb.DB_TYPE_TIMESTAMP_TZ, oracledb.DB_TYPE_TIMESTAMP_LTZ]);
const LONG_TEXT = new Set<unknown>([oracledb.DB_TYPE_CLOB, oracledb.DB_TYPE_NCLOB, oracledb.DB_TYPE_LONG]);

type Meta = Pick<oracledb.Metadata<unknown>, 'name' | 'dbType' | 'precision' | 'scale'>;

function columnOf(m: Meta): SourceColumn {
  const type: unknown = m.dbType;
  if (NUMBER.has(type)) {
    // NUMBER tanpa ketelitian (skala -127) dapat berisi apa saja; bila semuanya bulat, kolomnya menjadi bilangan bulat.
    if (m.scale === 0 && (m.precision ?? 0) > 0) return { name: m.name, type: m.precision! <= 18 ? 'BIGINT' : 'DOUBLE' };
    return (m.precision ?? 0) === 0 ? { name: m.name, type: 'DOUBLE', narrow: 'BIGINT' } : { name: m.name, type: 'DOUBLE' };
  }
  if (type === oracledb.DB_TYPE_BINARY_DOUBLE || type === oracledb.DB_TYPE_BINARY_FLOAT) return { name: m.name, type: 'DOUBLE' };
  // DATE di Oracle selalu menyimpan jam; bila jamnya tidak pernah dipakai, kolomnya menjadi tanggal.
  if (type === oracledb.DB_TYPE_DATE) return { name: m.name, type: 'TIMESTAMP', narrow: 'DATE' };
  if (DATES.has(type)) return { name: m.name, type: 'TIMESTAMP' };
  if (type === oracledb.DB_TYPE_BOOLEAN) return { name: m.name, type: 'BOOLEAN' };
  return { name: m.name, type: 'VARCHAR' };
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function valueOf(v: unknown): SourceValue {
  if (v === null || v === undefined) return null;
  // node-oracledb membaca tanggal sebagai waktu setempat proses ini, jadi bagian setempatnya adalah nilai yang tersimpan.
  if (v instanceof Date) return `${pad(v.getFullYear(), 4)}-${pad(v.getMonth() + 1)}-${pad(v.getDate())} ${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}.${pad(v.getMilliseconds(), 3)}`;
  if (Buffer.isBuffer(v)) return v.toString('hex');
  return typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean' ? v : String(v);
}

export function oracle(settings: OracleSettings): Database {
  const connect = async () => {
    const connection = await oracledb.getConnection({ user: settings.user, password: settings.password, connectString: `${settings.host}:${settings.port ?? 1521}/${settings.database}`, connectTimeout: 15 });
    await connection.execute("ALTER SESSION SET TIME_ZONE = 'UTC'");
    await connection.execute('SET TRANSACTION READ ONLY');
    return connection;
  };
  const options: oracledb.ExecuteOptions = {
    resultSet: true,
    outFormat: oracledb.OUT_FORMAT_ARRAY,
    fetchArraySize: 1000,
    fetchTypeHandler: (m) => (NUMBER.has(m.dbType) || LONG_TEXT.has(m.dbType) ? { type: oracledb.STRING } : undefined) as ReturnType<NonNullable<oracledb.ExecuteOptions['fetchTypeHandler']>>,
  };

  return {
    partly: true,
    async tables() {
      const connection = await connect();
      try {
        const { rows } = await connection.execute<[string, string, string, number | null]>(
          `SELECT o.owner, o.object_name, o.object_type, t.num_rows
           FROM all_objects o LEFT JOIN all_tables t ON t.owner = o.owner AND t.table_name = o.object_name JOIN all_users u ON u.username = o.owner
           WHERE o.object_type IN ('TABLE', 'VIEW') AND u.oracle_maintained = 'N' AND o.object_name NOT LIKE 'BIN$%' ORDER BY 1, 2`,
          [],
          { outFormat: oracledb.OUT_FORMAT_ARRAY },
        );
        return (rows ?? []).map((r): TableInfo => ({ schema: r[0], name: r[1], kind: r[2] === 'VIEW' ? 'view' : 'table', rows: r[3] }));
      } finally {
        await connection.close();
      }
    },

    async read(request: ReadRequest): Promise<Source> {
      const sql = selectOf(request, quote);
      const connection = await connect();
      let set: oracledb.ResultSet<unknown[]> | undefined;
      const close = async () => {
        await set?.close().catch(() => undefined);
        await connection.close().catch(() => undefined);
      };
      try {
        const result = await connection.execute<unknown[]>(sql, [], options);
        set = result.resultSet!;
        const opened = set;
        const batches = async function* () {
          for (;;) {
            const rows = await opened.getRows(BATCH);
            if (!rows.length) return;
            yield rows.map((row) => row.map(valueOf));
          }
        };
        return { columns: set.metaData.map(columnOf), batches: limited(batches(), request.limit, close) };
      } catch (e) {
        await close();
        throw e;
      }
    },
  };
}
