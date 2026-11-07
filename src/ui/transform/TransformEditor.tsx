import { useEffect, useMemo, useState } from 'react';
import { applySteps } from '../../app/actions';
import { confirmAction } from '../../app/uiStore';
import { browserEngine } from '../../engine/duckdb';
import type { QueryResult } from '../../engine/result';
import { wouldCreateCycle } from '../../engine/transform/deps';
import { pipelineSource } from '../../engine/transform/materialize';
import { previewSql, runPipeline, type PipelineResult, type StepResult } from '../../engine/transform/pipeline';
import type { TransformStep } from '../../engine/transform/types';
import { useLocale, useT, type MessageKey } from '../../i18n';
import { useModelStore } from '../../model/store';
import type { ColumnMeta } from '../../model/types';
import { formatValue } from '../../visuals/format';
import { Icon } from '../common/Icon';
import { Menu } from '../common/Menu';
import { TYPE_ICON } from '../data/DataGrid';
import { describeError } from '../errors';
import { defaultStep, STEP_GROUPS } from './defaults';
import { StepForm } from './StepForm';
import { summarizeStep } from './summary';

const PREVIEW_ROWS = 100;
const SHRINKING_KINDS = new Set(['filterRows', 'removeRows', 'removeDuplicates', 'merge']);

interface PreviewState {
  result: PipelineResult | null;
  sourceError: string | null;
  preview: QueryResult | null;
  previewColumns: ColumnMeta[];
  loading: boolean;
}

/** CTE yang dipratinjau: langkah terpilih bila berhasil, selain itu langkah valid terakhir sebelumnya. */
function previewCte(result: PipelineResult, selected: number): string {
  for (let i = Math.min(selected, result.steps.length - 1); i >= 0; i--) {
    const s = result.steps[i]!;
    if (s.status === 'ok') return s.cte!;
  }
  return '__s0';
}

/**
 * Editor transformasi ala Power Query untuk satu tabel. Langkah diedit sebagai draf
 * (pratinjau langsung dari DuckDB) lalu diterapkan ke model dengan satu tombol.
 */
export function TransformEditor({ tableId, onClose }: { tableId: string; onClose(): void }) {
  const t = useT();
  const locale = useLocale();
  const tables = useModelStore((s) => s.tables);
  const dataVersion = useModelStore((s) => s.dataVersion);
  const table = tables.find((x) => x.id === tableId);
  const [draft, setDraft] = useState<TransformStep[]>(() => table?.steps ?? []);
  const [selected, setSelected] = useState<number>(() => (table?.steps?.length ?? 0) - 1);
  const [state, setState] = useState<PreviewState>({ result: null, sourceError: null, preview: null, previewColumns: [], loading: true });
  const savedKey = JSON.stringify(table?.steps ?? []);
  const draftKey = JSON.stringify(draft);
  const dirty = draftKey !== savedKey;
  const others = useMemo(() => tables.filter((x) => x.id !== tableId && !wouldCreateCycle(tableId, x.id, tables)), [tables, tableId]);

  useEffect(() => {
    if (!table) return;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const steps = JSON.parse(draftKey) as TransformStep[];
          const source = await pipelineSource(browserEngine, table, tables);
          const result = await runPipeline(steps, source, { query: browserEngine.query, tables, selfTableId: table.id }, { diagnostics: true });
          const cte = previewCte(result, selected);
          const preview = await browserEngine.query(previewSql(result, cte, PREVIEW_ROWS));
          const stepIndex = result.steps.findIndex((s) => s.cte === cte);
          const previewColumns = stepIndex >= 0 ? result.steps[stepIndex]!.columns : source.columns;
          if (!cancelled) setState({ result, sourceError: null, preview, previewColumns, loading: false });
        } catch (e) {
          if (!cancelled) setState({ result: null, sourceError: describeError(e, t), preview: null, previewColumns: [], loading: false });
        }
      })();
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `table`/`tables` dibaca lewat dataVersion; draftKey merangkum isi draf.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, selected, dataVersion, tableId, t]);

  if (!table) return null;

  const result = state.result;
  const stepResult = (i: number): StepResult | undefined => result?.steps[i];
  const inputColumns = (i: number): ColumnMeta[] => stepResult(i)?.inputColumns ?? stepResult(i - 1)?.columns ?? table.columns;
  const stepTitle = (s: TransformStep) => s.label?.trim() || t(`step.${s.kind}` as MessageKey);

  const update = (i: number, step: TransformStep) => setDraft((d) => d.map((x, j) => (j === i ? step : x)));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= draft.length) return;
    setDraft((d) => {
      const next = [...d];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    if (selected === i) setSelected(j);
    else if (selected === j) setSelected(i);
  };
  const remove = (i: number) => {
    setDraft((d) => d.filter((_, j) => j !== i));
    setSelected((s) => (s >= i ? s - 1 : s));
  };
  const add = (kind: TransformStep['kind']) => {
    const at = selected + 1;
    const cols = selected >= 0 ? stepResult(selected)?.columns ?? inputColumns(selected) : result ? (result.steps[0]?.inputColumns ?? table.columns) : table.columns;
    const step = defaultStep(kind, cols, others);
    setDraft((d) => [...d.slice(0, at), step, ...d.slice(at)]);
    setSelected(at);
  };
  const close = async () => {
    if (dirty && !(await confirmAction(t('transform.confirmDiscard')))) return;
    onClose();
  };
  const apply = async () => {
    await applySteps(table.id, draft);
  };

  const selectedStep = selected >= 0 ? draft[selected] : undefined;
  const selectedResult = selected >= 0 ? stepResult(selected) : undefined;
  const errorIndex = result?.errorIndex ?? -1;

  const diagMessages = (s: StepResult | undefined, step: TransformStep | undefined): string[] => {
    if (!s || !step || s.status !== 'ok') return [];
    const out: string[] = [];
    if (s.rowsBefore !== undefined && s.rowsAfter !== undefined && SHRINKING_KINDS.has(step.kind)) {
      if (s.rowsAfter < s.rowsBefore) out.push(t('transform.diag.rowsRemoved', { value: (s.rowsBefore - s.rowsAfter).toLocaleString(locale) }));
      if (s.rowsAfter > s.rowsBefore) out.push(t('transform.diag.rowsAdded', { value: (s.rowsAfter - s.rowsBefore).toLocaleString(locale) }));
    }
    for (const d of s.diagnostics) {
      if (d.value <= 0) continue;
      const params = { ...d.params, value: d.value.toLocaleString(locale) };
      if (d.key === 'joinUnmatched') out.push(t(d.params.side === 'right' ? 'transform.diag.joinUnmatchedright' : 'transform.diag.joinUnmatchedleft', params));
      else out.push(t(`transform.diag.${d.key}`, params));
    }
    return out;
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="transform-editor">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <h2 className="text-base font-semibold">{t('transform.title', { name: table.name })}</h2>
        {dirty && <span className="rounded-full bg-[var(--warning-soft)] px-2 py-0.5 text-xs text-[var(--warning-text)]">{t('transform.unsaved')}</span>}
        <div className="flex-1" />
        <button type="button" className="btn btn-primary" disabled={!dirty} onClick={() => void apply()} data-testid="transform-apply">
          <Icon name="check" size={15} /> {t('transform.apply')}
        </button>
        <button type="button" className="btn" onClick={() => void close()} data-testid="transform-close">
          {t('transform.close')}
        </button>
      </div>
      <div className="flex min-h-0 flex-1">
        {/* Daftar langkah */}
        <aside className="flex w-72 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]" aria-label={t('transform.steps')}>
          <div className="flex items-center justify-between px-3 py-2">
            <h3 className="panel-title">{t('transform.steps')}</h3>
            <Menu
              label={t('transform.addStep')}
              align="right"
              triggerClassName="btn h-7 px-2 text-xs"
              trigger={
                <>
                  <Icon name="plus" size={13} /> {t('transform.addStep')}
                </>
              }
              items={STEP_GROUPS.flatMap((g, gi) => [
                ...(gi > 0 ? (['separator'] as const) : []),
                ...g.kinds.map((kind) => ({ label: `${t(g.label)} · ${t(`step.${kind}`)}`, onSelect: () => add(kind) })),
              ])}
            />
          </div>
          <ol className="min-h-0 flex-1 overflow-auto px-2 pb-2" data-testid="step-list">
            <li>
              <button
                type="button"
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${selected === -1 ? 'bg-[var(--selected)]' : 'hover:bg-[var(--hover)]'}`}
                aria-current={selected === -1 ? 'step' : undefined}
                onClick={() => setSelected(-1)}
              >
                <Icon name="file" size={15} className="text-[var(--text-muted)]" />
                <span className="truncate">
                  {table.source.format === 'derived'
                    ? t('transform.sourceDerived', { name: tables.find((x) => x.id === table.source.baseTableId)?.name ?? '?' })
                    : table.source.format === 'calendar'
                      ? t('calendar.sourceLabel', {
                          table: tables.find((x) => x.id === table.source.calendar?.tableId)?.name ?? '?',
                          column: table.source.calendar?.column ?? '?',
                        })
                      : t('transform.source', { file: table.source.fileName })}
                </span>
              </button>
            </li>
            {draft.map((step, i) => {
              const r = stepResult(i);
              const status = r?.status;
              return (
                <li key={step.id} className={`mt-1 rounded-md border ${selected === i ? 'border-[var(--accent)] bg-[var(--selected)]' : 'border-transparent'}`} data-testid={`step-${i + 1}`} data-status={status}>
                  <div className="flex items-start gap-1 px-1 py-1">
                    <input
                      type="checkbox"
                      className="mt-1.5"
                      checked={step.enabled}
                      aria-label={t('transform.enable', { n: i + 1 })}
                      onChange={(e) => update(i, { ...step, enabled: e.target.checked })}
                    />
                    <button type="button" className="min-w-0 flex-1 rounded px-1 py-0.5 text-left hover:bg-[var(--hover)]" aria-current={selected === i ? 'step' : undefined} onClick={() => setSelected(i)}>
                      <span className={`flex items-center gap-1 text-sm font-medium ${!step.enabled || status === 'skipped' ? 'text-[var(--text-muted)]' : ''}`}>
                        {status === 'error' && <Icon name="alert" size={14} className="shrink-0 text-[var(--danger)]" aria-label={t('transform.issueBadge')} />}
                        <span className="truncate">
                          {i + 1}. {stepTitle(step)}
                        </span>
                      </span>
                      <span className="block truncate text-xs text-[var(--text-muted)]">{summarizeStep(step, t, tables)}</span>
                      {!step.enabled && <span className="block text-xs text-[var(--text-muted)] italic">{t('transform.disabled')}</span>}
                      {status === 'skipped' && <span className="block text-xs text-[var(--text-muted)] italic">{t('transform.skipped')}</span>}
                      {status === 'ok' && r?.rowsBefore !== undefined && r.rowsBefore !== r.rowsAfter && (
                        <span className="block text-xs text-[var(--text-muted)]">
                          {t('transform.rowsChange', { before: r.rowsBefore.toLocaleString(locale), after: (r.rowsAfter ?? 0).toLocaleString(locale) })}
                        </span>
                      )}
                    </button>
                    <div className="flex flex-col">
                      <button type="button" className="icon-btn h-5 w-5" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t('transform.moveUp', { n: i + 1 })}>
                        <Icon name="arrowUp" size={12} />
                      </button>
                      <button type="button" className="icon-btn h-5 w-5" disabled={i === draft.length - 1} onClick={() => move(i, 1)} aria-label={t('transform.moveDown', { n: i + 1 })}>
                        <Icon name="arrowUp" size={12} className="rotate-180" />
                      </button>
                    </div>
                    <button type="button" className="icon-btn h-6 w-6" onClick={() => remove(i)} aria-label={t('transform.delete', { n: i + 1 })}>
                      <Icon name="trash" size={13} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
          {draft.length === 0 && <p className="px-3 pb-3 text-xs text-[var(--text-muted)]">{t('transform.noSteps')}</p>}
        </aside>

        {/* Pratinjau */}
        <section className="flex min-w-0 flex-1 flex-col" aria-label={t('transform.preview', { rows: '', cols: '' })}>
          <div className="space-y-1 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <p className="font-medium" data-testid="transform-preview-title">
              {selected >= 0 ? t('transform.previewStep', { n: selected + 1 }) : t('transform.previewSource')} ·{' '}
              {result
                ? t('transform.preview', {
                    rows: (selected >= 0 && selectedResult?.status === 'ok' ? selectedResult.rowsAfter ?? 0 : result.steps.slice(0, selected + 1).reverse().find((s) => s.status === 'ok')?.rowsAfter ?? result.sourceRows ?? 0).toLocaleString(locale),
                    cols: state.previewColumns.length,
                  })
                : ''}
              {state.loading && <span className="ml-2 text-xs text-[var(--text-muted)]">{t('transform.loading')}</span>}
            </p>
            {state.sourceError && (
              <p role="alert" className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]">
                {state.sourceError}
              </p>
            )}
            {errorIndex >= 0 && result && (
              <div role="alert" className="rounded-md bg-[var(--danger-soft)] p-2 text-[var(--danger)]" data-testid="transform-error">
                <p>{t('transform.errorAt', { n: errorIndex + 1, message: describeError(result.steps[errorIndex]!.error, t) })}</p>
                <p className="text-xs">{t('transform.usingLastGood', { n: errorIndex + 1 })}</p>
              </div>
            )}
            {diagMessages(selectedResult, selectedStep).map((m) => (
              <p key={m} className="rounded-md bg-[var(--warning-soft)] px-2 py-1 text-[var(--warning-text)]">
                {m}
              </p>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto bg-[var(--surface)]">
            {state.preview && (
              <table className="min-w-full text-xs" data-testid="transform-preview">
                <thead className="sticky top-0 bg-[var(--surface-2)]">
                  <tr>
                    {state.preview.columns.map((c) => {
                      const meta = state.previewColumns.find((x) => x.name === c);
                      return (
                        <th key={c} scope="col" className="border-b border-[var(--border)] px-2 py-1.5 text-left font-semibold whitespace-nowrap">
                          <span className="flex items-center gap-1">
                            {meta && <Icon name={TYPE_ICON[meta.dataType]} size={13} className="text-[var(--text-muted)]" />}
                            {c}
                          </span>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {state.preview.rows.map((row, ri) => (
                    <tr key={ri} className="border-b border-[var(--border)]">
                      {row.map((v, ci) => {
                        const meta = state.previewColumns[ci];
                        return (
                          <td key={ci} className={`px-2 py-1 whitespace-nowrap ${v === null ? 'italic text-[var(--text-muted)]' : ''} ${typeof v === 'number' ? 'text-right tabular-nums' : ''}`}>
                            {v === null
                              ? t('data.blank')
                              : typeof v === 'number'
                                ? v.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 15 })
                                : formatValue(v, meta?.dataType ?? 'text', locale)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {state.preview && state.preview.rows.length >= PREVIEW_ROWS && (
              <p className="px-3 py-1 text-xs text-[var(--text-muted)]">{t('transform.previewLimited', { n: PREVIEW_ROWS })}</p>
            )}
          </div>
        </section>

        {/* Parameter */}
        <aside className="w-80 shrink-0 overflow-auto border-l border-[var(--border)] bg-[var(--surface)] p-3" aria-label={t('transform.params')}>
          <h3 className="panel-title mb-2">{t('transform.params')}</h3>
          {selectedStep ? (
            <>
              <p className="mb-2 text-sm font-semibold">
                {selected + 1}. {t(`step.${selectedStep.kind}` as MessageKey)}
              </p>
              {selectedResult?.status === 'error' && (
                <p role="alert" className="mb-2 rounded-md bg-[var(--danger-soft)] p-2 text-sm text-[var(--danger)]">
                  {describeError(selectedResult.error, t)}
                </p>
              )}
              <StepForm key={selectedStep.id} step={selectedStep} columns={inputColumns(selected)} tables={others} onChange={(s) => update(selected, s)} />
            </>
          ) : (
            <p className="text-sm text-[var(--text-muted)]">{t('transform.selectStep')}</p>
          )}
        </aside>
      </div>
    </div>
  );
}
