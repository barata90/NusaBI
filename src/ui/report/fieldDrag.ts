import type { ColumnMeta, Measure, TableMeta } from '../../model/types';
import { isNumericType, isTemporalType } from '../../model/types';
import type { FieldRef, ImplicitAgg } from '../../report/types';
import type { WellDef } from '../../visuals/registry';

/** Field yang diseret dari panel Data. */
export type DragField =
  | { kind: 'column'; table: TableMeta; column: ColumnMeta }
  | { kind: 'measure'; measure: Measure };

export function dragFieldLabel(f: DragField): string {
  return f.kind === 'measure' ? f.measure.name : `${f.table.name}[${f.column.name}]`;
}

export function defaultAgg(column: ColumnMeta): ImplicitAgg {
  return isNumericType(column.dataType) ? 'sum' : 'count';
}

/**
 * Mengubah field yang diseret menjadi referensi sumur. Kolom numerik di sumur nilai menjadi
 * measure implisit (SUM); kolom tanggal di sumur hierarki menjadi hierarki Tahun → Kuartal → Bulan.
 * Mengembalikan null bila sumur tidak menerima field tersebut.
 */
export function refsForWell(field: DragField, well: WellDef, visualType: string): FieldRef[] | null {
  if (well.accepts === 'measure') {
    if (field.kind === 'measure') return [{ kind: 'measure', measureId: field.measure.id }];
    return [{ kind: 'aggregate', tableId: field.table.id, column: field.column.name, agg: defaultAgg(field.column) }];
  }
  if (field.kind === 'measure') return null;
  const base = { kind: 'column' as const, tableId: field.table.id, column: field.column.name };
  if (well.hierarchy && isTemporalType(field.column.dataType) && visualType !== 'slicer') {
    return (['year', 'quarter', 'month'] as const).map((datePart) => ({ ...base, datePart }));
  }
  return [base];
}
