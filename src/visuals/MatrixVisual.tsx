import { Fragment, useMemo, useState } from 'react';
import type { Scalar } from '../model/filters';
import { selectionKey, type VisualBodyProps } from './common';

const MAX_COL_COMBOS = 50;

interface Node {
  prefix: Scalar[];
  key: string;
  level: number;
}

/**
 * Matriks/pivot: baris bertingkat dengan subtotal per level, kolom dari kombinasi nilai,
 * dan total baris/kolom. Seluruh subtotal dihitung engine pada konteks filter yang tepat.
 */
export function MatrixVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const rowFields = queries.fields.rows ?? [];
  const colFields = queries.fields.columns ?? [];
  const measures = queries.mainMeasures;
  const n = rowFields.length;
  const m = colFields.length;
  const showTotals = visual.options.totals !== false;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const data = useMemo(() => {
    const combos: Scalar[][] = m ? (results.colKeys?.rows ?? []).slice(0, MAX_COL_COMBOS).map((r) => r.slice(0, m)) : [[]];
    const combosTruncated = m > 0 && (results.colKeys?.rows.length ?? 0) > MAX_COL_COMBOS;
    const cells: Array<Map<string, Map<string, Scalar[]>>> = [];
    const levelNodes: Node[][] = [];
    let truncated = false;
    for (let p = 1; p <= n; p++) {
      const res = results[`r${p}`];
      const map = new Map<string, Map<string, Scalar[]>>();
      const nodes: Node[] = [];
      if (res) {
        if (res.rows.length > (queries.limit ?? 20000)) truncated = true;
        for (const r of res.rows) {
          const prefix = r.slice(0, p);
          const pk = selectionKey(prefix);
          if (!map.has(pk)) {
            map.set(pk, new Map());
            nodes.push({ prefix, key: pk, level: p });
          }
          map.get(pk)!.set(selectionKey(r.slice(p, p + m)), r.slice(p + m));
        }
      }
      cells[p] = map;
      levelNodes[p] = nodes;
    }
    const rowTotals: Array<Map<string, Scalar[]>> = [];
    for (let p = 1; p <= n; p++) {
      const res = results[`r${p}t`];
      const map = new Map<string, Scalar[]>();
      res?.rows.forEach((r) => map.set(selectionKey(r.slice(0, p)), r.slice(p)));
      rowTotals[p] = map;
    }
    const colTotals = new Map<string, Scalar[]>();
    results.c?.rows.forEach((r) => colTotals.set(selectionKey(r.slice(0, m)), r.slice(m)));
    const grand = results.g?.rows[0] ?? null;
    // Anak per node: node level p+1 yang prefiksnya diawali prefiks node.
    const children = new Map<string, Node[]>();
    children.set('root', levelNodes[1] ?? []);
    for (let p = 1; p < n; p++) {
      for (const child of levelNodes[p + 1] ?? []) {
        const parentKey = selectionKey(child.prefix.slice(0, p));
        if (!children.has(parentKey)) children.set(parentKey, []);
        children.get(parentKey)!.push(child);
      }
    }
    return { combos, combosTruncated, cells, rowTotals, colTotals, grand, children, truncated };
  }, [results, n, m, queries.limit]);

  const visibleRows: Node[] = [];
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
  const comboLabel = (combo: Scalar[]) => combo.map((v, i) => env.keyText(colFields[i]!, v)).join(' · ');
  const rowHeaderLabel = rowFields.map((f) => env.fieldLabel(f)).join(' / ');

  return (
    <div className="flex h-full flex-col text-sm">
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-max min-w-full border-collapse" aria-label={visual.title ?? env.t('vt.matrix')}>
          <thead className="sticky top-0 z-10 bg-[var(--surface)] text-[var(--text-secondary)]">
            <tr>
              <th scope="col" rowSpan={m > 0 && measureHeader ? 2 : 1} className="sticky left-0 z-20 border-b border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1.5 text-left font-medium">
                {rowHeaderLabel}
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
                    className="sticky left-0 bg-[var(--surface)] px-2 py-1 text-left font-[inherit] text-[var(--text-primary)]"
                    style={{ paddingLeft: 8 + (node.level - 1) * 16 }}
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
                        <span className="inline-block w-5" />
                      )}
                      {label}
                    </span>
                  </th>
                  {data.combos.map((combo) =>
                    measures.map((_, mi) => {
                      const keyVals = [...node.prefix, ...combo];
                      const sel = !hasSelection || selectedKeys!.has(selectionKey(keyVals));
                      return (
                        <td
                          key={`${selectionKey(combo)}-${mi}`}
                          className={`cursor-default px-2 py-1 text-right tabular-nums text-[var(--text-primary)] ${sel ? '' : 'opacity-40'}`}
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
                          {valueCell(cellMap?.get(selectionKey(combo)), mi)}
                        </td>
                      );
                    }),
                  )}
                  {showTotalCol &&
                    measures.map((_, mi) => (
                      <td key={`t-${mi}`} className="px-2 py-1 text-right font-semibold tabular-nums">
                        {valueCell(data.rowTotals[node.level]!.get(node.key), mi)}
                      </td>
                    ))}
                </tr>
              );
            })}
          </tbody>
          {showTotals && data.grand && (
            <tfoot className="sticky bottom-0 bg-[var(--surface)]">
              <tr className="border-t-2 border-[var(--border-strong)] font-semibold">
                <th scope="row" className="sticky left-0 bg-[var(--surface)] px-2 py-1.5 text-left">
                  {env.t('table.total')}
                </th>
                {data.combos.map((combo) =>
                  measures.map((_, mi) => (
                    <td key={`${selectionKey(combo)}-${mi}`} className="px-2 py-1.5 text-right tabular-nums">
                      {valueCell(m ? data.colTotals.get(selectionKey(combo)) : data.grand!, mi)}
                    </td>
                  )),
                )}
                {showTotalCol &&
                  measures.map((_, mi) => (
                    <td key={`g-${mi}`} className="px-2 py-1.5 text-right tabular-nums">
                      {valueCell(data.grand!, mi)}
                    </td>
                  ))}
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
