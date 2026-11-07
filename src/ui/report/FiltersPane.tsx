import { useEffect, useId, useMemo, useState } from 'react';
import { runQuery } from '../../app/services';
import { useUiStore } from '../../app/uiStore';
import { useT, type MessageKey, type TFunction } from '../../i18n';
import type { FieldTarget, Scalar } from '../../model/filters';
import { conditionComplete } from '../../model/filters';
import { newId, useModelStore } from '../../model/store';
import { isNumericType, type DataType, type DatePart, type TableMeta } from '../../model/types';
import { allowedKinds, cardActive, defaultSpec, localToday, relativeDateRange } from '../../report/filterPane';
import { findVisual, useReportStore, type FilterScope } from '../../report/store';
import type { FieldRef, FilterCard, FilterConditionOp, FilterLevel, FilterSpec, RelativeUnit } from '../../report/types';
import { useChartEnv, type ChartEnv } from '../../visuals/chartEnv';
import type { ResolvedField } from '../../visuals/query';
import { selectionKey } from '../../visuals/common';
import { useQueryBuilder } from '../../visuals/useVisualData';
import { Icon } from '../common/Icon';

/**
 * Panel Filter: kartu filter pada visual terpilih, halaman aktif, dan seluruh laporan.
 * Semua tingkat diiriskan dengan slicer, cross-filter, dan drill. Di mode baca, kartu
 * tersembunyi tidak ditampilkan dan kartu terkunci tidak dapat diubah.
 */
export function FiltersPane() {
  const t = useT();
  const reading = useUiStore((s) => s.reportMode === 'read');
  const selectedId = useReportStore((s) => s.selectedVisualId);
  const pages = useReportStore((s) => s.pages);
  const activePageId = useReportStore((s) => s.activePageId);
  const reportFilters = useReportStore((s) => s.filters);
  const page = pages.find((p) => p.id === activePageId) ?? pages[0]!;
  const found = selectedId ? findVisual(pages, selectedId) : null;
  const visual = found && found.visual.type !== 'button' ? found.visual : null;

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)]" aria-label={t('pane.filters')} data-testid="filters-pane">
      <div className="border-b border-[var(--border)] p-3">
        <h2 className="panel-title">{t('pane.filters')}</h2>
        <p className="mt-1 text-xs text-[var(--text-muted)]">{t('filter.paneHint')}</p>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-auto p-3">
        {visual && (
          <FilterSection
            level="visual"
            scope={{ level: 'visual', visualId: visual.id }}
            cards={visual.filters ?? []}
            title={t('filter.level.visual', { name: visual.title?.trim() || t(`vt.${visual.type}`) })}
            reading={reading}
          />
        )}
        <FilterSection level="page" scope={{ level: 'page', pageId: page.id }} cards={page.filters ?? []} title={t('filter.level.page', { name: page.name })} reading={reading} />
        <FilterSection level="report" scope={{ level: 'report' }} cards={reportFilters} title={t('filter.level.report')} reading={reading} />
        {!visual && !reading && <p className="text-xs text-[var(--text-muted)]">{t('filter.selectVisualHint')}</p>}
      </div>
    </aside>
  );
}

interface FieldOption {
  key: string;
  target: FieldTarget;
  label: string;
}

const DATE_PARTS: DatePart[] = ['year', 'quarter', 'month'];
const targetValue = (t: FieldTarget) => JSON.stringify([t.tableId, t.column, t.datePart ?? null]);

/** Semua kolom model (termasuk yang disembunyikan dari panel field) dan bagian tanggalnya. */
function useFieldOptions(): Array<{ table: TableMeta; options: FieldOption[] }> {
  const t = useT();
  const tables = useModelStore((s) => s.tables);
  return useMemo(
    () =>
      tables.map((table) => ({
        table,
        options: table.columns.flatMap((c) => {
          const base: FieldOption = { key: targetValue({ tableId: table.id, column: c.name }), target: { tableId: table.id, column: c.name }, label: c.name };
          if (c.dataType !== 'date' && c.dataType !== 'datetime') return [base];
          return [
            base,
            ...DATE_PARTS.map((datePart) => ({
              key: targetValue({ tableId: table.id, column: c.name, datePart }),
              target: { tableId: table.id, column: c.name, datePart },
              label: t('datePart.ofColumn', { column: c.name, part: t(`datePart.${datePart}`) }),
            })),
          ];
        }),
      })),
    [tables, t],
  );
}

function FilterSection({ level, scope, cards, title, reading }: { level: FilterLevel; scope: FilterScope; cards: FilterCard[]; title: string; reading: boolean }) {
  const t = useT();
  const setFilters = useReportStore((s) => s.setFilters);
  const groups = useFieldOptions();
  const selectId = useId();
  const visible = reading ? cards.filter((c) => !c.hidden) : cards;
  const add = (key: string) => {
    const option = groups.flatMap((g) => g.options).find((o) => o.key === key);
    if (!option) return;
    setFilters(scope, [...cards, { id: newId('flt'), field: option.target, filter: defaultSpec('basic') }]);
  };
  return (
    <section aria-label={title} data-testid={`filter-section-${level}`}>
      <h3 className="panel-title mb-1.5">{title}</h3>
      {visible.length === 0 && <p className="mb-1.5 text-xs text-[var(--text-muted)]">{t('filter.none')}</p>}
      <ul className="space-y-1.5">
        {visible.map((card) => (
          <FilterCardView
            key={card.id}
            card={card}
            level={level}
            reading={reading}
            onChange={(next) => setFilters(scope, cards.map((c) => (c.id === card.id ? next : c)))}
            onRemove={() => setFilters(scope, cards.filter((c) => c.id !== card.id))}
          />
        ))}
      </ul>
      {!reading && (
        <div className="mt-1.5">
          <label className="sr-only" htmlFor={selectId}>
            {t('filter.addField', { level: title })}
          </label>
          <select
            id={selectId}
            className="input h-8 text-sm"
            value=""
            onChange={(e) => {
              add(e.target.value);
              e.target.value = '';
            }}
            data-testid={`filter-add-${level}`}
          >
            <option value="">{t('filter.addPlaceholder')}</option>
            {groups.map((g) => (
              <optgroup key={g.table.id} label={g.table.name}>
                {g.options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}

/** Tipe data field kartu; null bila kolom tidak ada lagi di model. */
function useCardField(field: FieldTarget): { table: TableMeta; dataType: DataType; resolved: ResolvedField } | null {
  const tables = useModelStore((s) => s.tables);
  const builder = useQueryBuilder();
  return useMemo(() => {
    const table = tables.find((x) => x.id === field.tableId);
    const col = table?.columns.find((c) => c.name === field.column);
    if (!table || !col) return null;
    const resolved = builder.resolve({ kind: 'column', tableId: field.tableId, column: field.column, ...(field.datePart ? { datePart: field.datePart } : {}) });
    return { table, dataType: field.datePart ? 'integer' : col.dataType, resolved };
  }, [tables, builder, field]);
}

const KIND_LABEL: Record<FilterSpec['kind'], MessageKey> = {
  basic: 'filter.kind.basic',
  advanced: 'filter.kind.advanced',
  range: 'filter.kind.range',
  topN: 'filter.kind.topN',
  relativeDate: 'filter.kind.relativeDate',
};

function FilterCardView({ card, level, reading, onChange, onRemove }: { card: FilterCard; level: FilterLevel; reading: boolean; onChange(next: FilterCard): void; onRemove(): void }) {
  const t = useT();
  const env = useChartEnv();
  const field = useCardField(card.field);
  const [open, setOpen] = useState(!cardActive(card));
  const bodyId = useId();
  const kindId = useId();
  const locked = reading && !!card.locked;
  const name = field ? `${field.table.name} · ${env.fieldLabel(field.resolved)}` : `${card.field.column}`;
  const summary = field ? describeCard(card, field.resolved, env) : t('filter.missingField');
  const setSpec = (filter: FilterSpec) => onChange({ ...card, filter });
  const kinds = field ? allowedKinds(field.dataType, !!card.field.datePart, level) : [];

  return (
    <li
      className={`rounded-md border p-2 ${cardActive(card) && field ? 'border-[var(--accent)]/60 bg-[var(--selected)]/40' : 'border-[var(--border)]'}`}
      data-testid="filter-card"
      data-field={card.field.column}
      data-active={cardActive(card) && !!field}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-start gap-1 text-left"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((o) => !o)}
          data-testid="filter-card-toggle"
        >
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium" title={name}>
              {name}
            </span>
            <span className={`block text-xs ${field ? 'text-[var(--text-secondary)]' : 'text-[var(--danger)]'}`} data-testid="filter-summary">
              {!field && <Icon name="alert" size={12} className="mr-1 inline" />}
              {summary}
            </span>
          </span>
        </button>
        {card.locked && reading && <Icon name="lock" size={14} className="mt-0.5 text-[var(--text-muted)]" aria-label={t('filter.locked')} />}
        {!locked && cardActive(card) && (
          <button type="button" className="icon-btn h-6 w-6" onClick={() => setSpec(clearedSpec(card.filter))} aria-label={t('filter.clear', { name })} title={t('filter.clear', { name })}>
            <Icon name="filterOff" size={14} />
          </button>
        )}
        {!reading && (
          <>
            <button
              type="button"
              className="icon-btn h-6 w-6"
              aria-pressed={!!card.locked}
              onClick={() => onChange({ ...card, locked: !card.locked || undefined })}
              aria-label={t('filter.lock', { name })}
              title={t(card.locked ? 'filter.lockedHint' : 'filter.lockHint')}
              data-testid="filter-lock"
            >
              <Icon name={card.locked ? 'lock' : 'unlock'} size={14} />
            </button>
            <button
              type="button"
              className="icon-btn h-6 w-6"
              aria-pressed={!!card.hidden}
              onClick={() => onChange({ ...card, hidden: !card.hidden || undefined })}
              aria-label={t('filter.hide', { name })}
              title={t(card.hidden ? 'filter.hiddenHint' : 'filter.hideHint')}
              data-testid="filter-hide"
            >
              <Icon name={card.hidden ? 'eyeOff' : 'eye'} size={14} />
            </button>
            <button type="button" className="icon-btn h-6 w-6" onClick={onRemove} aria-label={t('filter.remove', { name })} title={t('filter.remove', { name })} data-testid="filter-remove">
              <Icon name="x" size={14} />
            </button>
          </>
        )}
      </div>
      {open && (
        <div id={bodyId} className="mt-2 space-y-2">
          {!field ? (
            <p className="text-xs text-[var(--danger)]">{t('filter.missingFieldHint')}</p>
          ) : locked ? (
            <p className="text-xs text-[var(--text-muted)]">{t('filter.lockedReadHint')}</p>
          ) : (
            <>
              <div>
                <label className="label" htmlFor={kindId}>
                  {t('filter.kind')}
                </label>
                <select
                  id={kindId}
                  className="input h-8"
                  value={card.filter.kind}
                  onChange={(e) => setSpec(defaultSpec(e.target.value as FilterSpec['kind']))}
                  data-testid="filter-kind"
                >
                  {kinds.map((k) => (
                    <option key={k} value={k}>
                      {t(KIND_LABEL[k])}
                    </option>
                  ))}
                </select>
              </div>
              <SpecEditor spec={card.filter} field={field.resolved} dataType={field.dataType} target={card.field} onChange={setSpec} />
            </>
          )}
        </div>
      )}
    </li>
  );
}

function clearedSpec(f: FilterSpec): FilterSpec {
  switch (f.kind) {
    case 'basic':
      return { ...f, values: [] };
    case 'advanced':
      return { ...f, conditions: [{ op: 'eq', value: null }] };
    case 'range':
      return { kind: 'range', min: null, max: null };
    case 'topN':
      return { ...f, by: null };
    case 'relativeDate':
      return defaultSpec('basic');
  }
}

/** Ringkasan kartu untuk judul dan pembaca layar. */
function describeCard(card: FilterCard, field: ResolvedField, env: ChartEnv): string {
  const t = env.t;
  if (!cardActive(card)) return t('filter.summary.all');
  const f = card.filter;
  const value = (v: Scalar | undefined) => (v === undefined ? '' : env.keyText(field, v));
  switch (f.kind) {
    case 'basic': {
      const shown = f.values.slice(0, 3).map((v) => value(v)).join(', ');
      const list = f.values.length > 3 ? t('filter.summary.more', { list: shown, n: f.values.length - 3 }) : shown;
      return t(f.mode === 'exclude' ? 'filter.summary.exclude' : 'filter.summary.include', { list });
    }
    case 'advanced': {
      const parts = f.conditions.filter(conditionComplete).map((c) => t(`filter.op.${c.op}` as MessageKey) + (c.op === 'blank' || c.op === 'notBlank' ? '' : ` ${value(c.value ?? null)}`));
      return parts.join(` ${t(f.join === 'or' ? 'filter.join.or' : 'filter.join.and').toLowerCase()} `);
    }
    case 'range': {
      const lo = f.min != null ? `${f.minExclusive ? '>' : '≥'} ${value(f.min)}` : '';
      const hi = f.max != null ? `${f.maxExclusive ? '<' : '≤'} ${value(f.max)}` : '';
      return [lo, hi].filter(Boolean).join(t('filter.summary.and'));
    }
    case 'topN':
      return t(f.direction === 'bottom' ? 'filter.summary.bottom' : 'filter.summary.top', { n: f.n });
    case 'relativeDate': {
      const r = relativeDateRange(f, localToday());
      const fmt = (iso: string) => env.keyText({ ...field, dataType: 'date', datePart: undefined }, iso);
      return t('filter.summary.range', { from: fmt(r.min), to: fmt(r.max) });
    }
  }
}

function SpecEditor({ spec, field, dataType, target, onChange }: { spec: FilterSpec; field: ResolvedField; dataType: DataType; target: FieldTarget; onChange(s: FilterSpec): void }) {
  switch (spec.kind) {
    case 'basic':
      return <BasicEditor spec={spec} field={field} target={target} onChange={onChange} />;
    case 'advanced':
      return <AdvancedEditor spec={spec} dataType={dataType} onChange={onChange} />;
    case 'range':
      return <RangeEditor spec={spec} dataType={dataType} onChange={onChange} />;
    case 'topN':
      return <TopNEditor spec={spec} onChange={onChange} />;
    case 'relativeDate':
      return <RelativeEditor spec={spec} onChange={onChange} />;
  }
}

/** Daftar nilai field (maks. 1.000) untuk filter dasar. */
function useFieldValues(target: FieldTarget, field: ResolvedField): { values: Scalar[]; more: boolean; error: boolean } {
  const builder = useQueryBuilder();
  const dataVersion = useModelStore((s) => s.dataVersion);
  const sql = useMemo(() => {
    try {
      return builder.plan([field], [], [], { sort: [{ kind: 'key', index: 0, dir: 'asc' }], limit: 1001 }).sql;
    } catch {
      return null;
    }
  }, [builder, field]);
  const [state, setState] = useState<{ sql: string | null; version: number; values: Scalar[]; error: boolean }>({ sql: null, version: -1, values: [], error: false });
  useEffect(() => {
    if (!sql) return;
    let cancelled = false;
    runQuery(sql)
      .then((r) => !cancelled && setState({ sql, version: dataVersion, values: r.rows.map((x) => x[0] ?? null), error: false }))
      .catch(() => !cancelled && setState({ sql, version: dataVersion, values: [], error: true }));
    return () => {
      cancelled = true;
    };
  }, [sql, dataVersion]);
  void target;
  const fresh = state.sql === sql;
  return { values: fresh ? state.values.slice(0, 1000) : [], more: fresh && state.values.length > 1000, error: (fresh && state.error) || !sql };
}

function BasicEditor({ spec, field, target, onChange }: { spec: Extract<FilterSpec, { kind: 'basic' }>; field: ResolvedField; target: FieldTarget; onChange(s: FilterSpec): void }) {
  const t = useT();
  const env = useChartEnv();
  const { values, more, error } = useFieldValues(target, field);
  const [search, setSearch] = useState('');
  const modeId = useId();
  const selected = new Set(spec.values.map((v) => selectionKey([v])));
  const shown = search ? values.filter((v) => env.keyText(field, v).toLowerCase().includes(search.toLowerCase())) : values;
  const toggle = (v: Scalar) => {
    const k = selectionKey([v]);
    onChange({ ...spec, values: selected.has(k) ? spec.values.filter((x) => selectionKey([x]) !== k) : [...spec.values, v] });
  };
  return (
    <div className="space-y-1.5">
      <div>
        <label className="label" htmlFor={modeId}>
          {t('filter.basic.mode')}
        </label>
        <select id={modeId} className="input h-8" value={spec.mode} onChange={(e) => onChange({ ...spec, mode: e.target.value as 'include' | 'exclude' })} data-testid="filter-basic-mode">
          <option value="include">{t('filter.basic.include')}</option>
          <option value="exclude">{t('filter.basic.exclude')}</option>
        </select>
      </div>
      <input type="search" className="input h-8 text-sm" placeholder={t('slicer.search')} aria-label={t('slicer.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      {error && <p className="text-xs text-[var(--danger)]">{t('filter.valuesError')}</p>}
      <ul className="max-h-48 overflow-auto" role="listbox" aria-multiselectable="true" aria-label={env.fieldLabel(field)}>
        {shown.map((v) => {
          const k = selectionKey([v]);
          return (
            <li key={k} role="option" aria-selected={selected.has(k)}>
              <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-sm hover:bg-[var(--hover)]">
                <input type="checkbox" checked={selected.has(k)} onChange={() => toggle(v)} className="accent-[var(--accent)]" />
                <span className="truncate">{env.keyText(field, v)}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {more && <p className="text-xs text-[var(--text-muted)]">{t('slicer.moreValues', { n: 1000 })}</p>}
    </div>
  );
}

const TEXT_OPS: FilterConditionOp[] = ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'notStartsWith', 'blank', 'notBlank'];
const ORDER_OPS: FilterConditionOp[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'blank', 'notBlank'];

function inputType(dataType: DataType): 'number' | 'date' | 'text' {
  if (isNumericType(dataType)) return 'number';
  if (dataType === 'date' || dataType === 'datetime') return 'date';
  return 'text';
}

function parseInput(raw: string, type: 'number' | 'date' | 'text'): string | number | null {
  if (raw.trim() === '') return null;
  if (type === 'number') return Number.isFinite(Number(raw)) ? Number(raw) : raw;
  return raw;
}

function AdvancedEditor({ spec, dataType, onChange }: { spec: Extract<FilterSpec, { kind: 'advanced' }>; dataType: DataType; onChange(s: FilterSpec): void }) {
  const t = useT();
  const joinId = useId();
  const type = inputType(dataType);
  const ops = type === 'text' ? TEXT_OPS : ORDER_OPS;
  const setCondition = (i: number, patch: Partial<{ op: FilterConditionOp; value: string | number | null }>) =>
    onChange({ ...spec, conditions: spec.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-[var(--text-muted)]">{t('filter.advanced.hint')}</p>
      {spec.conditions.map((c, i) => (
        <div key={i} className="space-y-1">
          {i > 0 && (
            <select
              id={i === 1 ? joinId : undefined}
              aria-label={t('filter.join')}
              className="input h-7 w-24 text-xs"
              value={spec.join}
              onChange={(e) => onChange({ ...spec, join: e.target.value as 'and' | 'or' })}
              data-testid="filter-join"
            >
              <option value="and">{t('filter.join.and')}</option>
              <option value="or">{t('filter.join.or')}</option>
            </select>
          )}
          <div className="flex gap-1">
            <select className="input h-8 min-w-0 flex-1" aria-label={t('filter.condition', { n: i + 1 })} value={c.op} onChange={(e) => setCondition(i, { op: e.target.value as FilterConditionOp })} data-testid="filter-op">
              {ops.map((op) => (
                <option key={op} value={op}>
                  {t(`filter.op.${op}` as MessageKey)}
                </option>
              ))}
            </select>
            {spec.conditions.length > 1 && (
              <button
                type="button"
                className="icon-btn h-8 w-8"
                onClick={() => onChange({ ...spec, conditions: spec.conditions.filter((_, j) => j !== i) })}
                aria-label={t('filter.removeCondition', { n: i + 1 })}
                title={t('filter.removeCondition', { n: i + 1 })}
              >
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
          {c.op !== 'blank' && c.op !== 'notBlank' && (
            <input
              type={type}
              className="input h-8"
              aria-label={t('filter.conditionValue', { n: i + 1 })}
              value={c.value ?? ''}
              onChange={(e) => setCondition(i, { value: parseInput(e.target.value, type) })}
              data-testid="filter-value"
            />
          )}
        </div>
      ))}
      {spec.conditions.length < 4 && (
        <button type="button" className="btn h-7 px-2 text-xs" onClick={() => onChange({ ...spec, conditions: [...spec.conditions, { op: type === 'text' ? 'contains' : 'gt', value: null }] })} data-testid="filter-add-condition">
          <Icon name="plus" size={14} />
          {t('filter.addCondition')}
        </button>
      )}
    </div>
  );
}

function RangeEditor({ spec, dataType, onChange }: { spec: Extract<FilterSpec, { kind: 'range' }>; dataType: DataType; onChange(s: FilterSpec): void }) {
  const t = useT();
  const type = inputType(dataType) === 'date' ? 'date' : 'number';
  const minId = useId();
  const maxId = useId();
  const set = (patch: Partial<typeof spec>) => onChange({ ...spec, ...patch });
  return (
    <div className="space-y-1.5">
      <div>
        <label className="label" htmlFor={minId}>
          {t('filter.range.min')}
        </label>
        <input id={minId} type={type} className="input h-8" value={spec.min ?? ''} onChange={(e) => set({ min: parseInput(e.target.value, type) })} data-testid="filter-range-min" />
        <label className="mt-1 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!!spec.minExclusive} onChange={(e) => set({ minExclusive: e.target.checked || undefined })} data-testid="filter-range-min-ex" />
          {t('filter.range.exclusiveMin')}
        </label>
      </div>
      <div>
        <label className="label" htmlFor={maxId}>
          {t('filter.range.max')}
        </label>
        <input id={maxId} type={type} className="input h-8" value={spec.max ?? ''} onChange={(e) => set({ max: parseInput(e.target.value, type) })} data-testid="filter-range-max" />
        <label className="mt-1 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={!!spec.maxExclusive} onChange={(e) => set({ maxExclusive: e.target.checked || undefined })} data-testid="filter-range-max-ex" />
          {t('filter.range.exclusiveMax')}
        </label>
      </div>
    </div>
  );
}

function TopNEditor({ spec, onChange }: { spec: Extract<FilterSpec, { kind: 'topN' }>; onChange(s: FilterSpec): void }) {
  const t = useT();
  const measures = useModelStore((s) => s.measures);
  const tables = useModelStore((s) => s.tables);
  const dirId = useId();
  const nId = useId();
  const byId = useId();
  const options = useMemo(() => {
    const list: Array<{ key: string; ref: FieldRef; label: string }> = measures.map((m) => ({ key: `m:${m.id}`, ref: { kind: 'measure', measureId: m.id }, label: m.name }));
    for (const table of tables) {
      for (const c of table.columns) {
        if (!isNumericType(c.dataType)) continue;
        list.push({ key: `a:${table.id}:${c.name}`, ref: { kind: 'aggregate', tableId: table.id, column: c.name, agg: 'sum' }, label: t('filter.topN.sumOf', { column: `${table.name}[${c.name}]` }) });
      }
    }
    return list;
  }, [measures, tables, t]);
  const current = spec.by ? options.find((o) => JSON.stringify(o.ref) === JSON.stringify(spec.by))?.key ?? '' : '';
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor={dirId}>
            {t('filter.topN.direction')}
          </label>
          <select id={dirId} className="input h-8" value={spec.direction} onChange={(e) => onChange({ ...spec, direction: e.target.value as 'top' | 'bottom' })} data-testid="filter-topn-dir">
            <option value="top">{t('filter.topN.top')}</option>
            <option value="bottom">{t('filter.topN.bottom')}</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={nId}>
            {t('filter.topN.n')}
          </label>
          <input
            id={nId}
            type="number"
            min={1}
            max={1000}
            className="input h-8"
            value={spec.n}
            onChange={(e) => onChange({ ...spec, n: Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))) })}
            data-testid="filter-topn-n"
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor={byId}>
          {t('filter.topN.by')}
        </label>
        <select id={byId} className="input h-8" value={current} onChange={(e) => onChange({ ...spec, by: options.find((o) => o.key === e.target.value)?.ref ?? null })} data-testid="filter-topn-by">
          <option value="">{t('filter.topN.pick')}</option>
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
      <p className="text-xs text-[var(--text-muted)]">{t('filter.topN.hint')}</p>
    </div>
  );
}

const UNITS: RelativeUnit[] = ['day', 'week', 'month', 'quarter', 'year'];

function RelativeEditor({ spec, onChange }: { spec: Extract<FilterSpec, { kind: 'relativeDate' }>; onChange(s: FilterSpec): void }) {
  const t = useT();
  const env = useChartEnv();
  const periodId = useId();
  const nId = useId();
  const unitId = useId();
  const anchorId = useId();
  const set = (patch: Partial<typeof spec>) => onChange({ ...spec, ...patch });
  const range = relativeDateRange(spec, localToday());
  const fmt = (iso: string) => env.keyText({ ref: { kind: 'column', tableId: '', column: '' }, name: '', role: 'key', dataType: 'date' }, iso);
  return (
    <div className="space-y-1.5">
      <div>
        <label className="label" htmlFor={periodId}>
          {t('filter.rel.period')}
        </label>
        <select id={periodId} className="input h-8" value={spec.period} onChange={(e) => set({ period: e.target.value as typeof spec.period })} data-testid="filter-rel-period">
          <option value="last">{t('filter.rel.last')}</option>
          <option value="this">{t('filter.rel.this')}</option>
          <option value="previous">{t('filter.rel.previous')}</option>
        </select>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {spec.period !== 'this' && (
          <div>
            <label className="label" htmlFor={nId}>
              {t('filter.rel.n')}
            </label>
            <input id={nId} type="number" min={1} max={1000} className="input h-8" value={spec.n} onChange={(e) => set({ n: Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))) })} data-testid="filter-rel-n" />
          </div>
        )}
        <div>
          <label className="label" htmlFor={unitId}>
            {t('filter.rel.unit')}
          </label>
          <select id={unitId} className="input h-8" value={spec.unit} onChange={(e) => set({ unit: e.target.value as RelativeUnit })} data-testid="filter-rel-unit">
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {t(`filter.unit.${u}` as MessageKey)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {spec.period === 'last' && (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={spec.includeToday !== false} onChange={(e) => set({ includeToday: e.target.checked })} />
          {t('filter.rel.includeToday')}
        </label>
      )}
      <div>
        <label className="label" htmlFor={anchorId}>
          {t('filter.rel.anchor')}
        </label>
        <input id={anchorId} type="date" className="input h-8" value={spec.anchor ?? ''} onChange={(e) => set({ anchor: e.target.value || null })} data-testid="filter-rel-anchor" />
        <p className="mt-0.5 text-xs text-[var(--text-muted)]">{t('filter.rel.anchorHint')}</p>
      </div>
      <p className="text-xs text-[var(--text-secondary)]" data-testid="filter-rel-range">
        {t('filter.summary.range', { from: fmt(range.min), to: fmt(range.max) })}
      </p>
    </div>
  );
}

export function filterKindLabel(kind: FilterSpec['kind'], t: TFunction): string {
  return t(KIND_LABEL[kind]);
}
