import { useEffect, useState } from 'react';
import { inspectDateTable, markDateTable } from '../../app/actions';
import type { DateTableCheck, DateTableProblem } from '../../engine/transform/calendar';
import { useLocale, useT, type TFunction } from '../../i18n';
import type { TableMeta } from '../../model/types';
import { Dialog } from '../common/Dialog';
import { Icon } from '../common/Icon';
import { describeError } from '../errors';

export function describeDateTableProblem(p: DateTableProblem, t: TFunction, locale: string): string {
  const count = 'count' in p ? p.count.toLocaleString(locale) : '';
  const examples = 'examples' in p ? p.examples.join(', ') : '';
  return t(`dateTable.problem.${p.kind}`, { count, examples });
}

/** Menandai tabel sebagai tabel tanggal setelah kolomnya diperiksa (unik, tanpa BLANK, kontinu). */
export function DateTableDialog({ table, onClose }: { table: TableMeta; onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const dateColumns = table.columns.filter((c) => c.dataType === 'date' || c.dataType === 'datetime');
  const [column, setColumn] = useState(table.dateTable?.column ?? dateColumns[0]?.name ?? '');
  const [check, setCheck] = useState<DateTableCheck | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setCheck(null);
    setError(null);
    if (!column) return;
    inspectDateTable(table.id, column)
      .then((c) => !cancelled && setCheck(c))
      .catch((e: unknown) => !cancelled && setError(describeError(e, t)));
    return () => {
      cancelled = true;
    };
  }, [table.id, table.rowCount, column, t]);

  const apply = async () => {
    const result = await markDateTable(table.id, column);
    if (result?.ok) onClose();
    else if (result) setCheck(result);
  };

  return (
    <Dialog
      title={t('dateTable.title')}
      onClose={onClose}
      footer={
        <>
          {table.dateTable && (
            <button
              type="button"
              className="btn mr-auto"
              onClick={() => {
                void markDateTable(table.id, null);
                onClose();
              }}
              data-testid="date-table-unmark"
            >
              {t('dateTable.unmark')}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!check?.ok} onClick={() => void apply()} data-testid="date-table-apply">
            {t('dateTable.apply')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-[var(--text-secondary)]">{t('dateTable.desc')}</p>
        {table.dateTable && <p className="text-sm">{t('dateTable.currentMark', { column: table.dateTable.column })}</p>}
        {dateColumns.length === 0 ? (
          <p className="rounded-md bg-[var(--warning-soft)] p-2 text-sm text-[var(--warning-text)]" role="alert">
            {t('dateTable.noColumns')}
          </p>
        ) : (
          <div>
            <label className="label" htmlFor="dt-column">
              {t('dateTable.column')}
            </label>
            <select id="dt-column" className="input h-9" value={column} onChange={(e) => setColumn(e.target.value)} data-autofocus data-testid="date-table-column">
              {dateColumns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div role="status" aria-live="polite" className="text-sm" data-testid="date-table-check">
          {error && <p className="text-[var(--danger)]">{error}</p>}
          {column && !check && !error && <p className="text-[var(--text-muted)]">{t('dateTable.checking')}</p>}
          {check?.ok && (
            <div className="space-y-1">
              <p className="flex items-center gap-1 text-[var(--accent-text)]">
                <Icon name="check" size={15} />
                {t('dateTable.ok', { rows: check.rows.toLocaleString(locale), start: check.start ?? '', end: check.end ?? '' })}
              </p>
              {check.partialYears && <p className="text-xs text-[var(--text-muted)]">{t('dateTable.partialYears')}</p>}
            </div>
          )}
          {check && !check.ok && (
            <ul className="space-y-1 rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]">
              {check.problems.map((p) => (
                <li key={p.kind} className="flex items-start gap-1">
                  <Icon name="alert" size={15} className="mt-0.5 shrink-0" />
                  {describeDateTableProblem(p, t, locale)}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
