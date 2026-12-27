import { DatabaseSync } from 'node:sqlite';
import { BATCH, limited, selectOf, type Database, type ReadRequest, type Source, type SourceColumn, type SourceType, type SourceValue, type TableInfo } from './types';

/** SQLite: satu berkas di komputer server, dibuka hanya untuk dibaca. */
export interface SqliteSettings {
  path: string;
}

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const DATE = `'[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`;

export function sqlite(settings: SqliteSettings): Database {
  const open = () => {
    const db = new DatabaseSync(settings.path, { readOnly: true });
    db.exec('PRAGMA query_only = ON');
    return db;
  };

  /**
   * SQLite tidak memaksa isi kolom mengikuti tipenya, jadi tipenya dibaca dari isinya: satu kali baca menghitung jenis nilai
   * di setiap kolom.
   */
  const typesOf = (db: DatabaseSync, sql: string, names: string[]): SourceType[] => {
    if (!names.length) return [];
    const parts = names.map((name, i) => {
      const c = quote(name);
      return `sum(typeof(${c}) = 'text') AS t${i}, sum(typeof(${c}) = 'real') AS r${i}, sum(typeof(${c}) = 'integer') AS i${i}, sum(typeof(${c}) = 'blob') AS b${i}, sum(${c} GLOB ${DATE}) AS d${i}, sum(${c} GLOB ${DATE} || '[ T][0-9][0-9]:[0-9][0-9]*') AS s${i}`;
    });
    const row = db.prepare(`SELECT ${parts.join(', ')} FROM (${sql})`).get() as Record<string, number | null>;
    const n = (k: string) => Number(row[k] ?? 0);
    return names.map((_, i) => {
      if (n(`b${i}`)) return 'VARCHAR';
      if (n(`t${i}`)) {
        if (n(`r${i}`) || n(`i${i}`)) return 'VARCHAR';
        return n(`d${i}`) === n(`t${i}`) ? 'DATE' : n(`d${i}`) + n(`s${i}`) === n(`t${i}`) ? 'TIMESTAMP' : 'VARCHAR';
      }
      return n(`r${i}`) ? 'DOUBLE' : n(`i${i}`) ? 'BIGINT' : 'VARCHAR';
    });
  };

  return {
    partly: true,
    async tables() {
      const db = open();
      try {
        const rows = db.prepare(`SELECT name, type FROM sqlite_schema WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY 1`).all() as Array<{ name: string; type: string }>;
        return rows.map((r): TableInfo => ({ schema: null, name: r.name, kind: r.type === 'view' ? 'view' : 'table', rows: r.type === 'view' ? null : Number((db.prepare(`SELECT count(*) AS n FROM ${quote(r.name)}`).get() as { n: number }).n) }));
      } finally {
        db.close();
      }
    },

    async read(request: ReadRequest): Promise<Source> {
      const sql = selectOf(request, quote, (iso) => `'${iso}'`);
      const db = open();
      try {
        const statement = db.prepare(sql);
        statement.setReadBigInts(true);
        statement.setReturnArrays(true);
        const names = statement.columns().map((c) => c.name);
        const types = typesOf(db, sql, names);
        const rows = statement.iterate() as unknown as Iterator<Array<SourceValue | Uint8Array>>;
        const batches = async function* () {
          for (let batch: SourceValue[][] = []; ; ) {
            const next = rows.next();
            if (!next.done) batch.push(next.value.map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v)));
            if (batch.length === BATCH || (next.done && batch.length)) {
              yield batch;
              batch = [];
            }
            if (next.done) return;
          }
        };
        return { columns: names.map((name, i): SourceColumn => ({ name, type: types[i]! })), batches: limited(batches(), request.limit, () => db.close()) };
      } catch (e) {
        db.close();
        throw e;
      }
    },
  };
}
