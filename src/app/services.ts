import { browserEngine } from '../engine/duckdb';
import { QueryCache } from '../engine/queryCache';
import type { QueryResult } from '../engine/result';
import { useModelStore } from '../model/store';

/** Satu cache query untuk seluruh aplikasi, dikunci versi data model. */
export const queryCache = new QueryCache(browserEngine);

export function runQuery(sql: string): Promise<QueryResult> {
  return queryCache.query(sql, useModelStore.getState().dataVersion);
}
