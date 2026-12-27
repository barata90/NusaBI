import { useCallback, useEffect, useMemo, useState } from 'react';
import { importFromDatabase, suggestTableName } from '../../app/actions';
import { previewDatabase, setTeamDialog, team, teamErrorText, type TableInfo } from '../../app/team';
import type { QueryResult } from '../../engine/result';
import { useLocale, useT } from '../../i18n';
import type { DatabaseSource } from '../../model/types';
import { useModelStore } from '../../model/store';
import { Dialog } from '../common/Dialog';

const KIND: Record<string, string> = { postgres: 'PostgreSQL', mysql: 'MySQL', sqlserver: 'SQL Server', oracle: 'Oracle', sqlite: 'SQLite', duckdb: 'DuckDB', folder: 'Folder', web: 'Web', snowflake: 'Snowflake', bigquery: 'BigQuery', databricks: 'Databricks' };
const PREVIEW = 50;
const FIRST = 100_000;

/** Memilih tabel (atau menulis SELECT) di sebuah database, melihat isinya, lalu memasukkannya ke laporan. */
export function DatabaseDialog() {
  const t = useT();
  const locale = useLocale();
  const [connections, setConnections] = useState<Array<{ id: string; title: string; type: string }> | null>(null);
  const [connection, setConnection] = useState('');
  const [tables, setTables] = useState<TableInfo[] | null>(null);
  const [find, setFind] = useState('');
  const [source, setSource] = useState<DatabaseSource | null>(null);
  const [writing, setWriting] = useState(false);
  const [sql, setSql] = useState('SELECT ');
  const [preview, setPreview] = useState<QueryResult | null>(null);
  const [name, setName] = useState('');
  const [all, setAll] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const names = useModelStore((s) => s.tables.map((x) => x.name.toLowerCase()).join('\n'));

  useEffect(() => {
    team<Array<{ id: string; title: string; type: string }>>('GET', '/api/databases').then(
      (c) => {
        setConnections(c);
        setConnection(c[0]?.id ?? '');
      },
      (e: unknown) => setError(teamErrorText(e, t)),
    );
  }, [t]);
  useEffect(() => {
    if (!connection) return;
    let cancelled = false;
    setTables(null);
    setSource(null);
    setError(null);
    team<TableInfo[]>('GET', `/api/databases/${encodeURIComponent(connection)}/tables`).then(
      (x) => !cancelled && setTables(x),
      (e: unknown) => !cancelled && (setTables([]), setError(teamErrorText(e, t))),
    );
    return () => {
      cancelled = true;
    };
  }, [connection, t]);
  // Isi tabel yang dipilih, langsung dari database.
  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    setPreview(null);
    setError(null);
    previewDatabase(source, PREVIEW).then(
      (r) => !cancelled && setPreview(r),
      (e: unknown) => !cancelled && setError(teamErrorText(e, t)),
    );
    return () => {
      cancelled = true;
    };
  }, [source, t]);

  // Awalan hanya ditulis bila tabelnya memang berasal dari beberapa skema.
  const several = useMemo(() => new Set(tables?.map((x) => x.schema)).size > 1, [tables]);
  const label = useCallback((x: TableInfo) => (several && x.schema ? `${x.schema}.${x.name}` : x.name), [several]);
  const shown = useMemo(() => (tables ?? []).filter((x) => label(x).toLowerCase().includes(find.trim().toLowerCase())).slice(0, 400), [tables, find, label]);
  const pick = (x: TableInfo) => {
    setSource({ connection, table: { schema: x.schema, name: x.name } });
    setName(suggestTableName(x.name));
    setAll(x.rows === null || x.rows <= 1_000_000);
  };
  const taken = names.split('\n').includes(name.trim().toLowerCase());
  const run = async () => {
    const made = await importFromDatabase(name.trim(), { ...source!, ...(all ? {} : { limit: FIRST }) });
    if (made) setTeamDialog(null);
  };
  const n = (v: number) => v.toLocaleString(locale);

  return (
    <Dialog
      wide
      title={t('team.db.title')}
      onClose={() => setTeamDialog(null)}
      footer={
        <>
          <button type="button" className="btn" onClick={() => setTeamDialog(null)}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!preview || !name.trim() || taken} onClick={() => void run()} data-testid="db-import">
            {t('team.db.import')}
          </button>
        </>
      }
    >
      {connections?.length === 0 ? (
        <p>{t('team.db.none')}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="space-y-3">
            <div>
              <label className="label" htmlFor="db-connection">
                {t('team.db.connection')}
              </label>
              <select id="db-connection" className="input h-9" value={connection} onChange={(e) => setConnection(e.target.value)}>
                {connections?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title === (KIND[c.type] ?? c.type) ? c.title : `${c.title} (${KIND[c.type] ?? c.type})`}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex rounded-md border border-[var(--border)] p-0.5 text-[13px] font-medium" role="group">
              {[false, true].map((w) => (
                <button key={String(w)} type="button" aria-pressed={writing === w} onClick={() => setWriting(w)} className={`h-7 flex-1 rounded px-2 ${writing === w ? 'bg-[var(--selected)] text-[var(--accent-text)]' : 'text-[var(--text-secondary)]'}`}>
                  {t(w ? 'team.db.query' : 'team.db.tables')}
                </button>
              ))}
            </div>
            {writing ? (
              <div className="space-y-2">
                <textarea className="input h-44 py-2 font-mono text-[13px]" value={sql} onChange={(e) => setSql(e.target.value)} spellCheck={false} aria-label={t('team.db.query')} data-testid="db-sql" />
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setSource({ connection, sql });
                    if (!name) setName(suggestTableName('query'));
                  }}
                  data-testid="db-run"
                >
                  {t('team.db.run')}
                </button>
              </div>
            ) : (
              <>
                {(tables?.length ?? 0) > 10 && <input className="input h-8" type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('team.db.search')} aria-label={t('team.db.search')} />}
                <ul className="max-h-80 overflow-y-auto" data-testid="db-tables">
                  {!tables && !error && <li className="px-2 py-1 text-sm text-[var(--text-muted)]">{t('common.loading')}</li>}
                  {shown.map((x) => {
                    const on = source?.table?.name === x.name && source.table.schema === x.schema;
                    return (
                      <li key={label(x)}>
                        <button type="button" onClick={() => pick(x)} aria-current={on ? 'true' : undefined} className={`w-full rounded-md px-2 py-1.5 text-left ${on ? 'bg-[var(--selected)]' : 'hover:bg-[var(--hover)]'}`}>
                          <span className="block text-sm font-medium break-words">{label(x)}</span>
                          {(x.kind === 'view' || x.rows !== null) && <span className="block text-xs text-[var(--text-muted)]">{x.kind === 'view' ? t('team.db.view') : t('team.db.about', { n: n(x.rows!) })}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
          <div className="min-w-0 space-y-3">
            {error && (
              <p role="alert" className="rounded-md bg-[var(--danger-soft)] px-3 py-2 text-sm text-[var(--danger)]">
                {error}
              </p>
            )}
            {!source && !error && <p className="text-sm text-[var(--text-secondary)]">{t('team.db.pick')}</p>}
            {source && !preview && !error && <p className="text-sm text-[var(--text-muted)]">{t('common.loading')}</p>}
            {preview && (
              <>
                <div className="flex flex-wrap items-end gap-4">
                  <div className="min-w-52 flex-1">
                    <label className="label" htmlFor="db-name">
                      {t('team.db.name')}
                    </label>
                    <input id="db-name" className="input h-9" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={taken} />
                  </div>
                  <div className="min-w-52">
                    <label className="label" htmlFor="db-rows">
                      {t('team.db.rows')}
                    </label>
                    <select id="db-rows" className="input h-9" value={all ? 'all' : 'first'} onChange={(e) => setAll(e.target.value === 'all')}>
                      <option value="all">{t('team.db.rowsAll')}</option>
                      <option value="first">{t('team.db.rowsFirst', { n: n(FIRST) })}</option>
                    </select>
                  </div>
                </div>
                {taken && <p className="text-xs text-[var(--danger)]">{t('import.nameTaken')}</p>}
                <p className="text-xs text-[var(--text-muted)]">{t('team.db.rowsHint')}</p>
                <div className="max-h-80 overflow-auto rounded-md border border-[var(--border)]" data-testid="db-preview">
                  <table className="w-full text-[13px]">
                    <caption className="sr-only">{t('team.db.first', { n: PREVIEW })}</caption>
                    <thead className="sticky top-0 bg-[var(--surface-2)] text-left">
                      <tr>
                        {preview.columns.map((c) => (
                          <th key={c} className="px-2.5 py-1.5 font-semibold whitespace-nowrap">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r, i) => (
                        <tr key={i} className="border-t border-[var(--border)]">
                          {r.map((v, k) => (
                            <td key={k} className={`max-w-56 truncate px-2.5 py-1 ${typeof v === 'number' ? 'text-right tabular-nums' : ''}`} title={v === null ? undefined : String(v)}>
                              {v === null ? '' : String(v)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
