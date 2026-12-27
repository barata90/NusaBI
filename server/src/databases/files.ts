import { createWriteStream } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { pipeline } from 'node:stream/promises';
import { quoteIdent, quoteString } from '../../../src/engine/sql';
import { dataTypeFromSql } from '../../../src/model/types';
import { fileAt, loadFile } from '../fileLoader';
import type { LoadResult } from '../load';
import { NativeDb, runOn } from '../native';
import { BATCH, DatabaseError, limited, onlySelect, type Database, type ReadRequest, type Source, type SourceType, type TableInfo } from './types';

/** Sumber yang berupa berkas: folder di komputer server, berkas DuckDB, dan alamat web. */

const KINDS = new Set(['.csv', '.tsv', '.txt', '.parquet', '.json', '.ndjson', '.xlsx']);
const kindOf = (path: string) => extname(path).toLowerCase();

const SQL_TYPE: Record<string, SourceType> = { integer: 'BIGINT', decimal: 'DOUBLE', text: 'VARCHAR', boolean: 'BOOLEAN', date: 'DATE', datetime: 'TIMESTAMP', time: 'TIME', other: 'VARCHAR' };

/** Hasil sebuah SELECT di mesin sementara, dengan tipe yang dikenal NusaBI. */
async function sourceFrom(db: NativeDb, sql: string, limit: number | undefined): Promise<Source> {
  const described = await db.query(`SELECT column_name, column_type FROM (DESCRIBE ${sql})`);
  const columns = described.rows.map(([name, type]) => ({ name: String(name), type: SQL_TYPE[dataTypeFromSql(String(type))]! }));
  const list = columns.map((c) => `CAST(${quoteIdent(c.name)} AS ${c.type}) AS ${quoteIdent(c.name)}`).join(', ');
  const connection = await db.instance.connect();
  const batches = async function* () {
    await connection.run(`CREATE TEMP TABLE hasil AS SELECT ${list} FROM (${sql})${limit === undefined ? '' : ` LIMIT ${limit}`}`);
    for (let from = 0; ; from += BATCH) {
      const { rows } = await runOn(connection, `SELECT * FROM hasil WHERE rowid >= ${from} AND rowid < ${from + BATCH} ORDER BY rowid`);
      if (!rows.length) return;
      yield rows;
    }
  };
  return { columns, batches: limited(batches(), limit, () => (connection.closeSync(), db.close())) };
}

const countOf = async (db: NativeDb, table: string): Promise<LoadResult> => ({ rows: Number((await db.query(`SELECT count(*) FROM ${quoteIdent(table)}`)).rows[0]![0]), lost: {} });

export interface FolderSettings {
  path: string;
}

/** Folder berisi berkas Excel, CSV, Parquet, atau JSON. Setiap berkas adalah satu tabel; berkas sejenis di sebuah subfolder digabung menjadi satu tabel. */
export function folder(settings: FolderSettings): Database & { load(db: NativeDb, table: string, request: ReadRequest): Promise<LoadResult> } {
  const root = resolve(settings.path);

  const list = async () => {
    const out: Array<{ name: string; files: string[] }> = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isFile() && KINDS.has(kindOf(entry.name))) out.push({ name: entry.name, files: [join(root, entry.name)] });
      if (!entry.isDirectory()) continue;
      const inside = (await readdir(join(root, entry.name))).filter((f) => KINDS.has(kindOf(f))).sort();
      for (const kind of new Set(inside.map(kindOf))) out.push({ name: `${entry.name}/*${kind}`, files: inside.filter((f) => kindOf(f) === kind).map((f) => join(root, entry.name, f)) });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  };

  const loadAll = async (db: NativeDb, table: string, files: string[]) => {
    if (files.every((f) => kindOf(f) === '.parquet')) {
      await db.exec(`CREATE OR REPLACE TABLE ${quoteIdent(table)} AS SELECT * FROM read_parquet([${files.map(quoteString).join(', ')}], union_by_name = true)`);
      return;
    }
    if (files.length === 1) return loadFile(db, table, await fileAt(files[0]!));
    const parts = files.map((_, i) => `__bagian_${i}`);
    for (const [i, file] of files.entries()) await loadFile(db, parts[i]!, await fileAt(file));
    await db.exec(`CREATE OR REPLACE TABLE ${quoteIdent(table)} AS ${parts.map((p) => `SELECT * FROM ${quoteIdent(p)}`).join(' UNION ALL BY NAME ')}`);
    for (const p of parts) await db.exec(`DROP TABLE ${quoteIdent(p)}`);
  };

  const find = async (name: string | undefined) => {
    const found = (await list()).find((t) => t.name === name);
    if (!found) throw new DatabaseError('noTable', `There is no file ${name ?? ''} in this folder.`);
    return found.files;
  };

  return {
    async tables() {
      return (await list()).map((t): TableInfo => ({ schema: null, name: t.name, kind: 'table', rows: null }));
    },
    async read(request) {
      const db = await NativeDb.open(':memory:');
      try {
        let sql = `SELECT * FROM ${quoteIdent(request.table?.name ?? '')}`;
        if (request.sql) {
          sql = onlySelect(request.sql);
          for (const t of await list()) if (sql.includes(`"${t.name}"`)) await loadAll(db, t.name, t.files);
        } else await loadAll(db, request.table!.name, await find(request.table?.name));
        // Sesudah tabel yang disebut dimuat, mesin sementara ini tidak dapat membuka berkas apa pun lagi.
        await db.exec('SET enable_external_access = false');
        await db.exec('SET lock_configuration = true');
        return await sourceFrom(db, sql, request.limit);
      } catch (e) {
        db.close();
        throw e;
      }
    },
    /** Berkas utuh dimuat langsung oleh mesin tujuan. */
    async load(db, table, request) {
      await loadAll(db, table, await find(request.table?.name));
      return countOf(db, table);
    },
  };
}

export interface DuckdbSettings {
  path: string;
}

/** Berkas DuckDB lain di komputer server. */
export function duckdbFile(settings: DuckdbSettings): Database {
  const open = () => NativeDb.open(resolve(settings.path), { locked: true });
  return {
    async tables() {
      const db = await open();
      try {
        const { rows } = await db.query(
          `SELECT schema_name, table_name, 'table', estimated_size FROM duckdb_tables() WHERE NOT internal UNION ALL SELECT schema_name, view_name, 'view', NULL FROM duckdb_views() WHERE NOT internal ORDER BY 1, 2`,
        );
        return rows.map((r): TableInfo => ({ schema: String(r[0]), name: String(r[1]), kind: r[2] === 'view' ? 'view' : 'table', rows: r[3] === null ? null : Number(r[3]) }));
      } finally {
        db.close();
      }
    },
    async read(request) {
      const sql = request.sql ? onlySelect(request.sql) : `SELECT * FROM ${request.table?.schema ? `${quoteIdent(request.table.schema)}.` : ''}${quoteIdent(request.table?.name ?? '')}`;
      const db = await open();
      try {
        return await sourceFrom(db, sql, request.limit);
      } catch (e) {
        db.close();
        throw e;
      }
    },
  };
}

export interface WebSettings {
  /** Nama tabel dan alamatnya. Hanya alamat yang ditulis di pengaturan yang dapat dibaca. */
  addresses: Record<string, string>;
}

const BY_TYPE: Array<[RegExp, string]> = [
  [/parquet/, '.parquet'],
  [/spreadsheetml/, '.xlsx'],
  [/ndjson|jsonl|json-seq/, '.ndjson'],
  [/json/, '.json'],
  [/csv|text\/plain/, '.csv'],
];

/** Berkas di internet, mis. data terbuka pemerintah. Diunduh ke folder sementara, dibaca, lalu dihapus. */
export function web(settings: WebSettings): Database & { load(db: NativeDb, table: string, request: ReadRequest): Promise<LoadResult> } {
  const load = async (db: NativeDb, table: string, request: ReadRequest) => {
    const name = request.table?.name ?? '';
    const address = Object.hasOwn(settings.addresses, name) ? settings.addresses[name]! : null;
    if (request.sql || !address) throw new DatabaseError('noTable', 'Only the addresses in the settings can be read.');
    const dir = await mkdtemp(join(tmpdir(), 'nusabi-web-'));
    try {
      const response = await fetch(address, { signal: AbortSignal.timeout(600_000) });
      if (!response.ok || !response.body) throw new Error(`${new URL(address).host} answered with ${response.status}.`);
      const type = response.headers.get('content-type') ?? '';
      const known = kindOf(new URL(address).pathname);
      const kind = KINDS.has(known) ? known : BY_TYPE.find(([r]) => r.test(type))?.[1];
      if (!kind) throw new DatabaseError('unknownKind', 'The address does not lead to an Excel, CSV, JSON or Parquet file.');
      const path = join(dir, `data${kind}`);
      await pipeline(Readable.fromWeb(response.body as ReadableStream), createWriteStream(path));
      if (kind === '.parquet') await db.exec(`CREATE OR REPLACE TABLE ${quoteIdent(table)} AS SELECT * FROM read_parquet(${quoteString(path)})`);
      else await loadFile(db, table, await fileAt(path));
      return await countOf(db, table);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  return {
    async tables() {
      return Object.keys(settings.addresses).map((name): TableInfo => ({ schema: null, name, kind: 'table', rows: null }));
    },
    load,
    async read(request) {
      const db = await NativeDb.open(':memory:');
      try {
        await load(db, 'data', request);
        return await sourceFrom(db, 'SELECT * FROM data', request.limit);
      } catch (e) {
        db.close();
        throw e;
      }
    },
  };
}
