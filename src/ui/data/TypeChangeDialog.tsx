import { useEffect, useState } from 'react';
import { changeType } from '../../app/actions';
import { browserEngine } from '../../engine/duckdb';
import { chooseDateFormat, countConversionFailures, inspectNumberText } from '../../engine/import/importer';
import { DATE_FORMATS, EXCEL_SERIAL_FORMAT, MONTH_NAME_FORMAT, SPECIAL_DATE_FORMATS } from '../../engine/import/csv';
import { chooseNumberFormat, numberNotes, type NumberFormat, type NumberParse, type NumberStats } from '../../engine/import/numbers';
import { useLocale, useT } from '../../i18n';
import type { Scalar } from '../../model/filters';
import type { ColumnMeta, DataType, TableMeta } from '../../model/types';
import { Dialog } from '../common/Dialog';

const TYPES: DataType[] = ['integer', 'decimal', 'text', 'boolean', 'date', 'datetime'];

type NumberChoice = 'auto' | NumberFormat;

/** Label format tanggal: format strptime apa adanya, format khusus dengan nama yang dapat dibaca. */
export function dateFormatLabel(f: string, t: ReturnType<typeof useT>): string {
  if (f === MONTH_NAME_FORMAT) return t('date.monthNames');
  if (f === EXCEL_SERIAL_FORMAT) return t('date.excelSerial');
  return f;
}

interface Check {
  failures: number;
  sample: Scalar[];
  /** Format tanggal yang dipakai (hasil "Otomatis" atau pilihan pengguna). */
  dateFormat?: string;
  stats: NumberStats | null;
  parse: NumberParse | undefined;
  suggestion: NumberParse | null;
}

/**
 * Ganti tipe kolom dengan pratinjau jumlah nilai yang gagal dikonversi (tidak ada kehilangan diam-diam)
 * dan, untuk teks ke angka, nilai yang maknanya bergantung pada tafsir pemisah ribuan/desimal (T03, T11).
 */
export function TypeChangeDialog({ table, column, onClose }: { table: TableMeta; column: ColumnMeta; onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const [to, setTo] = useState<DataType>(column.dataType === 'other' ? 'text' : column.dataType);
  const [dateFormat, setDateFormat] = useState('');
  const [numberChoice, setNumberChoice] = useState<NumberChoice>('auto');
  const [parens, setParens] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  // Teks memakai format tanggal; angka (mis. serial tanggal Excel yang terbaca sebagai bilangan) hanya serial Excel (T13).
  const numericSource = column.dataType === 'integer' || column.dataType === 'decimal';
  const needsFormat = (to === 'date' || to === 'datetime') && (column.dataType === 'text' || numericSource);
  const numberText = (to === 'integer' || to === 'decimal') && column.dataType === 'text';

  useEffect(() => {
    let cancelled = false;
    setCheck(null);
    if (to === column.dataType) return;
    (async () => {
      let stats: NumberStats | null = null;
      let parse: NumberParse | undefined;
      let suggestion: NumberParse | null = null;
      if (numberText) {
        stats = await inspectNumberText(browserEngine, table.sqlName, column.name);
        if (numberChoice === 'auto') ({ parse, suggestion } = chooseNumberFormat(stats));
        else parse = { format: numberChoice, ...(numberChoice !== 'plain' && parens ? { parens: true } : {}) };
      }
      // T13: "Otomatis" mencoba format tanggal umum, nama bulan, dan serial Excel.
      const usedDate = needsFormat ? (dateFormat || (await chooseDateFormat(browserEngine, table.sqlName, column.name, to))) : undefined;
      const r = await countConversionFailures(browserEngine, table.sqlName, column.name, to, usedDate, parse);
      if (!cancelled) setCheck({ ...r, stats, parse, suggestion, dateFormat: usedDate });
    })().catch(() => !cancelled && setCheck({ failures: -1, sample: [], stats: null, parse: undefined, suggestion: null }));
    return () => {
      cancelled = true;
    };
  }, [to, dateFormat, needsFormat, numberText, numberChoice, parens, table.sqlName, column.name, column.dataType]);

  const apply = async () => {
    setBusy(true);
    await changeType(table.id, column.name, to, needsFormat ? check?.dateFormat : undefined, numberText ? check?.parse : undefined);
    setBusy(false);
    onClose();
  };

  const formatLabel = (p: NumberParse) => t(`number.${p.format}`);
  const notes = check?.stats && check.parse ? numberNotes(check.stats, check.parse) : [];

  return (
    <Dialog
      title={t('data.changeType', { column: column.name })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={to === column.dataType || busy || !check || check.failures < 0} onClick={() => void apply()}>
            {t('data.applyType')}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor="type-select">
            {t('profile.type')}
          </label>
          <select id="type-select" className="input h-9" value={to} onChange={(e) => setTo(e.target.value as DataType)} data-autofocus>
            {TYPES.map((x) => (
              <option key={x} value={x}>
                {t(`type.${x}`)}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{column.sqlType}</p>
        </div>
        {needsFormat && (
          <div>
            <label className="label" htmlFor="date-format">
              {t('data.sourceDateFormat')}
            </label>
            <select id="date-format" className="input h-9" value={dateFormat} onChange={(e) => setDateFormat(e.target.value)}>
              <option value="">{t('import.auto')}</option>
              {(numericSource ? [EXCEL_SERIAL_FORMAT] : [...DATE_FORMATS, ...SPECIAL_DATE_FORMATS]).map((f) => (
                <option key={f} value={f}>
                  {dateFormatLabel(f, t)}
                </option>
              ))}
            </select>
            {!dateFormat && check && (
              <p className="mt-1 text-xs text-[var(--text-muted)]">{t('number.autoResolved', { format: check.dateFormat ? dateFormatLabel(check.dateFormat, t) : 'ISO (yyyy-mm-dd)' })}</p>
            )}
          </div>
        )}
        {numberText && (
          <div className="space-y-1">
            <label className="label" htmlFor="number-format">
              {t('number.format')}
            </label>
            <select id="number-format" className="input h-9" value={numberChoice} onChange={(e) => setNumberChoice(e.target.value as NumberChoice)}>
              <option value="auto">{t('number.auto')}</option>
              <option value="id">{t('number.id')}</option>
              <option value="en">{t('number.en')}</option>
              <option value="plain">{t('number.plain')}</option>
            </select>
            {numberChoice === 'auto' && check?.parse && <p className="text-xs text-[var(--text-muted)]">{t('number.autoResolved', { format: formatLabel(check.parse) })}</p>}
            {numberChoice !== 'auto' && numberChoice !== 'plain' && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={parens} onChange={(e) => setParens(e.target.checked)} />
                {t('number.parens')}
              </label>
            )}
            <p className="text-xs text-[var(--text-muted)]">{t('number.extras')}</p>
          </div>
        )}
        {to !== column.dataType && (
          <div role="status" className="space-y-1 text-sm">
            {!check && <p className="text-[var(--text-muted)]">{t('data.checking')}</p>}
            {check && check.failures === 0 && <p className="text-[var(--accent-text)]">{t('data.typeNoFailures')}</p>}
            {check && check.failures > 0 && (
              <p className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]">
                {t('data.typeFailures', {
                  n: check.failures.toLocaleString(locale),
                  type: t(`type.${to}`),
                  sample: check.sample.map((s) => `"${String(s)}"`).join(', '),
                })}
              </p>
            )}
            {notes.map((n) => (
              <p key={n.kind} className="rounded-md bg-[var(--warning-soft)] p-2 text-[var(--warning-text)]" data-testid="number-note">
                {t(`number.note.${n.kind}`, { n: n.count.toLocaleString(locale), sample: n.examples.map((s) => `"${s}"`).join(', ') })}
              </p>
            ))}
            {check?.suggestion && (
              <p className="flex flex-wrap items-center gap-2">
                <span>{t('number.suggestion', { format: formatLabel(check.suggestion) })}</span>
                <button
                  type="button"
                  className="btn h-7 px-2 text-xs"
                  onClick={() => {
                    setNumberChoice(check.suggestion!.format);
                    setParens(!!check.suggestion!.parens);
                  }}
                >
                  {t('number.useSuggestion')}
                </button>
              </p>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
