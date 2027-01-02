import type { FieldTarget, FilterPredicate, Scalar } from '../model/filters';
import type { DatePart } from '../model/types';
import type { ForecastFamily, ForecastScale, IntervalLevel } from '../forecast/select';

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
  | 'map'
  | 'insight'
  | 'text'
  | 'timeline'
  | 'changes'
  | 'lines'
  | 'calendar'
  | 'dots'
  | 'process'
  | 'reading'
  | 'walk'
  | 'pyramid'
  | 'flow'
  | 'board'
  // Analisis lanjutan (Sub-fase 4A)
  | 'compare'
  | 'drivers'
  | 'breakdown'
  | 'groups'
  | 'cohort'
  | 'multiples'
  | 'parameter'
  | 'sensitivity';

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
  | 'location'
  | 'start'
  | 'end'
  | 'before'
  | 'after'
  | 'when';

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
export type SlicerMode = 'dropdown' | 'list' | 'buttons' | 'dateRange' | 'numberRange';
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
  // --- Sub-fase 2D-1 ---
  /** Slicer: nama grup sinkronisasi; slicer dengan grup dan field yang sama berbagi pilihan antar halaman. */
  syncGroup?: string;
  /** Pai/donat dan treemap: kategori kecil digabung menjadi "Lainnya" (nilainya dihitung engine). */
  others?: OthersOptions;
  // --- Sub-fase 3A ---
  /** Garis dan area: deteksi anomali pada measure pertama (pita rentang harapan dan penanda titik). */
  anomaly?: AnomalyOptions;
  /** Visual "Insight otomatis": satuan periode dan parameter statistik. */
  insight?: InsightOptions;
  // --- Sub-fase 3D ---
  /** Garis dan area: peramalan measure pertama (garis ramalan, interval prediksi, perbandingan model). */
  forecast?: ForecastOptions;
  // --- Papan baca (v12) ---
  /** Elemen "Teks": kepala dan isi (paragraf dipisah baris kosong). */
  text?: TextOptions;
  /** Kalimat pendek di bawah judul visual: cara membaca grafik. */
  subtitle?: string;
  /** Panduan halaman: kalimat penyusun laporan untuk visual ini (kosong = ditulis otomatis dari angkanya). */
  say?: string;
  /** Garis: nilai bertahan sampai perubahan berikutnya (tarif, harga, status). */
  step?: boolean;
  /** Garis: nama seri di ujung kanan garis, sehingga legenda tidak diperlukan. */
  endLabels?: boolean;
  /** Warna per seri: nomor warna palet (0–7) untuk seri pertama, kedua, dan seterusnya. Kosong = urutan palet. */
  slots?: number[];
  /** Penjelasan klik: kalimat penyusun laporan tentang langkah berikutnya, tampil di panel penjelasan. */
  next?: string;
  /** Visual dan slicer lain di halaman yang sama (id) yang pilihannya tidak mengubah visual ini. Kosong = semuanya mengubahnya. */
  ignores?: string[];
  /** Batang dan kolom satu ukuran: pilihan di grafik lain ditandai di dalam batangnya, sementara batang untuk semuanya tetap tampil. Kosong = hanya pilihannya yang tampil. */
  follow?: 'mark';
  /** Bacaan otomatis: kata untuk satu dan banyak item (mis. `state` dan `states`), dan `what` sebagai pengganti nama measure. */
  words?: { one?: string; many?: string; what?: string };
  /** Bacaan otomatis: item saling tumpang tindih, sehingga total dan bagiannya tidak disebut. */
  overlap?: boolean;
  /** Slicer satu pilihan: selalu ada satu nilai terpilih (tidak dapat dikosongkan). */
  required?: boolean;
  /** Garis: sumbu mulai di dekat nilai terendah, bukan dari nol. Dipakai bila perubahan kecil itulah yang dibaca. */
  near?: boolean;
  /** Tabel: teks panjang dibungkus ke baris berikutnya, bukan dipotong. */
  wrap?: boolean;
  /** Titik satuan: banyaknya baris yang diwakili satu titik (kosong = dipilih otomatis). */
  unit?: number;
  /** Linimasa: garis penanda "hari ini" (tanggal ISO). */
  today?: string;
  // --- Sub-fase 4A ---
  /** Uji beda: tingkat kepercayaan selang (persen). */
  level?: 90 | 95 | 99;
  /** Uji beda: nilai kelompok pembanding (kosong = kelompok pertama). */
  compareWith?: string;
  /** Kelompok yang mirip: banyaknya kelompok (kosong = dipilih dari data). */
  clusters?: number;
  /** Uraian bertahap: faktor dan nilai yang dibuka pada setiap langkah. */
  breakdown?: BreakdownStep[];
  /** Grafik kecil: setiap grafik memakai skalanya sendiri (bawaan: skala bersama). */
  ownScale?: boolean;
  /** Grafik kecil: bentuk gambar. */
  shape?: 'line' | 'column';
  /** Kepekaan: hasil yang ingin dicapai; NusaBI mencari nilai setiap penggeser yang menghasilkannya. */
  goal?: number;
  /** Batang, kolom, garis, area: garis acuan (rata-rata, median, atau angka tetap). */
  guides?: Guide[];
  /** Sebar: garis tren lurus beserta seberapa kuat hubungannya. */
  trend?: boolean;
  // --- v18: gambar yang menunjuk ke jawabannya ---
  /** Batang, kolom, garis: nama kategori atau seri yang tetap berwarna; yang lain abu-abu. */
  highlight?: Array<string | number>;
  /**
   * KPI: nilai kedua adalah sasaran (bawaan); `against` menuliskan nilai kedua itu apa adanya dengan panah; `growth` menuliskan
   * perubahannya dalam persen, atau dalam poin bila angkanya sendiri sudah persen.
   */
  compare?: 'target' | 'against' | 'growth';
  /** KPI dengan `growth`: arah yang baik, sehingga panahnya berwarna hijau atau merah. Kosong = tanpa warna. */
  good?: 'up' | 'down';
  /** KPI dengan pembanding: keterangannya, mis. "dibanding tahun lalu". */
  compareLabel?: string;
  /** Garis: dua measure di sumur Tooltip (batas bawah dan atas) digambar sebagai pita. */
  band?: boolean;
  /** Sebar: garis tempat sumbu X sama dengan sumbu Y. */
  diagonal?: boolean;
  /** Tabel: urutan awal sebelum pembaca mengeklik judul kolom. */
  tableSort?: { kind: 'key' | 'measure'; index: number; dir: 'asc' | 'desc' };
}

/** `max` dan `min`: faktor yang nilai teratas atau terbawahnya paling menonjol dipilih dari data. */
export interface BreakdownStep {
  by: number | 'max' | 'min';
  /** Nilai yang dipilih untuk dibuka pada langkah berikutnya; kosong pada langkah terakhir. */
  value?: Scalar;
}

export interface Guide {
  kind: 'average' | 'median' | 'fixed';
  /** Angka tetap untuk `fixed`. */
  value?: number;
  label?: string;
}

export interface TextOptions {
  heading?: string;
  body?: string;
}

/**
 * Peramalan (Sub-fase 3D, lihat `src/forecast/select.ts`). Nilai kosong memakai bawaan: horizon satu
 * musim (atau 5 periode tanpa musiman), musim dari langkah sumbu, model dan skala otomatis lewat
 * validasi silang, interval 95%, tanpa uji balik.
 */
export interface ForecastOptions {
  enabled: boolean;
  /** Jumlah periode sesudah titik data terakhir. */
  horizon?: number;
  /** Panjang musim; 1 = tanpa musiman. */
  season?: number;
  model?: ForecastFamily | 'auto';
  scale?: ForecastScale;
  /** Tingkat interval prediksi (persen); 0 = tanpa interval. */
  level?: IntervalLevel;
  /** Titik terakhir yang tidak dipakai melatih model (uji balik). */
  ignoreLast?: number;
}

/**
 * Parameter statistik robust (lihat `src/insights/stats.ts`): ambang |skor-z termodifikasi| dan
 * lebar jendela median bergerak. Nilai kosong memakai bawaan (3,5 dan 5 titik).
 */
export interface RobustSettings {
  threshold?: number;
  window?: number;
}

export interface AnomalyOptions extends RobustSettings {
  enabled: boolean;
  /** Sumbu harian: pola yang berulang setiap minggu diperhitungkan lebih dulu. */
  weekday?: boolean;
}

/** Satuan periode deret waktu visual Insight bila sumur Waktu berisi kolom tanggal. */
export type InsightGrain = 'day' | 'month' | 'quarter' | 'year';

export interface InsightOptions extends RobustSettings {
  /** Kosong = dari bagian tanggal terdalam di sumur Waktu, atau bulan. */
  grain?: InsightGrain;
}

/** Pengelompokan "Lainnya": `topN` = N kategori terbesar tampil; `percent` = kategori di bawah p% total digabung. */
export interface OthersOptions {
  mode: 'off' | 'topN' | 'percent';
  n?: number;
  percent?: number;
}

/** Skala berurutan satu warna (termasuk `pink`, dipakai untuk hal yang masih harus ditanyakan, dan `palette`, warna pertama palet laporan) atau divergen. */
export type ColorScaleId = CfColor | 'pink' | 'palette' | 'diverging';

export interface MapOptions {
  /** Id aset GeoJSON di `report.geo`. */
  geoId: string;
  /** Properti fitur GeoJSON yang dicocokkan; kosong = dipilih otomatis (kecocokan terbanyak). */
  property?: string;
  /** Hanya bagian peta di sekitar wilayah yang punya data; wilayah lain menjadi latar tanpa nama. */
  focus?: boolean;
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

// -----------------------------------------------------------------------------
// Panel Filter (Sub-fase 2D-1)

export type FilterLevel = 'report' | 'page' | 'visual';

export type FilterConditionOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'notContains' | 'startsWith' | 'notStartsWith' | 'blank' | 'notBlank';

export interface FilterCondition {
  op: FilterConditionOp;
  /** Angka, teks, atau tanggal ISO; tidak dipakai oleh `blank`/`notBlank`. */
  value?: string | number | null;
}

export type RelativeUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

/**
 * Jenis filter kartu. Kartu tanpa pilihan (mis. filter dasar tanpa nilai) tidak memfilter.
 * - `basic`: pilih nilai (sertakan atau kecualikan);
 * - `advanced`: kondisi digabung DAN/ATAU;
 * - `range`: rentang angka/tanggal dengan batas inklusif (bawaan) atau eksklusif;
 * - `topN`: N nilai teratas/terbawah menurut measure (hanya tingkat visual, seperti Power BI);
 * - `relativeDate`: N periode terakhir (bergulir), periode berjalan, atau N periode kalender sebelumnya.
 */
export type FilterSpec =
  | { kind: 'basic'; mode: 'include' | 'exclude'; values: Scalar[] }
  | { kind: 'advanced'; join: 'and' | 'or'; conditions: FilterCondition[] }
  | { kind: 'range'; min?: number | string | null; max?: number | string | null; minExclusive?: boolean; maxExclusive?: boolean }
  | { kind: 'topN'; direction: 'top' | 'bottom'; n: number; by: FieldRef | null }
  | {
      kind: 'relativeDate';
      period: 'last' | 'this' | 'previous';
      n: number;
      unit: RelativeUnit;
      /** `last`: rentang bergulir berakhir hari ini (bawaan) atau kemarin. */
      includeToday?: boolean;
      /** Tanggal acuan tetap (YYYY-MM-DD); kosong = hari ini menurut perangkat. */
      anchor?: string | null;
    };

export interface FilterCard {
  id: string;
  /** Kolom yang difilter (boleh bagian tanggal). */
  field: FieldTarget;
  filter: FilterSpec;
  /** Terkunci: di mode baca, pembaca tidak dapat mengubah filter. */
  locked?: boolean;
  /** Tersembunyi: di mode baca, kartu tidak ditampilkan (filter tetap berlaku). */
  hidden?: boolean;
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
  /** Filter tingkat visual (panel Filter). */
  filters?: FilterCard[];
}

export interface Page {
  id: string;
  name: string;
  visuals: VisualConfig[];
  /** Filter tingkat halaman (panel Filter). */
  filters?: FilterCard[];
}

export type PaletteId = 'standar' | 'laut' | 'senja' | 'hutan' | 'cetak' | 'jalur' | 'periksa' | 'lencana' | 'doha';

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
  /** Filter panel Filter (Sub-fase 2D-1). Tidak ada pada bookmark lama: filter tidak diubah saat diterapkan. */
  filters?: BookmarkFilters;
}

export interface BookmarkFilters {
  report: FilterCard[];
  /** Per id halaman. */
  pages: Record<string, FilterCard[]>;
  /** Per id visual. */
  visuals: Record<string, FilterCard[]>;
}
