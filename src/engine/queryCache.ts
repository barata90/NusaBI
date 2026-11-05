import type { QueryEngine, QueryResult } from './result';

/**
 * Cache LRU untuk hasil query + deduplikasi query yang sedang berjalan.
 * Kunci cache menyertakan `dataVersion` sehingga setiap perubahan data/model
 * otomatis membuat entri lama tidak terpakai.
 */
export class QueryCache {
  private readonly entries = new Map<string, QueryResult>();
  private readonly inflight = new Map<string, Promise<QueryResult>>();
  hits = 0;
  misses = 0;

  constructor(
    private readonly engine: QueryEngine,
    private readonly maxEntries = 300,
    private readonly maxRowsCached = 50_000,
  ) {}

  async query(sql: string, dataVersion: number): Promise<QueryResult> {
    const key = `${dataVersion}\n${sql}`;
    const hit = this.entries.get(key);
    if (hit) {
      this.hits++;
      // Segarkan posisi LRU.
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const pending = this.inflight.get(key);
    if (pending) return pending;
    this.misses++;
    const promise = this.engine
      .query(sql)
      .then((result) => {
        if (result.rows.length <= this.maxRowsCached) {
          this.entries.set(key, result);
          while (this.entries.size > this.maxEntries) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) break;
            this.entries.delete(oldest);
          }
        }
        return result;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
