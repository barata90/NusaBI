import type { VisualDerived } from './forecastData';
import type { QueryResult } from '../engine/result';
import type { FieldTarget, Scalar } from '../model/filters';
import type { VisualConfig } from '../report/types';
import type { ChartEnv } from './chartEnv';
import type { ResolvedField, VisualQueries } from './query';

export interface PointKey {
  field: ResolvedField;
  value: Scalar;
}

export interface VisualBodyProps {
  visual: VisualConfig;
  queries: VisualQueries;
  results: Record<string, QueryResult>;
  env: ChartEnv;
  /** Kunci (JSON array nilai) yang sedang dipilih sebagai cross-filter oleh visual ini. */
  selectedKeys: Set<string> | null;
  /** Kolom yang dipakai pilihan itu (visual yang memuat beberapa kolom, mis. Faktor yang membedakan). */
  selectedTargets?: FieldTarget[] | null;
  onPoint(keys: PointKey[], multi: boolean): void;
  /** Memilih banyak nilai satu kolom sekaligus (mis. semua anggota sebuah kelompok). */
  onSet?(field: ResolvedField, values: Scalar[]): void;
  /** Hasil turunan sesudah query (peramalan, Sub-fase 3D). */
  derived?: VisualDerived;
  /** Laporan sedang dibaca, bukan disunting: seluruh bidang gambar menerima klik. */
  reading?: boolean;
  /** Halaman ponsel: tinggi visual mengikuti isinya, bukan tata letak laporannya. */
  phone?: boolean;
}

/** Escape HTML untuk teks yang berasal dari data pengguna (dipakai di tooltip ECharts). */
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function selectionKey(values: Scalar[]): string {
  return JSON.stringify(values);
}

/** Huruf grafik mengikuti `--chart-font` bila situs yang memuat laporan menetapkannya (lihat papan baca). */
export const FONT_FAMILY =
  (typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue('--chart-font').trim()) || 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function baseTextStyle(env: ChartEnv) {
  return { fontFamily: FONT_FAMILY, fontSize: 12, color: env.tokens.textSecondary };
}

export function tooltipBase(env: ChartEnv) {
  return {
    backgroundColor: env.tokens.tooltipBg,
    borderColor: env.tokens.tooltipBorder,
    borderWidth: 1,
    padding: [8, 10],
    textStyle: { fontFamily: FONT_FAMILY, fontSize: 12, color: env.tokens.textPrimary },
    extraCssText: 'box-shadow: 0 4px 16px rgba(0,0,0,0.12); border-radius: 8px;',
    confine: true,
  };
}

export function tooltipRow(color: string | null, label: string, value: string, env: ChartEnv): string {
  const dot = color
    ? `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:6px"></span>`
    : '<span style="display:inline-block;width:14px"></span>';
  return `<div style="display:flex;justify-content:space-between;gap:16px;line-height:20px"><span style="color:${env.tokens.textSecondary}">${dot}${esc(label)}</span><span style="font-variant-numeric:tabular-nums;font-weight:600">${esc(value)}</span></div>`;
}

export function tooltipHeader(text: string): string {
  return `<div style="font-weight:600;margin-bottom:4px">${esc(text)}</div>`;
}
