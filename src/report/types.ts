import type { FieldTarget, FilterPredicate } from '../model/filters';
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
  | 'slicer'
  | 'button'
  | 'waterfall'
  | 'funnel'
  | 'gauge'
  | 'treemap'
  | 'heatmap'
  | 'map';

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
  | 'field'
  | 'group'
  | 'min'
  | 'max'
  | 'location';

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
  /** Pengaturan elemen "Tombol" (Sub-fase 2C-1). */
  button?: ButtonOptions;
  // --- Sub-fase 2C-2 ---
  /** Waterfall: batang total di akhir (bawaan true). */
  showTotal?: boolean;
  /** Waterfall: batang subtotal setelah setiap grup (bawaan true bila sumur Grup terisi). */
  subtotals?: boolean;
  /** Funnel: persentase label relatif terhadap tahap pertama (bawaan) atau tahap sebelumnya. */
  funnelPercent?: 'first' | 'previous';
  /** Gauge: batas tetap yang dipakai bila sumur Minimum/Maksimum kosong. */
  gaugeMin?: number;
  gaugeMax?: number;
  /** Heatmap dan peta: skala warna berurutan (satu warna) atau divergen oranye–biru. */
  colorScale?: ColorScaleId;
  /** Peta choropleth: GeoJSON yang dipakai dan properti fitur yang dicocokkan dengan lokasi data. */
  map?: MapOptions;
}

export type ColorScaleId = CfColor | 'diverging';

export interface MapOptions {
  /** Id aset GeoJSON di `report.geo`. */
  geoId: string;
  /** Properti fitur GeoJSON yang dicocokkan; kosong = dipilih otomatis (kecocokan terbanyak). */
  property?: string;
}

// -----------------------------------------------------------------------------
// GeoJSON untuk peta choropleth (Sub-fase 2C-2)

export type GeoPosition = number[];
export type GeoGeometry = { type: 'Polygon'; coordinates: GeoPosition[][] } | { type: 'MultiPolygon'; coordinates: GeoPosition[][][] };
export type GeoProperty = string | number | boolean | null;

export interface GeoFeature {
  type: 'Feature';
  properties: Record<string, GeoProperty>;
  geometry: GeoGeometry;
}

export interface GeoFeatureCollection {
  type: 'FeatureCollection';
  features: GeoFeature[];
}

/**
 * Aset GeoJSON yang diimpor pengguna. Metadata selalu disimpan di laporan; isi (`data`)
 * hanya disimpan bila pengguna memilihnya dan ukurannya tidak melebihi batas simpan.
 * Tanpa `data`, peta meminta berkas yang sama diimpor ulang.
 */
export interface GeoAsset {
  id: string;
  name: string;
  fileName: string;
  /** Ukuran GeoJSON yang sudah dirapikan (byte, JSON ringkas). */
  bytes: number;
  featureCount: number;
  /** Nama properti fitur (gabungan semua fitur, urutan kemunculan). */
  properties: string[];
  data?: GeoFeatureCollection;
}

// -----------------------------------------------------------------------------
// Format kondisional (Sub-fase 2C-1)

/** Jenis format: warna berdasarkan aturan, skala gradasi, data bar, atau ikon. */
export type CfKind = 'rules' | 'gradient' | 'dataBar' | 'icons';
/** Warna aturan/gradasi diterapkan ke latar sel atau ke warna teks. */
export type CfApply = 'background' | 'font';
export type CfColor = 'blue' | 'teal' | 'green' | 'yellow' | 'orange' | 'red' | 'purple' | 'gray';
/** Titik warna skala gradasi; `neutral` = abu-abu sangat terang/gelap sesuai tema. */
export type CfScaleColor = CfColor | 'neutral';
export type CfIcon = 'up' | 'right' | 'down' | 'circle' | 'diamond' | 'square' | 'triangle' | 'check' | 'warning' | 'cross' | 'star' | 'flag';
export type CfOperator = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'between' | 'contains' | 'notContains' | 'blank' | 'notBlank';

export interface CfRule {
  op: CfOperator;
  /** Ambang (angka) atau teks pembanding. */
  value?: number | string | null;
  /** Batas atas untuk `between`. */
  value2?: number | null;
  /** `between`: batas bawah/atas termasuk (bawaan true). */
  lowerInclusive?: boolean;
  upperInclusive?: boolean;
  color: CfColor;
  /** Ikon (jenis `icons`) atau penanda bentuk yang mendampingi warna (jenis `rules`). */
  icon: CfIcon;
  /** Teks pendamping; bila kosong dibentuk otomatis dari kondisi. */
  label?: string;
}

export type CfBound = { kind: 'auto' } | { kind: 'number'; value: number };

export interface CfGradient {
  min: CfBound;
  max: CfBound;
  /** Titik tengah skala tiga warna; `auto` = (min + maks) / 2. */
  mid?: CfBound;
  /** Dua atau tiga titik warna (min, [tengah], maks). */
  colors: CfScaleColor[];
  /** BLANK tidak diformat, atau diperlakukan sebagai nol. */
  blank: 'none' | 'zero';
}

export interface CfDataBar {
  min: CfBound;
  max: CfBound;
  positive: CfColor;
  negative: CfColor;
  /** Sembunyikan angka, tampilkan batang saja. */
  barOnly?: boolean;
}

/** Bagian sel yang diformat. Tabel: nilai dan baris total; matriks: nilai, subtotal, dan total. */
export interface CfScope {
  values: boolean;
  subtotals: boolean;
  totals: boolean;
}

export interface ConditionalFormat {
  id: string;
  /** Kolom/nilai visual yang diformat. */
  target: FieldRef;
  /** Dasar nilai; kosong = nilai target itu sendiri, atau measure lain. */
  basis?: FieldRef;
  kind: CfKind;
  apply?: CfApply;
  /** Aturan (`rules`, `icons`), dievaluasi berurutan; aturan pertama yang cocok dipakai. */
  rules?: CfRule[];
  /** Ambang aturan berupa angka atau persen dari rentang min..maks. */
  thresholds?: 'number' | 'percent';
  gradient?: CfGradient;
  bar?: CfDataBar;
  scope?: CfScope;
  enabled?: boolean;
}

// -----------------------------------------------------------------------------
// Tombol navigasi (Sub-fase 2C-1)

export type ButtonAction =
  | { kind: 'none' }
  | { kind: 'page'; pageId: string }
  | { kind: 'bookmark'; bookmarkId: string }
  | { kind: 'back' }
  | { kind: 'clearFilters' };

export type ButtonStyle = 'primary' | 'secondary' | 'outline' | 'ghost';
export type ButtonIcon = 'none' | 'arrowLeft' | 'arrowRight' | 'home' | 'bookmark' | 'filterOff' | 'info';

export interface ButtonOptions {
  label: string;
  icon: ButtonIcon;
  style: ButtonStyle;
  action: ButtonAction;
  /** Tooltip; bila kosong dibentuk dari aksi. */
  tooltip?: string;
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
  /** Format kondisional (tabel, matriks, kartu, KPI). */
  conditionalFormats?: ConditionalFormat[];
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

// -----------------------------------------------------------------------------
// Bookmark (Sub-fase 2C-1)

export interface BookmarkSlicer {
  /** Field slicer saat bookmark dibuat, untuk mendeteksi slicer yang fieldnya diganti. */
  field: FieldTarget | null;
  selection: FilterPredicate | null;
  /** Nama slicer saat bookmark dibuat (untuk pesan bila slicer sudah dihapus). */
  label?: string;
}

/** Keadaan laporan yang disimpan: halaman aktif, pilihan slicer, cross-filter, dan drill. */
export interface Bookmark {
  id: string;
  name: string;
  pageId: string;
  /** Per id visual slicer, di semua halaman. */
  slicers: Record<string, BookmarkSlicer>;
  /** Per id halaman. */
  crossFilters: Record<string, CrossFilter>;
  /** Per id visual. */
  drill: Record<string, DrillState>;
}
