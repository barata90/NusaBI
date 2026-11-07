import type { Scalar } from '../model/filters';

/**
 * Rentang dan posisi gauge (murni).
 *
 * Batas diambil berurutan dari sumur Minimum/Maksimum (measure), opsi angka tetap, lalu
 * otomatis. Otomatis mengikuti Power BI: minimum 0 dan maksimum dua kali nilai, diperluas
 * agar nilai negatif dan target tetap masuk rentang. Nilai di luar rentang manual tidak
 * dipotong diam-diam: jarum berhenti di ujung dan visual menampilkan catatan.
 */

export type BoundSource = 'well' | 'option' | 'auto';

export interface GaugeInput {
  value: Scalar;
  min?: Scalar;
  max?: Scalar;
  target?: Scalar;
  optMin?: number;
  optMax?: number;
}

export interface GaugeModel {
  value: number | null;
  target: number | null;
  min: number;
  max: number;
  minSource: BoundSource;
  maxSource: BoundSource;
  /** Rentang tidak sah (min ≥ maks dari sumur/opsi): gauge tidak digambar. */
  invalidRange: boolean;
  valueOutOfRange: 'below' | 'above' | null;
  targetOutOfRange: 'below' | 'above' | null;
  /** Posisi nilai dan target pada busur, 0..1 (dipotong ke rentang). */
  valueFraction: number | null;
  targetFraction: number | null;
  /** Nilai ÷ target (null bila salah satunya BLANK atau target 0). */
  ofTarget: number | null;
}

const num = (v: Scalar | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function outOf(v: number | null, min: number, max: number): 'below' | 'above' | null {
  if (v === null) return null;
  if (v < min) return 'below';
  if (v > max) return 'above';
  return null;
}

export function buildGauge(input: GaugeInput): GaugeModel {
  const value = num(input.value);
  const target = num(input.target);
  const wellMin = num(input.min);
  const wellMax = num(input.max);
  const optMin = typeof input.optMin === 'number' && Number.isFinite(input.optMin) ? input.optMin : null;
  const optMax = typeof input.optMax === 'number' && Number.isFinite(input.optMax) ? input.optMax : null;

  let min: number;
  let minSource: BoundSource;
  if (wellMin !== null) [min, minSource] = [wellMin, 'well'];
  else if (optMin !== null) [min, minSource] = [optMin, 'option'];
  else [min, minSource] = [Math.min(0, value ?? 0, target ?? 0), 'auto'];

  let max: number;
  let maxSource: BoundSource;
  if (wellMax !== null) [max, maxSource] = [wellMax, 'well'];
  else if (optMax !== null) [max, maxSource] = [optMax, 'option'];
  else {
    maxSource = 'auto';
    max = Math.max(value !== null && value > 0 ? value * 2 : 0, target ?? -Infinity, min);
    if (max <= min) max = min + 1;
  }

  const invalidRange = !(max > min);
  const frac = (v: number | null) => (v === null || invalidRange ? null : Math.min(1, Math.max(0, (v - min) / (max - min))));
  return {
    value,
    target,
    min,
    max,
    minSource,
    maxSource,
    invalidRange,
    valueOutOfRange: invalidRange ? null : outOf(value, min, max),
    targetOutOfRange: invalidRange ? null : outOf(target, min, max),
    valueFraction: frac(value),
    targetFraction: frac(target),
    ofTarget: value !== null && target !== null && target !== 0 ? value / target : null,
  };
}
