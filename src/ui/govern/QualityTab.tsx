import { useEffect, useId, useState } from 'react';
import { runQuery } from '../../app/services';
import { toast } from '../../app/uiStore';
import type { QueryResult } from '../../engine/result';
import { examplesSql, profileSql, readProfile, RULE_KINDS, suggestRules, valuesSql } from '../../govern/quality';
import type { QualityRule, RuleKind, RuleLevel } from '../../govern/types';
import { useQualityResults } from '../../govern/useQuality';
import { foundText, ruleText, ruleWhere, stateOf, summaryText, type RuleState } from '../../govern/words';
import { useLocale, useT } from '../../i18n';
import { isNumericType } from '../../model/types';
import { modelSnapshot, newId, useModelStore } from '../../model/store';
import { localToday } from '../../report/filterPane';
import { formatValue } from '../../visuals/format';
import { Icon } from '../common/Icon';

const MARK: Record<RuleState, { sign: string; className: string }> = {
  ok: { sign: '✓', className: 'gov-ok' },
  note: { sign: '?', className: 'gov-note' },
  stop: { sign: '!', className: 'gov-stop' },
  gone: { sign: '–', className: 'gov-gone' },
};

export function StateMark({ state, text }: { state: RuleState; text?: string }) {
  const t = useT();
  return (
    <span className={`gov-mark ${MARK[state].className}`}>
      <span aria-hidden="true">{MARK[state].sign}</span>
      {text ?? t(`q.state.${state}`)}
    </span>
  );
}

/** Aturan kualitas data: usulan dari isi data, hasilnya, dan contoh baris yang melanggar. */
export function QualityTab() {
  const t = useT();
  const locale = useLocale();
  const model = useModelStore();
  const rules = model.govern.rules;
  const { results, busy, again } = useQualityResults();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const summary = summaryText(rules, results, model, t);

  const suggest = async () => {
    const found: QualityRule[] = [];
    for (const table of model.tables) {
      const profile = readProfile(table, await runQuery(profileSql(table)));
      for (const c of profile.columns) {
        const type = table.columns.find((x) => x.name === c.column)!.dataType;
        if (type === 'text' && c.distinct > 0 && c.distinct <= 14) c.values = (await runQuery(valuesSql(table, c.column))).rows.map((r) => String(r[0]));
      }
      found.push(...suggestRules(table, modelSnapshot(), profile, [...rules, ...found]).map((r) => ({ ...r, id: newId('rule') })));
    }
    if (found.length) model.setGovern((g) => ({ ...g, rules: [...g.rules, ...found] }));
    toast('info', found.length ? t('q.suggested', { n: found.length }) : t('q.suggestNone'));
  };
  const change = (id: string, patch: Partial<QualityRule>) => model.setGovern((g) => ({ ...g, rules: g.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
  const order: Record<RuleState, number> = { stop: 0, gone: 1, note: 2, ok: 3 };
  const rows = rules
    .map((r) => ({ r, x: results.get(r.id) }))
    .map((o) => ({ ...o, state: o.x === undefined ? null : stateOf(o.r, o.x) }))
    .sort((a, b) => (a.state ? order[a.state] : 9) - (b.state ? order[b.state] : 9));

  return (
    <div className="gov-page">
      <p className="gov-lead" data-testid="quality-summary" data-level={summary.level} aria-live="polite">
        {busy && results.size === 0 ? t('common.loading') : summary.text}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => void suggest()} data-testid="suggest-rules">
          <Icon name="wand" size={15} /> {t('q.suggest')}
        </button>
        <button type="button" className="btn" onClick={() => setAdding((v) => !v)} aria-expanded={adding} data-testid="add-rule">
          <Icon name="plus" size={15} /> {t('q.add')}
        </button>
        {rules.length > 0 && (
          <button type="button" className="btn" onClick={again}>
            <Icon name="redo" size={15} /> {t('q.again')}
          </button>
        )}
      </div>
      {adding && <RuleForm onDone={() => setAdding(false)} />}
      {rows.length > 0 && (
        <table className="gov-table" data-testid="rules">
          <thead>
            <tr>
              <th scope="col">{t('q.col.state')}</th>
              <th scope="col">{t('q.col.where')}</th>
              <th scope="col">{t('q.col.rule')}</th>
              <th scope="col">{t('q.col.found')}</th>
              <th scope="col">{t('q.col.level')}</th>
              <th scope="col">
                <span className="sr-only">{t('q.remove')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ r, x, state }) => (
              <RuleRow key={r.id} rule={r} state={state} found={x === undefined ? '' : x === 'gone' ? t('q.found.gone') : foundText(r, x, model, t, locale)} open={open === r.id} canOpen={x !== undefined && x !== 'gone' && x.bad > 0 && !['rows', 'fresh', 'measure'].includes(r.kind)} onOpen={() => setOpen(open === r.id ? null : r.id)} onLevel={(level) => change(r.id, { level })} onRemove={() => model.setGovern((g) => ({ ...g, rules: g.rules.filter((o) => o.id !== r.id) }))} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function RuleRow({ rule, state, found, open, canOpen, onOpen, onLevel, onRemove }: { rule: QualityRule; state: RuleState | null; found: string; open: boolean; canOpen: boolean; onOpen(): void; onLevel(l: RuleLevel): void; onRemove(): void }) {
  const t = useT();
  const locale = useLocale();
  const model = useModelStore();
  const [rows, setRows] = useState<QueryResult | null>(null);
  const typeOf = (name: string) => model.tables.find((x) => x.id === rule.tableId)?.columns.find((c) => c.name === name)?.dataType ?? 'text';
  useEffect(() => {
    if (!open) return;
    const sql = examplesSql(rule, modelSnapshot(), localToday());
    if (sql) void runQuery(sql).then(setRows, () => setRows(null));
  }, [open, rule]);
  return (
    <>
      <tr data-state={state ?? 'busy'}>
        <td>{state && <StateMark state={state} />}</td>
        <td className="font-medium">{ruleWhere(rule, model)}</td>
        <td>{ruleText(rule, model, t, locale)}</td>
        <td className="whitespace-nowrap">
          {canOpen ? (
            <button type="button" className="text-left font-medium text-[var(--accent-text)] underline underline-offset-2" onClick={onOpen} aria-expanded={open}>
              {found}
            </button>
          ) : (
            found
          )}
        </td>
        <td>
          <select className="input h-8 w-auto" value={rule.level} onChange={(e) => onLevel(e.target.value as RuleLevel)} aria-label={t('q.col.level')}>
            <option value="note">{t('q.level.note')}</option>
            <option value="stop">{t('q.level.stop')}</option>
          </select>
        </td>
        <td>
          <button type="button" className="icon-btn" onClick={onRemove} aria-label={t('q.remove')} title={t('q.remove')}>
            <Icon name="trash" size={15} />
          </button>
        </td>
      </tr>
      {open && rows && (
        <tr>
          <td colSpan={6} className="gov-examples">
            <p className="mb-1 text-[13px] font-semibold">{t('q.examples')}</p>
            <table>
              <thead>
                <tr>
                  {rows.columns.map((c) => (
                    <th key={c} scope="col">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j} className={j === 0 ? 'font-semibold' : ''}>
                        {formatValue(v, typeOf(rows.columns[j]!), locale, undefined, t('visual.blank'))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

function RuleForm({ onDone }: { onDone(): void }) {
  const t = useT();
  const id = useId();
  const model = useModelStore();
  const [r, setR] = useState<Partial<QualityRule> & { kind: RuleKind }>({ kind: 'notEmpty', tableId: model.tables[0]?.id, column: model.tables[0]?.columns[0]?.name });
  const [allow, setAllow] = useState('');
  const table = model.tables.find((x) => x.id === r.tableId);
  const column = table?.columns.find((c) => c.name === r.column);
  const fits = (k: RuleKind): boolean => {
    if (k === 'measure') return model.measures.length > 0;
    if (k === 'rows' || !column) return true;
    const type = column.dataType;
    return k === 'range' ? isNumericType(type) : k === 'fresh' || k === 'notFuture' ? type === 'date' || type === 'datetime' : true;
  };
  const number = (key: 'min' | 'max' | 'days', label: Parameters<typeof t>[0]) => (
    <label className="label">
      {t(label)}
      <input type="number" step="any" className="input mt-1 h-9" value={r[key] ?? ''} onChange={(e) => setR({ ...r, [key]: e.target.value === '' ? undefined : Number(e.target.value) })} />
    </label>
  );
  const ready = !!table && (r.kind === 'rows' ? r.min !== undefined : r.kind === 'measure' ? !!r.measureId : !!column) && fits(r.kind) && ((r.kind !== 'range' && r.kind !== 'measure') || r.min !== undefined || r.max !== undefined) && (r.kind !== 'oneOf' || !!r.values?.length) && (r.kind !== 'pattern' || !!r.pattern) && (r.kind !== 'inTable' || !!r.other) && (r.kind !== 'fresh' || r.days !== undefined);
  const save = () => {
    const share = Number(allow) / 100;
    const values = r.values && column && isNumericType(column.dataType) ? r.values.map(Number) : r.values;
    model.setGovern((g) => ({ ...g, rules: [...g.rules, { ...(r as QualityRule), ...(values ? { values } : {}), id: newId('rule'), level: 'stop', ...(r.kind === 'rows' || r.kind === 'measure' ? { column: undefined } : {}), ...(r.kind === 'measure' ? { tableId: model.measures.find((m) => m.id === r.measureId)!.tableId } : {}), ...(share > 0 && share < 1 ? { allow: share } : {}) }] }));
    onDone();
  };
  return (
    <form
      className="grid max-w-4xl grid-cols-2 items-end gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-3 md:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) save();
      }}
      data-testid="rule-form"
    >
      <label className="label">
        {t('q.f.table')}
        <select className="input mt-1 h-9" value={r.tableId} onChange={(e) => setR({ kind: r.kind, tableId: e.target.value, column: model.tables.find((x) => x.id === e.target.value)?.columns[0]?.name })}>
          {model.tables.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <label className="label">
        {t('q.f.kind')}
        <select className="input mt-1 h-9" value={r.kind} onChange={(e) => setR({ kind: e.target.value as RuleKind, tableId: r.tableId, column: r.column })}>
          {RULE_KINDS.filter(fits).map((k) => (
            <option key={k} value={k}>
              {t(`q.kind.${k}`)}
            </option>
          ))}
        </select>
      </label>
      {r.kind === 'measure' && (
        <label className="label">
          {t('q.f.measure')}
          <select className="input mt-1 h-9" value={r.measureId ?? ''} onChange={(e) => setR({ ...r, measureId: e.target.value || undefined })}>
            <option value="" />
            {model.measures.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {r.kind !== 'rows' && r.kind !== 'measure' && (
        <label className="label">
          {t('q.f.column')}
          <select className="input mt-1 h-9" value={r.column} onChange={(e) => setR({ ...r, column: e.target.value })}>
            {table?.columns.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {(r.kind === 'range' || r.kind === 'measure') && number('min', 'q.f.min')}
      {(r.kind === 'range' || r.kind === 'measure') && number('max', 'q.f.max')}
      {r.kind === 'rows' && number('min', 'q.f.rows')}
      {r.kind === 'fresh' && number('days', 'q.f.days')}
      {r.kind === 'pattern' && (
        <label className="label">
          {t('q.f.pattern')}
          <input className="input mt-1 h-9 font-mono" value={r.pattern ?? ''} placeholder="[A-Z]{2}[0-9]{4}" onChange={(e) => setR({ ...r, pattern: e.target.value })} />
        </label>
      )}
      {r.kind === 'oneOf' && (
        <label className="label">
          {t('q.f.values')}
          <textarea className="input mt-1 min-h-20 py-1" value={(r.values ?? []).join('\n')} onChange={(e) => setR({ ...r, values: e.target.value.split('\n').map((x) => x.trimStart()).filter(Boolean) })} />
        </label>
      )}
      {r.kind === 'inTable' && (
        <label className="label">
          {t('q.f.other')}
          <select
            className="input mt-1 h-9"
            value={r.other ? JSON.stringify(r.other) : ''}
            onChange={(e) => setR({ ...r, other: e.target.value ? (JSON.parse(e.target.value) as QualityRule['other']) : undefined })}
          >
            <option value="" />
            {model.tables
              .filter((x) => x.id !== r.tableId)
              .flatMap((x) => x.columns.map((c) => ({ key: JSON.stringify({ tableId: x.id, column: c.name }), name: `${x.name}[${c.name}]` })))
              .map((o) => (
                <option key={o.key} value={o.key}>
                  {o.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {!['rows', 'fresh', 'measure'].includes(r.kind) && (
        <label className="label" htmlFor={`${id}-allow`}>
          {t('q.f.allow')}
          <input id={`${id}-allow`} type="number" min={0} max={100} step="any" className="input mt-1 h-9" value={allow} placeholder="0" onChange={(e) => setAllow(e.target.value)} />
        </label>
      )}
      <button type="submit" className="btn btn-primary h-9" disabled={!ready} data-testid="save-rule">
        {t('q.f.save')}
      </button>
    </form>
  );
}
