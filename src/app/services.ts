import { browserEngine } from '../engine/duckdb';
import { QueryCache } from '../engine/queryCache';
import type { QueryEngine, QueryResult } from '../engine/result';
import { useModelStore } from '../model/store';

/** Mesin yang menjawab query laporan: DuckDB di browser, atau server NusaBI saat laporan dibaca lewat server. */
let engine: QueryEngine = browserEngine;

/** Satu cache query untuk seluruh aplikasi, dikunci versi data model. */
export const queryCache = new QueryCache({ query: (sql) => engine.query(sql) });

export function setQueryEngine(next: QueryEngine | null): void {
  engine = next ?? browserEngine;
  queryCache.clear();
}

export function runQuery(sql: string): Promise<QueryResult> {
  return queryCache.query(sql, useModelStore.getState().dataVersion);
}
