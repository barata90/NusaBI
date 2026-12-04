import type { NumberParse } from '../engine/import/numbers';
import type { FormatSpec } from '../model/types';
import type { ConditionalFormat, FilterCard, GridLayout, VisualOptions, VisualType, WellId } from '../report/types';

/**
 * Template laporan (Sub-fase 3B). Template adalah model bintang (tabel fakta, tabel dimensi, tabel tanggal)
 * beserta measure dan halaman yang ditulis dengan id internal, bukan nama. Saat diterapkan, kolom data
 * pengguna dipetakan ke kolom template; nama tabel, kolom, measure, dan halaman mengikuti bahasa yang dipilih.
 *
 * Rujukan di dalam ekspresi measure memakai penanda yang diganti saat penerapan:
 * - `{t:tabel}` nama tabel (dikutip bila perlu), mis. `COUNTROWS({t:sales})`;
 * - `{c:tabel.kolom}` kolom, mis. `SUM({c:sales.amount})`; tabel tanggal memakai `{c:calendar.date}`,
 *   `{c:calendar.year}`, `{c:calendar.month}`, `{c:calendar.monthName}`, `{c:calendar.yearMonth}`;
 * - `{m:measure}` measure lain, mis. `DIVIDE({m:revenue}, {m:orders})`;
 * - `{s:kategori}` teks kategori pemetaan nilai dalam bahasa template, mis. `{s:revenue}` → "Pendapatan".
 */

/** Teks dua bahasa (bahasa antarmuka saat template diterapkan menentukan yang dipakai). */
export interface Text2 {
  id: string;
  en: string;
}

export type TemplateLocale = keyof Text2;

/** Tipe kolom template. `number` menerima bilangan bulat maupun desimal. */
export type TemplateColumnType = 'date' | 'number' | 'text';

/** Kolom yang dibentuk dari kolom template lain bila kolom ini tidak dipetakan (langkah "Tambah kolom"). */
export interface DeriveRule {
  /** Kolom template (tabel yang sama) yang harus tersedia. */
  needs: string[];
  /** Ekspresi baris dengan penanda `{kolom}` untuk kolom template, mis. `{qty} * {price}`. */
  expression: string;
  /** Keterangan untuk dialog dan langkah transformasi. */
  label: Text2;
}

/** Kategori pemetaan nilai (mis. jenis akun Pendapatan/Beban) beserta kata kunci nilai pengguna. */
export interface ValueCategory {
  id: string;
  label: Text2;
  /** Kata kunci (dinormalisasi) nilai pengguna yang otomatis dipetakan ke kategori ini. */
  synonyms: string[];
}

export interface TemplateColumn {
  id: string;
  name: Text2;
  type: TemplateColumnType;
  required?: boolean;
  description: Text2;
  /** Kata kunci nama kolom pengguna yang cocok (dinormalisasi: huruf kecil, tanpa spasi/tanda baca). */
  synonyms: string[];
  /** Alternatif bila kolom tidak dipetakan; aturan pertama yang kebutuhannya terpenuhi dipakai. */
  derive?: DeriveRule[];
  /** Kolom kategori: nilai pengguna dipetakan ke kategori ini (kolom baru, kolom asal dipertahankan). */
  categories?: ValueCategory[];
  /** Disembunyikan dari panel field laporan (kolom kunci). */
  hidden?: boolean;
}

/**
 * - `fact`: tabel transaksi; harus berupa tabel pengguna.
 * - `dimension`: tabel atribut dengan kolom kunci unik; dapat berupa tabel pengguna atau dibentuk dari tabel
 *   fakta (`fromFact`: nilai unik kunci beserta atributnya, lewat tabel turunan *group by*).
 */
export interface TemplateTable {
  id: string;
  name: Text2;
  role: 'fact' | 'dimension';
  required?: boolean;
  description: Text2;
  columns: TemplateColumn[];
  /** Dimensi: kolom kunci (unik). */
  key?: string;
  /** Dimensi: dapat dibentuk dari tabel fakta ini (kolom kunci fakta = `factKey`). */
  fromFact?: { table: string; factKey: string };
  /** Kata kunci nama tabel/berkas pengguna untuk saran sumber tabel. */
  synonyms: string[];
}

/** Relasi template: sisi many (fakta) → sisi one (dimensi). */
export interface TemplateRelationship {
  from: { table: string; column: string };
  to: { table: string; column: string };
}

export interface MeasureVariant {
  expression: string;
}

export interface TemplateMeasure {
  id: string;
  name: Text2;
  /** Tabel rumah (id template). */
  table: string;
  /** Alternatif ekspresi; yang pertama dengan semua rujukan tersedia dipakai. */
  variants: MeasureVariant[];
  format: FormatSpec;
  description?: Text2;
  hidden?: boolean;
}

/** Rujukan field visual template. */
export type TemplateFieldRef =
  | { kind: 'column'; table: string; column: string; datePart?: 'year' | 'quarter' | 'month' | 'day' }
  | { kind: 'measure'; measure: string };

export interface TemplateVisual {
  id: string;
  type: VisualType;
  layout: GridLayout;
  title?: Text2;
  fields: Partial<Record<WellId, TemplateFieldRef[]>>;
  options?: VisualOptions;
  /** Format kondisional dengan target/dasar measure template (diubah saat penerapan). */
  conditionalFormats?: Array<Omit<ConditionalFormat, 'target' | 'basis'> & { target: TemplateFieldRef; basis?: TemplateFieldRef }>;
  filters?: Array<Omit<FilterCard, 'field'> & { field: { table: string; column: string } }>;
}

export interface TemplatePage {
  id: string;
  name: Text2;
  /** Tabel template yang harus tersedia; bila salah satunya tidak dipakai, halaman tidak dibuat. */
  requires?: string[];
  visuals: TemplateVisual[];
}

export interface TemplateDef {
  id: string;
  name: Text2;
  description: Text2;
  /** Ikon galeri (nama ikon `Icon`). */
  icon: string;
  tables: TemplateTable[];
  relationships: TemplateRelationship[];
  /** Tabel tanggal yang dibuat dari kolom tanggal ini; setiap kolom di `dateColumns` direlasikan ke tabel itu. */
  calendar: { table: string; column: string; dateColumns: Array<{ table: string; column: string }> };
  measures: TemplateMeasure[];
  pages: TemplatePage[];
  /** Kode mata uang bawaan measure berformat mata uang (dapat diganti di dialog). */
  currency: string;
  /** Dataset demo yang dipakai tombol "Coba dengan data contoh" (berkas CSV di `datasets/`). */
  demo?: { label: Text2; files: string[]; currency?: string };
}

// -----------------------------------------------------------------------------
// Pilihan pengguna di dialog pencocokan

export type TableSource = { kind: 'none' } | { kind: 'table'; userTableId: string } | { kind: 'fromFact' };

export interface ColumnChoice {
  /** Kolom pengguna (pada tabel sumber; untuk dimensi `fromFact`, kolom tabel fakta). */
  userColumn: string | null;
  /** Format tanggal teks (hasil validasi otomatis atau pilihan pengguna). */
  dateFormat?: string;
  /** Tafsir angka teks. */
  number?: NumberParse;
  /** Pemetaan nilai pengguna → id kategori (null = tidak dipakai). */
  values?: Record<string, string | null>;
}

export interface TemplateMapping {
  templateId: string;
  locale: TemplateLocale;
  currency: string;
  tables: Record<string, { source: TableSource; columns: Record<string, ColumnChoice> }>;
}
