import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { CfIcon, VisualConfig } from '../report/types';
import { basisLookup, CfGroups, prepareCf, type CfRuntime } from './cfData';
import { firstMatchingRule, gradientColor, inScope, type CfBinding, type CfMark, type Mode } from './conditionalFormat';
import type { ResolvedField, VisualQueries } from './query';
import { CF_COLORS } from './theme';

/**
 * Format kondisional pada grafik (batang/kolom, garis/area, sebar): warna isi batang atau titik
 * dari aturan atau gradasi atas nilai measure itu sendiri atau measure lain (query `cf:main`).
 * Aturan selalu membawa penanda bentuk (pola pada batang, simbol pada titik) agar makna tidak hanya
 * lewat warna. Rentang otomatis dihitung dari semua titik hasil query utama.
 */

export interface ChartPointStyle {
  /** Warna isi (hex, mengikuti tema). */
  color: string;
  /** Aturan yang cocok (null untuk gradasi). */
  mark: CfMark | null;
  /** Nilai dasar bila dasar format adalah measure lain (ditampilkan di tooltip). */
  basis: { field: ResolvedField; value: Scalar } | null;
}

export interface ChartCf {
  runtime: CfRuntime;
  /** Gaya titik/batang untuk satu baris hasil query utama dan indeks measure (dalam `mainMeasures`). */
  style(row: Scalar[], measureIndex: number): ChartPointStyle | null;
  /** Format aktif pada measure ke-i (untuk keterangan di bawah grafik). */
  formats(measureIndex: number): CfBinding[];
  /** Rentang nilai dasar sebuah format (untuk keterangan gradasi). */
  domain(binding: CfBinding): { min: number; max: number } | null;
}

/** Jenis grafik yang mendukung format kondisional. */
export const CHART_CF_TYPES = ['bar', 'column', 'line', 'area', 'scatter'] as const;

export function isChartCf(type: string): boolean {
  return (CHART_CF_TYPES as readonly string[]).includes(type);
}

/**
 * Simbol ECharts setiap penanda aturan. Penanda bawaan aturan (lingkaran, belah ketupat, persegi,
 * segitiga, bintang, bendera) dipetakan ke simbol yang berbeda-beda.
 */
export const CF_SYMBOL: Record<CfIcon, string> = {
  circle: 'circle',
  diamond: 'diamond',
  square: 'rect',
  triangle: 'triangle',
  star: 'pin',
  flag: 'arrow',
  up: 'arrow',
  down: 'path://M8 14.5 2 8h3.5V1.5h5V8H14z',
  right: 'path://M14.5 8 8 2v3.5H1.5v5H8V14z',
  check: 'roundRect',
  warning: 'path://M6.6 1h2.8l-.5 9.2H7.1zM8 11.6a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4z',
  cross: 'path://M3 1.5 8 6.5 13 1.5 14.5 3 9.5 8l5 5-1.5 1.5L8 9.5l-5 5L1.5 13l5-5-5-5z',
};

function padRow(row: Scalar[], length: number): Scalar[] {
  return row.length >= length ? row.slice(0, length) : [...row, ...new Array<Scalar>(length - row.length).fill(null)];
}

export function chartCf(visual: VisualConfig, queries: VisualQueries, results: Record<string, QueryResult>, mode: Mode): ChartCf | null {
  if (!isChartCf(visual.type)) return null;
  const keys = queries.mainKeys;
  const measures = queries.mainMeasures;
  const runtime = prepareCf(visual, { keys, measures, basis: queries.cfBasis });
  if (!runtime || !runtime.bindings.length) return null;
  const nk = keys.length;
  const nm = measures.length;
  const nb = queries.cfBasis.length;
  const look = basisLookup(results, 'main', nk, nb);
  const vec = (row: Scalar[]) => [...padRow(row, nk + nm), ...look(row.slice(0, nk))];
  const groups = new CfGroups(runtime.bindings);
  for (const row of results.main?.rows ?? []) groups.add('v', vec(row));
  const fields = runtime.fields;
  return {
    runtime,
    formats: (m) => runtime.byTarget.get(nk + m) ?? [],
    domain: (b) => groups.domain('v', b),
    style(row, m) {
      const bindings = runtime.byTarget.get(nk + m);
      if (!bindings) return null;
      const v = vec(row);
      let out: ChartPointStyle | null = null;
      // Format berikutnya menimpa warna format sebelumnya (sama dengan tabel).
      for (const b of bindings) {
        const f = b.format;
        if (!inScope(f, 'value')) continue;
        const value = v[b.basis] ?? null;
        const domain = groups.domain('v', b);
        const basis = f.basis ? { field: fields[b.basis]!, value } : null;
        if (f.kind === 'rules' && f.rules) {
          const i = firstMatchingRule(f.rules, value, f.thresholds, domain);
          if (i < 0) continue;
          const rule = f.rules[i]!;
          const shade = CF_COLORS[mode][rule.color];
          out = { color: shade.scale, mark: { formatId: f.id, kind: 'rules', icon: rule.icon, color: shade.ink, rule, thresholds: f.thresholds }, basis };
        } else if (f.kind === 'gradient' && f.gradient) {
          const color = gradientColor(f.gradient, value, domain, mode, 'background');
          if (color) out = { color, mark: null, basis };
        }
      }
      return out;
    },
  };
}
