import { useEffect, useMemo, useRef, useState } from 'react';
import { selectionKey, type VisualBodyProps } from './common';
import { dotGroups, dotSize, type DotGroup, type DotPart } from './dotsData';
import { seriesColor } from './theme';

const MOST = 3600;

interface Place {
  group: DotGroup;
  x: number;
  y: number;
  size: number;
  /** Banyaknya baris titik; null = satu blok yang diisi dari kiri ke kanan. */
  rows: number | null;
  cols: number;
}

/**
 * Titik satuan: setiap titik mewakili sejumlah baris data yang sama, diwarnai menurut status. Berbeda dari
 * batang bertumpuk, bagian yang sangat kecil tetap terlihat sebagai titik yang dapat dihitung. Tanpa sumur
 * Grup semua titik menjadi satu bidang; dengan Grup setiap kelompok menjadi satu lajur yang panjangnya
 * dapat dibandingkan.
 */
export function DotsVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [tip, setTip] = useState<{ group: DotGroup; part: DotPart; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setArea({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  const grouped = !!queries.fields.group;
  const { groups, legend, unit } = useMemo(() => dotGroups(queries, results, env, visual.options.unit, MOST), [queries, results, env, visual.options.unit]);
  const measure = queries.fields.values![0]!;
  const names = grouped ? Math.min(150, Math.max(...groups.map((g) => g.label.length)) * 7.4 + 14) : 0;

  const places = useMemo<Place[]>(() => {
    if (!area.w || !groups.length) return [];
    if (!grouped) {
      const size = dotSize(groups[0]!.dots, area.w, area.h - 2);
      return [{ group: groups[0]!, x: 0, y: 1, size, rows: null, cols: Math.floor(area.w / size) }];
    }
    const lane = Math.max(14, Math.min(54, area.h / groups.length));
    const longest = Math.max(...groups.map((g) => g.dots));
    // Banyak baris titik per lajur yang memberi titik terbesar.
    let best = { size: 0, rows: 1 };
    for (let rows = 1; rows <= 8; rows++) {
      const size = dotSize(longest, area.w - names - 4, lane - 6, rows);
      if (size > best.size) best = { size, rows };
    }
    return groups.map((group, i) => ({ group, x: names, y: i * lane + (lane - best.rows * best.size) / 2, size: best.size, rows: best.rows, cols: Math.ceil(group.dots / best.rows) }));
  }, [area, groups, grouped, names]);
  const height = places.length ? Math.max(...places.map((p) => p.y + (p.rows ?? Math.ceil(p.group.dots / p.cols)) * p.size)) + 4 : 0;
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;

  useEffect(() => {
    const el = canvas.current;
    if (!el || !area.w) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(area.w * dpr);
    el.height = Math.round(Math.max(area.h, height) * dpr);
    const c = el.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, area.w, Math.max(area.h, height));
    for (const p of places) {
      let n = 0;
      const r = p.size * (p.size > 5 ? 0.39 : 0.43);
      for (const part of p.group.parts) {
        c.fillStyle = seriesColor(env.palette, part.rank, env.tokens);
        c.globalAlpha = active && !active.has(selectionKey(grouped ? [part.value, p.group.value] : [part.value])) && !active.has(selectionKey([part.value])) ? 0.2 : 1;
        c.beginPath();
        for (let i = 0; i < part.dots; i++, n++) {
          const [col, row] = p.rows ? [Math.floor(n / p.rows), n % p.rows] : [n % p.cols, Math.floor(n / p.cols)];
          const [x, y] = [p.x + (col + 0.5) * p.size, p.y + (row + 0.5) * p.size];
          c.moveTo(x + r, y);
          c.arc(x, y, r, 0, Math.PI * 2);
        }
        c.fill();
      }
    }
    c.globalAlpha = 1;
  }, [places, area, height, env, active, grouped]);

  const hit = (e: React.MouseEvent): { group: DotGroup; part: DotPart; x: number; y: number } | null => {
    const b = box.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - b.left + box.current!.scrollLeft, e.clientY - b.top + box.current!.scrollTop];
    for (const p of places) {
      const rows = p.rows ?? Math.ceil(p.group.dots / p.cols);
      if (y < p.y || y >= p.y + rows * p.size || x < p.x) continue;
      const [col, row] = [Math.floor((x - p.x) / p.size), Math.floor((y - p.y) / p.size)];
      let n = p.rows ? col * p.rows + row : row * p.cols + col;
      if (col >= p.cols) return null;
      for (const part of p.group.parts) {
        if (n < part.dots) return { group: p.group, part, x, y };
        n -= part.dots;
      }
    }
    return null;
  };
  const choose = (part: DotPart, group: DotGroup | null, multi: boolean) =>
    onPoint([{ field: queries.fields.legend![0]!, value: part.value }, ...(grouped && group ? [{ field: queries.fields.group![0]!, value: group.value }] : [])], multi);

  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.dots')} data-chart-ready={places.length > 0 ? 'true' : undefined}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-3 pb-2 text-[13px] text-[var(--text-secondary)]">
        {legend.map((l) => (
          <button key={l.label} type="button" className="flex items-center gap-1.5 rounded-sm hover:text-[var(--text-primary)]" onClick={(e) => choose(l, null, e.ctrlKey || e.metaKey)}>
            <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: seriesColor(env.palette, l.rank, env.tokens) }} />
            {l.label} <b className="font-semibold tabular-nums text-[var(--text-primary)]">{env.valueText(measure, l.amount)}</b>
          </button>
        ))}
        <span className="text-[var(--text-muted)]">{env.t('dots.unit', { n: new Intl.NumberFormat(env.locale).format(unit) })}</span>
      </div>
      <div ref={box} className="relative mx-3 min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={phone ? { flex: 'none', height: grouped ? groups.length * 54 : 380 } : undefined} onMouseLeave={() => setTip(null)}>
        <canvas
          ref={canvas}
          className="block cursor-pointer"
          style={{ width: area.w, height: Math.max(area.h, height) }}
          onMouseMove={(e) => setTip(hit(e))}
          onClick={(e) => {
            const h = hit(e);
            if (h) choose(h.part, h.group, e.ctrlKey || e.metaKey);
          }}
        />
        {grouped &&
          places.map((p) => (
            <span key={p.group.label} aria-hidden="true" className="pointer-events-none absolute left-0 truncate text-[13px] text-[var(--text-primary)]" style={{ top: p.y + (p.rows! * p.size) / 2 - 10, width: names - 10 }}>
              {p.group.label}
            </span>
          ))}
        {tip && (
          <div className="pointer-events-none absolute z-30 w-56 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs shadow-lg" style={{ left: Math.max(0, Math.min(tip.x + 14, area.w - 228)), top: tip.y + 100 > area.h ? tip.y - 86 : tip.y + 16 }}>
            {tip.group.label && <p className="font-semibold text-[var(--text-primary)]">{tip.group.label}</p>}
            <p className={tip.group.label ? 'text-[var(--text-secondary)]' : 'font-semibold text-[var(--text-primary)]'}>{tip.part.label}</p>
            <p className="mt-1 flex justify-between gap-3 text-[var(--text-secondary)]">
              <span>{env.fieldLabel(measure)}</span>
              <span className="font-semibold tabular-nums text-[var(--text-primary)]">{env.valueText(measure, tip.part.amount)}</span>
            </p>
            <p className="flex justify-between gap-3 text-[var(--text-secondary)]">
              <span>{env.t('dots.share')}</span>
              <span className="font-semibold tabular-nums text-[var(--text-primary)]">{new Intl.NumberFormat(env.locale, { style: 'percent', maximumFractionDigits: 2 }).format(tip.part.amount / tip.group.amount)}</span>
            </p>
          </div>
        )}
      </div>
      <table className="sr-only">
        <tbody>
          {groups.map((g) =>
            g.parts.map((p) => (
              <tr key={g.label + p.label}>
                <th scope="row">{[g.label, p.label].filter(Boolean).join(', ')}</th>
                <td>{env.valueText(measure, p.amount)}</td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}
