import type { NumberParse } from '../import/numbers';
import type { Scalar } from '../../model/filters';
import type { DataType } from '../../model/types';

/**
 * Langkah transformasi ala Power Query ("applied steps"). Setiap langkah dikompilasi menjadi
 * satu CTE SQL DuckDB di atas langkah sebelumnya; parameter merujuk kolom berdasarkan nama.
 */

/** Satu penggantian tipe pada langkah "Ubah tipe". */
export interface TypeChange {
  column: string;
  to: DataType;
  /** Format tanggal teks (strptime DuckDB). */
  dateFormat?: string;
  /**
   * Tafsir angka teks (format laporan 8). Tanpa nilai ini dipakai CAST DuckDB seperti versi
   * sebelumnya, sehingga langkah dari laporan lama memberi angka yang sama.
   */
  number?: NumberParse;
}

export type FilterOp =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'in'
  | 'notIn'
  | 'isNull'
  | 'isNotNull'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isTrue'
  | 'isFalse';

export interface FilterCondition {
  column: string;
  op: FilterOp;
  value?: Scalar;
  /** Batas atas untuk `between`. */
  value2?: Scalar;
  /** Daftar nilai untuk `in`/`notIn`. */
  values?: Scalar[];
  /** Perbandingan teks tanpa membedakan huruf besar/kecil. */
  ignoreCase?: boolean;
}

export type GroupAgg = 'sum' | 'avg' | 'median' | 'min' | 'max' | 'count' | 'countRows' | 'countDistinct';
export type PivotAgg = 'sum' | 'avg' | 'min' | 'max' | 'count';
export type JoinKind = 'inner' | 'left' | 'right' | 'full' | 'leftAnti' | 'rightAnti';

export type StepParams =
  | { kind: 'selectColumns'; columns: string[] }
  | { kind: 'removeColumns'; columns: string[] }
  | { kind: 'renameColumns'; renames: Array<{ from: string; to: string }> }
  | { kind: 'changeType'; changes: TypeChange[] }
  | { kind: 'filterRows'; combine: 'and' | 'or'; conditions: FilterCondition[] }
  | { kind: 'sortRows'; keys: Array<{ column: string; dir: 'asc' | 'desc' }> }
  /** Kolom kosong = semua kolom. Baris pertama dipertahankan. */
  | { kind: 'removeDuplicates'; columns: string[] }
  | {
      kind: 'removeRows';
      mode: 'blank' | 'blankInColumns' | 'values' | 'top' | 'bottom' | 'keepTop';
      columns?: string[];
      column?: string;
      values?: Scalar[];
      count?: number;
    }
  | { kind: 'replaceValues'; columns: string[]; find: Scalar; replace: Scalar; matchWhole: boolean; ignoreCase?: boolean }
  | { kind: 'fill'; columns: string[]; direction: 'down' | 'up' }
  | {
      kind: 'splitColumn';
      column: string;
      mode: 'delimiter' | 'positions';
      delimiter?: string;
      /** each = di setiap kemunculan; first/last = hanya di kemunculan pertama/terakhir. */
      at?: 'each' | 'first' | 'last';
      /** Posisi awal tiap bagian (0-based), mis. [0, 3, 7]. */
      positions?: number[];
    }
  | { kind: 'mergeColumns'; columns: string[]; separator: string; newName: string }
  | { kind: 'formatText'; columns: string[]; op: 'trim' | 'upper' | 'lower' }
  | { kind: 'addColumn'; name: string; expression: string }
  | { kind: 'groupBy'; keys: string[]; aggregations: Array<{ name: string; op: GroupAgg; column?: string }> }
  | {
      kind: 'merge';
      tableId: string;
      joinKind: JoinKind;
      leftKeys: string[];
      rightKeys: string[];
      /** Kolom tabel kanan yang diekspansi (kosong/undefined = semua). */
      columns?: string[];
      /** Awalan nama kolom kanan; default "<NamaTabel>." seperti Power Query. */
      prefix?: string;
    }
  | { kind: 'append'; tableIds: string[] }
  | { kind: 'pivot'; column: string; valueColumn: string; agg: PivotAgg }
  | {
      kind: 'unpivot';
      mode: 'selected' | 'others';
      columns: string[];
      attributeName: string;
      valueName: string;
      includeNulls: boolean;
    }
  | { kind: 'transpose' }
  /**
   * "Gunakan baris pertama sebagai header": nilai baris pertama menjadi nama kolom, baris itu
   * dibuang. Dengan `detectTypes`, kolom teks dikonversi ke angka/tanggal/boolean bila semua
   * nilainya cocok (seperti langkah "Changed Type" otomatis di Power Query).
   */
  | { kind: 'promoteHeaders'; detectTypes?: boolean };

export type StepKind = StepParams['kind'];

export type TransformStep = StepParams & {
  id: string;
  enabled: boolean;
  /** Nama tampilan opsional yang diberikan pengguna. */
  label?: string;
};

export const STEP_KINDS: StepKind[] = [
  'selectColumns',
  'removeColumns',
  'renameColumns',
  'changeType',
  'filterRows',
  'sortRows',
  'removeDuplicates',
  'removeRows',
  'replaceValues',
  'fill',
  'splitColumn',
  'mergeColumns',
  'formatText',
  'addColumn',
  'groupBy',
  'merge',
  'append',
  'pivot',
  'unpivot',
  'transpose',
  'promoteHeaders',
];

/** Langkah yang merujuk tabel lain (menimbulkan ketergantungan antartabel). */
export function referencedTables(step: TransformStep): string[] {
  if (step.kind === 'merge') return [step.tableId];
  if (step.kind === 'append') return step.tableIds;
  return [];
}
