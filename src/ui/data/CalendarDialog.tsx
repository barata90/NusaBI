import { useEffect, useMemo, useState } from 'react';
import { createCalendarTable } from '../../app/actions';
import { runQuery } from '../../app/services';
import { calendarRange, type CalendarRange } from '../../engine/transform/calendar';
import { useLangStore, useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import type { CalendarSpec } from '../../model/types';
import { Dialog } from '../common/Dialog';
import { describeError } from '../errors';

/** Membuat tabel tanggal dari rentang sebuah kolom tanggal (seperti CALENDAR di DAX). */
export function CalendarDialog({ onClose }: { onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const lang = useLangStore((s) => s.lang);
  const tables = useModelStore((s) => s.tables);
  // Kolom tanggal kandidat, tabel dengan baris terbanyak (biasanya tabel fakta) lebih dulu.
  const options = useMemo(
    () =>
      [...tables]
        .filter((tb) => tb.source.format !== 'calendar')
        .sort((a, b) => b.rowCount - a.rowCount)
        .flatMap((tb) =>
          tb.columns
            .filter((c) => c.dataType === 'date' || c.dataType === 'datetime')
            .map((c) => ({ key: `${tb.id}\u0000${c.name}`, tableId: tb.id, column: c.name, label: `${tb.name}[${c.name}]`, dataType: c.dataType })),
        ),
    [tables],
  );
  const [key, setKey] = useState(options[0]?.key ?? '');
  const [fullYears, setFullYears] = useState(true);
  const [relate, setRelate] = useState(true);
  const [name, setName] = useState(() => {
    const base = t('calendar.defaultName');
    const taken = new Set(tables.map((x) => x.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
  });
  const [range, setRange] = useState<CalendarRange | null>(null);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const choice = options.find((o) => o.key === key);
  const spec: CalendarSpec | null = choice ? { tableId: choice.tableId, column: choice.column, fullYears, locale: lang } : null;

  useEffect(() => {
    let cancelled = false;
    setRange(null);
    setRangeError(null);
    if (!choice) return;
    calendarRange({ query: runQuery }, { tableId: choice.tableId, column: choice.column, fullYears, locale: lang }, tables)
      .then((r) => !cancelled && setRange(r))
      .catch((e: unknown) => !cancelled && setRangeError(describeError(e, t)));
    return () => {
      cancelled = true;
    };
  }, [choice, fullYears, lang, tables, t]);

  const taken = tables.some((x) => x.name.toLowerCase() === name.trim().toLowerCase());
  const nameError = !name.trim() ? t('import.nameEmpty') : taken ? t('import.nameTaken') : null;

  const create = async () => {
    if (!spec || nameError) return;
    setBusy(true);
    const meta = await createCalendarTable(spec, name.trim(), relate);
    setBusy(false);
    if (meta) onClose();
  };

  return (
    <Dialog
      title={t('calendar.title')}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!spec || !!nameError || busy || !!rangeError} onClick={() => void create()} data-testid="calendar-create">
            {t('calendar.createButton')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-[var(--text-secondary)]">{t('calendar.desc')}</p>
        {options.length === 0 ? (
          <p className="rounded-md bg-[var(--warning-soft)] p-2 text-sm text-[var(--warning-text)]" role="alert">
            {t('calendar.noDateColumns')}
          </p>
        ) : (
          <>
            <div>
              <label className="label" htmlFor="cal-name">
                {t('calendar.name')}
              </label>
              <input id="cal-name" className="input h-9" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameError} data-autofocus />
              {nameError && <p className="mt-1 text-xs text-[var(--danger)]">{nameError}</p>}
            </div>
            <div>
              <label className="label" htmlFor="cal-source">
                {t('calendar.source')}
              </label>
              <select id="cal-source" className="input h-9" value={key} onChange={(e) => setKey(e.target.value)} data-testid="calendar-source">
                {options.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-sm" role="status" aria-live="polite" data-testid="calendar-range">
                {rangeError ? (
                  <span className="text-[var(--danger)]">{rangeError}</span>
                ) : range === null ? (
                  <span className="text-[var(--text-muted)]">{t('common.loading')}</span>
                ) : range.start ? (
                  t('calendar.range', { start: range.start, end: range.end ?? '', days: range.days.toLocaleString(locale) })
                ) : (
                  <span className="text-[var(--text-muted)]">{t('calendar.rangeEmpty')}</span>
                )}
              </p>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={fullYears} onChange={(e) => setFullYears(e.target.checked)} />
              <span>
                {t('calendar.fullYears')}
                <span className="block text-xs text-[var(--text-muted)]">{t('calendar.fullYearsHint')}</span>
              </span>
            </label>
            {choice?.dataType === 'date' ? (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={relate} onChange={(e) => setRelate(e.target.checked)} />
                {t('calendar.relate')}
              </label>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">{t('calendar.relateDatetime')}</p>
            )}
            <p className="text-xs text-[var(--text-muted)]">{t('calendar.languageNote')}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
