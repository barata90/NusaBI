import mysql, { type FieldPacket, type RowDataPacket } from 'mysql2';
import { BATCH, limited, selectOf, type Database, type ReadRequest, type Source, type SourceColumn, type SourceValue, type TableInfo } from './types';

/** MySQL dan MariaDB, termasuk Amazon Aurora dan Azure Database for MySQL. */
export interface MysqlSettings {
  host: string;
  port?: number;
  database: string;
  user: string;
  password?: string;
  encrypt?: boolean | 'unchecked';
}

const quote = (name: string) => `\`${name.replaceAll('`', '``')}\``;
const BINARY = 63;

function typeOf(f: FieldPacket): SourceColumn['type'] {
  switch (f.columnType ?? f.type) {
    case 1: // TINYINT
    case 2:
    case 3:
    case 8:
    case 9:
    case 13: // YEAR
      return 'BIGINT';
    case 4:
    case 5:
      return 'DOUBLE';
    case 0: // DECIMAL
    case 246:
      return f.decimals === 0 && (f.columnLength ?? 99) <= 19 ? 'BIGINT' : 'DOUBLE';
    case 7:
    case 12:
      return 'TIMESTAMP';
    case 10:
      return 'DATE';
    case 16: // BIT
      return f.columnLength === 1 ? 'BOOLEAN' : 'BIGINT';
    default:
      return 'VARCHAR'; // TIME ikut di sini: di MySQL nilainya boleh lebih dari 24 jam.
  }
}

/** Nilai mentah: BIT datang sebagai byte, dan tanggal nol berarti kosong. */
function valueOf(v: unknown, f: FieldPacket): SourceValue {
  if (v === null || v === undefined) return null;
  if (Buffer.isBuffer(v)) {
    if ((f.columnType ?? f.type) === 16) {
      let n = 0n;
      for (const byte of v) n = n * 256n + BigInt(byte);
      return f.columnLength === 1 ? n === 1n : n;
    }
    return f.characterSet === BINARY ? v.toString('hex') : v.toString('utf8');
  }
  if (typeof v === 'string') return v.startsWith('0000-00-00') ? null : v;
  return typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean' ? v : JSON.stringify(v);
}

export function mysqlDatabase(settings: MysqlSettings): Database {
  const connect = async () => {
    const connection = mysql.createConnection({
      host: settings.host,
      port: settings.port ?? 3306,
      database: settings.database,
      user: settings.user,
      password: settings.password,
      ssl: settings.encrypt ? { rejectUnauthorized: settings.encrypt !== 'unchecked' } : undefined,
      connectTimeout: 15_000,
      charset: 'utf8mb4',
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
    });
    connection.on('error', () => undefined);
    const ask = connection.promise();
    await ask.connect();
    await ask.query("SET time_zone = '+00:00'");
    await ask.query('START TRANSACTION READ ONLY');
    return connection;
  };

  return {
    partly: true,
    async tables() {
      const connection = await connect();
      try {
        const [rows] = await connection.promise().query<RowDataPacket[]>(
          `SELECT table_schema AS s, table_name AS n, table_type AS k, table_rows AS r FROM information_schema.tables
           WHERE table_schema NOT IN ('mysql', 'information_schema', 'performance_schema', 'sys') ORDER BY 1, 2`,
        );
        return rows.map((r): TableInfo => ({ schema: r.s as string, name: r.n as string, kind: r.k === 'VIEW' ? 'view' : 'table', rows: r.k === 'VIEW' || r.r === null ? null : Number(r.r) }));
      } finally {
        connection.destroy();
      }
    },

    async read(request: ReadRequest): Promise<Source> {
      const sql = selectOf(request, quote);
      const connection = await connect();
      // Sisa hasil yang tidak dibaca dibuang dengan memutus sambungan, bukan dengan menunggu sampai habis.
      const close = () => connection.destroy();
      const query = connection.query({ sql, rowsAsArray: true });
      const stream = query.stream({ highWaterMark: BATCH * 2 });
      try {
        const fields = await new Promise<FieldPacket[]>((resolve, reject) => {
          query.once('fields', resolve);
          stream.once('error', reject);
        });
        const batches = async function* () {
          let batch: SourceValue[][] = [];
          for await (const row of stream as AsyncIterable<unknown[]>) {
            batch.push(row.map((v, i) => valueOf(v, fields[i]!)));
            if (batch.length === BATCH) {
              yield batch;
              batch = [];
            }
          }
          if (batch.length) yield batch;
        };
        return { columns: fields.map((f) => ({ name: f.name, type: typeOf(f) })), batches: limited(batches(), request.limit, close) };
      } catch (e) {
        close();
        throw e;
      }
    },
  };
}
