import { Fragment, useMemo, useState, type ReactNode } from 'react';
import type { Scalar } from '../model/filters';
import { matrixCf, type MatrixCellRef } from './cfData';
import { renderCf } from './CfDecor';
import { selectionKey, type VisualBodyProps } from './common';
import { buildMatrixData, MAX_COL_COMBOS, type MatrixNode } from './matrixData';
import { useMoreAside } from './useMoreAside';

/**
 * Matriks/pivot: baris bertingkat dengan subtotal per level, kolom dari kombinasi nilai,
 * dan total baris/kolom. Seluruh subtotal dihitung engine pada konteks filter yang tepat.
 */
export function MatrixVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const rowFields = queries.fields.rows ?? [];
  const colFields = queries.fields.columns ?? [];
  const measures = queries.mainMeasures;
  const n = rowFields.length;
  const m = colFields.length;
  const showTotals = visual.options.totals !== false;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const data = useMemo(() => buildMatrixData(results, n, m, queries.limit ?? 20000), [results, n, m, queries.limit]);
  const cf = useMemo(() => matrixCf(visual, queries, results, data, env.mode), [visual, queries, results, data, env.mode]);

  const visibleRows: MatrixNode[] = [];
  const walk = (parentKey: string) => {
    for (const node of data.children.get(parentKey) ?? []) {
      visibleRows.push(node);
      if (node.level < n && !collapsed.has(node.key)) walk(node.key);
    }
  };
  walk('root');

  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const hasSelection = selectedKeys && selectedKeys.size > 0;
  const measureHeader = measures.length > 1 || m === 0;
  const showTotalCol = m > 0 && showTotals;
  const valueCell = (vals: Scalar[] | undefined, mi: number) => env.valueText(measures[mi]!, vals?.[mi] ?? null);
  /** Sel nilai berformat kondisional: atribut td (gaya, judul, data) dan isinya. */
  const cfCell = (ref: MatrixCellRef, mi: number, text: string): { props: Record<string, unknown>; content: ReactNode } => {
    const fmt = cf ? renderCf(cf.cell(ref, mi), cf.runtime.fields, env) : null;
    if (!fmt) return { props: {}, content: text };
    return {
      props: { style: fmt.style, title: fmt.labels.length ? `${text} (${fmt.labels.join('; ')})` : undefined, ...fmt.data },
      content: fmt.inner(text, 'right'),
    };
  };
  const comboLabel = (combo: Scalar[]) => combo.map((v, i) => env.keyText(colFields[i]!, v)).join(' · ');
  const rowHeaderLabel = rowFields.map((f) => env.fieldLabel(f)).join(' / ');

  // Nama barisnya tetap di tempatnya saat digulir ke samping.
  const { className: aside, ...scroller } = useMoreAside();
  const named = phone ? { display: 'inline-block', maxWidth: 128 } : undefined;

  return (
    <div className={`flex h-full flex-col ${phone ? 'text-[13px]' : 'text-sm'}`}>
      <div {...scroller} className={`${aside} min-h-0 flex-1 overflow-auto`} style={phone ? { flex: 'none', maxHeight: 620 } : undefined}>
        <table className="w-max min-w-full border-collapse" aria-label={visual.title ?? env.t('vt.matrix')}>
          <thead className="sticky top-0 z-10 bg-[var(--surface)] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" rowSpan={m > 0 && measureHeader ? 2 : 1} className="sticky left-0 z-20 border-b border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1.5 text-left font-medium">
                <span style={named}>{rowHeaderLabel}</span>
              </th>
              {m > 0
                ? data.combos.map((combo) => (
                    <th key={selectionKey(combo)} scope="colgroup" colSpan={measures.length} className="border-b border-[var(--border-strong)] px-2 py-1.5 text-right font-medium">
                      {comboLabel(combo)}
                    </th>
                  ))
                : measures.map((f, i) => (
                    <th key={i} scope="col" className="border-b border-[var(--border-strong)] px-2 py-1.5 text-right font-medium">
                      {env.fieldLabel(f)}
                    </th>
                  ))}
              {showTotalCol && (
                <th scope="colgroup" colSpan={measures.length} className="border-b border-[var(--border-strong)] px-2 py-1.5 text-right font-semibold">
                  {env.t('table.total')}
                </th>
              )}
            </tr>
            {m > 0 && measureHeader && (
              <tr>
                {[...data.combos, ...(showTotalCol ? [null] : [])].map((_, ci) =>
                  measures.map((f, mi) => (
                    <th key={`${ci}-${mi}`} scope="col" className="border-b border-[var(--border-strong)] px-2 py-1 text-right text-xs font-medium">
                      {env.fieldLabel(f)}
                    </th>
                  )),
                )}
              </tr>
            )}
          </thead>
          <tbody>
            {visibleRows.map((node) => {
              const field = rowFields[node.level - 1]!;
              const label = env.keyText(field, node.prefix[node.level - 1]!);
              const expandable = node.level < n;
              const isOpen = !collapsed.has(node.key);
              const cellMap = data.cells[node.level]!.get(node.key);
              const isSubtotal = expandable;
              return (
                <tr key={node.key} className={`border-b border-[var(--border)] hover:bg-[var(--hover)] ${isSubtotal ? 'font-semibold' : ''}`}>
                  <th
                    scope="row"
                    className="sticky left-0 z-[1] bg-[var(--surface)] px-2 py-1 text-left font-[inherit] text-[var(--text-primary)]"
                    style={{ paddingLeft: (phone ? 0 : 8) + (node.level - 1) * (phone ? 10 : 16) }}
                  >
                    <span className="inline-flex items-center gap-1">
                      {expandable ? (
                        <button
                          type="button"
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--text-secondary)] hover:bg-[var(--hover)]"
                          aria-expanded={isOpen}
                          aria-label={label}
                          onClick={() => toggle(node.key)}
                        >
                          {isOpen ? '▾' : '▸'}
                        </button>
                      ) : (
                        <span className={`inline-block ${phone ? 'w-2' : 'w-5'}`} />
                      )}
                      <span style={named}>{label}</span>
                    </span>
                  </th>
                  {data.combos.map((combo) =>
                    measures.map((_, mi) => {
                      const keyVals = [...node.prefix, ...combo];
                      const sel = !hasSelection || selectedKeys!.has(selectionKey(keyVals));
                      const fc = cfCell({ level: node.level, prefix: node.prefix, combo, grand: false }, mi, valueCell(cellMap?.get(selectionKey(combo)), mi));
                      return (
                        <td
                          key={`${selectionKey(combo)}-${mi}`}
                          {...fc.props}
                          className={`relative cursor-default px-2 py-1 text-right tabular-nums text-[var(--text-primary)] ${sel ? '' : 'opacity-40'}`}
                          onClick={(e) =>
                            onPoint(
                              [
                                ...node.prefix.map((value, i) => ({ field: rowFields[i]!, value })),
                                ...combo.map((value, i) => ({ field: colFields[i]!, value })),
                              ],
                              e.ctrlKey || e.metaKey,
                            )
                          }
                        >
                          {fc.content}
                        </td>
                      );
                    }),
                  )}
                  {showTotalCol &&
                    measures.map((_, mi) => {
                      const fc = cfCell({ level: node.level, prefix: node.prefix, combo: null, grand: false }, mi, valueCell(data.rowTotals[node.level]!.get(node.key), mi));
                      return (
                        <td key={`t-${mi}`} {...fc.props} className="relative px-2 py-1 text-right font-semibold tabular-nums">
                          {fc.content}
                        </td>
                      );
                    })}
                </tr>
              );
            })}
          </tbody>
          {showTotals && data.grand && (
            <tfoot className="sticky bottom-0 z-[2] bg-[var(--surface)]">
              <tr className="border-t-2 border-[var(--border-strong)] font-semibold">
                <th scope="row" className="sticky left-0 z-[1] bg-[var(--surface)] px-2 py-1.5 text-left">
                  {env.t('table.total')}
                </th>
                {data.combos.map((combo) =>
                  measures.map((_, mi) => {
                    const fc = cfCell({ level: 0, prefix: [], combo, grand: true }, mi, valueCell(m ? data.colTotals.get(selectionKey(combo)) : data.grand!, mi));
                    return (
                      <td key={`${selectionKey(combo)}-${mi}`} {...fc.props} className="relative px-2 py-1.5 text-right tabular-nums">
                        {fc.content}
                      </td>
                    );
                  }),
                )}
                {showTotalCol &&
                  measures.map((_, mi) => {
                    const fc = cfCell({ level: 0, prefix: [], combo: null, grand: true }, mi, valueCell(data.grand!, mi));
                    return (
                      <td key={`g-${mi}`} {...fc.props} className="relative px-2 py-1.5 text-right tabular-nums">
                        {fc.content}
                      </td>
                    );
                  })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {(data.truncated || data.combosTruncated) && (
        <p className="px-2 py-1 text-xs text-[var(--text-muted)]">
          {data.combosTruncated ? env.t('visual.matrixColumnsTruncated', { n: MAX_COL_COMBOS }) : null}
          {data.truncated ? <Fragment> {env.t('visual.rowsTruncated', { n: queries.limit ?? 20000 })}</Fragment> : null}
        </p>
      )}
    </div>
  );
}
