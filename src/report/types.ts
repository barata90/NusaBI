import type { FilterPredicate } from '../model/filters';
import type { DatePart } from '../model/types';

export type VisualType =
  | 'card'
  | 'kpi'
  | 'bar'
  | 'column'
  | 'line'
  | 'area'
  | 'pie'
  | 'scatter'
  | 'table'
  | 'matrix'
  | 'slicer';

export type WellId =
  | 'values'
  | 'axis'
  | 'legend'
  | 'tooltips'
  | 'category'
  | 'details'
  | 'x'
  | 'y'
  | 'size'
  | 'target'
  | 'trend'
  | 'columns'
  | 'rows'
  | 'field';

export type ImplicitAgg = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'distinctcount';

/** Referensi field di sumur visual. */
export type FieldRef =
  | { kind: 'column'; tableId: string; column: string; datePart?: DatePart }
  | { kind: 'measure'; measureId: string }
  /** Measure implisit: kolom yang diagregasi langsung di visual. */
  | { kind: 'aggregate'; tableId: string; column: string; agg: ImplicitAgg };

export interface GridLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Stacking = 'clustered' | 'stacked' | 'percent';
export type SlicerMode = 'dropdown' | 'list' | 'dateRange' | 'numberRange';
export type SortMode = 'valueDesc' | 'valueAsc' | 'axisAsc' | 'axisDesc';

export interface VisualOptions {
  stacking?: Stacking;
  donut?: boolean;
  showLegend?: boolean;
  dataLabels?: boolean;
  sort?: SortMode;
  maxCategories?: number;
  smooth?: boolean;
  totals?: boolean;
  slicerMode?: SlicerMode;
  singleSelect?: boolean;
}

export interface VisualConfig {
  id: string;
  type: VisualType;
  layout: GridLayout;
  title?: string;
  fields: Partial<Record<WellId, FieldRef[]>>;
  options: VisualOptions;
  /** Pilihan slicer (ikut disimpan di laporan). */
  selection?: FilterPredicate | null;
}

export interface Page {
  id: string;
  name: string;
  visuals: VisualConfig[];
}

export type PaletteId = 'standar' | 'laut' | 'senja' | 'hutan';

export interface ThemeSettings {
  mode: 'light' | 'dark';
  paletteId: PaletteId;
}

/** Status penelusuran (drill) per visual: level aktif dan nilai induk yang dipilih. */
export interface DrillState {
  level: number;
  /** Nilai yang dipilih pada level 0..level-1 (null = tanpa filter, mis. "level berikutnya"). */
  path: Array<{ value: string | number | boolean | null } | null>;
}

export interface CrossFilter {
  sourceVisualId: string;
  /** Tuple nilai kunci yang dipilih (untuk sorotan dan toggle). */
  tuples: Array<Array<string | number | boolean | null>>;
  /** Filter per kolom kunci (nilai unik per posisi tuple). */
  filters: Array<{ target: { tableId: string; column: string; datePart?: DatePart }; values: Array<string | number | boolean | null> }>;
}
