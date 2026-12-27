/** Penulis angka untuk visual analisis. Dipakai di layar, di penjelasan otomatis, dan di berkas yang diunduh. */
import type { ChartEnv } from './chartEnv';
import { formatNumber, formatShort } from './format';
import type { ResolvedField, VisualQueries } from './query';

export const percentText = (env: ChartEnv, v: number, decimals = 1) => formatNumber(v, env.locale, { kind: 'percent', decimals });
export const countText = (env: ChartEnv, v: number) => formatNumber(v, env.locale, { kind: 'number', decimals: 0 });
export const timesText = (env: ChartEnv, v: number) => env.t('an.times', { v: formatNumber(v, env.locale, { kind: 'number', decimals: v < 10 ? 1 : 0 }) });

/** Penulis angka hasil: bagian ditulis sebagai persen, rata-rata menurut format kolomnya. */
export function outcomeText(env: ChartEnv, queries: VisualQueries) {
  const field = queries.mainMeasures[0]!;
  const share = queries.outcome === 'share';
  const say = (v: number) => (share ? percentText(env, v) : env.valueText(field, v));
  /** Selisih: poin persen untuk bagian, satuan aslinya untuk rata-rata. */
  const gap = (v: number, signed = false) => {
    const size = share ? env.t('an.points', { v: formatNumber(Math.abs(v) * 100, env.locale, { kind: 'number', decimals: 1 }) }) : env.valueText(field, Math.abs(v));
    return signed ? `${v < 0 ? '−' : '+'}${size}` : size;
  };
  return { say, gap };
}

/** Beberapa angka bulat di dalam rentang, untuk sumbu. Sedikitnya dua, sebab satu angka saja tidak memperlihatkan skala. */
export function roundTicks(low: number, high: number, most = 5): number[] {
  const span = high - low;
  if (!(span > 0)) return [low];
  const raw = span / most;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const steps = [0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10].map((k) => k * unit);
  const at = (step: number) => {
    const out: number[] = [];
    for (let v = Math.ceil(low / step - 1e-9) * step; v <= high + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return out;
  };
  let k = steps.findIndex((s) => span / s <= most * (1 + 1e-9));
  let out = at(steps[k]!);
  while (out.length < 2 && k > 0) out = at(steps[--k]!);
  return out;
}

/** Penulis angka sumbu: persen tanpa desimal bila semua garisnya bulat, angka besar diringkas. */
export function tickText(env: ChartEnv, field: ResolvedField, ticks: number[]): (v: number) => string {
  if (field.format?.kind === 'percent') {
    const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : 1;
    return (v) => percentText(env, v, step >= 0.0099 ? 0 : step >= 0.00099 ? 1 : 2);
  }
  const big = Math.max(...ticks.map(Math.abs), 0) >= 10_000;
  const write = (digits?: number) => (v: number) => {
    if (big && digits !== undefined) return v === 0 ? '0' : formatShort(v, env.locale, digits, field.format);
    return env.valueText({ ...field, format: { ...(field.format ?? { kind: 'auto' }), ...(big ? { compact: true } : {}), ...(digits === undefined ? {} : { decimals: digits }) } }, v);
  };
  // Desimalnya cukup untuk membedakan setiap garis: "Rp 1,1 jt" dua kali berturut-turut tidak memberi tahu apa-apa.
  return [undefined, 1, 2, 3].map(write).find((w) => new Set(ticks.map(w)).size === ticks.length) ?? write();
}

export const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
