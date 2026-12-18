import { forecastSeries, type ForecastResult, type ForecastSettings } from './select';

/**
 * Pemanggil peramalan dari antarmuka: satu Web Worker bersama dengan cache hasil (kunci = nilai deret
 * dan pengaturan), sehingga grafik dan tampilan tabel yang meminta deret sama tidak menghitung ulang.
 * Tanpa `Worker` (mis. test Node) perhitungan berjalan langsung.
 */

const CACHE_LIMIT = 64;
const cache = new Map<string, Promise<ForecastResult>>();
let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve(r: ForecastResult): void; reject(e: Error): void }>();

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result?: ForecastResult; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.result) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error ?? 'forecast'));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || 'forecast worker'));
      pending.clear();
      worker?.terminate();
      worker = null;
    };
  }
  return worker;
}

export function computeForecast(values: number[], settings: ForecastSettings): Promise<ForecastResult> {
  const key = JSON.stringify([values, settings]);
  const hit = cache.get(key);
  if (hit) {
    // Urutan Map = urutan pakai terakhir (LRU sederhana).
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const w = getWorker();
  const promise = w
    ? new Promise<ForecastResult>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        w.postMessage({ id, values, settings });
      })
    : Promise.resolve().then(() => forecastSeries(values, settings));
  cache.set(key, promise);
  promise.catch(() => cache.delete(key));
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return promise;
}
