import { strToU8, zipSync } from 'fflate';
import { useEffect, useMemo, useRef, useState } from 'react';
import { addQueryTable, download } from '../../app/actions';
import { useRoleStore } from '../../app/role';
import { runQuery } from '../../app/services';
import { toast, useUiStore } from '../../app/uiStore';
import type { QueryResult } from '../../engine/result';
import { quoteIdent } from '../../engine/sql';
import { useLocale, useT } from '../../i18n';
import { labReading } from '../../lab/reading';
import { LAB_LIMIT, labProblem, labSql, pythonScript, starterSql, usedTables } from '../../lab/sql';
import { csvText } from '../../output/csv';
import type { Scalar } from '../../model/filters';
import { useModelStore } from '../../model/store';
import { AutoBadge } from '../../visuals/AutoBadge';
import { useChartEnv } from '../../visuals/chartEnv';
import { formatNumber } from '../../visuals/format';
import { Icon } from '../common/Icon';
import { describeError } from '../errors';

const SHOWN = 300;

/** SQL (Sub-fase 4C): query baca langsung ke semua tabel, tanpa dapat mengubah apa pun. */
export function LabView() {
  const t = useT();
  const locale = useLocale();
  const own = useModelStore((s) => s.tables);
  const limited = useRoleStore((s) => s.tables);
  const tables = limited ?? own;
  const sql = useUiStore((s) => s.labSql);
  const setSql = useUiStore((s) => s.setLabSql);
  const [state, setState] = useState<{ result: QueryResult; ms: number; sql: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const relationships = useModelStore((s) => s.relationships);
  const [current, setCurrent] = useState<string>();
  const starters = useMemo(() => starterSql(own, relationships, current), [own, relationships, current]);
  const env = useChartEnv();

  const run = async (text = sql) => {
    const problem = labProblem(text);
    if (problem) {
      setError(t(`lab.problem.${problem}`));
      return;
    }
    setBusy(true);
    setError(null);
    const start = performance.now();
    try {
      const result = await runQuery(labSql(text, tables));
      setState({ result, ms: performance.now() - start, sql: text });
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setBusy(false);
    }
  };
  // Layar pertama langsung berisi jawaban: contoh query dijalankan bila belum ada yang ditulis.
  const first = useRef(true);
  useEffect(() => {
    if (!first.current || !tables.length) return;
    first.current = false;
    const start = sql.trim() ? sql : (starters.find((s) => s.key === 'top') ?? starters[0])?.sql;
    if (!start) return;
    setSql(start);
    void run(start);
  });
  const insert = (text: string) => {
    const el = area.current;
    if (!el) return;
    const at = el.selectionStart;
    setSql(sql.slice(0, at) + text + sql.slice(el.selectionEnd));
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = at + text.length;
    });
  };
  const allRows = async (text: string) => runQuery(labSql(text, tables, null));
  const toPython = async () => {
    const used = usedTables(sql, tables);
    const files: Record<string, Uint8Array> = { 'analysis.py': strToU8(pythonScript(sql, tables, t('lab.pythonTitle'))), 'query.sql': strToU8(sql) };
    for (const x of used) files[`data/${x.sqlName.replace(/^tbl_/, '')}.csv`] = strToU8(csvText(await runQuery(`SELECT * FROM ${quoteIdent(x.sqlName)}`)));
    download(new Blob([zipSync(files, { level: 6 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), 'nusabi-python.zip');
  };
  const guard = (f: () => Promise<unknown>) => () => void f().catch((e: unknown) => toast('error', describeError(e, t)));
  const { result } = state ?? {};
  const said = useMemo(() => (result ? labReading(result, env) : null), [result, env]);
  const numeric = (j: number) => result!.rows.slice(0, 50).every((r) => r[j] === null || typeof r[j] === 'number');
  const cell = (v: Scalar) => (v === null ? <span className="text-[var(--text-muted)]">null</span> : typeof v === 'number' ? formatNumber(v, locale) : String(v));

  return (
    <div className="grid h-full grid-cols-[230px_minmax(0,1fr)] bg-[var(--surface)]" data-testid="lab-view">
      <aside className="min-h-0 overflow-y-auto border-r border-[var(--border)] p-3 text-sm" aria-label={t('lab.tables')}>
        <h2 className="mb-2 font-semibold">{t('lab.tables')}</h2>
        {tables.map((x) => (
          <details key={x.id} className="mb-1" onToggle={(e) => e.currentTarget.open && setCurrent(x.id)}>
            <summary className={`cursor-pointer rounded px-1 py-0.5 font-medium hover:bg-[var(--hover)] ${current === x.id ? 'text-[var(--accent-text)]' : ''}`}>{x.name}</summary>
            <ul className="ml-3">
              {x.columns.map((c) => (
                <li key={c.name}>
                  <button type="button" className="flex w-full justify-between gap-2 rounded px-1 py-0.5 text-left text-[13px] text-[var(--text-secondary)] hover:bg-[var(--hover)]" onClick={() => insert(quoteIdent(c.name))}>
                    <span className="truncate">{c.name}</span>
                    <span className="text-[12px] text-[var(--text-muted)]">{c.sqlType.toLowerCase()}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </aside>
      <div className="flex min-h-0 flex-col">
        <div className="shrink-0 space-y-2 border-b border-[var(--border)] p-4">
          <p className="text-sm text-[var(--text-secondary)]">{t('lab.intro')}</p>
          <textarea
            ref={area}
            className="input min-h-36 resize-y py-2 font-mono text-sm leading-6"
            spellCheck={false}
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void run();
              }
            }}
            aria-label="SQL"
            data-testid="lab-sql"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={busy || !sql.trim()} data-testid="lab-run">
              <Icon name="chevronRight" size={15} /> {t('lab.run')}
            </button>
            {starters.map((s) => (
              <button
                key={s.key}
                type="button"
                className="btn h-8 text-[13px]"
                onClick={() => {
                  setSql(s.sql);
                  void run(s.sql);
                }}
              >
                {t(`lab.start.${s.key}`)}
              </button>
            ))}
            <span className="flex-1" />
            <button type="button" className="btn h-8 text-[13px]" disabled={!!labProblem(sql)} onClick={guard(toPython)} data-testid="lab-python">
              {t('lab.python')}
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {error && (
            <p role="alert" className="rounded-md bg-[var(--danger-soft)] p-3 font-mono text-[13px] whitespace-pre-wrap text-[var(--danger)]" data-testid="lab-error">
              {error}
            </p>
          )}
          {!error && state && result && (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
                <p className="font-semibold" data-testid="lab-count">
                  {t(result.rows.length > LAB_LIMIT ? 'lab.countMore' : 'lab.count', { n: formatNumber(Math.min(result.rows.length, LAB_LIMIT), locale), ms: formatNumber(Math.round(state.ms), locale) })}
                </p>
                <button type="button" className="btn h-8 text-[13px]" onClick={guard(async () => download(new Blob(['\ufeff', csvText(await allRows(state.sql))], { type: 'text/csv' }), 'hasil.csv'))}>
                  {t('lab.csv')}
                </button>
                <button type="button" className="btn h-8 text-[13px]" onClick={guard(async () => addQueryTable(t('lab.newTable'), labSql(state.sql, tables, null)))} data-testid="lab-table">
                  {t('lab.asTable')}
                </button>
              </div>
              {said && (
                <p className="mb-3 max-w-[90ch] text-[15px] font-medium" data-testid="lab-reading">
                  {said} <AutoBadge changed={said} />
                </p>
              )}
              <table className="lab-result" data-testid="lab-result">
                <thead>
                  <tr>
                    {result.columns.map((c, j) => (
                      <th key={j} scope="col" className={numeric(j) ? 'text-right' : ''}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.slice(0, SHOWN).map((r, i) => (
                    <tr key={i}>
                      {r.map((v, j) => (
                        <td key={j} className={typeof v === 'number' ? 'text-right tabular-nums' : ''}>
                          {cell(v)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {result.rows.length > SHOWN && <p className="mt-2 text-[13px] text-[var(--text-muted)]">{t('lab.first', { n: SHOWN })}</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
