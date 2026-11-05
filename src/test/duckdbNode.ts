/**
 * Harness test: DuckDB-WASM varian Node (blocking) agar SQL hasil kompilasi diuji
 * langsung oleh engine yang sama dengan yang berjalan di browser.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Table } from 'apache-arrow';
import { arrowToResult, type QueryEngine, type QueryResult } from '../engine/result';

const require = createRequire(import.meta.url);

interface BlockingConnection {
  query(sql: string): Table;
  close(): void;
}

interface BlockingDb {
  instantiate(): Promise<void>;
  connect(): BlockingConnection;
  registerFileText(name: string, text: string): void;
}

interface BlockingModule {
  createDuckDB(bundles: unknown, logger: unknown, runtime: unknown): Promise<BlockingDb>;
  VoidLogger: new () => unknown;
  NODE_RUNTIME: unknown;
}

export interface TestDb extends QueryEngine {
  db: BlockingDb;
  conn: BlockingConnection;
  run(sql: string): QueryResult;
}

export async function createTestDb(): Promise<TestDb> {
  const duckdb = require('@duckdb/duckdb-wasm/dist/duckdb-node-blocking.cjs') as BlockingModule;
  const dist = dirname(require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm'));
  const bundles = {
    mvp: { mainModule: join(dist, 'duckdb-mvp.wasm'), mainWorker: '' },
    eh: { mainModule: join(dist, 'duckdb-eh.wasm'), mainWorker: '' },
  };
  const db = await duckdb.createDuckDB(bundles, new duckdb.VoidLogger(), duckdb.NODE_RUNTIME);
  await db.instantiate();
  const conn = db.connect();
  // Jangan pernah mengunduh ekstensi dari jaringan (sama dengan konfigurasi browser).
  conn.query('SET autoinstall_known_extensions = false');
  conn.query('SET autoload_known_extensions = false');
  const run = (sql: string) => arrowToResult(conn.query(sql));
  return {
    db,
    conn,
    run,
    query: async (sql: string) => run(sql),
  };
}
