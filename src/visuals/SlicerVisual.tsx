import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FilterPredicate, Scalar } from '../model/filters';
import { isNumericType, isTemporalType } from '../model/types';
import { useReportStore } from '../report/store';
import { selectionKey, type VisualBodyProps } from './common';
import { formatNumber } from './format';

/**
 * Slicer: daftar/dropdown (multi atau tunggal), rentang tanggal, dan slider angka.
 * Pilihan kosong berarti tidak ada filter (semua nilai), sama seperti Power BI.
 */
export function SlicerVisual(props: VisualBodyProps) {
  const mode = props.visual.options.slicerMode ?? 'list';
  const field = props.queries.mainKeys[0]!;
  if (mode === 'dateRange') {
    if (!isTemporalType(field.dataType) || field.datePart) return <Notice text={props.env.t('slicer.notDate')} />;
    return <DateRangeSlicer {...props} />;
  }
  if (mode === 'numberRange') {
    if (!isNumericType(field.dataType) && !field.datePart) return <Notice text={props.env.t('slicer.notNumber')} />;
    if (field.datePart) return <ListSlicer {...props} dropdown={false} />;
    return <NumberRangeSlicer {...props} />;
  }
  return <ListSlicer {...props} dropdown={mode === 'dropdown'} buttons={mode === 'buttons'} />;
}

function Notice({ text }: { text: string }) {
  return <p className="p-3 text-sm text-[var(--text-secondary)]">{text}</p>;
}

/** Di bawah banyaknya nilai ini, semuanya terlihat sekaligus dan kolom pencarian hanya memakan tempat. */
const SEARCHABLE = 8;

function ListSlicer({ visual, queries, results, env, dropdown, buttons = false, phone }: VisualBodyProps & { dropdown: boolean; buttons?: boolean }) {
  const field = queries.mainKeys[0]!;
  const setSelection = useReportStore((s) => s.setSelection);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const values = useMemo(() => (results.main?.rows ?? []).slice(0, 1000).map((r) => r[0]!), [results]);
  const more = (results.main?.rows.length ?? 0) > 1000;
  const selected = useMemo(
    () => new Set(visual.selection?.kind === 'in' ? visual.selection.values.map((v) => selectionKey([v])) : []),
    [visual.selection],
  );
  const single = visual.options.singleSelect ?? false;
  const required = single && (visual.options.required ?? false);
  const filtered = search
    ? values.filter((v) => env.keyText(field, v).toLowerCase().includes(search.toLowerCase()))
    : values;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const commit = (next: Scalar[]) => setSelection(visual.id, next.length ? { kind: 'in', values: next } : null);
  const toggleValue = (v: Scalar) => {
    const k = selectionKey([v]);
    const current = visual.selection?.kind === 'in' ? visual.selection.values : [];
    if (single) commit(selected.has(k) && !required ? [] : [v]);
    else commit(selected.has(k) ? current.filter((x) => selectionKey([x]) !== k) : [...current, v]);
  };

  const summary =
    selected.size === 0
      ? env.t('slicer.all')
      : selected.size === 1 && visual.selection?.kind === 'in'
        ? env.keyText(field, visual.selection.values[0] ?? null)
        : env.t('slicer.selected', { n: selected.size });

  const list = (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      {(values.length > SEARCHABLE || search) && (
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={env.t('slicer.search')}
          aria-label={env.t('slicer.search')}
          className="input h-8 shrink-0 text-sm"
        />
      )}
      <ul id={listId} role="listbox" aria-multiselectable={!single} className="min-h-0 flex-1 overflow-auto" style={phone && !dropdown ? { flex: 'none', maxHeight: 238 } : undefined} aria-label={env.fieldLabel(field)}>
        {filtered.map((v) => {
          const k = selectionKey([v]);
          const isSel = selected.has(k);
          return (
            <li key={k} role="option" aria-selected={isSel}>
              <label className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 hover:bg-[var(--hover)]">
                <input type={single ? 'radio' : 'checkbox'} name={listId} checked={isSel} onChange={() => toggleValue(v)} className="accent-[var(--accent)]" />
                <span className="truncate text-[var(--text-primary)]">{env.keyText(field, v)}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {more && <p className="text-xs text-[var(--text-muted)]">{env.t('slicer.moreValues', { n: 1000 })}</p>}
    </div>
  );

  const clear = selected.size > 0 && !required && (
    <button type="button" className="self-end text-xs text-[var(--accent-text)] hover:underline" onClick={() => commit([])}>
      {env.t('slicer.clear')}
    </button>
  );

  // Tombol berjajar: nilainya sedikit, jadi semua pilihan terlihat dan satu klik cukup.
  if (buttons) {
    const choice = (on: boolean) => `h-8 max-w-full truncate rounded-md border px-3 text-[13px] font-medium ${on ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-contrast)]' : 'border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--hover)]'}`;
    return (
      <div className="flex h-full flex-wrap content-start gap-1.5 overflow-auto px-3 pt-1 pb-2" role="group" aria-label={env.fieldLabel(field)}>
        {!required && (
          <button type="button" aria-pressed={!selected.size} className={choice(!selected.size)} onClick={() => commit([])}>
            {env.t('slicer.all')}
          </button>
        )}
        {values.map((v) => {
          const k = selectionKey([v]);
          return (
            <button key={k} type="button" aria-pressed={selected.has(k)} className={choice(selected.has(k))} onClick={() => toggleValue(v)}>
              {env.keyText(field, v)}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="relative flex h-full flex-col gap-1 p-2 text-sm">
      {!dropdown && clear}
      {dropdown ? (
        <>
          <button
            type="button"
            className="input flex h-9 items-center justify-between text-left"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            onClick={() => setOpen((o) => !o)}
            onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
          >
            <span className="truncate">{summary}</span>
            <span aria-hidden="true">▾</span>
          </button>
          {/* Di bawah tombol dan hanya saat daftar tertutup, agar tombol dan daftar tidak bergeser ketika nilai pertama dipilih. */}
          {!open && clear}
          {open && (
            <div
              className="absolute left-2 right-2 top-12 z-30 flex max-h-72 flex-col rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-2 shadow-lg"
              onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
            >
              {list}
            </div>
          )}
        </>
      ) : (
        list
      )}
    </div>
  );
}

function DateRangeSlicer({ visual, results, env }: VisualBodyProps) {
  const setSelection = useReportStore((s) => s.setSelection);
  const row = results.range?.rows[0] ?? [];
  const min = typeof row[0] === 'string' ? row[0].slice(0, 10) : '';
  const max = typeof row[1] === 'string' ? row[1].slice(0, 10) : '';
  const sel = visual.selection?.kind === 'range' ? visual.selection : null;
  const from = typeof sel?.min === 'string' ? sel.min : '';
  const to = typeof sel?.max === 'string' ? sel.max : '';
  const update = (patch: { min?: string; max?: string }) => {
    const next = { min: patch.min ?? from, max: patch.max ?? to };
    setSelection(visual.id, next.min || next.max ? { kind: 'range', min: next.min || null, max: next.max || null } : null);
  };
  return (
    <div className="flex h-full flex-col gap-2 p-2 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
          {env.t('slicer.from')}
          <input type="date" className="input h-9" min={min} max={to || max} value={from || ''} placeholder={min} onChange={(e) => update({ min: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
          {env.t('slicer.to')}
          <input type="date" className="input h-9" min={from || min} max={max} value={to || ''} placeholder={max} onChange={(e) => update({ max: e.target.value })} />
        </label>
      </div>
      <p className="text-xs text-[var(--text-muted)]">
        {min && max ? `${min} – ${max}` : ''}
      </p>
      {sel && (
        <button type="button" className="self-start text-xs text-[var(--accent-text)] hover:underline" onClick={() => setSelection(visual.id, null)}>
          {env.t('slicer.clear')}
        </button>
      )}
    </div>
  );
}

function NumberRangeSlicer({ visual, results, env, queries }: VisualBodyProps) {
  const setSelection = useReportStore((s) => s.setSelection);
  const field = queries.mainKeys[0]!;
  const row = results.range?.rows[0] ?? [];
  const lo = typeof row[0] === 'number' ? row[0] : 0;
  const hi = typeof row[1] === 'number' ? row[1] : 0;
  const sel = visual.selection?.kind === 'range' ? visual.selection : null;
  const [draft, setDraft] = useState<[number, number]>([
    typeof sel?.min === 'number' ? sel.min : lo,
    typeof sel?.max === 'number' ? sel.max : hi,
  ]);
  const selKey = JSON.stringify([sel?.min ?? null, sel?.max ?? null, lo, hi]);
  useEffect(() => {
    setDraft([typeof sel?.min === 'number' ? sel.min : lo, typeof sel?.max === 'number' ? sel.max : hi]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const integer = field.dataType === 'integer';
  const step = integer ? 1 : Math.max((hi - lo) / 200, Number.EPSILON);

  const push = (next: [number, number]) => {
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const full = next[0] <= lo && next[1] >= hi;
      const predicate: FilterPredicate | null = full ? null : { kind: 'range', min: next[0], max: next[1] };
      setSelection(visual.id, predicate);
    }, 200);
  };

  if (hi <= lo) return <p className="p-3 text-sm text-[var(--text-secondary)]">{env.valueText(field, lo)}</p>;
  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="flex h-full flex-col justify-center gap-3 p-3 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
          {env.t('slicer.from')}
          <input type="number" className="input h-8" value={draft[0]} min={lo} max={draft[1]} step={step} onChange={(e) => push([Number(e.target.value), draft[1]])} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--text-secondary)]">
          {env.t('slicer.to')}
          <input type="number" className="input h-8" value={draft[1]} min={draft[0]} max={hi} step={step} onChange={(e) => push([draft[0], Number(e.target.value)])} />
        </label>
      </div>
      <div className="dual-range relative h-6">
        <div className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded bg-[var(--border-strong)]" />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded bg-[var(--accent)]"
          style={{ left: `${pct(draft[0])}%`, width: `${pct(draft[1]) - pct(draft[0])}%` }}
        />
        <input
          type="range"
          aria-label={env.t('slicer.from')}
          min={lo}
          max={hi}
          step={step}
          value={draft[0]}
          onChange={(e) => push([Math.min(Number(e.target.value), draft[1]), draft[1]])}
        />
        <input
          type="range"
          aria-label={env.t('slicer.to')}
          min={lo}
          max={hi}
          step={step}
          value={draft[1]}
          onChange={(e) => push([draft[0], Math.max(Number(e.target.value), draft[0])])}
        />
      </div>
      <div className="flex justify-between text-xs text-[var(--text-muted)]">
        <span>{formatNumber(lo, env.locale)}</span>
        <span>{formatNumber(hi, env.locale)}</span>
      </div>
    </div>
  );
}
