import type { Scalar } from '../model/filters';

/**
 * Tata kelola (Sub-fase 4B): aturan kualitas data, kamus (pemilik, status, kerahasiaan, arti), dan peran akses.
 * Disimpan di berkas laporan bersama modelnya, sehingga ikut ke mana pun laporan dibawa.
 */
export type RuleKind = 'notEmpty' | 'unique' | 'oneOf' | 'range' | 'pattern' | 'inTable' | 'rows' | 'fresh' | 'notFuture' | 'measure';
export type RuleLevel = 'note' | 'stop';

export interface QualityRule {
  id: string;
  tableId: string;
  /** Kosong untuk aturan seluruh tabel (`rows`) dan aturan measure. */
  column?: string;
  /** `measure`: angka jadi yang harus tetap di antara `min` dan `max` (peringatan). */
  measureId?: string;
  kind: RuleKind;
  /** `oneOf`: nilai yang boleh muncul. */
  values?: Scalar[];
  /** `range`: batas angka; `rows`: banyaknya baris paling sedikit. */
  min?: number;
  max?: number;
  /** `pattern`: pola teks (ekspresi reguler DuckDB). */
  pattern?: string;
  /** `inTable`: setiap nilai harus ada di kolom ini. */
  other?: { tableId: string; column: string };
  /** `fresh`: umur data terbaru paling lama sekian hari. */
  days?: number;
  /** Bagian baris yang boleh melanggar (0 sampai 1). */
  allow?: number;
  /** `note`: perlu dicatat; `stop`: angka tidak boleh dipakai. */
  level: RuleLevel;
}

export type EntryStatus = 'certified' | 'checked' | 'draft';
export type Sensitivity = 'public' | 'internal' | 'personal';

/** Keterangan sebuah tabel, kolom, atau measure. Kunci: `table:<id>`, `column:<idTabel>:<kolom>`, `measure:<id>`. */
export interface CatalogEntry {
  description?: string;
  owner?: string;
  status?: EntryStatus;
  sensitivity?: Sensitivity;
}

/** Peran: baris yang boleh dilihat. Beberapa aturan digabung dengan "dan". */
export interface AccessRole {
  id: string;
  name: string;
  rules: Array<{ tableId: string; column: string; values: Scalar[] }>;
}

export interface Governance {
  rules: QualityRule[];
  entries: Record<string, CatalogEntry>;
  roles: AccessRole[];
}

export const EMPTY_GOVERNANCE: Governance = { rules: [], entries: {}, roles: [] };
export const isEmptyGovernance = (g: Governance | undefined) => !g || (g.rules.length === 0 && g.roles.length === 0 && Object.keys(g.entries).length === 0);

export const tableKey = (id: string) => `table:${id}`;
export const columnKey = (tableId: string, column: string) => `column:${tableId}:${column}`;
export const measureKey = (id: string) => `measure:${id}`;
