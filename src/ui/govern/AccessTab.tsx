import { useEffect, useState } from 'react';
import { saveRoleFile } from '../../app/actions';
import { roleRows, useRoleStore, viewAsRole } from '../../app/role';
import { runQuery } from '../../app/services';
import { toast, useUiStore } from '../../app/uiStore';
import { quoteIdent } from '../../engine/sql';
import type { AccessRole } from '../../govern/types';
import { useLocale, useT } from '../../i18n';
import type { Scalar } from '../../model/filters';
import type { TableMeta } from '../../model/types';
import { newId, useModelStore } from '../../model/store';
import { formatNumber } from '../../visuals/format';
import { Icon } from '../common/Icon';
import { describeError } from '../errors';

/** Siapa melihat apa: baris yang boleh dilihat setiap peran, dan berkas yang hanya berisi baris itu. */
export function AccessTab() {
  const t = useT();
  const model = useModelStore();
  const roles = model.govern.roles;
  const change = (id: string, f: (r: AccessRole) => AccessRole) => model.setGovern((g) => ({ ...g, roles: g.roles.map((r) => (r.id === id ? f(r) : r)) }));
  const first = () => {
    const table = model.tables.find((x) => x.columns.some((c) => c.dataType === 'text')) ?? model.tables[0]!;
    return { tableId: table.id, column: (table.columns.find((c) => c.dataType === 'text') ?? table.columns[0]!).name, values: [] };
  };
  return (
    <div className="gov-page">
      <p className="gov-lead">{roles.length ? t('acc.intro') : t('acc.empty')}</p>
      <div>
        <button type="button" className="btn btn-primary" onClick={() => model.setGovern((g) => ({ ...g, roles: [...g.roles, { id: newId('role'), name: t('acc.newName', { n: g.roles.length + 1 }), rules: [first()] }] }))} data-testid="add-role">
          <Icon name="plus" size={15} /> {t('acc.add')}
        </button>
      </div>
      <ul className="space-y-6">
        {roles.map((r) => (
          <RoleCard key={r.id} role={r} onChange={(f) => change(r.id, f)} onRemove={() => model.setGovern((g) => ({ ...g, roles: g.roles.filter((x) => x.id !== r.id) }))} onAddRule={() => change(r.id, (x) => ({ ...x, rules: [...x.rules, first()] }))} />
        ))}
      </ul>
    </div>
  );
}

function RoleCard({ role, onChange, onRemove, onAddRule }: { role: AccessRole; onChange(f: (r: AccessRole) => AccessRole): void; onRemove(): void; onAddRule(): void }) {
  const t = useT();
  const locale = useLocale();
  const tables = useModelStore((s) => s.tables);
  const setView = useUiStore((s) => s.setView);
  const active = useRoleStore((s) => s.role?.id === role.id);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof roleRows>>>({ limited: [], whole: [] });
  useEffect(() => {
    let cancelled = false;
    roleRows(role).then(
      (r) => !cancelled && setRows(r),
      () => !cancelled && setRows({ limited: [], whole: [] }),
    );
    return () => {
      cancelled = true;
    };
  }, [role, tables]);
  const n = (v: number) => formatNumber(v, locale);
  const rule = (i: number, patch: Partial<AccessRole['rules'][number]>) => onChange((r) => ({ ...r, rules: r.rules.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  return (
    <li className="border-t-2 border-[var(--text-primary)] pt-3" data-testid="role">
      <div className="flex flex-wrap items-center gap-2">
        <input className="input h-9 w-64 text-base font-semibold" value={role.name} aria-label={t('acc.name')} onChange={(e) => onChange((r) => ({ ...r, name: e.target.value }))} />
        <button
          type="button"
          className="btn"
          aria-pressed={active}
          onClick={() =>
            void viewAsRole(active ? null : role).then(
              () => !active && setView('report'),
              (e: unknown) => toast('error', describeError(e, t)),
            )
          }
          data-testid="view-as"
        >
          <Icon name="eye" size={15} /> {active ? t('acc.stop') : t('acc.view')}
        </button>
        <button type="button" className="btn" onClick={() => void saveRoleFile(role)} data-testid="save-role">
          <Icon name="download" size={15} /> {t('acc.save')}
        </button>
        <button type="button" className="icon-btn" onClick={onRemove} aria-label={t('acc.remove')} title={t('acc.remove')}>
          <Icon name="trash" size={15} />
        </button>
      </div>
      <div className="mt-3 space-y-3">
        {role.rules.map((r, i) => {
          const table = tables.find((x) => x.id === r.tableId);
          return (
            <div key={i} className="grid max-w-5xl grid-cols-[180px_200px_minmax(0,1fr)_auto] items-start gap-3">
              <select className="input h-9" value={r.tableId} aria-label={t('q.f.table')} onChange={(e) => rule(i, { tableId: e.target.value, column: tables.find((x) => x.id === e.target.value)!.columns[0]!.name, values: [] })}>
                {tables.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <select className="input h-9" value={r.column} aria-label={t('q.f.column')} onChange={(e) => rule(i, { column: e.target.value, values: [] })}>
                {table?.columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              {table && <Values table={table} column={r.column} chosen={r.values} onChange={(values) => rule(i, { values })} />}
              <button type="button" className="icon-btn" onClick={() => onChange((x) => ({ ...x, rules: x.rules.filter((_, j) => j !== i) }))} aria-label={t('q.remove')} disabled={role.rules.length < 2}>
                <Icon name="x" size={15} />
              </button>
            </div>
          );
        })}
        <button type="button" className="text-sm font-semibold text-[var(--accent-text)] underline underline-offset-2" onClick={onAddRule}>
          {t('acc.addRule')}
        </button>
      </div>
      {rows.limited.length > 0 && (
        <div className="mt-3 max-w-5xl space-y-1 text-sm text-[var(--text-secondary)]" data-testid="role-rows">
          <p>
            <b className="text-[var(--text-primary)]">{t('acc.left')}:</b> {rows.limited.map((x) => `${x.table.name} ${t('acc.leftRow', { n: n(x.left), all: n(x.all) })}`).join('; ')}
          </p>
          {rows.whole.length > 0 && (
            <p className="rounded-md bg-[var(--warning-soft)] px-2 py-1 text-[var(--warning-text)]">{t('acc.whole', { tables: rows.whole.map((x) => x.name).join(', ') })}</p>
          )}
        </div>
      )}
    </li>
  );
}

/** Pilihan nilai sebuah kolom; yang dipilih tampil lebih dulu. */
function Values({ table, column, chosen, onChange }: { table: TableMeta; column: string; chosen: Scalar[]; onChange(v: Scalar[]): void }) {
  const t = useT();
  const [values, setValues] = useState<Scalar[]>([]);
  const [find, setFind] = useState('');
  useEffect(() => {
    let cancelled = false;
    void runQuery(`SELECT DISTINCT ${quoteIdent(column)} FROM ${quoteIdent(table.sqlName)} WHERE ${quoteIdent(column)} IS NOT NULL ORDER BY 1 LIMIT 500`).then((r) => !cancelled && setValues(r.rows.map((x) => x[0] ?? null)), () => undefined);
    return () => {
      cancelled = true;
    };
  }, [table.sqlName, column]);
  const on = new Set(chosen.map(String));
  const shown = [...values].filter((v) => !find || String(v).toLowerCase().includes(find.toLowerCase())).sort((a, b) => Number(on.has(String(b))) - Number(on.has(String(a))));
  return (
    <fieldset>
      <legend className="sr-only">{t('acc.values')}</legend>
      {values.length > 20 && <input className="input mb-1 h-8" type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label={t('cat.search')} />}
      <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
        {shown.slice(0, 120).map((v) => (
          <label key={String(v)} className={`cursor-pointer rounded-md border px-2 py-1 text-[13px] ${on.has(String(v)) ? 'border-[var(--accent)] bg-[var(--selected)] font-semibold' : 'border-[var(--border-strong)]'}`}>
            <input type="checkbox" className="sr-only" checked={on.has(String(v))} onChange={() => onChange(on.has(String(v)) ? chosen.filter((x) => String(x) !== String(v)) : [...chosen, v])} />
            {String(v)}
          </label>
        ))}
      </div>
      {chosen.length === 0 && <p className="mt-1 text-[13px] text-[var(--danger)]">{t('acc.none')}</p>}
    </fieldset>
  );
}
