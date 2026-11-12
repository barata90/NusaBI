import { useId, type ReactNode } from 'react';
import { DATE_FORMATS, SPECIAL_DATE_FORMATS } from '../../engine/import/csv';
import { dateFormatLabel } from '../data/TypeChangeDialog';
import type { NumberFormat } from '../../engine/import/numbers';
import type { FilterCondition, FilterOp, GroupAgg, JoinKind, PivotAgg, StepParams, TransformStep, TypeChange } from '../../engine/transform/types';
import { useT, type MessageKey } from '../../i18n';
import type { Scalar } from '../../model/filters';
import { isNumericType, isTemporalType, type ColumnMeta, type DataType, type TableMeta } from '../../model/types';
import { Icon } from '../common/Icon';
import { opsForType, VALUELESS_OPS } from './defaults';

interface Props {
  step: TransformStep;
  /** Kolom masukan langkah ini. */
  columns: ColumnMeta[];
  /** Tabel lain yang boleh dirujuk (merge/append). */
  tables: TableMeta[];
  onChange(step: TransformStep): void;
}

const TYPES: DataType[] = ['text', 'integer', 'decimal', 'boolean', 'date', 'datetime'];
const GROUP_AGGS: GroupAgg[] = ['sum', 'avg', 'median', 'min', 'max', 'count', 'countRows', 'countDistinct'];
const PIVOT_AGGS: PivotAgg[] = ['sum', 'avg', 'min', 'max', 'count'];
const JOINS: JoinKind[] = ['left', 'inner', 'right', 'full', 'leftAnti', 'rightAnti'];

// -----------------------------------------------------------------------------
// Kontrol dasar

function Field({ label, children, id }: { label: string; children: ReactNode; id: string }) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

function TextInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange(v: string): void; placeholder?: string }) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      <input id={id} className="input h-8" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange(v: T): void }) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      <select id={id} className="input h-8" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function ColumnSelect({ label, value, columns, onChange }: { label: string; value: string; columns: ColumnMeta[]; onChange(v: string): void }) {
  const known = columns.some((c) => c.name === value);
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      options={[...(known || !value ? [] : [{ value, label: `⚠ ${value}` }]), ...columns.map((c) => ({ value: c.name, label: c.name }))]}
    />
  );
}

/** Daftar centang kolom; urutan hasil mengikuti urutan kolom tabel. */
function ColumnPicker({ label, value, columns, onChange }: { label: string; value: string[]; columns: ColumnMeta[]; onChange(v: string[]): void }) {
  const t = useT();
  const missing = value.filter((v) => !columns.some((c) => c.name === v));
  const all = columns.length > 0 && columns.every((c) => value.includes(c.name));
  return (
    <fieldset className="rounded-md border border-[var(--border)] p-2">
      <legend className="px-1 text-xs font-medium text-[var(--text-secondary)]">{label}</legend>
      <label className="mb-1 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
        <input type="checkbox" checked={all} onChange={(e) => onChange(e.target.checked ? columns.map((c) => c.name) : [])} />
        {t('tf.allColumns')}
      </label>
      <div className="max-h-44 space-y-0.5 overflow-auto">
        {missing.map((m) => (
          <label key={m} className="flex items-center gap-2 text-sm text-[var(--danger)]">
            <input type="checkbox" checked onChange={() => onChange(value.filter((v) => v !== m))} />⚠ {m}
          </label>
        ))}
        {columns.map((c) => (
          <label key={c.name} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={value.includes(c.name)}
              onChange={(e) =>
                onChange(e.target.checked ? columns.map((x) => x.name).filter((n) => n === c.name || value.includes(n)) : value.filter((v) => v !== c.name))
              }
            />
            <span className="truncate">{c.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Editor daftar baris (penggantian nama, kondisi, agregasi, kunci urut). */
function RowList<T>({ items, render, onChange, make, addLabel }: { items: T[]; render(item: T, update: (v: T) => void, index: number): ReactNode; onChange(v: T[]): void; make(): T; addLabel: string }) {
  const t = useT();
  return (
    <div className="space-y-2">
      {items.map((item, i) => (
        <div key={i} className="relative rounded-md border border-[var(--border)] p-2 pr-8">
          {render(item, (v) => onChange(items.map((x, j) => (j === i ? v : x))), i)}
          <button
            type="button"
            className="icon-btn absolute top-1 right-1"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
            aria-label={t('tf.removeItem', { n: i + 1 })}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn h-7 px-2 text-xs" onClick={() => onChange([...items, make()])}>
        <Icon name="plus" size={13} /> {addLabel}
      </button>
    </div>
  );
}

// -----------------------------------------------------------------------------
// Nilai

function parseValue(raw: string, dt: DataType | undefined): Scalar {
  if (raw === '') return null;
  if (dt && isNumericType(dt)) {
    const n = Number(raw.replace(',', '.'));
    return Number.isFinite(n) ? n : raw;
  }
  return raw;
}

function ValueInput({ label, value, dt, onChange }: { label: string; value: Scalar | undefined; dt: DataType | undefined; onChange(v: Scalar): void }) {
  const id = useId();
  const type = dt === 'date' ? 'date' : dt === 'datetime' ? 'datetime-local' : dt && isNumericType(dt) ? 'number' : 'text';
  const text = value === null || value === undefined ? '' : String(value).replace(' ', 'T').slice(0, type === 'date' ? 10 : 19);
  return (
    <Field label={label} id={id}>
      <input
        id={id}
        className="input h-8"
        type={type}
        step={type === 'number' ? 'any' : undefined}
        value={text}
        onChange={(e) => onChange(parseValue(type === 'datetime-local' ? e.target.value.replace('T', ' ') : e.target.value, dt))}
      />
    </Field>
  );
}

function ValuesArea({ label, values, dt, onChange }: { label: string; values: Scalar[]; dt: DataType | undefined; onChange(v: Scalar[]): void }) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      <textarea
        id={id}
        className="input min-h-16 py-1 text-sm"
        value={values.map((v) => (v === null ? '' : String(v))).join('\n')}
        onChange={(e) => onChange(e.target.value.split('\n').map((line) => parseValue(line, dt)))}
      />
    </Field>
  );
}

function ConditionEditor({ cond, columns, onChange }: { cond: FilterCondition; columns: ColumnMeta[]; onChange(c: FilterCondition): void }) {
  const t = useT();
  const dt = columns.find((c) => c.name === cond.column)?.dataType;
  const ops = opsForType(dt ?? 'text');
  // Satu kolom: label operator (mis. "tidak diawali dengan") terlalu panjang untuk dua kolom di panel 320 px.
  return (
    <div className="grid grid-cols-1 gap-2">
      <ColumnSelect
        label={t('tf.column')}
        value={cond.column}
        columns={columns}
        onChange={(column) => {
          const nextOps = opsForType(columns.find((c) => c.name === column)?.dataType ?? 'text');
          onChange({ column, op: nextOps.includes(cond.op) ? cond.op : 'isNotNull' });
        }}
      />
      <Select<FilterOp> label={t('tf.operator')} value={cond.op} options={ops.map((o) => ({ value: o, label: t(`tf.op.${o}`) }))} onChange={(op) => onChange({ ...cond, op })} />
      {!VALUELESS_OPS.includes(cond.op) && cond.op !== 'in' && cond.op !== 'notIn' && (
        <ValueInput label={t('tf.value')} value={cond.value} dt={dt} onChange={(value) => onChange({ ...cond, value })} />
      )}
      {cond.op === 'between' && <ValueInput label={t('tf.value2')} value={cond.value2} dt={dt} onChange={(value2) => onChange({ ...cond, value2 })} />}
      {(cond.op === 'in' || cond.op === 'notIn') && (
        <ValuesArea label={t('tf.values')} values={cond.values ?? []} dt={dt} onChange={(values) => onChange({ ...cond, values })} />
      )}
      {dt === 'text' && ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'endsWith', 'in', 'notIn'].includes(cond.op) && (
        <Check label={t('tf.ignoreCase')} checked={cond.ignoreCase ?? false} onChange={(ignoreCase) => onChange({ ...cond, ignoreCase })} />
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------

export function StepForm({ step, columns, tables, onChange }: Props) {
  const t = useT();
  const set = (patch: Partial<StepParams>) => onChange({ ...step, ...patch } as TransformStep);
  const textColumns = columns.filter((c) => c.dataType === 'text');
  const s = step as StepParams;

  let body: ReactNode;
  switch (s.kind) {
    case 'selectColumns':
    case 'removeColumns':
      body = <ColumnPicker label={t('tf.columns')} value={s.columns} columns={columns} onChange={(columns) => set({ columns })} />;
      break;
    case 'renameColumns':
      body = (
        <RowList
          items={s.renames}
          addLabel={t('tf.addRename')}
          make={() => ({ from: columns[0]?.name ?? '', to: '' })}
          onChange={(renames) => set({ renames })}
          render={(r, update) => (
            <div className="grid grid-cols-2 gap-2">
              <ColumnSelect label={t('tf.renameFrom')} value={r.from} columns={columns} onChange={(from) => update({ ...r, from })} />
              <TextInput label={t('tf.renameTo')} value={r.to} onChange={(to) => update({ ...r, to })} />
            </div>
          )}
        />
      );
      break;
    case 'changeType':
      body = (
        <RowList
          items={s.changes}
          addLabel={t('tf.addChange')}
          // Baris baru memakai tafsir angka eksplisit (titik desimal); tanpa `number`, langkah memakai CAST lama.
          make={(): TypeChange => ({ column: columns[0]?.name ?? '', to: 'text', number: { format: 'plain' } })}
          onChange={(changes) => set({ changes })}
          render={(c, update) => {
            const source = columns.find((x) => x.name === c.column);
            const numberText = source?.dataType === 'text' && (c.to === 'integer' || c.to === 'decimal');
            const formats: Array<NumberFormat | 'legacy'> = c.number ? ['plain', 'id', 'en'] : ['legacy', 'plain', 'id', 'en'];
            return (
              <div className="grid grid-cols-2 gap-2">
                <ColumnSelect label={t('tf.column')} value={c.column} columns={columns} onChange={(column) => update({ ...c, column })} />
                <Select<DataType> label={t('tf.toType')} value={c.to} options={TYPES.map((x) => ({ value: x, label: t(`type.${x}`) }))} onChange={(to) => update({ ...c, to })} />
                {numberText && (
                  <div className="col-span-2 space-y-1">
                    <Select<NumberFormat | 'legacy'>
                      label={t('number.format')}
                      value={c.number?.format ?? 'legacy'}
                      options={formats.map((f) => ({ value: f, label: t(f === 'legacy' ? 'number.legacy' : `number.${f}`) }))}
                      onChange={(f) => update({ ...c, number: f === 'legacy' ? undefined : { format: f, ...(f !== 'plain' && c.number?.parens ? { parens: true } : {}) } })}
                    />
                    {c.number && c.number.format !== 'plain' && (
                      <Check label={t('number.parens')} checked={!!c.number.parens} onChange={(on) => update({ ...c, number: { format: c.number!.format, ...(on ? { parens: true } : {}) } })} />
                    )}
                  </div>
                )}
                {isTemporalType(c.to) && source?.dataType === 'text' && (
                  <div className="col-span-2">
                    <Select
                      label={t('tf.dateFormat')}
                      value={c.dateFormat ?? ''}
                      options={[{ value: '', label: t('import.auto') }, ...[...DATE_FORMATS, ...SPECIAL_DATE_FORMATS].map((f) => ({ value: f, label: dateFormatLabel(f, t) }))]}
                      onChange={(f) => update({ ...c, dateFormat: f || undefined })}
                    />
                  </div>
                )}
              </div>
            );
          }}
        />
      );
      break;
    case 'filterRows':
      body = (
        <div className="space-y-2">
          <Select<'and' | 'or'>
            label={t('tf.combine')}
            value={s.combine}
            options={[
              { value: 'and', label: t('tf.combineAnd') },
              { value: 'or', label: t('tf.combineOr') },
            ]}
            onChange={(combine) => set({ combine })}
          />
          <RowList
            items={s.conditions}
            addLabel={t('tf.addCondition')}
            make={() => ({ column: columns[0]?.name ?? '', op: 'isNotNull' as FilterOp })}
            onChange={(conditions) => set({ conditions })}
            render={(cond, update) => <ConditionEditor cond={cond} columns={columns} onChange={update} />}
          />
        </div>
      );
      break;
    case 'sortRows':
      body = (
        <RowList
          items={s.keys}
          addLabel={t('tf.addSortKey')}
          make={() => ({ column: columns[0]?.name ?? '', dir: 'asc' as const })}
          onChange={(keys) => set({ keys })}
          render={(k, update) => (
            <div className="grid grid-cols-2 gap-2">
              <ColumnSelect label={t('tf.column')} value={k.column} columns={columns} onChange={(column) => update({ ...k, column })} />
              <Select<'asc' | 'desc'>
                label={t('tf.direction')}
                value={k.dir}
                options={[
                  { value: 'asc', label: t('tf.asc') },
                  { value: 'desc', label: t('tf.desc') },
                ]}
                onChange={(dir) => update({ ...k, dir })}
              />
            </div>
          )}
        />
      );
      break;
    case 'removeDuplicates':
      body = (
        <>
          <ColumnPicker label={t('tf.columns')} value={s.columns} columns={columns} onChange={(columns) => set({ columns })} />
          <p className="text-xs text-[var(--text-muted)]">{t('tf.dupHint')}</p>
        </>
      );
      break;
    case 'removeRows': {
      const modes = ['blank', 'blankInColumns', 'values', 'top', 'bottom', 'keepTop'] as const;
      const dt = columns.find((c) => c.name === s.column)?.dataType;
      body = (
        <>
          <Select label={t('tf.mode')} value={s.mode} options={modes.map((m) => ({ value: m, label: t(`tf.mode.${m}`) }))} onChange={(mode) => set({ mode })} />
          {s.mode === 'blankInColumns' && <ColumnPicker label={t('tf.columns')} value={s.columns ?? []} columns={columns} onChange={(columns) => set({ columns })} />}
          {s.mode === 'values' && (
            <>
              <ColumnSelect label={t('tf.column')} value={s.column ?? ''} columns={columns} onChange={(column) => set({ column })} />
              <ValuesArea label={t('tf.values')} values={s.values ?? []} dt={dt} onChange={(values) => set({ values })} />
            </>
          )}
          {(s.mode === 'top' || s.mode === 'bottom' || s.mode === 'keepTop') && (
            <TextInput label={t('tf.count')} value={String(s.count ?? '')} onChange={(v) => set({ count: v === '' ? undefined : Number(v) })} />
          )}
        </>
      );
      break;
    }
    case 'replaceValues': {
      const dt = columns.find((c) => c.name === s.columns[0])?.dataType;
      body = (
        <>
          <ColumnPicker label={t('tf.columns')} value={s.columns} columns={columns} onChange={(columns) => set({ columns })} />
          <ValueInput label={t('tf.find')} value={s.find} dt={s.matchWhole ? dt : 'text'} onChange={(find) => set({ find })} />
          <ValueInput label={t('tf.replace')} value={s.replace} dt={s.matchWhole ? dt : 'text'} onChange={(replace) => set({ replace })} />
          <Check label={t('tf.matchWhole')} checked={s.matchWhole} onChange={(matchWhole) => set({ matchWhole })} />
          <Check label={t('tf.ignoreCase')} checked={s.ignoreCase ?? false} onChange={(ignoreCase) => set({ ignoreCase })} />
          <p className="text-xs text-[var(--text-muted)]">{t('tf.blankHint')}</p>
        </>
      );
      break;
    }
    case 'fill':
      body = (
        <>
          <ColumnPicker label={t('tf.columns')} value={s.columns} columns={columns} onChange={(columns) => set({ columns })} />
          <Select<'down' | 'up'>
            label={t('tf.direction')}
            value={s.direction}
            options={[
              { value: 'down', label: t('tf.fillDown') },
              { value: 'up', label: t('tf.fillUp') },
            ]}
            onChange={(direction) => set({ direction })}
          />
        </>
      );
      break;
    case 'splitColumn':
      body = (
        <>
          <ColumnSelect label={t('tf.column')} value={s.column} columns={columns} onChange={(column) => set({ column })} />
          <Select<'delimiter' | 'positions'>
            label={t('tf.mode')}
            value={s.mode}
            options={[
              { value: 'delimiter', label: t('tf.byDelimiter') },
              { value: 'positions', label: t('tf.byPositions') },
            ]}
            onChange={(mode) => set({ mode })}
          />
          {s.mode === 'delimiter' ? (
            <>
              <TextInput label={t('tf.delimiter')} value={s.delimiter ?? ''} onChange={(delimiter) => set({ delimiter })} />
              <Select<'each' | 'first' | 'last'>
                label={t('tf.splitAt')}
                value={s.at ?? 'each'}
                options={[
                  { value: 'each', label: t('tf.splitEach') },
                  { value: 'first', label: t('tf.splitFirst') },
                  { value: 'last', label: t('tf.splitLast') },
                ]}
                onChange={(at) => set({ at })}
              />
            </>
          ) : (
            <TextInput
              label={t('tf.positions')}
              value={(s.positions ?? []).join(', ')}
              onChange={(v) => set({ positions: v.split(',').map((x) => x.trim()).filter(Boolean).map(Number) })}
            />
          )}
        </>
      );
      break;
    case 'mergeColumns':
      body = (
        <>
          <ColumnPicker label={t('tf.columns')} value={s.columns} columns={columns} onChange={(columns) => set({ columns })} />
          <TextInput label={t('tf.separator')} value={s.separator} onChange={(separator) => set({ separator })} />
          <TextInput label={t('tf.newName')} value={s.newName} onChange={(newName) => set({ newName })} />
        </>
      );
      break;
    case 'formatText':
      body = (
        <>
          <ColumnPicker label={t('tf.columns')} value={s.columns} columns={textColumns} onChange={(columns) => set({ columns })} />
          <Select<'trim' | 'upper' | 'lower'>
            label={t('tf.textOp')}
            value={s.op}
            options={[
              { value: 'trim', label: t('tf.opTrim') },
              { value: 'upper', label: t('tf.opUpper') },
              { value: 'lower', label: t('tf.opLower') },
            ]}
            onChange={(op) => set({ op })}
          />
        </>
      );
      break;
    case 'addColumn': {
      body = (
        <>
          <TextInput label={t('tf.newName')} value={s.name} onChange={(name) => set({ name })} />
          <ExpressionInput label={t('tf.expression')} value={s.expression} onChange={(expression) => set({ expression })} />
          <p className="text-xs text-[var(--text-muted)]">{t('tf.expressionHelp')}</p>
        </>
      );
      break;
    }
    case 'groupBy':
      body = (
        <>
          <ColumnPicker label={t('tf.keys')} value={s.keys} columns={columns} onChange={(keys) => set({ keys })} />
          <p className="text-xs font-medium text-[var(--text-secondary)]">{t('tf.aggregations')}</p>
          <RowList
            items={s.aggregations}
            addLabel={t('tf.addAggregation')}
            make={() => ({ name: '', op: 'sum' as GroupAgg, column: columns.find((c) => isNumericType(c.dataType))?.name })}
            onChange={(aggregations) => set({ aggregations })}
            render={(a, update) => (
              <div className="grid grid-cols-2 gap-2">
                <TextInput label={t('tf.aggName')} value={a.name} onChange={(name) => update({ ...a, name })} />
                <Select<GroupAgg> label={t('tf.aggOp')} value={a.op} options={GROUP_AGGS.map((g) => ({ value: g, label: t(`tf.agg.${g}`) }))} onChange={(op) => update({ ...a, op })} />
                {a.op !== 'countRows' && (
                  <div className="col-span-2">
                    <ColumnSelect label={t('tf.column')} value={a.column ?? ''} columns={columns} onChange={(column) => update({ ...a, column })} />
                  </div>
                )}
              </div>
            )}
          />
        </>
      );
      break;
    case 'merge': {
      const right = tables.find((x) => x.id === s.tableId);
      const rightColumns = right?.columns ?? [];
      const pairs = s.leftKeys.map((l, i) => ({ l, r: s.rightKeys[i] ?? '' }));
      body = (
        <>
          <Select
            label={t('tf.table')}
            value={s.tableId}
            options={[...(right ? [] : [{ value: s.tableId, label: '⚠' }]), ...tables.map((x) => ({ value: x.id, label: x.name }))]}
            onChange={(tableId) => {
              const next = tables.find((x) => x.id === tableId);
              set({ tableId, prefix: next ? `${next.name}.` : s.prefix, rightKeys: s.rightKeys.map((k) => (next?.columns.some((c) => c.name === k) ? k : next?.columns[0]?.name ?? '')), columns: undefined });
            }}
          />
          <Select<JoinKind> label={t('tf.joinKind')} value={s.joinKind} options={JOINS.map((j) => ({ value: j, label: t(`tf.join.${j}`) }))} onChange={(joinKind) => set({ joinKind })} />
          <RowList
            items={pairs}
            addLabel={t('tf.addKey')}
            make={() => ({ l: columns[0]?.name ?? '', r: rightColumns[0]?.name ?? '' })}
            onChange={(next) => set({ leftKeys: next.map((p) => p.l), rightKeys: next.map((p) => p.r) })}
            render={(p, update) => (
              <div className="grid grid-cols-2 gap-2">
                <ColumnSelect label={t('tf.leftKeys')} value={p.l} columns={columns} onChange={(l) => update({ ...p, l })} />
                <ColumnSelect label={t('tf.rightKeys')} value={p.r} columns={rightColumns} onChange={(r) => update({ ...p, r })} />
              </div>
            )}
          />
          <ColumnPicker label={t('tf.expandColumns')} value={s.columns ?? []} columns={rightColumns} onChange={(columns) => set({ columns })} />
          <TextInput label={t('tf.prefix')} value={s.prefix ?? ''} onChange={(prefix) => set({ prefix })} />
        </>
      );
      break;
    }
    case 'append':
      body = (
        <fieldset className="rounded-md border border-[var(--border)] p-2">
          <legend className="px-1 text-xs font-medium text-[var(--text-secondary)]">{t('tf.tables')}</legend>
          {tables.map((x) => (
            <label key={x.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={s.tableIds.includes(x.id)}
                onChange={(e) => set({ tableIds: e.target.checked ? [...s.tableIds, x.id] : s.tableIds.filter((id) => id !== x.id) })}
              />
              {x.name}
            </label>
          ))}
        </fieldset>
      );
      break;
    case 'pivot':
      body = (
        <>
          <ColumnSelect label={t('tf.pivotColumn')} value={s.column} columns={columns} onChange={(column) => set({ column })} />
          <ColumnSelect label={t('tf.valueColumn')} value={s.valueColumn} columns={columns} onChange={(valueColumn) => set({ valueColumn })} />
          <Select<PivotAgg> label={t('tf.aggOp')} value={s.agg} options={PIVOT_AGGS.map((g) => ({ value: g, label: t(`tf.agg.${g}`) }))} onChange={(agg) => set({ agg })} />
        </>
      );
      break;
    case 'unpivot':
      body = (
        <>
          <Select<'selected' | 'others'>
            label={t('tf.unpivotMode')}
            value={s.mode}
            options={[
              { value: 'selected', label: t('tf.unpivotSelected') },
              { value: 'others', label: t('tf.unpivotOthers') },
            ]}
            onChange={(mode) => set({ mode })}
          />
          <ColumnPicker label={t('tf.columns')} value={s.columns} columns={columns} onChange={(columns) => set({ columns })} />
          <TextInput label={t('tf.attributeName')} value={s.attributeName} onChange={(attributeName) => set({ attributeName })} />
          <TextInput label={t('tf.valueName')} value={s.valueName} onChange={(valueName) => set({ valueName })} />
          <Check label={t('tf.includeNulls')} checked={s.includeNulls} onChange={(includeNulls) => set({ includeNulls })} />
        </>
      );
      break;
    case 'transpose':
      body = <p className="text-sm text-[var(--text-secondary)]">{t('tf.transposeHint')}</p>;
      break;
    case 'promoteHeaders':
      body = (
        <>
          <p className="text-sm text-[var(--text-secondary)]">{t('tf.promoteHint')}</p>
          <Check label={t('tf.detectTypes')} checked={s.detectTypes !== false} onChange={(detectTypes) => set({ detectTypes })} />
          <p className="text-xs text-[var(--text-muted)]">{t('tf.detectTypesHint')}</p>
        </>
      );
      break;
  }

  return (
    <div className="space-y-3" data-testid="step-form">
      <TextInput label={t('transform.stepName')} value={step.label ?? ''} placeholder={t(`step.${step.kind}` as MessageKey)} onChange={(label) => onChange({ ...step, label: label || undefined })} />
      {body}
    </div>
  );
}

function ExpressionInput({ label, value, onChange }: { label: string; value: string; onChange(v: string): void }) {
  const id = useId();
  return (
    <Field label={label} id={id}>
      <textarea id={id} className="input min-h-20 py-1 font-mono text-sm" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
