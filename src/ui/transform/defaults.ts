import type { FilterOp, StepKind, StepParams, TransformStep } from '../../engine/transform/types';
import { newId } from '../../model/store';
import { isNumericType, isTemporalType, type ColumnMeta, type DataType, type TableMeta } from '../../model/types';

/** Operator filter yang masuk akal untuk tipe kolom. */
export function opsForType(dt: DataType): FilterOp[] {
  const nulls: FilterOp[] = ['isNull', 'isNotNull'];
  if (dt === 'text') {
    return ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'endsWith', 'in', 'notIn', 'isEmpty', 'isNotEmpty', ...nulls];
  }
  if (dt === 'boolean') return ['isTrue', 'isFalse', ...nulls];
  if (isNumericType(dt) || isTemporalType(dt)) return ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'in', 'notIn', ...nulls];
  return ['eq', 'neq', 'in', 'notIn', ...nulls];
}

export const VALUELESS_OPS: FilterOp[] = ['isNull', 'isNotNull', 'isEmpty', 'isNotEmpty', 'isTrue', 'isFalse'];

function uniqueName(base: string, columns: ColumnMeta[]): string {
  const taken = new Set(columns.map((c) => c.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/**
 * Langkah baru dengan parameter awal yang tidak mengubah data secara diam-diam
 * (mis. filter "tidak BLANK", ganti nilai BLANK → BLANK), lalu pengguna mengatur parameternya.
 */
export function defaultStep(kind: StepKind, columns: ColumnMeta[], others: TableMeta[]): TransformStep {
  const first = columns[0]?.name ?? '';
  const firstText = columns.find((c) => c.dataType === 'text')?.name ?? first;
  const firstNumber = columns.find((c) => isNumericType(c.dataType))?.name ?? first;
  let p: StepParams;
  switch (kind) {
    case 'selectColumns':
      p = { kind, columns: columns.map((c) => c.name) };
      break;
    case 'removeColumns':
      p = { kind, columns: [] };
      break;
    case 'renameColumns':
      p = { kind, renames: first ? [{ from: first, to: first }] : [] };
      break;
    case 'changeType':
      p = { kind, changes: first ? [{ column: first, to: columns[0]!.dataType === 'other' ? 'text' : columns[0]!.dataType }] : [] };
      break;
    case 'filterRows':
      p = { kind, combine: 'and', conditions: first ? [{ column: first, op: 'isNotNull' }] : [] };
      break;
    case 'sortRows':
      p = { kind, keys: first ? [{ column: first, dir: 'asc' }] : [] };
      break;
    case 'removeDuplicates':
      p = { kind, columns: [] };
      break;
    case 'removeRows':
      p = { kind, mode: 'blank' };
      break;
    case 'replaceValues':
      p = { kind, columns: firstText ? [firstText] : [], find: null, replace: null, matchWhole: true };
      break;
    case 'fill':
      p = { kind, columns: first ? [first] : [], direction: 'down' };
      break;
    case 'splitColumn':
      p = { kind, column: firstText, mode: 'delimiter', delimiter: ',', at: 'each' };
      break;
    case 'mergeColumns':
      p = { kind, columns: columns.slice(0, 2).map((c) => c.name), separator: ' ', newName: uniqueName('Gabungan', columns) };
      break;
    case 'formatText':
      p = { kind, columns: firstText ? [firstText] : [], op: 'trim' };
      break;
    case 'addColumn':
      p = { kind, name: uniqueName('Kolom Baru', columns), expression: first ? `[${first.replace(/]/g, ']]')}]` : '1' };
      break;
    case 'groupBy':
      p = { kind, keys: first ? [first] : [], aggregations: [{ name: uniqueName('Jumlah Baris', columns), op: 'countRows' }] };
      break;
    case 'merge': {
      const right = others[0];
      const shared = right ? columns.find((c) => right.columns.some((rc) => rc.name === c.name)) : undefined;
      p = {
        kind,
        tableId: right?.id ?? '',
        joinKind: 'left',
        leftKeys: [shared?.name ?? first],
        rightKeys: [shared?.name ?? right?.columns[0]?.name ?? ''],
        prefix: right ? `${right.name}.` : '',
      };
      break;
    }
    case 'append':
      p = { kind, tableIds: others[0] ? [others[0].id] : [] };
      break;
    case 'pivot':
      p = { kind, column: firstText, valueColumn: firstNumber, agg: 'sum' };
      break;
    case 'unpivot':
      p = { kind, mode: 'others', columns: first ? [first] : [], attributeName: 'Atribut', valueName: 'Nilai', includeNulls: true };
      break;
    case 'transpose':
      p = { kind };
      break;
    case 'promoteHeaders':
      p = { kind, detectTypes: true };
      break;
  }
  return { id: newId('step'), enabled: true, ...p } as TransformStep;
}

export const STEP_GROUPS: Array<{ label: 'transform.groupColumns' | 'transform.groupRows' | 'transform.groupTable'; kinds: StepKind[] }> = [
  {
    label: 'transform.groupColumns',
    kinds: ['selectColumns', 'removeColumns', 'renameColumns', 'changeType', 'splitColumn', 'mergeColumns', 'formatText', 'addColumn'],
  },
  {
    label: 'transform.groupRows',
    kinds: ['filterRows', 'sortRows', 'removeDuplicates', 'removeRows', 'replaceValues', 'fill'],
  },
  { label: 'transform.groupTable', kinds: ['promoteHeaders', 'groupBy', 'merge', 'append', 'pivot', 'unpivot', 'transpose'] },
];
