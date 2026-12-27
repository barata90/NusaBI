import { useModelStore } from '../model/store';
import type { Measure } from '../model/types';
import { useReportStore } from '../report/store';

/** Menyimpan measure. Bila namanya berubah, rumus lain (di model) dan angka hidup di dalam teks (di laporan) mengikutinya. */
export function saveMeasure(measure: Measure): void {
  const before = useModelStore.getState().measures.find((m) => m.id === measure.id);
  useModelStore.getState().upsertMeasure(measure);
  if (before && before.name !== measure.name) useReportStore.getState().renameMeasureInTexts(before.name, measure.name);
}
