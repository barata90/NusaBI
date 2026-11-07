import type { TransformStep } from '../../engine/transform/types';
import type { TFunction } from '../../i18n';
import type { TableMeta } from '../../model/types';

const list = (items: string[], max = 3) => (items.length > max ? `${items.slice(0, max).join(', ')}, +${items.length - max}` : items.join(', '));
const show = (v: unknown) => (v === null || v === undefined ? 'BLANK' : `"${String(v)}"`);

/** Ringkasan satu baris untuk daftar langkah (parameter utama). */
export function summarizeStep(step: TransformStep, t: TFunction, tables: TableMeta[]): string {
  const tableName = (id: string) => tables.find((x) => x.id === id)?.name ?? '?';
  switch (step.kind) {
    case 'selectColumns':
    case 'removeColumns':
    case 'removeDuplicates':
    case 'formatText':
    case 'fill':
      return step.columns.length ? list(step.columns) : step.kind === 'removeDuplicates' ? t('tf.allColumns') : '';
    case 'renameColumns':
      return list(step.renames.map((r) => `${r.from} → ${r.to}`), 2);
    case 'changeType':
      return list(step.changes.map((c) => `${c.column}: ${t(`type.${c.to}`)}`), 2);
    case 'filterRows':
      return list(
        step.conditions.map((c) => {
          const value = c.op === 'between' ? `${show(c.value)}–${show(c.value2)}` : c.op === 'in' || c.op === 'notIn' ? `{${(c.values ?? []).length}}` : ['isNull', 'isNotNull', 'isEmpty', 'isNotEmpty', 'isTrue', 'isFalse'].includes(c.op) ? '' : show(c.value);
          return `${c.column} ${t(`tf.op.${c.op}`)} ${value}`.trim();
        }),
        2,
      );
    case 'sortRows':
      return list(step.keys.map((k) => `${k.column} ${k.dir === 'desc' ? '↓' : '↑'}`));
    case 'removeRows':
      return t(`tf.mode.${step.mode}`).replace('N', String(step.count ?? 'N'));
    case 'replaceValues':
      return `${show(step.find)} → ${show(step.replace)}`;
    case 'splitColumn':
      return step.mode === 'positions' ? `${step.column} @ ${(step.positions ?? []).join(', ')}` : `${step.column} / "${step.delimiter ?? ''}"`;
    case 'mergeColumns':
      return `${list(step.columns)} → ${step.newName}`;
    case 'addColumn':
      return `${step.name} = ${step.expression}`;
    case 'groupBy':
      return step.keys.length ? list(step.keys) : t('tf.allColumns');
    case 'merge':
      return `${t(`tf.join.${step.joinKind}`).split(' (')[0]} · ${tableName(step.tableId)}`;
    case 'append':
      return list(step.tableIds.map(tableName));
    case 'pivot':
      return `${step.column} × ${step.valueColumn}`;
    case 'unpivot':
      return `${step.mode === 'others' ? '¬ ' : ''}${list(step.columns)}`;
    case 'transpose':
      return '';
    case 'promoteHeaders':
      return step.detectTypes !== false ? t('tf.detectTypes') : '';
  }
}
