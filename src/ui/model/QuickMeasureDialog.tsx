import { useMemo, useState } from 'react';
import { toast, useUiStore } from '../../app/uiStore';
import { MeasureCompiler } from '../../engine/measure/compiler';
import { MeasureError } from '../../engine/measure/errors';
import { useT, type MessageKey } from '../../i18n';
import {
  buildQuickMeasure,
  defaultDateColumn,
  NEEDS_DATE,
  QUICK_KINDS,
  uniqueMeasureName,
  type QuickBase,
  type QuickKind,
  type QuickOptions,
} from '../../model/quickMeasures';
import { newId, useModelStore } from '../../model/store';
import { isNumericType } from '../../model/types';
import { Dialog } from '../common/Dialog';
import { describeMeasureError } from '../errors';

const encodeBase = (b: QuickBase) => (b.kind === 'measure' ? `m\u0000${b.measureId}` : `c\u0000${b.tableId}\u0000${b.column}`);
function decodeBase(key: string): QuickBase | null {
  const [kind, a, b] = key.split('\u0000');
  if (kind === 'm' && a) return { kind: 'measure', measureId: a };
  if (kind === 'c' && a && b) return { kind: 'column', tableId: a, column: b };
  return null;
}
const encodeDate = (d: { tableId: string; column: string }) => `${d.tableId}\u0000${d.column}`;

/** Galeri measure siap pakai: satu klik membuat measure biasa yang lalu dibuka di editor. */
export function QuickMeasureDialog({ onClose }: { onClose(): void }) {
  const t = useT();
  const model = useModelStore();
  const upsert = useModelStore((s) => s.upsertMeasure);
  const editMeasure = useUiStore((s) => s.editMeasure);
  const snapshot = useMemo(() => ({ tables: model.tables, relationships: model.relationships, measures: model.measures }), [model.tables, model.relationships, model.measures]);

  const numericColumns = snapshot.tables.flatMap((tb) => tb.columns.filter((c) => isNumericType(c.dataType)).map((c) => ({ table: tb, column: c.name })));
  const dateColumns = snapshot.tables.flatMap((tb) =>
    tb.columns.filter((c) => c.dataType === 'date' || c.dataType === 'datetime').map((c) => ({ table: tb, column: c.name })),
  );
  const hasDateTable = snapshot.tables.some((tb) => tb.dateTable);

  const [kind, setKind] = useState<QuickKind>('ytd');
  const [baseKey, setBaseKey] = useState(() => {
    const m = snapshot.measures[0];
    if (m) return encodeBase({ kind: 'measure', measureId: m.id });
    const c = numericColumns[0];
    return c ? encodeBase({ kind: 'column', tableId: c.table.id, column: c.column }) : '';
  });
  const [dateKey, setDateKey] = useState(() => {
    const d = defaultDateColumn(snapshot);
    return d ? encodeDate(d) : '';
  });
  const [period, setPeriod] = useState<'month' | 'quarter' | 'year'>('year');
  const [months, setMonths] = useState(3);
  const [scope, setScope] = useState<'selected' | 'all'>('selected');
  const [customName, setCustomName] = useState<string | null>(null);

  const base = decodeBase(baseKey);
  const [dateTableId, dateColumn] = dateKey.split('\u0000');
  const opts: QuickOptions | null = base
    ? { base, ...(dateTableId && dateColumn ? { date: { tableId: dateTableId, column: dateColumn } } : {}), period, months, scope }
    : null;
  const needsDate = NEEDS_DATE[kind] && !opts?.date;

  let built: ReturnType<typeof buildQuickMeasure> | null = null;
  if (opts && !needsDate) {
    try {
      built = buildQuickMeasure(kind, opts, snapshot);
    } catch {
      built = null;
    }
  }
  const nameKey = (kind === 'previous' ? `gallery.suffix.previous.${period}` : `gallery.suffix.${kind}`) as MessageKey;
  const suggestedName = built ? uniqueMeasureName(t(nameKey, { base: built.baseName, n: months }), snapshot.measures) : '';
  const name = customName ?? suggestedName;

  let validation: string | null = null;
  if (built) {
    try {
      new MeasureCompiler(snapshot).compile(built.expression);
    } catch (e) {
      validation = e instanceof MeasureError ? describeMeasureError(e, t) : String(e);
    }
  }

  const nameError = !name.trim()
    ? t('measure.nameEmpty')
    : snapshot.measures.some((m) => m.name.toLowerCase() === name.trim().toLowerCase())
      ? t('measure.nameTaken')
      : null;

  const create = () => {
    if (!built || nameError || validation) return;
    const id = newId('msr');
    upsert({ id, name: name.trim(), tableId: built.tableId, expression: built.expression, format: built.format });
    editMeasure(id);
    toast('success', t('gallery.created', { name: name.trim() }));
    onClose();
  };

  return (
    <Dialog
      title={t('gallery.title')}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!built || !!nameError || !!validation} onClick={create} data-testid="gallery-create">
            {t('gallery.create')}
          </button>
        </>
      }
    >
      <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
        <fieldset>
          <legend className="label">{t('gallery.kind')}</legend>
          <div className="space-y-1" role="radiogroup">
            {QUICK_KINDS.map((k) => (
              <label
                key={k}
                className={`flex cursor-pointer flex-col rounded-md border px-2 py-1.5 text-sm ${kind === k ? 'border-[var(--accent)] bg-[var(--selected)]' : 'border-[var(--border)] hover:bg-[var(--hover)]'}`}
              >
                <span className="flex items-center gap-2 font-medium">
                  <input
                    type="radio"
                    name="gallery-kind"
                    value={k}
                    checked={kind === k}
                    onChange={() => {
                      setKind(k);
                      setCustomName(null);
                    }}
                    data-testid={`gallery-kind-${k}`}
                  />
                  {t(`gallery.kind.${k}`)}
                </span>
                <span className="pl-6 text-xs text-[var(--text-muted)]">{t(`gallery.hint.${k}`)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="space-y-3">
          <p className="text-sm text-[var(--text-secondary)]">{t('gallery.desc')}</p>
          {!baseKey ? (
            <p className="rounded-md bg-[var(--warning-soft)] p-2 text-sm text-[var(--warning-text)]" role="alert">
              {t('gallery.needBase')}
            </p>
          ) : (
            <div>
              <label className="label" htmlFor="gallery-base">
                {t('gallery.base')}
              </label>
              <select
                id="gallery-base"
                className="input h-9"
                value={baseKey}
                onChange={(e) => {
                  setBaseKey(e.target.value);
                  setCustomName(null);
                }}
                data-testid="gallery-base"
              >
                {snapshot.measures.length > 0 && (
                  <optgroup label={t('gallery.baseMeasures')}>
                    {snapshot.measures.map((m) => (
                      <option key={m.id} value={encodeBase({ kind: 'measure', measureId: m.id })}>
                        [{m.name}]
                      </option>
                    ))}
                  </optgroup>
                )}
                {numericColumns.length > 0 && (
                  <optgroup label={t('gallery.baseColumns')}>
                    {numericColumns.map((c) => (
                      <option key={`${c.table.id}.${c.column}`} value={encodeBase({ kind: 'column', tableId: c.table.id, column: c.column })}>
                        SUM({c.table.name}[{c.column}])
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          )}
          {NEEDS_DATE[kind] && (
            <div>
              <label className="label" htmlFor="gallery-date">
                {t('gallery.dateColumn')}
              </label>
              {dateColumns.length === 0 ? (
                <p className="rounded-md bg-[var(--warning-soft)] p-2 text-sm text-[var(--warning-text)]" role="alert">
                  {t('gallery.needDate')}
                </p>
              ) : (
                <>
                  <select id="gallery-date" className="input h-9" value={dateKey} onChange={(e) => setDateKey(e.target.value)} data-testid="gallery-date">
                    {dateColumns.map((d) => (
                      <option key={`${d.table.id}.${d.column}`} value={encodeDate({ tableId: d.table.id, column: d.column })}>
                        {d.table.name}[{d.column}]{d.table.dateTable?.column === d.column ? ' ✓' : ''}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">{hasDateTable ? t('gallery.dateColumnHint') : t('gallery.noDateTable')}</p>
                </>
              )}
            </div>
          )}
          {kind === 'previous' && (
            <div>
              <label className="label" htmlFor="gallery-period">
                {t('gallery.period')}
              </label>
              <select
                id="gallery-period"
                className="input h-9"
                value={period}
                onChange={(e) => {
                  setPeriod(e.target.value as 'month' | 'quarter' | 'year');
                  setCustomName(null);
                }}
              >
                {(['month', 'quarter', 'year'] as const).map((p) => (
                  <option key={p} value={p}>
                    {t(`gallery.period.${p}`)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {kind === 'moving' && (
            <div>
              <label className="label" htmlFor="gallery-months">
                {t('gallery.months')}
              </label>
              <input
                id="gallery-months"
                type="number"
                min={2}
                max={24}
                className="input h-9 w-32"
                value={months}
                onChange={(e) => {
                  setMonths(Math.max(2, Math.min(24, Number(e.target.value) || 3)));
                  setCustomName(null);
                }}
              />
            </div>
          )}
          {kind === 'share' && (
            <div>
              <label className="label" htmlFor="gallery-scope">
                {t('gallery.scope')}
              </label>
              <select id="gallery-scope" className="input h-9" value={scope} onChange={(e) => setScope(e.target.value as 'selected' | 'all')}>
                <option value="selected">{t('gallery.scope.selected')}</option>
                <option value="all">{t('gallery.scope.all')}</option>
              </select>
            </div>
          )}
          <div>
            <label className="label" htmlFor="gallery-name">
              {t('gallery.name')}
            </label>
            <input id="gallery-name" className="input h-9" value={name} onChange={(e) => setCustomName(e.target.value)} aria-invalid={!!nameError} data-testid="gallery-name" />
            {nameError && name !== '' && <p className="mt-1 text-xs text-[var(--danger)]">{nameError}</p>}
          </div>
          {built && (
            <div>
              <p className="label">{t('gallery.expression')}</p>
              <pre className="overflow-x-auto rounded-md border border-[var(--border)] bg-[var(--canvas)] p-2 font-mono text-xs whitespace-pre-wrap" data-testid="gallery-expression">
                {built.expression}
              </pre>
              {validation && (
                <p className="mt-1 text-sm text-[var(--danger)]" role="alert">
                  {validation}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
