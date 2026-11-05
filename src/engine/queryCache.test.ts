import { describe, expect, it } from 'vitest';
import { QueryCache } from './queryCache';
import type { QueryEngine } from './result';

function fakeEngine() {
  let calls = 0;
  const engine: QueryEngine = {
    query: async (sql) => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return { columns: ['x'], rows: [[sql.length]] };
    },
  };
  return { engine, calls: () => calls };
}

describe('QueryCache', () => {
  it('query identik yang berjalan bersamaan hanya dieksekusi sekali', async () => {
    const f = fakeEngine();
    const cache = new QueryCache(f.engine);
    const [a, b] = await Promise.all([cache.query('SELECT 1', 1), cache.query('SELECT 1', 1)]);
    expect(a).toBe(b);
    expect(f.calls()).toBe(1);
  });

  it('versi data baru memaksa eksekusi ulang', async () => {
    const f = fakeEngine();
    const cache = new QueryCache(f.engine);
    await cache.query('SELECT 1', 1);
    await cache.query('SELECT 1', 1);
    await cache.query('SELECT 1', 2);
    expect(f.calls()).toBe(2);
    expect(cache.hits).toBe(1);
  });

  it('membuang entri tertua saat melebihi kapasitas', async () => {
    const f = fakeEngine();
    const cache = new QueryCache(f.engine, 2);
    await cache.query('a', 1);
    await cache.query('b', 1);
    await cache.query('a', 1); // a menjadi paling baru
    await cache.query('c', 1); // b dibuang
    await cache.query('a', 1);
    await cache.query('b', 1);
    expect(f.calls()).toBe(4);
  });
});
