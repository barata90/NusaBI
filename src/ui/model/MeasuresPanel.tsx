import { useEffect, useMemo, useRef, useState } from 'react';
import { deleteMeasure } from '../../app/actions';
import { saveMeasure } from '../../app/measures';
import { runQuery } from '../../app/services';
import { toast, useUiStore } from '../../app/uiStore';
import { columnRefText, FUNCTION_SIGNATURES, measureRefText, MeasureCompiler } from '../../engine/measure/compiler';
import { MeasureError } from '../../engine/measure/errors';
import { useLocale, useT } from '../../i18n';
import type { Scalar } from '../../model/filters';
import { QueryPlanner } from '../../model/planner';
import { newId, useModelStore } from '../../model/store';
import type { FormatKind, FormatSpec, Measure } from '../../model/types';
import { formatValue } from '../../visuals/format';
import { Icon } from '../common/Icon';
import { describeError, describeMeasureError } from '../errors';
import { QuickMeasureDialog } from './QuickMeasureDialog';

export function MeasuresPanel() {
  const t = useT();
  const measures = useModelStore((s) => s.measures);
  const tables = useModelStore((s) => s.tables);
  const editingId = useUiStore((s) => s.measureEditorId);
  const editMeasure = useUiStore((s) => s.editMeasure);
  const editing = editingId === 'new' ? null : measures.find((m) => m.id === editingId);
  const [galleryOpen, setGalleryOpen] = useState(false);

  return (
    <aside className="flex w-[30rem] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)]" aria-labelledby="measure-title">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-4 py-3">
        <h2 id="measure-title" className="text-base font-semibold">
          {t('measure.title')}
        </h2>
        <div className="flex-1" />
        <button type="button" className="btn" onClick={() => setGalleryOpen(true)} disabled={tables.length === 0} data-testid="open-gallery">
          <Icon name="wand" size={15} /> {t('gallery.open')}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => editMeasure('new')} disabled={tables.length === 0} data-testid="new-measure">
          <Icon name="plus" size={15} /> {t('measure.new')}
        </button>
      </div>
      <div className="max-h-56 shrink-0 overflow-auto border-b border-[var(--border)] px-2 py-2">
        {measures.length === 0 && <p className="px-2 text-sm text-[var(--text-muted)]">{t('measure.empty')}</p>}
        <ul>
          {measures.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => editMeasure(m.id)}
                aria-current={editingId === m.id ? 'true' : undefined}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm ${editingId === m.id ? 'bg-[var(--selected)]' : 'hover:bg-[var(--hover)]'}`}
              >
                <Icon name="sigma" size={15} className="shrink-0 text-[var(--accent-text)]" />
                <span className="truncate font-medium">{m.name}</span>
                <span className="ml-auto truncate font-mono text-xs text-[var(--text-muted)]">{m.expression.slice(0, 40)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {galleryOpen && <QuickMeasureDialog onClose={() => setGalleryOpen(false)} />}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {editingId ? (
          <MeasureEditor key={editingId} measure={editing ?? null} />
        ) : (
          <p className="text-sm text-[var(--text-muted)]">{t('measure.select')}</p>
        )}
      </div>
    </aside>
  );
}

const FORMAT_KINDS = ['auto', 'number', 'currency', 'percent'] as const;

function MeasureEditor({ measure }: { measure: Measure | null }) {
  const t = useT();
  const locale = useLocale();
  const model = useModelStore();
  const editMeasure = useUiStore((s) => s.editMeasure);
  const [id] = useState(() => measure?.id ?? newId('msr'));
  const [name, setName] = useState(measure?.name ?? '');
  const [tableId, setTableId] = useState(measure?.tableId ?? model.tables[0]?.id ?? '');
  const [expression, setExpression] = useState(measure?.expression ?? '');
  const [format, setFormat] = useState<FormatSpec>(measure?.format ?? { kind: 'auto' });
  const [description, setDescription] = useState(measure?.description ?? '');
  const [parameter, setParameter] = useState(measure?.parameter);
  const [debounced, setDebounced] = useState(expression);
  const [preview, setPreview] = useState<{ value: Scalar; type: string } | null>(null);
  // T22: ekspresi yang lolos kompilasi tetapi gagal saat dijalankan (mis. SQRT(-1)) ditampilkan sebagai galat.
  const [runError, setRunError] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(expression), 250);
    return () => clearTimeout(timer);
  }, [expression]);

  // Validasi langsung: kompilasi terhadap model dengan measure ini diganti versi draf.
  const validation = useMemo(() => {
    if (!debounced.trim()) return null;
    const draft: Measure = { id, name: name || '__draft__', tableId, expression: debounced, format };
    const measures = [...model.measures.filter((m) => m.id !== id), draft];
    const compiler = new MeasureCompiler({ tables: model.tables, relationships: model.relationships, measures });
    try {
      const compiled = compiler.compileMeasure(draft);
      const sql = new QueryPlanner(compiler.graph).plan({ keys: [], measures: [compiled], filters: [] }).sql;
      return { ok: true as const, sql, type: compiled.type };
    } catch (e) {
      if (e instanceof MeasureError) return { ok: false as const, error: e };
      return { ok: false as const, message: describeError(e, t) };
    }
  }, [debounced, id, name, tableId, format, model.measures, model.tables, model.relationships, t]);

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setRunError(null);
    if (!validation?.ok) return;
    runQuery(validation.sql)
      .then((res) => !cancelled && setPreview({ value: res.rows[0]?.[0] ?? null, type: validation.type }))
      .catch((e: unknown) => !cancelled && setRunError(t('measure.runFailed', { message: describeError(e, t) })));
    return () => {
      cancelled = true;
    };
  }, [validation, model.dataVersion, t]);

  const nameError = !name.trim()
    ? t('measure.nameEmpty')
    : model.measures.some((m) => m.id !== id && m.name.toLowerCase() === name.trim().toLowerCase())
      ? t('measure.nameTaken')
      : null;

  const save = () => {
    if (nameError || !validation?.ok || runError || badParameter) return;
    // Aturan kelompok kecil dan tanda tersembunyi tetap melekat pada measure yang disunting.
    const { description: _before, parameter: _was, ...kept } = measure ?? ({} as Partial<Measure>);
    saveMeasure({ ...kept, id, name: name.trim(), tableId, expression, format, ...(description.trim() ? { description: description.trim() } : {}), ...(parameter ? { parameter } : {}) });
    editMeasure(id);
    toast('success', t('measure.saved', { name: name.trim() }));
  };

  // Penggeser skenario hanya memuat satu angka, di dalam rentangnya.
  const single = expression.trim() !== '' && Number.isFinite(Number(expression));
  const badParameter = !!parameter && (!single || !(parameter.min < parameter.max) || !(parameter.step > 0));

  const insert = (text: string) => {
    const el = textRef.current;
    if (!el) return setExpression((e) => e + text);
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const next = expression.slice(0, start) + text + expression.slice(end);
    setExpression(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = start + text.length;
    });
  };

  const errorInfo = validation && !validation.ok && 'error' in validation ? validation.error : null;
  // T23: ekspresi kosong diberi pesan, bukan tombol simpan yang nonaktif tanpa alasan.
  const errorMessage = errorInfo
    ? describeMeasureError(errorInfo, t)
    : validation && !validation.ok
      ? validation.message
      : runError ?? (!debounced.trim() && !expression.trim() ? t('measure.expressionRequired') : null);
  // Posisi galat ditampilkan sebagai baris/kolom dengan bagian yang salah ditandai.
  const errorLocation = useMemo(() => {
    if (!errorInfo) return null;
    const before = debounced.slice(0, errorInfo.span.start);
    const lineStart = before.lastIndexOf('\n') + 1;
    const lineEndIdx = debounced.indexOf('\n', errorInfo.span.start);
    const lineEnd = lineEndIdx < 0 ? debounced.length : lineEndIdx;
    const line = debounced.slice(lineStart, lineEnd);
    const s = errorInfo.span.start - lineStart;
    const e = Math.max(s + 1, Math.min(errorInfo.span.end - lineStart, line.length));
    return { line, s, e, col: s + 1, row: before.split('\n').length };
  }, [errorInfo, debounced]);

  const refs = useMemo(
    () => [
      ...model.measures.filter((m) => m.id !== id).map((m) => ({ label: `[${m.name}]`, text: measureRefText(m.name) })),
      ...model.tables.flatMap((tb) => tb.columns.map((c) => ({ label: `${tb.name}[${c.name}]`, text: columnRefText(tb.name, c.name) }))),
    ],
    [model.measures, model.tables, id],
  );

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor="m-name">
            {t('measure.name')}
          </label>
          <input id="m-name" className="input h-9" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameError} data-autofocus />
          {nameError && name !== '' && <p className="mt-1 text-xs text-[var(--danger)]">{nameError}</p>}
        </div>
        <div>
          <label className="label" htmlFor="m-table">
            {t('measure.homeTable')}
          </label>
          <select id="m-table" className="input h-9" value={tableId} onChange={(e) => setTableId(e.target.value)}>
            {model.tables.map((tb) => (
              <option key={tb.id} value={tb.id}>
                {tb.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="label mb-0" htmlFor="m-expr">
            {t('measure.expression')}
          </label>
          <select
            className="input h-7 w-56 text-xs"
            aria-label={t('measure.insert')}
            value=""
            onChange={(e) => {
              if (e.target.value) insert(e.target.value);
            }}
          >
            <option value="">{t('measure.insert')}…</option>
            {refs.map((r) => (
              <option key={r.label} value={r.text}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <textarea
          id="m-expr"
          ref={textRef}
          className="input min-h-28 py-2 font-mono text-sm leading-5"
          spellCheck={false}
          value={expression}
          onChange={(e) => setExpression(e.target.value)}
          placeholder={t('measure.help')}
          aria-invalid={!!errorMessage}
          aria-describedby="m-expr-status"
          data-testid="measure-expression"
        />
        <div id="m-expr-status" role="status" aria-live="polite" className="mt-1 text-sm">
          {errorMessage && (
            <div className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]" data-testid="measure-error">
              <p>
                {errorMessage}
                {errorLocation && <span className="text-xs"> ({t('measure.position', { pos: `${errorLocation.row}:${errorLocation.col}` })})</span>}
              </p>
              {errorLocation && (
                <pre className="mt-1 overflow-x-auto font-mono text-xs whitespace-pre text-[var(--text-primary)]">
                  {errorLocation.line.slice(0, errorLocation.s)}
                  <mark className="rounded bg-[var(--danger)] px-0.5 text-white">{errorLocation.line.slice(errorLocation.s, errorLocation.e) || ' '}</mark>
                  {errorLocation.line.slice(errorLocation.e)}
                </pre>
              )}
            </div>
          )}
          {validation?.ok && !runError && (
            <p className="text-[var(--accent-text)]" data-testid="measure-valid">
              ✓ {t('measure.valid')}
              {preview && (
                <span className="ml-2 text-[var(--text-secondary)]">
                  · {t('measure.preview')}:{' '}
                  <strong className="text-[var(--text-primary)]" data-testid="measure-preview">
                    {formatValue(preview.value, preview.type === 'text' ? 'text' : preview.type === 'date' ? 'date' : 'decimal', locale, format, t('visual.blank'))}
                  </strong>
                </span>
              )}
            </p>
          )}
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="label" htmlFor="m-format">
            {t('measure.format')}
          </label>
          <select id="m-format" className="input h-9" value={format.kind} onChange={(e) => setFormat((f) => ({ ...f, kind: e.target.value as FormatKind }))}>
            {FORMAT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`format.${k}`)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="m-dec">
            {t('measure.decimals')}
          </label>
          <input
            id="m-dec"
            type="number"
            min={0}
            max={6}
            className="input h-9"
            value={format.decimals ?? ''}
            placeholder={t('format.auto')}
            onChange={(e) => setFormat((f) => ({ ...f, decimals: e.target.value === '' ? undefined : Math.max(0, Math.min(6, Number(e.target.value))) }))}
          />
        </div>
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input type="checkbox" checked={format.compact ?? false} onChange={(e) => setFormat((f) => ({ ...f, compact: e.target.checked || undefined }))} />
          {t('measure.compact')}
        </label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="col-span-2">
          <label className="label" htmlFor="m-desc">
            {t('measure.description')}
          </label>
          <input id="m-desc" className="input h-9" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="m-blank">
            {t('measure.blank')}
          </label>
          <input id="m-blank" className="input h-9" value={format.blank ?? ''} placeholder={t('visual.blank')} onChange={(e) => setFormat((f) => ({ ...f, blank: e.target.value || undefined }))} />
        </div>
      </div>
      <fieldset className="rounded-md border border-[var(--border)] p-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={!!parameter}
            onChange={(e) => {
              const v = single ? Number(expression) : 1;
              setParameter(e.target.checked ? { min: Math.min(0, v * 2), max: Math.max(0, v * 2) || 1, step: Number((Math.abs(v || 1) / 20).toPrecision(1)) } : undefined);
              if (e.target.checked && !expression.trim()) setExpression('1');
            }}
            data-testid="measure-parameter"
          />
          {t('par.mark')}
        </label>
        {parameter && (
          <>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['min', 'max', 'step'] as const).map((k) => (
                <label key={k} className="label">
                  {t(`par.${k}`)}
                  <input type="number" step="any" className="input mt-1 h-8" value={parameter[k]} onChange={(e) => setParameter({ ...parameter, [k]: Number(e.target.value) })} />
                </label>
              ))}
            </div>
            {!single && <p className="mt-1 text-xs text-[var(--danger)]">{t('par.needNumber')}</p>}
          </>
        )}
      </fieldset>
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary" disabled={!!nameError || !validation?.ok || !!runError || badParameter} data-testid="save-measure">
          <Icon name="save" size={15} /> {t('measure.save')}
        </button>
        {measure && (
          <button type="button" className="btn btn-danger" onClick={() => void deleteMeasure(measure.id)}>
            <Icon name="trash" size={15} /> {t('measure.delete')}
          </button>
        )}
      </div>
      <details className="rounded-md border border-[var(--border)] p-2 text-sm">
        <summary className="cursor-pointer font-medium">{t('measure.functions')}</summary>
        <ul className="mt-2 grid grid-cols-1 gap-1">
          {Object.entries(FUNCTION_SIGNATURES).map(([fn, sig]) => (
            <li key={fn}>
              <button type="button" className="w-full rounded px-1 text-left font-mono text-xs hover:bg-[var(--hover)]" onClick={() => insert(fn === 'VAR' ? 'VAR ' : `${fn}(`)}>
                {sig}
              </button>
            </li>
          ))}
        </ul>
      </details>
    </form>
  );
}
