import { useMemo } from 'react';
import type { Scalar } from '../model/filters';
import { selectionKey, type VisualBodyProps } from './common';
import { CHANGE_WELLS } from './query';
import { dayText, toDay, wellColumns } from './rowReader';

/**
 * Perubahan: satu baris per kejadian, terbaru di atas. Nilai lama dicoret, nilai baru ditandai seperti
 * koreksi naskah. Klik satu baris menyaring halaman.
 */
export function ChangesVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const at = useMemo(() => wellColumns(queries, CHANGE_WELLS), [queries]);
  const rows = useMemo(() => {
    const cell = (row: Scalar[], well: 'details' | 'before' | 'after' | 'group') => (at[well] ? env.keyText(queries.fields[well]![0]!, row[at[well]![0]!] ?? null) : '');
    return results.main!.rows
      .slice(0, queries.limit)
      .map((row) => ({
        key: selectionKey(row),
        value: row[at.details![0]!] ?? null,
        day: toDay(row[at.when![0]!] ?? null),
        title: cell(row, 'details'),
        before: cell(row, 'before'),
        after: cell(row, 'after'),
        group: cell(row, 'group'),
        weight: at.size ? Math.max(0, Math.min(5, Number(row[at.size[0]!] ?? 0))) : null,
      }))
      .sort((a, b) => (b.day ?? 0) - (a.day ?? 0) || (b.weight ?? 0) - (a.weight ?? 0));
  }, [results, queries, at, env]);
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;

  return (
    <ol className="h-full overflow-y-auto px-3 pb-3" style={phone ? { height: 'auto', maxHeight: 640 } : undefined} aria-label={visual.title ?? env.t('vt.changes')} data-chart-ready="true">
      {rows.map((r) => (
        <li key={r.key} style={{ opacity: active && !active.has(selectionKey([r.value])) ? 0.35 : 1 }}>
          <button
            type="button"
            className="grid w-full grid-cols-1 gap-x-5 gap-y-1 border-t border-[var(--border)] py-2.5 text-left hover:bg-[var(--hover)] sm:grid-cols-[7.5rem_minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)]"
            onClick={(e) => onPoint([{ field: queries.fields.details![0]!, value: r.value }], e.ctrlKey || e.metaKey)}
          >
            <span className="text-xs leading-5 text-[var(--text-muted)]">
              {r.day === null ? '' : dayText(r.day, env.locale)}
              {r.weight !== null && (
                <span className="mt-1 flex gap-0.5" role="img" aria-label={env.t('changes.weight', { n: r.weight })}>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <span key={i} className={`h-1.5 w-3 rounded-[2px] ${i <= r.weight! ? 'bg-[var(--text-primary)]' : 'bg-[var(--border-strong)] opacity-50'}`} />
                  ))}
                </span>
              )}
            </span>
            <span className="text-sm leading-5">
              <span className="font-semibold text-[var(--text-primary)]">{r.title}</span>
              {r.group && <span className="block text-xs text-[var(--text-secondary)]">{r.group}</span>}
            </span>
            <span className="text-[13px] leading-5 text-[var(--text-muted)]">
              <span className="sr-only">{env.t('changes.before')}: </span>
              <del className="decoration-[var(--mark,#d7301f)] decoration-[1.5px]">{r.before}</del>
            </span>
            <span className="text-[13px] leading-5 font-medium text-[var(--text-primary)]">
              <span className="sr-only">{env.t('changes.after')}: </span>
              <ins className="box-decoration-clone rounded-[3px] bg-[var(--mark-soft,#fde7e3)] px-1 py-px no-underline">{r.after}</ins>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
