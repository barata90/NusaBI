/// <reference lib="webworker" />
import { forecastSeries, type ForecastSettings } from './select';

/**
 * Worker peramalan (Sub-fase 3D): estimasi dan validasi silang semua kandidat dikerjakan di luar
 * thread utama, sehingga antarmuka tetap merespons untuk deret ribuan titik.
 */
self.onmessage = (e: MessageEvent<{ id: number; values: number[]; settings: ForecastSettings }>) => {
  const { id, values, settings } = e.data;
  try {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, result: forecastSeries(values, settings) });
  } catch (err) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
