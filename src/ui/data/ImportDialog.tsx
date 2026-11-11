import { useEffect, useState } from 'react';
import { formatOf, importFile, previewFile, rejectUnsupported, suggestTableName, type ImportSettings } from '../../app/actions';
import { useUiStore } from '../../app/uiStore';
import { DATE_FORMATS } from '../../engine/import/csv';
import type { ImportPreview, NumberAmbiguity, SheetLayout } from '../../engine/import/importer';
import { useLocale, useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import type { CsvOptions, SourceFormat } from '../../model/types';
import { formatValue } from '../../visuals/format';
import { Dialog } from '../common/Dialog';
import { Icon } from '../common/Icon';
import { describeError, ENCODING_LABEL } from '../errors';
import { TYPE_ICON } from './DataGrid';

/** Dialog impor untuk file terdepan di antrean: opsi format, pratinjau, dan nama tabel. */
export function ImportDialog() {
  const queue = useUiStore((s) => s.importQueue);
  const file = queue[0];
  const format = file ? safeFormatOf(file) : null;
  // Pertahanan kedua (T30): berkas tak didukung yang lolos ke antrean dilewati dengan notifikasi,
  // bukan dilempar saat render.
  useEffect(() => {
    if (file && !format) {
      rejectUnsupported(file);
      useUiStore.getState().shiftImport();
    }
  }, [file, format]);
  if (!file || !format) return null;
  return <ImportDialogInner key={`${file.name}-${file.size}-${file.lastModified}-${queue.length}`} file={file} format={format} remaining={queue.length - 1} />;
}

function safeFormatOf(file: File): SourceFormat | null {
  try {
    return formatOf(file);
  } catch {
    return null;
  }
}

function ImportDialogInner({ file, format: initialFormat, remaining }: { file: File; format: SourceFormat; remaining: number }) {
  const t = useT();
  const locale = useLocale();
  const shift = useUiStore((s) => s.shiftImport);
  const tables = useModelStore((s) => s.tables);
  const [settings, setSettings] = useState<ImportSettings>(() => {
    const format = initialFormat;
    return { name: suggestTableName(file.name), format, csv: format === 'csv' ? {} : undefined, excel: format === 'excel' ? { header: true } : undefined };
  });
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  // Kotak tafsir angka tetap tampil selama pratinjau dimuat ulang setelah pengguna memilih (T02).
  const [ambiguity, setAmbiguity] = useState<NumberAmbiguity | null>(null);
  const [layout, setLayout] = useState<SheetLayout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const optionsKey = JSON.stringify([settings.format, settings.csv, settings.excel]);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setError(null);
    previewFile(file, settings)
      .then((p) => {
        if (cancelled) return;
        setPreview(p);
        setAmbiguity(p.numberAmbiguity ?? null);
        setLayout(p.layout ?? null);
      })
      .catch((e: unknown) => !cancelled && setError(describeError(e, t)));
    return () => {
      cancelled = true;
    };
    // Pratinjau diperbarui hanya bila opsi format berubah, bukan nama tabel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, optionsKey, t]);

  const nameError = !settings.name.trim()
    ? t('import.nameEmpty')
    : tables.some((x) => x.name.toLowerCase() === settings.name.trim().toLowerCase())
      ? t('import.nameTaken')
      : null;

  const setCsv = (patch: Partial<CsvOptions>) => setSettings((s) => ({ ...s, csv: { ...s.csv, ...patch } }));

  const run = async () => {
    setBusy(true);
    // Opsi CSV yang terdeteksi dibekukan agar impor ulang memberi hasil identik.
    const explicit = Object.fromEntries(Object.entries(settings.csv ?? {}).filter(([, v]) => v !== undefined)) as CsvOptions;
    const csv = settings.format === 'csv' && preview?.csvDetected ? { ...preview.csvDetected, ...explicit } : settings.csv;
    // Tata letak hasil deteksi (baris header, baris total) dibekukan agar impor ulang memberi hasil sama.
    const lay = preview?.layout;
    const excel =
      settings.format === 'excel' && lay
        ? { ...settings.excel, headerRow: settings.excel?.headerRow ?? lay.headerRow, ...(lay.totalRow ? { skipTotalRow: settings.excel?.skipTotalRow ?? lay.totalRow.skipped } : {}) }
        : settings.excel;
    const amb = preview?.numberAmbiguity;
    const notices: string[] = [];
    if (amb) notices.push(t(amb.decimalSeparator === ',' ? 'import.ambiguous.doneThousands' : 'import.ambiguous.doneDecimal', { columns: amb.columns.join(', ') }));
    if (lay && lay.headerRow > 1) notices.push(t('import.headerRowSkipped', { row: lay.headerRow }));
    if (lay?.droppedColumns.length) notices.push(t('import.emptyColumnsDropped', { columns: lay.droppedColumns.join(', ') }));
    if (settings.format === 'excel' && lay?.totalRow?.skipped) notices.push(t('import.totalRowSkipped', { label: lay.totalRow.label }));
    const result = await importFile(file, { ...settings, name: settings.name.trim(), csv, excel, notices: notices.length ? notices : undefined });
    setBusy(false);
    if (result) shift();
  };

  const detected = preview?.csvDetected;

  return (
    <Dialog
      wide
      title={t('import.title', { file: file.name })}
      onClose={shift}
      footer={
        <>
          {remaining > 0 && <span className="mr-auto self-center text-xs text-[var(--text-muted)]">{t('import.queue', { n: remaining })}</span>}
          <button type="button" className="btn" onClick={shift}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!preview || !!nameError || busy} onClick={() => void run()} data-testid="import-confirm">
            {busy ? t('import.importing') : t('import.button')}
          </button>
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-[16rem_1fr]">
        <div className="space-y-3">
          <div>
            <label className="label" htmlFor="imp-name">
              {t('import.tableName')}
            </label>
            <input
              id="imp-name"
              className="input h-9"
              value={settings.name}
              onChange={(e) => setSettings((s) => ({ ...s, name: e.target.value }))}
              aria-invalid={!!nameError}
              aria-describedby={nameError ? 'imp-name-err' : undefined}
              data-autofocus
            />
            {nameError && (
              <p id="imp-name-err" className="mt-1 text-xs text-[var(--danger)]">
                {nameError}
              </p>
            )}
          </div>
          {settings.format === 'csv' && (
            <>
              <div>
                <label className="label" htmlFor="imp-delim">
                  {t('import.delimiter')}
                </label>
                <select id="imp-delim" className="input h-9" value={settings.csv?.delimiter ?? ''} onChange={(e) => setCsv({ delimiter: e.target.value || undefined })}>
                  <option value="">{t('import.auto')}</option>
                  <option value=",">{t('import.delimComma')}</option>
                  <option value=";">{t('import.delimSemicolon')}</option>
                  <option value={'\t'}>{t('import.delimTab')}</option>
                  <option value="|">{t('import.delimPipe')}</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="imp-dec">
                  {t('import.decimal')}
                </label>
                <select
                  id="imp-dec"
                  className="input h-9"
                  value={settings.csv?.decimalSeparator ?? ''}
                  onChange={(e) => setCsv({ decimalSeparator: (e.target.value || undefined) as CsvOptions['decimalSeparator'] })}
                >
                  <option value="">{t('import.auto')}</option>
                  <option value=".">{t('import.decimalDot')}</option>
                  <option value=",">{t('import.decimalComma')}</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="imp-date">
                  {t('import.dateFormat')}
                </label>
                <select id="imp-date" className="input h-9" value={settings.csv?.dateFormat ?? ''} onChange={(e) => setCsv({ dateFormat: e.target.value || undefined })}>
                  <option value="">{t('import.auto')}</option>
                  {DATE_FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="imp-enc">
                  {t('import.encoding')}
                </label>
                <select
                  id="imp-enc"
                  className="input h-9"
                  value={settings.csv?.encoding ?? ''}
                  onChange={(e) => setCsv({ encoding: (e.target.value || undefined) as CsvOptions['encoding'] })}
                >
                  <option value="">{t('import.encodingAuto')}</option>
                  {(['utf-8', 'windows-1252', 'latin-1', 'utf-16'] as const).map((enc) => (
                    <option key={enc} value={enc}>
                      {ENCODING_LABEL[enc]}
                    </option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={settings.csv?.header ?? detected?.header ?? true} onChange={(e) => setCsv({ header: e.target.checked })} />
                {t('import.header')}
              </label>
            </>
          )}
          {settings.format === 'excel' && (
            <>
              {preview?.sheets && preview.sheets.length > 0 && (
                <div>
                  <label className="label" htmlFor="imp-sheet">
                    {t('import.sheet')}
                  </label>
                  <select
                    id="imp-sheet"
                    className="input h-9"
                    value={settings.excel?.sheet ?? preview.sheets[0]}
                    onChange={(e) => setSettings((s) => ({ ...s, excel: { ...s.excel, sheet: e.target.value } }))}
                  >
                    {preview.sheets.map((s) => (
                      <option key={s} value={s}>
                        {preview.hiddenSheets?.includes(s) ? t('import.hiddenSheet', { name: s }) : s}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={settings.excel?.header ?? true}
                  onChange={(e) => setSettings((s) => ({ ...s, excel: { ...s.excel, header: e.target.checked } }))}
                />
                {t('import.header')}
              </label>
            </>
          )}
          {layout && (settings.format === 'csv' ? (settings.csv?.header ?? detected?.header ?? true) : (settings.excel?.header ?? true)) && (
            <div className="space-y-1">
              <label className="label" htmlFor="imp-header-row">
                {t('import.headerRow')}
              </label>
              <input
                id="imp-header-row"
                type="number"
                min={1}
                max={1000}
                className="input h-9"
                value={settings.format === 'csv' ? (settings.csv?.skipRows ?? layout.headerRow - 1) + 1 : (settings.excel?.headerRow ?? layout.headerRow)}
                onChange={(e) => {
                  const row = Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1)));
                  if (settings.format === 'csv') setCsv({ skipRows: row - 1, header: true });
                  else setSettings((s) => ({ ...s, excel: { ...s.excel, headerRow: row } }));
                }}
                data-testid="import-header-row"
              />
              {layout.headerRow > 1 && (
                <p className="text-xs text-[var(--text-muted)]">
                  {layout.detectedHeader && `${t('import.headerRowDetected', { row: layout.headerRow })} `}
                  {t('import.headerRowHint', { n: layout.headerRow - 1 })} {t('import.transformHint')}
                </p>
              )}
            </div>
          )}
          {layout?.totalRow && (
            <div className="space-y-1">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={(settings.format === 'csv' ? settings.csv?.skipTotalRow : settings.excel?.skipTotalRow) ?? layout.totalRow.skipped}
                  onChange={(e) => {
                    if (settings.format === 'csv') setCsv({ skipTotalRow: e.target.checked });
                    else setSettings((s) => ({ ...s, excel: { ...s.excel, skipTotalRow: e.target.checked } }));
                  }}
                  data-testid="import-skip-total"
                />
                {t('import.skipTotal', { label: layout.totalRow.label })}
              </label>
              <p className="text-xs text-[var(--text-muted)]">{t('import.skipTotalHint', { columns: layout.totalRow.columns.join(', ') })}</p>
            </div>
          )}
          {layout && layout.droppedColumns.length > 0 && (
            <p className="text-xs text-[var(--text-muted)]">{t('import.emptyColumnsDropped', { columns: layout.droppedColumns.join(', ') })}</p>
          )}
          {ambiguity && settings.format === 'csv' && (
            <fieldset className="space-y-1 rounded-md border border-[var(--warning-text)] bg-[var(--warning-soft)] p-2 text-xs text-[var(--warning-text)]" data-testid="number-ambiguity">
              <legend className="px-1 font-semibold">{t('import.ambiguous.title')}</legend>
              <p>
                {t('import.ambiguous.text', {
                  columns: ambiguity.columns.join(', '),
                  sample: ambiguity.examples.map((x) => `"${x}"`).join(', '),
                })}
              </p>
              {([',', '.'] as const).map((sep) => (
                <label key={sep} className="flex items-start gap-1.5 text-[var(--text-primary)]">
                  <input
                    type="radio"
                    name="imp-ambiguous"
                    className="mt-0.5"
                    checked={(settings.csv?.decimalSeparator ?? ambiguity.decimalSeparator) === sep}
                    onChange={() => setCsv({ decimalSeparator: sep })}
                  />
                  {t(sep === ',' ? 'import.ambiguous.thousands' : 'import.ambiguous.decimal')}
                </label>
              ))}
              {ambiguity.auto && <p>{t(ambiguity.decimalSeparator === ',' ? 'import.ambiguous.defaultSemicolon' : 'import.ambiguous.defaultDot')}</p>}
            </fieldset>
          )}
          {preview?.warnings
            .filter((w) => w.startsWith('bigIntText:'))
            .map((w) => (
              <p key={w} className="rounded-md bg-[var(--warning-soft)] p-2 text-xs text-[var(--warning-text)]" data-testid="import-bigint">
                {t('import.bigIntText', { columns: w.slice('bigIntText:'.length) })}
              </p>
            ))}
          {detected && (
            <p className="text-xs text-[var(--text-muted)]">
              {t('import.detected', {
                delimiter: detected.delimiter === '\t' ? 'Tab' : detected.delimiter,
                decimal: detected.decimalSeparator,
                date: detected.dateFormat ? t('import.detectedDate', { format: detected.dateFormat }) : '',
              })}
              {detected.encoding && t('import.detectedEncoding', { encoding: ENCODING_LABEL[detected.encoding] ?? detected.encoding })}
            </p>
          )}
        </div>
        <div className="min-w-0">
          {error && (
            <p role="alert" className="rounded-md bg-[var(--danger-soft)] p-3 text-sm text-[var(--danger)]">
              {error}
            </p>
          )}
          {!preview && !error && <p className="text-sm text-[var(--text-muted)]">{t('import.reading')}</p>}
          {preview && (
            <>
              <p className="mb-1 text-xs text-[var(--text-muted)]">
                {t('import.preview', { n: preview.rows.length })}. {t('import.typesHint')}
              </p>
              <div className="max-h-[50vh] overflow-auto rounded-md border border-[var(--border)]">
                <table className="min-w-full text-xs">
                  <thead className="sticky top-0 bg-[var(--surface-2)]">
                    <tr>
                      {preview.columns.map((c) => (
                        <th key={c.name} className="border-b border-[var(--border)] px-2 py-1.5 text-left font-semibold whitespace-nowrap">
                          <span className="flex items-center gap-1">
                            <Icon name={TYPE_ICON[c.dataType]} size={13} className="text-[var(--text-muted)]" />
                            {c.name}
                          </span>
                          <span className="font-normal text-[var(--text-muted)]">{t(`type.${c.dataType}`)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r, i) => (
                      <tr key={i} className="border-b border-[var(--border)]">
                        {r.map((v, j) => (
                          <td key={j} className={`px-2 py-1 whitespace-nowrap ${v === null ? 'italic text-[var(--text-muted)]' : ''}`}>
                            {v === null
                              ? t('data.blank')
                              : typeof v === 'number'
                                ? v.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 15 })
                                : formatValue(v, preview.columns[j]?.dataType ?? 'text', locale)}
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
    </Dialog>
  );
}
