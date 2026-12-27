import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { SortSpec } from '../model/planner';
import { isNumericType } from '../model/types';
import { tableCf } from './cfData';
import { renderCf } from './CfDecor';
import { selectionKey, type VisualBodyProps } from './common';
import type { ResolvedField } from './query';

interface Props extends VisualBodyProps {
  sort: SortSpec | null;
  onSort(sort: SortSpec | null): void;
}

const ROW_HEIGHT = 30;

function alignRight(f: ResolvedField): boolean {
  return f.role === 'measure' || (isNumericType(f.dataType) && !f.datePart && f.dataType !== 'integer');
}

/** Tabel dengan virtual scrolling, urut lewat header, dan baris total dari engine. */
export function TableVisual({ visual, queries, results, env, selectedKeys, onPoint, sort, onSort }: Props) {
  const keys = queries.mainKeys;
  const measures = queries.mainMeasures;
  const columns: Array<{ field: ResolvedField; kind: 'key' | 'measure'; index: number }> = useMemo(
    () => [...keys.map((field, index) => ({ field, kind: 'key' as const, index })), ...measures.map((field, index) => ({ field, kind: 'measure' as const, index }))],
    [keys, measures],
  );
  const limit = queries.limit ?? 5000;
  const rows = useMemo(() => results.main!.rows.slice(0, limit), [results, limit]);
  const truncated = results.main!.rows.length > limit;
  const total = results.total?.rows[0];
  const cf = useMemo(() => tableCf(visual, queries, results, env.mode, limit), [visual, queries, results, env.mode, limit]);
  const wrap = visual.options.wrap ?? false;
  const parentRef = useRef<HTMLDivElement>(null);
  const totalRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });
  // T27: kolom measure selebar teks angka terpanjang (baris dan total), agar angka tidak terpotong elipsis;
  // bila tidak muat, tabel digulir mendatar. Kolom kunci tetap minimal 96 px (teks panjang punya tooltip).
  const widths = useMemo(
    () =>
      columns.map((c) => {
        if (c.kind !== 'measure') {
          // Kolom teks selebar isinya (sampai 260 px) agar kalimat pendek terbaca utuh.
          let text = 0;
          if (c.field.dataType === 'text') for (let i = 0; i < Math.min(rows.length, 200); i++) text = Math.max(text, env.keyText(c.field, rows[i]![c.index] ?? null).length);
          // Teks yang dibungkus: kolom pendek tetap sempit, kolom panjang mendapat sisa lebar.
          if (wrap) return c.field.dataType === 'text' ? Math.max(76, Math.min(330, Math.ceil(text * 7 + 22))) : 72;
          return Math.max(96, Math.min(260, Math.ceil(text * 7.2 + 20)));
        }
        const col = keys.length + c.index;
        let longest = c.kind === 'measure' && total ? env.valueText(c.field, total[c.index] ?? null).length : 0;
        for (let i = 0; i < Math.min(rows.length, 2000); i++) longest = Math.max(longest, env.valueText(c.field, rows[i]![col] ?? null).length);
        // Kepala kolom ditulis utuh dalam paling banyak tiga baris.
        const head = env.fieldLabel(c.field);
        const word = Math.max(...head.split(/\s+/).map((w) => w.length));
        return Math.max(76, Math.min(320, Math.ceil(Math.max(longest * 8, word * 7.6, (head.length / 2.4) * 7.2) + 22)));
      }),
    [columns, keys.length, rows, total, env, wrap],
  );
  // Bila kolom tidak muat, teks tabel mengecil (sampai 72%) sebelum memakai gulir mendatar, agar angka
  // tetap utuh dan kolom tidak terpotong di tepi visual (juga di hasil ekspor).
  const [avail, setAvail] = useState(0);
  // Lebar batang gulir tegak badan tabel, agar kolom baris total (di luar area gulir) tetap sejajar.
  const [gutter, setGutter] = useState(0);
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    const measure = () => {
      setAvail(el.clientWidth);
      setGutter(el.offsetWidth - el.clientWidth);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const natural = widths.reduce((a, b) => a + b, 0);
  const scale = avail > 0 && natural > avail ? Math.max(0.72, avail / natural) : 1;
  const template = widths.map((w) => `minmax(${Math.floor(w * scale)}px, ${wrap ? w : 1}fr)`).join(' ');
  const minWidth = Math.floor(natural * scale);

  const toggleSort = (kind: 'key' | 'measure', index: number) => {
    if (sort && sort.kind === kind && sort.index === index) {
      onSort(sort.dir === 'asc' ? { kind, index, dir: 'desc' } : null);
    } else onSort({ kind, index, dir: kind === 'measure' ? 'desc' : 'asc' });
  };
  const hasSelection = selectedKeys && selectedKeys.size > 0;

  return (
    <div
      className="flex h-full flex-col text-sm"
      role="table"
      aria-label={visual.title ?? env.t('vt.table')}
      aria-rowcount={rows.length + 1}
      style={scale < 1 ? { fontSize: `${(14 * scale).toFixed(1)}px` } : undefined}
    >
      <div
        ref={parentRef}
        className="min-h-0 flex-1 overflow-auto"
        onScroll={(e) => {
          if (totalRef.current) totalRef.current.scrollLeft = e.currentTarget.scrollLeft;
        }}
      >
        <div style={{ minWidth }}>
          <div
            role="row"
            className="sticky top-0 z-10 grid border-b border-[var(--border-strong)] bg-[var(--surface)] font-medium text-[var(--text-secondary)]"
            style={{ gridTemplateColumns: template }}
          >
            {columns.map((c) => {
              const active = sort && sort.kind === c.kind && sort.index === c.index;
              return (
                <div role="columnheader" key={`${c.kind}${c.index}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  <button
                    type="button"
                    className={`flex h-full w-full items-end gap-1 px-2 py-1.5 leading-tight hover:text-[var(--text-primary)] ${alignRight(c.field) ? 'justify-end text-right' : 'text-left'}`}
                    onClick={() => toggleSort(c.kind, c.index)}
                    title={env.fieldLabel(c.field)}
                  >
                    <span className="line-clamp-3">{env.fieldLabel(c.field)}</span>
                    <span aria-hidden="true" className="text-xs">
                      {active ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((vr) => {
              const row = rows[vr.index]!;
              const keyValues = row.slice(0, keys.length);
              const isSel = hasSelection && selectedKeys!.has(selectionKey(keyValues));
              return (
                <div
                  key={vr.key}
                  ref={wrap ? virtualizer.measureElement : undefined}
                  data-index={vr.index}
                  role="row"
                  aria-rowindex={vr.index + 2}
                  className={`absolute left-0 grid w-full cursor-default border-b border-[var(--border)] hover:bg-[var(--hover)] ${
                    hasSelection && !isSel ? 'opacity-50' : ''
                  } ${isSel ? 'bg-[var(--selected)]' : ''}`}
                  style={{ top: vr.start, height: wrap ? undefined : ROW_HEIGHT, gridTemplateColumns: template }}
                  onClick={(e) => keys.length && onPoint(keys.map((f, i) => ({ field: f, value: keyValues[i]! })), e.ctrlKey || e.metaKey)}
                >
                  {columns.map((c) => {
                    const col = c.kind === 'key' ? c.index : keys.length + c.index;
                    const v = row[col]!;
                    const text = c.kind === 'key' ? env.keyText(c.field, v) : env.valueText(c.field, v);
                    const fmt = cf ? renderCf(cf.cell(vr.index, col), cf.runtime.fields, env) : null;
                    const right = alignRight(c.field);
                    return (
                      <div
                        role="cell"
                        key={`${c.kind}${c.index}`}
                        className={`relative px-2 text-[var(--text-primary)] ${wrap ? 'py-2 leading-snug break-words' : 'truncate leading-[30px]'} ${right ? 'text-right tabular-nums' : ''}`}
                        title={fmt?.labels.length ? `${text} (${fmt.labels.join('; ')})` : text}
                        style={fmt?.style}
                        {...fmt?.data}
                      >
                        {fmt ? fmt.inner(text, right ? 'right' : 'left') : text}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {/* Baris total tetap anak langsung tabel; gulir mendatarnya mengikuti badan tabel (scrollLeft). */}
      {total && (
        <div
          role="row"
          ref={totalRef}
          className="overflow-hidden border-t-2 border-[var(--border-strong)] bg-[var(--surface)] font-semibold"
          style={gutter > 0 ? { paddingRight: gutter } : undefined}
        >
          <div className="grid" style={{ gridTemplateColumns: template, minWidth }}>
            {columns.map((c, i) => {
              const text = c.kind === 'measure' ? env.valueText(c.field, total[c.index] ?? null) : i === 0 ? env.t('table.total') : '';
              const fmt = cf && c.kind === 'measure' ? renderCf(cf.total(keys.length + c.index), cf.runtime.fields, env) : null;
              const right = alignRight(c.field);
              return (
                <div
                  role="cell"
                  key={`${c.kind}${c.index}`}
                  className={`relative truncate px-2 py-1.5 ${right ? 'text-right tabular-nums' : ''}`}
                  title={fmt?.labels.length ? `${text} (${fmt.labels.join('; ')})` : undefined}
                  style={fmt?.style}
                  {...fmt?.data}
                >
                  {fmt ? fmt.inner(text, right ? 'right' : 'left') : text}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {truncated && <p className="px-2 py-1 text-xs text-[var(--text-muted)]">{env.t('visual.rowsTruncated', { n: limit })}</p>}
    </div>
  );
}
