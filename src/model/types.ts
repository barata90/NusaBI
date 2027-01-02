import type { Governance } from '../govern/types';
import type { TransformStep } from '../engine/transform/types';

/** Tipe logis kolom yang dipakai UI dan kompilator; `sqlType` menyimpan tipe asli DuckDB. */
export type DataType = 'integer' | 'decimal' | 'text' | 'boolean' | 'date' | 'datetime' | 'time' | 'other';

export type DatePart = 'year' | 'quarter' | 'month' | 'day';

export type FormatKind = 'auto' | 'number' | 'currency' | 'percent' | 'text' | 'date';

export interface FormatSpec {
  kind: FormatKind;
  /** Jumlah desimal; undefined = otomatis. */
  decimals?: number;
  /** Kode mata uang ISO 4217 untuk `currency` (default IDR). */
  currency?: string;
  /** Ringkas (rb, jt, M, T) untuk angka besar. */
  compact?: boolean;
  /** Tulisan bila angkanya tidak ada, mis. "tidak diumumkan". Kosong = "(Kosong)". */
  blank?: string;
}

export interface ColumnMeta {
  name: string;
  sqlType: string;
  dataType: DataType;
  hidden?: boolean;
}

export type SourceFormat = 'csv' | 'excel' | 'parquet' | 'json';

export interface CsvOptions {
  delimiter?: string; // undefined = deteksi otomatis
  header?: boolean;
  decimalSeparator?: '.' | ',';
  dateFormat?: string; // format strptime DuckDB, mis. %d/%m/%Y
  /** `windows-1252` didekode di JavaScript (DuckDB hanya mengenal UTF-8, UTF-16, dan Latin-1). */
  encoding?: 'utf-8' | 'utf-16' | 'latin-1' | 'windows-1252';
  /** Jumlah baris sebelum baris header (judul laporan, baris kosong); header di baris `skipRows + 1`. */
  skipRows?: number;
  /** Lewati baris total terakhir bila angkanya sama dengan jumlah kolom di atasnya (format laporan 8). */
  skipTotalRow?: boolean;
}

/** Aturan impor untuk impor baru (lihat `DataSource.importRules`). */
export const IMPORT_RULES = 2;

export interface ExcelOptions {
  sheet?: string;
  header?: boolean;
  /** Nomor baris header (mulai 1); baris di atasnya dilewati (format laporan 8). */
  headerRow?: number;
  /** Lewati baris total terakhir bila angkanya sama dengan jumlah kolom di atasnya (format laporan 8). */
  skipTotalRow?: boolean;
}

/** Tabel tanggal yang dibangkitkan dari rentang kolom tanggal tabel lain. */
export interface CalendarSpec {
  tableId: string;
  column: string;
  /** Perluas rentang ke 1 Januari tahun awal s.d. 31 Desember tahun akhir. */
  fullYears: boolean;
  /** Bahasa nama kolom, bulan, dan hari saat tabel dibuat. */
  locale: 'id' | 'en';
}

/** Yang dibaca dari sebuah database lewat server NusaBI: satu tabel, atau hasil satu SELECT. */
export interface DatabaseSource {
  /** Nama sambungan di pengaturan server. Alamat dan kata sandinya hanya ada di server. */
  connection: string;
  table?: { schema: string | null; name: string };
  sql?: string;
  /** Di penyunting hanya sekian baris pertama yang dipakai; pembaruan di server selalu membaca semuanya. */
  limit?: number;
  /** Tabel yang sangat besar: pembaruan hanya membaca baris sekian hari terakhir menurut kolom ini, dan semuanya seminggu sekali. */
  recent?: { column: string; days: number };
}

export interface DataSource {
  /**
   * `derived` = tabel turunan yang dimulai dari hasil akhir tabel lain (`baseTableId`);
   * `calendar` = tabel tanggal yang dibangkitkan (`calendar`); `database` = dibaca lewat server NusaBI (`database`).
   */
  format: SourceFormat | 'derived' | 'calendar' | 'database';
  fileName: string;
  baseTableId?: string;
  calendar?: CalendarSpec;
  database?: DatabaseSource;
  fileSize?: number;
  csv?: CsvOptions;
  excel?: ExcelOptions;
  /**
   * Versi aturan impor (format laporan 8). Tanpa nilai ini (laporan lama) berkas dibaca dengan aturan
   * versi 1 agar angka tidak berubah saat laporan dibuka ulang. Versi 2 (Sub-fase 2E): bilangan bulat di
   * luar rentang BIGINT di CSV/JSON menjadi teks (T05), dan waktu Excel dibulatkan ke milidetik (T10).
   */
  importRules?: number;
  /** @deprecated Format v1; dimigrasikan menjadi langkah `changeType` (lihat report/migrate.ts). */
  typeOverrides?: Record<string, DataType>;
  /** @deprecated Format v1, lihat `typeOverrides`. */
  typeOverrideFormats?: Record<string, string>;
}

/** Masalah langkah transformasi terakhir yang diterapkan (diisi ulang setiap materialisasi). */
export interface StepIssue {
  stepId: string;
  code: string;
  params: Record<string, string | number>;
}

export interface TableMeta {
  id: string;
  /** Nama tampilan, unik, dipakai di ekspresi: 'Penjualan'[Nilai]. */
  name: string;
  /** Nama tabel fisik di DuckDB. */
  sqlName: string;
  columns: ColumnMeta[];
  rowCount: number;
  source: DataSource;
  /** Langkah transformasi ala Power Query, diterapkan berurutan atas data mentah. */
  steps?: TransformStep[];
  /**
   * Tabel fisik data mentah. Tanpa langkah, data mentah dan hasil akhir adalah tabel yang sama
   * (`sqlName`); begitu ada langkah, data mentah disimpan terpisah di tabel ini.
   */
  rawSqlName?: string;
  /** Skema data mentah (dipakai saat data belum dimuat dan untuk validasi). */
  rawColumns?: ColumnMeta[];
  stepIssues?: StepIssue[];
  /**
   * Penanda tabel tanggal (seperti "Mark as date table" di Power BI): kolom tanggal yang unik,
   * tanpa BLANK, dan kontinu. Filter pada kolom ini menghapus filter lain pada tabel tanggal.
   */
  dateTable?: { column: string };
  /** Disembunyikan dari panel field laporan (tetap dapat dipakai di model dan measure). */
  hidden?: boolean;
  /** Nama kolom yang disembunyikan dari panel field laporan. */
  hiddenColumns?: string[];
  /**
   * Urutan kolom berdasarkan kolom lain (*sort by column*): nama kolom → nama kolom pengurut,
   * mis. `{ nama_bulan: 'bulan' }`. Dicocokkan dengan nama (lihat src/model/sortBy.ts).
   */
  sortBy?: Record<string, string>;
  /** Nama kolom di grafik, tabel, dan tombol saringan ("Claim status" untuk `claim_status`). Rumus tetap memakai nama aslinya. */
  labels?: Record<string, string>;
}

/**
 * Relasi one-to-many. `from*` adalah sisi many (tabel fakta), `to*` adalah sisi one
 * (tabel dimensi, kolom kunci harus unik). Filter mengalir dari sisi one ke sisi many.
 */
export interface Relationship {
  id: string;
  fromTableId: string;
  fromColumn: string;
  toTableId: string;
  toColumn: string;
  active: boolean;
}

export interface Measure {
  id: string;
  name: string;
  /** Tabel "rumah" untuk pengelompokan di daftar field (tidak memengaruhi semantik). */
  tableId: string;
  expression: string;
  format: FormatSpec;
  description?: string;
  /** Disembunyikan dari panel field laporan (tetap dapat dirujuk measure lain). */
  hidden?: boolean;
  /** Aturan kelompok kecil: hasil dikosongkan bila measure `of` (jumlah orang) lebih kecil dari `min`. */
  smallest?: { of: string; min: number };
  /** Penggeser skenario (Sub-fase 4A): `expression` berisi satu angka yang dapat digeser pembaca di antara `min` dan `max`. */
  parameter?: { min: number; max: number; step: number };
}

export interface ModelSnapshot {
  tables: TableMeta[];
  relationships: Relationship[];
  measures: Measure[];
  /** Aturan kualitas, kamus, dan peran (Sub-fase 4B). */
  govern?: Governance;
}

/** Tabel yang datanya dibangun dari tabel lain (tanpa data mentah sendiri). */
export function isGeneratedTable(t: Pick<TableMeta, 'source'>): boolean {
  return t.source.format === 'derived' || t.source.format === 'calendar';
}

export function isNumericType(t: DataType): boolean {
  return t === 'integer' || t === 'decimal';
}

export function isTemporalType(t: DataType): boolean {
  return t === 'date' || t === 'datetime';
}

/** Memetakan tipe SQL DuckDB ke tipe logis. */
export function dataTypeFromSql(sqlType: string): DataType {
  const t = sqlType.toUpperCase();
  if (/^(TINYINT|SMALLINT|INTEGER|INT|BIGINT|HUGEINT|UTINYINT|USMALLINT|UINTEGER|UBIGINT|UHUGEINT|INT\d+)$/.test(t)) {
    return 'integer';
  }
  if (/^(FLOAT|REAL|DOUBLE|FLOAT\d|DECIMAL|NUMERIC)/.test(t)) return 'decimal';
  if (/^(VARCHAR|TEXT|STRING|CHAR|BPCHAR|UUID|ENUM)/.test(t)) return 'text';
  if (t === 'BOOLEAN' || t === 'BOOL') return 'boolean';
  if (t === 'DATE') return 'date';
  if (t.startsWith('TIMESTAMP') || t === 'DATETIME') return 'datetime';
  if (t.startsWith('TIME')) return 'time';
  return 'other';
}

/** Tipe SQL kanonis untuk tiap tipe logis (dipakai saat mengganti tipe kolom). */
export function sqlTypeForDataType(t: DataType): string {
  switch (t) {
    case 'integer':
      return 'BIGINT';
    case 'decimal':
      return 'DOUBLE';
    case 'text':
      return 'VARCHAR';
    case 'boolean':
      return 'BOOLEAN';
    case 'date':
      return 'DATE';
    case 'datetime':
      return 'TIMESTAMP';
    case 'time':
      return 'TIME';
    default:
      return 'VARCHAR';
  }
}
