import { create } from 'zustand';
import type { Measure } from '../model/types';

/** Nilai penggeser yang sedang dicoba pembaca. Tidak disimpan dan tidak mengubah model. */
interface ScenarioState {
  values: Record<string, number>;
  set(measureId: string, value: number): void;
  reset(measureId?: string): void;
}

export const useScenarioStore = create<ScenarioState>((set) => ({
  values: {},
  set: (measureId, value) => set((s) => ({ values: { ...s.values, [measureId]: value } })),
  reset: (measureId) => set((s) => (measureId ? { values: Object.fromEntries(Object.entries(s.values).filter(([k]) => k !== measureId)) } : { values: {} })),
}));

/** Measure dengan nilai penggeser yang sedang dicoba. Objek yang sama dikembalikan bila tidak ada yang digeser. */
export function withScenario(measures: Measure[], values: Record<string, number>): Measure[] {
  if (!measures.some((m) => m.parameter && values[m.id] !== undefined)) return measures;
  return measures.map((m) => (m.parameter && values[m.id] !== undefined ? { ...m, expression: String(values[m.id]) } : m));
}

/** Nilai pada langkah terdekat, tanpa sisa pembulatan seperti 0.30000000000000004. */
export function onStep(value: number, { min, max, step }: { min: number; max: number; step: number }): number {
  const near = step > 0 ? min + Math.round((value - min) / step) * step : value;
  return Number(Math.max(min, Math.min(max, near)).toPrecision(12));
}
