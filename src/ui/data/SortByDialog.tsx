import { useEffect, useState } from 'react';
import { runQuery } from '../../app/services';
import { useLocale, useT } from '../../i18n';
import { readSortByCheck, sortByCheckSql, sortColumnFor } from '../../model/sortBy';
import { useModelStore } from '../../model/store';
import type { TableMeta } from '../../model/types';
import { Dialog } from '../common/Dialog';
import { Icon } from '../common/Icon';
import { describeError } from '../errors';

/**
 * Urutkan kolom menurut kolom lain (*sort by column*). Seperti Power BI, setiap nilai kolom harus
 * memiliki tepat satu nilai kolom pengurut; bila tidak, pengaturan ditolak dengan contoh nilainya.
 */
export function SortByDialog({ table, onClose }: { table: TableMeta; onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const setSortBy = useModelStore((s) => s.setSortBy);
  const first = table.columns.find((c) => table.sortBy?.[c.name]) ?? table.columns[0];
  const [column, setColumn] = useState(first?.name ?? '');
  const [by, setBy] = useState(table.sortBy?.[first?.name ?? ''] ?? '');
  const [check, setCheck] = useState<{ violations: number; samples: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blank = t('data.blank');

  useEffect(() => {
    let cancelled = false;
    setCheck(null);
    setError(null);
    if (!column || !by || by === column) return;
    runQuery(sortByCheckSql(table.sqlName, column, by))
      .then((res) => {
        if (cancelled) return;
        const r = readSortByCheck(res.rows);
        setCheck({ violations: r.violations, samples: r.samples.map((v) => (v === null ? blank : String(v))) });
      })
      .catch((e: unknown) => !cancelled && setError(describeError(e, t)));
    return () => {
      cancelled = true;
    };
  }, [table.sqlName, table.rowCount, column, by, t, blank]);

  const current = Object.keys(table.sortBy ?? {});
  const unchanged = (table.sortBy?.[column] ?? '') === by;
  const canApply = !!column && !unchanged && (!by || (check !== null && check.violations === 0));

  return (
    <Dialog
      title={t('sortBy.title')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canApply}
            onClick={() => {
              setSortBy(table.id, column, by || null);
              onClose();
            }}
            data-testid="sort-by-apply"
          >
            {t('sortBy.apply')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-[var(--text-secondary)]">{t('sortBy.desc')}</p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="sb-column">
              {t('sortBy.column')}
            </label>
            <select
              id="sb-column"
              className="input h-9"
              value={column}
              data-autofocus
              data-testid="sort-by-column"
              onChange={(e) => {
                setColumn(e.target.value);
                setBy(table.sortBy?.[e.target.value] ?? '');
              }}
            >
              {table.columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sb-by">
              {t('sortBy.by')}
            </label>
            <select id="sb-by" className="input h-9" value={by} onChange={(e) => setBy(e.target.value)} data-testid="sort-by-by">
              <option value="">{t('sortBy.self')}</option>
              {table.columns
                .filter((c) => c.name !== column)
                .map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div role="status" aria-live="polite" className="text-sm" data-testid="sort-by-check">
          {error && <p className="text-[var(--danger)]">{error}</p>}
          {by && !check && !error && <p className="text-[var(--text-muted)]">{t('sortBy.checking')}</p>}
          {check && check.violations === 0 && (
            <p className="flex items-center gap-1 text-[var(--accent-text)]">
              <Icon name="check" size={15} /> {t('sortBy.ok', { column, by })}
            </p>
          )}
          {check && check.violations > 0 && (
            <p className="flex items-start gap-1 rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]" role="alert">
              <Icon name="alert" size={15} className="mt-0.5 shrink-0" />
              {t('sortBy.violation', { n: check.violations.toLocaleString(locale), column, by, sample: check.samples.join(', ') })}
            </p>
          )}
        </div>
        <div>
          <h3 className="label">{t('sortBy.current')}</h3>
          {current.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">{t('sortBy.none')}</p>
          ) : (
            <ul className="space-y-1 text-sm" data-testid="sort-by-list">
              {current.map((c) => {
                const valid = !!sortColumnFor(table, c);
                return (
                  <li key={c} className="flex items-center gap-2">
                    <span className="flex-1">
                      {t('sortBy.item', { column: c, by: table.sortBy![c]! })}
                      {!valid && <span className="ml-2 text-xs text-[var(--danger)]">({t('sortBy.missing')})</span>}
                    </span>
                    <button
                      type="button"
                      className="btn h-7 px-2 text-xs"
                      aria-label={t('sortBy.remove', { column: c })}
                      title={t('sortBy.remove', { column: c })}
                      onClick={() => setSortBy(table.id, c, null)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
