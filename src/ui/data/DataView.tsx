import { useEffect, useState } from 'react';
import { deleteTable, describeIssue, inspectDateTable, loadSample, renameTable, replaceTableSource, rereadTables } from '../../app/actions';
import { runQuery } from '../../app/services';
import { setTeamDialog, useTeamStore } from '../../app/team';
import { useUiStore } from '../../app/uiStore';
import { quoteIdent } from '../../engine/sql';
import { useLocale, useT } from '../../i18n';
import type { Scalar } from '../../model/filters';
import { useModelStore } from '../../model/store';
import { isGeneratedTable, type ColumnMeta, type TableMeta } from '../../model/types';
import { Icon } from '../common/Icon';
import { describeError } from '../errors';
import { formatValue } from '../../visuals/format';
import { DerivedTableDialog } from '../transform/DerivedTableDialog';
import { TransformEditor } from '../transform/TransformEditor';
import { CalendarDialog } from './CalendarDialog';
import { DataGrid, TYPE_ICON } from './DataGrid';
import { DateTableDialog, describeDateTableProblem } from './DateTableDialog';
import { SortByDialog } from './SortByDialog';
import { TypeChangeDialog } from './TypeChangeDialog';

export function DataView() {
  const t = useT();
  const locale = useLocale();
  const tables = useModelStore((s) => s.tables);
  const selectedId = useUiStore((s) => s.selectedTableId);
  const selectTable = useUiStore((s) => s.selectTable);
  const [typeColumn, setTypeColumn] = useState<ColumnMeta | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const [derivedOpen, setDerivedOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const transformTableId = useUiStore((s) => s.transformTableId);
  const openTransform = useUiStore((s) => s.openTransform);
  const table = tables.find((x) => x.id === selectedId) ?? tables[0];
  const editing = tables.find((x) => x.id === transformTableId);

  useEffect(() => {
    if (!selectedId && tables[0]) selectTable(tables[0].id);
  }, [selectedId, tables, selectTable]);

  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]" aria-label={t('data.tables')}>
        <div className="flex items-center justify-between px-3 py-2">
          <h2 className="panel-title">{t('data.tables')}</h2>
          <button type="button" className="btn h-7 px-2 text-xs" onClick={() => document.querySelector<HTMLInputElement>('[data-testid="import-input"]')?.click()}>
            <Icon name="upload" size={14} /> {t('empty.import')}
          </button>
        </div>
        {tables.length > 0 && (
          <div className="flex gap-2 px-3 pb-2">
            <button type="button" className="btn h-7 flex-1 px-2 text-xs" onClick={() => setDerivedOpen(true)} data-testid="new-derived">
              <Icon name="copy" size={14} /> {t('transform.derived')}
            </button>
            <button type="button" className="btn h-7 flex-1 px-2 text-xs" onClick={() => setCalendarOpen(true)} data-testid="new-calendar">
              <Icon name="calendar" size={14} /> {t('calendar.create')}
            </button>
          </div>
        )}
        <ul className="min-h-0 flex-1 overflow-auto px-2 pb-2">
          {tables.map((tb) => (
            <li key={tb.id}>
              <button
                type="button"
                onClick={() => selectTable(tb.id)}
                aria-current={table?.id === tb.id ? 'true' : undefined}
                className={`flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left ${
                  table?.id === tb.id ? 'bg-[var(--selected)]' : 'hover:bg-[var(--hover)]'
                }`}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <Icon
                    name={tb.dateTable || tb.source.format === 'calendar' ? 'calendar' : tb.source.format === 'derived' ? 'copy' : 'table'}
                    size={15}
                    className="text-[var(--text-muted)]"
                    aria-label={tb.dateTable ? t('dateTable.badge', { column: tb.dateTable.column }) : undefined}
                  />
                  {tb.name}
                  {(tb.steps?.length ?? 0) > 0 && <Icon name="wand" size={13} className="text-[var(--text-muted)]" aria-label={t('transform.open')} />}
                  {(tb.stepIssues?.length ?? 0) > 0 && (
                    <span title={describeIssue(tb.stepIssues![0]!)} className="text-[var(--danger)]">
                      <Icon name="alert" size={14} aria-label={t('transform.issueBadge')} />
                    </span>
                  )}
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  {t('data.rows', { n: tb.rowCount.toLocaleString(locale) })} · {t('data.columns', { n: tb.columns.length })}
                </span>
              </button>
            </li>
          ))}
          {tables.length === 0 && <li className="px-2 py-1 text-sm text-[var(--text-muted)]">{t('data.noTables')}</li>}
        </ul>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col" aria-label={table?.name ?? t('nav.data')}>
        {editing ? (
          <TransformEditor key={editing.id} tableId={editing.id} onClose={() => openTransform(null)} />
        ) : table ? (
          <>
            <TableToolbar table={table} showProfile={showProfile} onToggleProfile={() => setShowProfile((v) => !v)} onTransform={() => openTransform(table.id)} />
            <div className="flex min-h-0 flex-1">
              <div className="min-w-0 flex-1 bg-[var(--surface)]">
                <DataGrid table={table} onColumnClick={setTypeColumn} />
              </div>
              {showProfile && <ColumnProfile table={table} />}
            </div>
          </>
        ) : (
          <EmptyState onSample={() => void loadSample()} />
        )}
      </section>
      {typeColumn && table && <TypeChangeDialog table={table} column={typeColumn} onClose={() => setTypeColumn(null)} />}
      {derivedOpen && <DerivedTableDialog onClose={() => setDerivedOpen(false)} />}
      {calendarOpen && <CalendarDialog onClose={() => setCalendarOpen(false)} />}
    </div>
  );
}

function TableToolbar({
  table,
  showProfile,
  onToggleProfile,
  onTransform,
}: {
  table: TableMeta;
  showProfile: boolean;
  onToggleProfile(): void;
  onTransform(): void;
}) {
  const t = useT();
  const locale = useLocale();
  const [name, setName] = useState(table.name);
  const onServer = useTeamStore((s) => s.me !== null);
  const [markOpen, setMarkOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);
  useEffect(() => setName(table.name), [table.name]);
  const tables = useModelStore((s) => s.tables);
  const sourceLabel =
    table.source.format === 'derived'
      ? t('transform.sourceDerived', { name: tables.find((x) => x.id === table.source.baseTableId)?.name ?? '?' })
      : table.source.format === 'calendar'
        ? t('calendar.sourceLabel', {
            table: tables.find((x) => x.id === table.source.calendar?.tableId)?.name ?? '?',
            column: table.source.calendar?.column ?? '?',
          })
        : table.source.database
          ? t(table.source.database.sql ? 'team.db.sourceQuery' : 'team.db.source', { name: table.source.database.sql ? table.source.database.connection : `${table.source.database.connection}, ${table.source.fileName}` })
          : t('data.source', { file: table.source.fileName });
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
      <label className="sr-only" htmlFor="table-name">
        {t('data.rename')}
      </label>
      <input
        id="table-name"
        className="input h-8 w-64 font-semibold"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          if (!renameTable(table.id, name)) setName(table.name);
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <span className="text-xs text-[var(--text-muted)]">
        {t('data.rows', { n: table.rowCount.toLocaleString(locale) })} · {t('data.columns', { n: table.columns.length })} ·{' '}
        {sourceLabel}
      </span>
      {table.dateTable && <DateTableBadge table={table} />}
      <div className="flex-1" />
      <button type="button" className="btn" onClick={() => setMarkOpen(true)} data-testid="mark-date-table">
        <Icon name="calendar" size={15} /> {t('dateTable.mark')}
      </button>
      {markOpen && <DateTableDialog table={table} onClose={() => setMarkOpen(false)} />}
      <button type="button" className="btn" onClick={() => setSortOpen(true)} data-testid="open-sort-by">
        <Icon name="arrowDown" size={15} /> {t('sortBy.open')}
      </button>
      {sortOpen && <SortByDialog table={table} onClose={() => setSortOpen(false)} />}
      <button type="button" className="btn" onClick={onTransform} data-testid="open-transform">
        <Icon name="wand" size={15} /> {t('transform.open')}
      </button>
      {table.source.database && onServer && (
        <button type="button" className="btn" onClick={() => void rereadTables([table.id])} data-testid="reread">
          <Icon name="sync" size={15} /> {t('team.db.reread')}
        </button>
      )}
      {!isGeneratedTable(table) && !(table.source.database && onServer) && (
        <label className="btn cursor-pointer">
          <Icon name="upload" size={15} /> {t('transform.replaceSource')}
          <input
            type="file"
            className="sr-only"
            accept=".csv,.tsv,.txt,.xlsx,.xlsm,.parquet,.json,.ndjson,.jsonl"
            data-testid="replace-source-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void replaceTableSource(table.id, f);
              e.target.value = '';
            }}
          />
        </label>
      )}
      <button type="button" className="btn" aria-pressed={showProfile} onClick={onToggleProfile}>
        <Icon name="sigma" size={15} /> {showProfile ? t('data.hideProfile') : t('data.profile')}
      </button>
      <button type="button" className="btn btn-danger" onClick={() => void deleteTable(table.id)}>
        <Icon name="trash" size={15} /> {t('data.delete')}
      </button>
    </div>
  );
}

/** Status penanda tabel tanggal; diperiksa ulang setiap kali isi tabel berubah. */
function DateTableBadge({ table }: { table: TableMeta }) {
  const t = useT();
  const locale = useLocale();
  const [problem, setProblem] = useState<string | null>(null);
  const column = table.dateTable!.column;
  useEffect(() => {
    let cancelled = false;
    inspectDateTable(table.id, column)
      .then((check) => {
        if (cancelled) return;
        setProblem(check.ok ? null : check.problems.map((p) => describeDateTableProblem(p, t, locale)).join(' '));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [table.id, table.rowCount, table.columns, column, t, locale]);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${problem ? 'bg-[var(--danger-soft)] text-[var(--danger)]' : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'}`}
      title={problem ?? undefined}
      data-testid="date-table-badge"
    >
      <Icon name={problem ? 'alert' : 'calendar'} size={13} />
      {t('dateTable.badge', { column })}
      {problem && <span className="sr-only">{`${t('dateTable.badgeInvalid')}: ${problem}`}</span>}
    </span>
  );
}

interface ProfileRow {
  name: string;
  type: string;
  min: Scalar;
  max: Scalar;
  distinct: Scalar;
  avg: Scalar;
  nullPct: Scalar;
}

const EXACT_LIMIT = 1_000_000;

/** Profil kolom dari SUMMARIZE DuckDB: min, maks, perkiraan nilai unik, rata-rata, dan % kosong. */
function ColumnProfile({ table }: { table: TableMeta }) {
  const t = useT();
  const locale = useLocale();
  const [rows, setRows] = useState<ProfileRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // T15: sampai EXACT_LIMIT baris jumlah nilai unik dihitung persis; di atasnya perkiraan SUMMARIZE.
  const exact = table.rowCount <= EXACT_LIMIT;
  useEffect(() => {
    let cancelled = false;
    setRows(null);
    (async () => {
      const res = await runQuery(
        `SELECT column_name, column_type, CAST(min AS VARCHAR), CAST(max AS VARCHAR), approx_unique, CAST(avg AS VARCHAR), null_percentage FROM (SUMMARIZE ${quoteIdent(table.sqlName)})`,
      );
      const out: ProfileRow[] = res.rows.map(([name, type, min, max, distinct, avg, nullPct]) => ({ name: String(name), type: String(type), min: min!, max: max!, distinct: distinct!, avg: avg!, nullPct: nullPct! }));
      if (exact && out.length) {
        const counts = await runQuery(`SELECT ${out.map((r) => `count(DISTINCT ${quoteIdent(r.name)})`).join(', ')} FROM ${quoteIdent(table.sqlName)}`);
        out.forEach((r, i) => (r.distinct = counts.rows[0]?.[i] ?? r.distinct));
      }
      if (!cancelled) setRows(out);
    })().catch((e: unknown) => !cancelled && setError(describeError(e, t)));
    return () => {
      cancelled = true;
    };
  }, [table.sqlName, table.rowCount, table.columns, exact, t]);

  const fmtAvg = (v: Scalar) => {
    const n = typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(n) ? n.toLocaleString(locale, { maximumFractionDigits: 2 }) : '';
  };
  /** Min/maks dengan format yang sama dengan rata-rata; bilangan bulat tetap persis (BigInt). */
  const fmtRange = (v: Scalar, col: ColumnMeta | undefined) => {
    if (v === null || v === undefined) return '';
    const sv = String(v);
    if (col?.dataType === 'integer' && /^-?\d+$/.test(sv)) return BigInt(sv).toLocaleString(locale);
    if (col?.dataType === 'decimal' && Number.isFinite(Number(sv))) return Number(sv).toLocaleString(locale, { maximumFractionDigits: 6 });
    if (col?.dataType === 'date' || col?.dataType === 'datetime') return formatValue(sv, col.dataType, locale);
    return sv;
  };

  return (
    <aside className="w-[28rem] shrink-0 overflow-auto border-l border-[var(--border)] bg-[var(--surface)] p-3" aria-label={t('data.profile')}>
      <h3 className="panel-title mb-2">{t('data.profile')}</h3>
      {error && <p className="text-sm text-[var(--danger)]">{error}</p>}
      {!rows && !error && <p className="text-sm text-[var(--text-muted)]">{t('common.loading')}</p>}
      {rows && (
        <table className="w-full text-xs">
          <thead className="text-left text-[var(--text-muted)]">
            <tr>
              <th className="py-1 pr-2 font-medium">{t('profile.column')}</th>
              <th className="py-1 pr-2 font-medium">{t('profile.min')}</th>
              <th className="py-1 pr-2 font-medium">{t('profile.max')}</th>
              <th className="py-1 pr-2 text-right font-medium">{t(exact ? 'profile.distinctExact' : 'profile.distinct')}</th>
              <th className="py-1 pr-2 text-right font-medium">{t('profile.avg')}</th>
              <th className="py-1 text-right font-medium">{t('profile.nullPct')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const col = table.columns.find((c) => c.name === r.name);
              const nullPct = Number(r.nullPct ?? 0);
              return (
                <tr key={r.name} className="border-t border-[var(--border)] align-top">
                  <td className="py-1 pr-2 font-medium">
                    <span className="flex items-center gap-1">
                      {col && <Icon name={TYPE_ICON[col.dataType]} size={13} className="text-[var(--text-muted)]" />}
                      {r.name}
                    </span>
                  </td>
                  <td className="max-w-24 truncate py-1 pr-2" title={fmtRange(r.min, col)}>{fmtRange(r.min, col)}</td>
                  <td className="max-w-24 truncate py-1 pr-2" title={fmtRange(r.max, col)}>{fmtRange(r.max, col)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{Number(r.distinct ?? 0).toLocaleString(locale)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{fmtAvg(r.avg)}</td>
                  <td className={`py-1 text-right tabular-nums ${nullPct > 0 ? 'font-semibold text-[var(--warning-text)]' : ''}`}>
                    {nullPct.toLocaleString(locale, { maximumFractionDigits: 2 })}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p className="mt-2 text-xs text-[var(--text-muted)]">{t('profile.note')}</p>
    </aside>
  );
}

export function EmptyState({ onSample }: { onSample(): void }) {
  const t = useT();
  const onServer = useTeamStore((s) => s.me !== null);
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-lg text-center">
        <Icon name="upload" size={40} className="mx-auto mb-3 text-[var(--accent-text)]" />
        <h2 className="mb-2 text-xl font-semibold">{t('empty.title')}</h2>
        <p className="mb-5 text-sm text-[var(--text-secondary)]">{t('empty.desc')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn btn-primary" onClick={() => useUiStore.getState().setView('home')} data-testid="empty-prompt">
            <Icon name="vInsight" size={16} /> {t('empty.prompt')}
          </button>
          <button type="button" className="btn" onClick={() => document.querySelector<HTMLInputElement>('[data-testid="import-input"]')?.click()}>
            <Icon name="upload" size={16} /> {t('empty.import')}
          </button>
          {onServer && (
            <button type="button" className="btn" onClick={() => setTeamDialog('database')} data-testid="empty-database">
              <Icon name="table" size={16} /> {t('team.db.menu')}
            </button>
          )}
          <button type="button" className="btn" onClick={onSample} data-testid="open-sample">
            <Icon name="report" size={16} /> {t('empty.sample')}
          </button>
          <button type="button" className="btn" onClick={() => useUiStore.getState().setTemplateOpen(true)} data-testid="open-templates">
            <Icon name="wand" size={16} /> {t('empty.template')}
          </button>
          <button type="button" className="btn" onClick={() => document.querySelector<HTMLInputElement>('[data-testid="open-report-input"]')?.click()}>
            <Icon name="folder" size={16} /> {t('empty.open')}
          </button>
        </div>
        <p className="mt-6 text-xs text-[var(--text-muted)]">{t('engine.privacy')}</p>
      </div>
    </div>
  );
}
