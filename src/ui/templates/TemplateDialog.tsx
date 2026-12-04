import { useEffect, useMemo, useState } from 'react';
import { applyTemplate, loadTemplateDemo, templateSourceTables, validateTemplate, type TemplateOutcome } from '../../app/templates';
import { useUiStore } from '../../app/uiStore';
import { DATE_FORMATS, EXCEL_SERIAL_FORMAT, SPECIAL_DATE_FORMATS } from '../../engine/import/csv';
import type { NumberFormat } from '../../engine/import/numbers';
import { useLangStore, useLocale, useT, type TFunction } from '../../i18n';
import { useModelStore } from '../../model/store';
import type { TableMeta } from '../../model/types';
import { TEMPLATES } from '../../templates';
import { sourceTable, suggestMapping, suggestTableColumns } from '../../templates/match';
import { planTemplate, type SkippedItem } from '../../templates/plan';
import type { TemplateColumn, TemplateDef, TemplateMapping, TemplateTable } from '../../templates/types';
import { categoryKey, type ColumnCheck, type Issue, type ValidationResult } from '../../templates/validate';
import { Dialog } from '../common/Dialog';
import { Icon, type IconName } from '../common/Icon';
import { dateFormatLabel } from '../data/TypeChangeDialog';
import { describeError } from '../errors';

const CURRENCIES = ['IDR', 'USD', 'EUR', 'GBP', 'SGD', 'MYR', 'JPY', 'AUD', 'CNY'];

/** Peringatan yang tidak sudah terlihat di kolom status tabel pencocokan. */
const LISTED_WARNINGS = new Set(['conversionFailures', 'timeDropped', 'keyBlanks', 'orphanRows', 'attributeConflicts', 'categoryUnmapped']);

type Step = { kind: 'gallery' } | { kind: 'map'; tpl: TemplateDef; currency?: string } | { kind: 'done'; tpl: TemplateDef; outcome: TemplateOutcome };

export function TemplateDialog() {
  const open = useUiStore((s) => s.templateOpen);
  const setOpen = useUiStore((s) => s.setTemplateOpen);
  if (!open) return null;
  return <TemplateDialogBody onClose={() => setOpen(false)} />;
}

function TemplateDialogBody({ onClose }: { onClose(): void }) {
  const [step, setStep] = useState<Step>({ kind: 'gallery' });
  if (step.kind === 'gallery') return <Gallery onClose={onClose} onPick={(tpl, currency) => setStep({ kind: 'map', tpl, currency })} />;
  if (step.kind === 'map')
    return <MappingStep tpl={step.tpl} currency={step.currency} onClose={onClose} onBack={() => setStep({ kind: 'gallery' })} onDone={(outcome) => setStep({ kind: 'done', tpl: step.tpl, outcome })} />;
  return <DoneStep tpl={step.tpl} outcome={step.outcome} onClose={onClose} />;
}

// -----------------------------------------------------------------------------
// Galeri

function Gallery({ onClose, onPick }: { onClose(): void; onPick(tpl: TemplateDef, currency?: string): void }) {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const hasTables = useModelStore((s) => s.tables.some((x) => x.source.format !== 'calendar' && !x.dateTable));
  const [loading, setLoading] = useState(false);

  const tryDemo = async (tpl: TemplateDef) => {
    setLoading(true);
    const ok = await loadTemplateDemo(tpl);
    setLoading(false);
    if (ok) onPick(tpl, tpl.demo?.currency);
  };

  return (
    <Dialog
      title={t('template.title')}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn" onClick={onClose}>
          {t('common.close')}
        </button>
      }
    >
      <p className="mb-3 text-sm text-[var(--text-secondary)]">{t('template.intro')}</p>
      {!hasTables && <p className="mb-3 rounded-md bg-[var(--accent-soft)] p-2 text-sm">{t('template.noTables')}</p>}
      <ul className="grid gap-3 md:grid-cols-3">
        {TEMPLATES.map((tpl) => (
          <li key={tpl.id} className="card flex flex-col gap-2 p-3" data-testid={`template-${tpl.id}`}>
            <div className="flex items-center gap-2">
              <Icon name={tpl.icon as IconName} size={20} className="text-[var(--accent-text)]" />
              <h3 className="text-base font-semibold">{tpl.name[lang]}</h3>
            </div>
            <p className="text-sm text-[var(--text-secondary)]">{tpl.description[lang]}</p>
            <p className="text-xs text-[var(--text-muted)]">
              {t('template.tables', {
                tables: tpl.tables.map((x) => (x.required ? `${x.name[lang]} (${t('template.required')})` : x.name[lang])).join(', '),
              })}
            </p>
            {tpl.demo && <p className="text-xs text-[var(--text-muted)]">{t('template.demoData', { label: tpl.demo.label[lang] })}</p>}
            <div className="mt-auto flex flex-wrap gap-2 pt-1">
              <button type="button" className="btn btn-primary" disabled={!hasTables || loading} onClick={() => onPick(tpl)}>
                {t('template.useMyData')}
              </button>
              {tpl.demo && (
                <button type="button" className="btn" disabled={loading} onClick={() => void tryDemo(tpl)}>
                  {t('template.tryDemo')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// -----------------------------------------------------------------------------
// Pencocokan kolom

function MappingStep({ tpl, currency, onClose, onBack, onDone }: { tpl: TemplateDef; currency?: string; onClose(): void; onBack(): void; onDone(o: TemplateOutcome): void }) {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const allTables = useModelStore((s) => s.tables);
  const userTables = useMemo(() => templateSourceTables(), [allTables]); // eslint-disable-line react-hooks/exhaustive-deps
  const [mapping, setMapping] = useState<TemplateMapping>(() => ({ ...suggestMapping(tpl, templateSourceTables(), lang), ...(currency ? { currency } : {}) }));
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  // Bahasa antarmuka menentukan nama tabel, kolom, measure, dan halaman.
  useEffect(() => setMapping((m) => (m.locale === lang ? m : { ...m, locale: lang })), [lang]);

  useEffect(() => {
    let cancelled = false;
    setValidation(null);
    setCheckError(null);
    validateTemplate(tpl, mapping)
      .then((v) => !cancelled && setValidation(v))
      .catch((e: unknown) => {
        if (!cancelled) setCheckError(describeError(e, t));
      });
    return () => {
      cancelled = true;
    };
  }, [tpl, mapping, t]);

  // Pratinjau rencana: visual dan measure yang tidak dibuat karena datanya tidak ada.
  const preview = useMemo(() => {
    if (!validation?.ok) return null;
    let n = 0;
    return planTemplate({ tpl, mapping, columns: validation.columns, categories: validation.categories, tables: allTables, relationships: [], measures: [], pageNames: [], newId: (p) => `${p}${++n}` });
  }, [validation, tpl, mapping, allTables]);

  const setSource = (tableId: string, value: string) => {
    setMapping((m) => {
      const source = value === 'none' ? { kind: 'none' as const } : value === 'fromFact' ? { kind: 'fromFact' as const } : { kind: 'table' as const, userTableId: value };
      const next: TemplateMapping = { ...m, tables: { ...m.tables, [tableId]: { source, columns: {} } } };
      next.tables[tableId]!.columns = suggestTableColumns(tpl, next, tableId, allTables);
      // Dimensi yang dibentuk dari tabel ini ikut disarankan ulang.
      for (const d of tpl.tables) {
        if (d.fromFact?.table === tableId && next.tables[d.id]?.source.kind === 'fromFact') {
          next.tables[d.id] = { ...next.tables[d.id]!, columns: suggestTableColumns(tpl, next, d.id, allTables) };
        }
      }
      return next;
    });
  };

  const setColumn = (tableId: string, columnId: string, patch: Partial<TemplateMapping['tables'][string]['columns'][string]>, reset = false) => {
    setMapping((m) => {
      const table = m.tables[tableId]!;
      const prev = table.columns[columnId] ?? { userColumn: null };
      const choice = reset ? { userColumn: prev.userColumn, ...patch } : { ...prev, ...patch };
      const next: TemplateMapping = { ...m, tables: { ...m.tables, [tableId]: { ...table, columns: { ...table.columns, [columnId]: choice } } } };
      // Kunci dimensi yang dibentuk dari fakta mengikuti kolom kunci fakta.
      for (const d of tpl.tables) {
        if (d.fromFact?.table === tableId && d.fromFact.factKey === columnId && d.key && next.tables[d.id]?.source.kind === 'fromFact') {
          const dim = next.tables[d.id]!;
          next.tables[d.id] = { ...dim, columns: { ...dim.columns, [d.key]: { userColumn: choice.userColumn } } };
        }
      }
      return next;
    });
  };

  const apply = async () => {
    if (!validation?.ok) return;
    setApplying(true);
    const outcome = await applyTemplate(tpl, mapping, validation);
    setApplying(false);
    if (outcome) onDone(outcome);
  };

  const listedWarnings = validation?.warnings.filter((w) => LISTED_WARNINGS.has(w.code)) ?? [];

  return (
    <Dialog
      title={t('template.mapTitle', { name: tpl.name[lang] })}
      onClose={onClose}
      wide
      footer={
        <>
          <p className="mr-auto self-center text-xs text-[var(--text-muted)]">{t('template.noUndo')}</p>
          <button type="button" className="btn" onClick={onBack}>
            {t('template.back')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!validation?.ok || applying} onClick={() => void apply()} data-testid="template-apply">
            {t('template.apply')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-[var(--text-secondary)]">{t('template.mapIntro')}</p>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label" htmlFor="template-currency">
              {t('template.currency')}
            </label>
            <select id="template-currency" data-testid="template-currency" className="input h-9 w-28" value={mapping.currency} onChange={(e) => setMapping((m) => ({ ...m, currency: e.target.value }))}>
              {[...new Set([mapping.currency, ...CURRENCIES])].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <p className="pb-2 text-xs text-[var(--text-muted)]">{t('template.languageNote')}</p>
        </div>

        {tpl.tables.map((def) => (
          <TableSection
            key={def.id}
            tpl={tpl}
            def={def}
            mapping={mapping}
            tables={allTables}
            userTables={userTables}
            validation={validation}
            onSource={(v) => setSource(def.id, v)}
            onColumn={(c, patch, reset) => setColumn(def.id, c, patch, reset)}
          />
        ))}

        <section aria-live="polite" className="space-y-2" data-testid="template-issues">
          {checkError && <p className="rounded-md bg-[var(--danger-soft)] p-2 text-sm text-[var(--danger)]">{t('template.checkFailed', { message: checkError })}</p>}
          {!validation && !checkError && <p className="text-sm text-[var(--text-muted)]">{t('template.checking')}</p>}
          {validation && validation.errors.length > 0 && (
            <div className="rounded-md bg-[var(--danger-soft)] p-2 text-sm">
              <p className="font-medium text-[var(--danger)]">{t('template.errors', { n: validation.errors.length })}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {validation.errors.map((e, i) => (
                  <li key={i}>{issueText(e, t)}</li>
                ))}
              </ul>
            </div>
          )}
          {listedWarnings.length > 0 && (
            <div className="rounded-md bg-[var(--warning-soft)] p-2 text-sm text-[var(--warning-text)]">
              <p className="font-medium">{t('template.warnings', { n: listedWarnings.length })}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {listedWarnings.map((w, i) => (
                  <li key={i}>{issueText(w, t)}</li>
                ))}
              </ul>
            </div>
          )}
          {preview && (
            <div className="rounded-md bg-[var(--accent-soft)] p-2 text-sm">
              <p>
                {t('template.preview', {
                  pages: preview.pages.length,
                  visuals: preview.pages.reduce((s, p) => s + p.visuals.length, 0),
                  measures: preview.measures.length,
                  relationships: preview.relationships.length,
                })}
              </p>
              {preview.skipped.length > 0 && <SkippedList items={preview.skipped} />}
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}

function TableSection({
  tpl,
  def,
  mapping,
  tables,
  userTables,
  validation,
  onSource,
  onColumn,
}: {
  tpl: TemplateDef;
  def: TemplateTable;
  mapping: TemplateMapping;
  tables: TableMeta[];
  userTables: TableMeta[];
  validation: ValidationResult | null;
  onSource(value: string): void;
  onColumn(column: string, patch: { userColumn?: string | null; dateFormat?: string; number?: { format: NumberFormat } ; values?: Record<string, string | null> }, reset?: boolean): void;
}) {
  const t = useT();
  const lang = mapping.locale;
  const choice = mapping.tables[def.id] ?? { source: { kind: 'none' as const }, columns: {} };
  const source = choice.source;
  const value = source.kind === 'table' ? source.userTableId : source.kind;
  const src = sourceTable(tpl, mapping, def.id, tables);
  const fact = def.fromFact ? tpl.tables.find((x) => x.id === def.fromFact!.table) : undefined;
  const headingId = `template-table-${def.id}`;

  return (
    <section className="card p-3" aria-labelledby={headingId} data-testid={`template-table-${def.id}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {def.name[lang]}
            <span className="rounded bg-[var(--hover)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">{t(`template.role.${def.role}`)}</span>
            {def.required && <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--accent-text)]">{t('template.required')}</span>}
          </h3>
          <p className="text-xs text-[var(--text-muted)]">{def.description[lang]}</p>
        </div>
        <div className="w-64">
          <label className="label" htmlFor={`${headingId}-source`}>
            {t('template.source')}
          </label>
          <select id={`${headingId}-source`} data-testid={`${headingId}-source`} className="input h-9" value={value} onChange={(e) => onSource(e.target.value)}>
            <option value="none">{t('template.source.none')}</option>
            {userTables.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
            {fact && <option value="fromFact">{t('template.source.fromFact', { table: fact.name[lang] })}</option>}
          </select>
        </div>
      </div>
      {source.kind !== 'none' && src && (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-[var(--text-muted)]">
              <th className="w-1/4 py-1 font-medium">{t('template.col.template')}</th>
              <th className="w-1/3 py-1 font-medium">{t('template.col.yours', { table: src.name })}</th>
              <th className="py-1 font-medium">{t('template.col.status')}</th>
            </tr>
          </thead>
          <tbody>
            {def.columns.map((c) => (
              <ColumnRow
                key={c.id}
                def={def}
                column={c}
                src={src}
                choice={choice.columns[c.id] ?? { userColumn: null }}
                lockedKey={source.kind === 'fromFact' && c.id === def.key}
                check={validation?.columns.find((x) => x.table === def.id && x.column === c.id)}
                issues={[...(validation?.errors ?? []), ...(validation?.warnings ?? [])].filter((x) => x.table === def.id && x.column === c.id)}
                categories={validation?.categories[categoryKey(def.id, c.id)]}
                lang={lang}
                onChange={(patch, reset) => onColumn(c.id, patch, reset)}
              />
            ))}
          </tbody>
        </table>
      )}
      {source.kind === 'table' && validation?.unused[def.id]?.length ? (
        <p className="mt-2 text-xs text-[var(--text-muted)]">{t('template.unused', { columns: validation.unused[def.id]!.join(', ') })}</p>
      ) : null}
    </section>
  );
}

function ColumnRow({
  def,
  column,
  src,
  choice,
  lockedKey,
  check,
  issues,
  categories,
  lang,
  onChange,
}: {
  def: TemplateTable;
  column: TemplateColumn;
  src: TableMeta;
  choice: TemplateMapping['tables'][string]['columns'][string];
  lockedKey: boolean;
  check: ColumnCheck | undefined;
  issues: Issue[];
  categories: ValidationResultCategories | undefined;
  lang: 'id' | 'en';
  onChange(patch: { userColumn?: string | null; dateFormat?: string; number?: { format: NumberFormat }; values?: Record<string, string | null> }, reset?: boolean): void;
}) {
  const t = useT();
  const locale = useLocale();
  const id = `template-col-${def.id}-${column.id}`;
  const userMeta = src.columns.find((c) => c.name === choice.userColumn);
  const numericSource = userMeta?.dataType === 'integer' || userMeta?.dataType === 'decimal';
  const dateText = column.type === 'date' && check?.fit === 'convert' && userMeta && userMeta.dataType !== 'datetime';
  const numberText = column.type === 'number' && check?.fit === 'convert';
  const error = issues.find((x) => ['incompatibleType', 'columnNotFound', 'duplicateColumn', 'requiredMissing', 'categoryEmpty', 'keyMissing', 'keyDuplicates'].includes(x.code));

  return (
    <>
      <tr className="border-t border-[var(--border)] align-top">
        <td className="py-1.5 pr-2">
          <label htmlFor={id} className="font-medium" title={column.description[lang]}>
            {column.name[lang]}
            {column.required && <span className="text-[var(--danger)]"> *</span>}
          </label>
          <p className="text-xs text-[var(--text-muted)]">{column.description[lang]}</p>
        </td>
        <td className="py-1.5 pr-2">
          <select id={id} data-testid={id} className="input h-8" value={choice.userColumn ?? ''} disabled={lockedKey} onChange={(e) => onChange({ userColumn: e.target.value || null }, true)}>
            <option value="">{t('template.column.none')}</option>
            {src.columns.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({t(`type.${c.dataType}`)})
              </option>
            ))}
          </select>
          {dateText && (
            <select
              aria-label={t('data.sourceDateFormat')}
              data-testid={`${id}-date`}
              className="input mt-1 h-8"
              value={choice.dateFormat ?? ''}
              onChange={(e) => onChange({ dateFormat: e.target.value || undefined })}
            >
              <option value="">{t('template.autoFormat', { format: check?.dateFormat ? dateFormatLabel(check.dateFormat, t) : 'ISO (yyyy-mm-dd)' })}</option>
              {(numericSource ? [EXCEL_SERIAL_FORMAT] : [...DATE_FORMATS, ...SPECIAL_DATE_FORMATS]).map((f) => (
                <option key={f} value={f}>
                  {dateFormatLabel(f, t)}
                </option>
              ))}
            </select>
          )}
          {numberText && (
            <select
              aria-label={t('number.format')}
              data-testid={`${id}-number`}
              className="input mt-1 h-8"
              value={choice.number?.format ?? ''}
              onChange={(e) => onChange({ number: e.target.value ? { format: e.target.value as NumberFormat } : undefined })}
            >
              <option value="">{t('template.autoFormat', { format: check?.number ? t(`number.${check.number.format}`) : '…' })}</option>
              <option value="id">{t('number.id')}</option>
              <option value="en">{t('number.en')}</option>
              <option value="plain">{t('number.plain')}</option>
            </select>
          )}
        </td>
        <td className="py-1.5 text-xs" data-testid={`${id}-status`}>
          <ColumnStatus column={column} check={check} error={error} lang={lang} locale={locale} />
        </td>
      </tr>
      {column.categories && categories && categories.length > 0 && (
        <tr>
          <td />
          <td colSpan={2} className="pb-2">
            <p className="mb-1 text-xs text-[var(--text-secondary)]">{t('template.categoryIntro', { column: column.name[lang] })}</p>
            <ul className="grid gap-1 sm:grid-cols-2">
              {categories.map((v) => (
                <li key={v.value} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate" title={v.value}>
                    {v.value} <span className="text-xs text-[var(--text-muted)]">({v.rows.toLocaleString(locale)})</span>
                  </span>
                  <select
                    aria-label={t('template.categoryFor', { value: v.value })}
                    className="input h-7 w-36"
                    value={v.category ?? ''}
                    onChange={(e) => onChange({ values: { ...Object.fromEntries(categories.map((x) => [x.value, x.category])), [v.value]: e.target.value || null } })}
                  >
                    <option value="">{t('template.category.none')}</option>
                    {column.categories!.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.label[lang]}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

type ValidationResultCategories = ValidationResult['categories'][string];

function ColumnStatus({ column, check, error, lang, locale }: { column: TemplateColumn; check: ColumnCheck | undefined; error: Issue | undefined; lang: 'id' | 'en'; locale: string }) {
  const t = useT();
  if (error) return <span className="text-[var(--danger)]">{issueText(error, t)}</span>;
  if (!check) return <span className="text-[var(--text-muted)]">…</span>;
  if (check.state === 'derived') return <span className="text-[var(--accent-text)]">{t('template.status.derived', { rule: column.derive![check.deriveIndex!]!.label[lang] })}</span>;
  if (check.state === 'missing') return <span className="text-[var(--text-muted)]">{t('template.status.missing')}</span>;
  if (check.fit === 'exact') return <span className="text-[var(--accent-text)]">✓ {t('template.status.exact')}</span>;
  return (
    <span className={check.failures ? 'text-[var(--warning-text)]' : 'text-[var(--accent-text)]'}>
      {t('template.status.convert', { type: t(`template.type.${column.type}`) })}
      {check.failures ? ` ${t('template.status.failures', { n: check.failures.toLocaleString(locale), sample: (check.sample ?? []).map((s) => `"${String(s)}"`).join(', ') })}` : ''}
    </span>
  );
}

/** Teks satu galat/peringatan validasi (tipe data diterjemahkan, contoh nilai ditambahkan). */
export function issueText(issue: Issue, t: TFunction): string {
  const params: Record<string, string | number> = { ...issue.params };
  if (typeof params.type === 'string') params.type = t(`type.${params.type}` as never);
  const text = t(`template.issue.${issue.code}`, params);
  return issue.sample?.length ? `${text} ${t('template.sample', { sample: issue.sample.map((s) => `"${String(s)}"`).join(', ') })}` : text;
}

function SkippedList({ items }: { items: SkippedItem[] }) {
  const t = useT();
  return (
    <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs" data-testid="template-skipped">
      {items.map((s, i) => (
        <li key={i}>{skippedText(s, t)}</li>
      ))}
    </ul>
  );
}

export function skippedText(s: SkippedItem, t: TFunction): string {
  const name = s.kind === 'visual' && !s.name && s.visualType ? t(`vt.${s.visualType}`) : s.name;
  const what = t(`template.skip.${s.kind}`, { name, page: s.page ?? '' });
  if (s.missing.length) return `${what} ${t('template.skip.missing', { refs: s.missing.join(', ') })}`;
  if (s.reason) return `${what} ${t('template.skip.reason', { reason: s.kind === 'relationship' ? t(`template.relReason.${s.reason as 'sameTable'}`) : s.reason })}`;
  return `${what} ${t('template.skip.empty')}`;
}

// -----------------------------------------------------------------------------
// Ringkasan

function DoneStep({ tpl, outcome, onClose }: { tpl: TemplateDef; outcome: TemplateOutcome; onClose(): void }) {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  return (
    <Dialog
      title={t('template.doneTitle', { name: tpl.name[lang] })}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose} data-autofocus>
          {t('common.close')}
        </button>
      }
    >
      <div className="space-y-2 text-sm" data-testid="template-done">
        <p>{t('template.done.pages', { pages: outcome.pages.join(', ') || '–' })}</p>
        <p>
          {t('template.done.model', {
            modified: outcome.tables.modified,
            created: outcome.tables.created,
            relationships: outcome.relationships,
            measures: outcome.measures,
          })}
        </p>
        {outcome.inactiveRelationships > 0 && <p className="text-[var(--warning-text)]">{t('template.done.inactive', { n: outcome.inactiveRelationships })}</p>}
        {outcome.issues.length > 0 && (
          <div className="rounded-md bg-[var(--danger-soft)] p-2">
            <p className="font-medium text-[var(--danger)]">{t('template.done.issues')}</p>
            <ul className="mt-1 list-disc pl-5">
              {outcome.issues.flatMap((i) => i.messages.map((m, k) => <li key={`${i.table}-${k}`}>{`${i.table}: ${m}`}</li>))}
            </ul>
          </div>
        )}
        {outcome.skipped.length > 0 && (
          <div className="rounded-md bg-[var(--hover)] p-2">
            <p className="font-medium">{t('template.done.skipped', { n: outcome.skipped.length })}</p>
            <SkippedList items={outcome.skipped} />
          </div>
        )}
        <p className="text-xs text-[var(--text-muted)]">{t('template.done.next')}</p>
      </div>
    </Dialog>
  );
}
