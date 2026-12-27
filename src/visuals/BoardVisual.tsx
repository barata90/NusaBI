import { useMemo, useState } from 'react';
import { selectionKey, type VisualBodyProps } from './common';
import { textWidth } from './fit';
import { boardCells, type BoardCell } from './peopleData';
import { SvgTip, useArea, type TipState } from './SvgTip';

/** Papan status: satu kotak per baris dan bulan. Kotak yang beres pucat; yang perlu dilihat berwarna dan bertanda. */
export function BoardVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const { rows, cols, cells, states } = useMemo(() => boardCells(queries, results, env), [queries, results, env]);
  const [rowF, colF] = [queries.mainKeys[0]!, queries.mainKeys[1]!];
  const measure = queries.mainMeasures[0]!;
  // Di layar sempit nama baris ditulis di atas kotaknya, sehingga keduanya tidak pernah bertumpuk.
  const narrow = area.w > 0 && area.w < 560;
  const above = narrow ? 18 : 0;
  const nameW = narrow ? 0 : Math.min(260, Math.max(108, Math.max(0, ...rows.map((r) => r.label.length)) * 7.2 + 18));
  const cw = Math.max(narrow ? 20 : 12, (area.w - nameW) / Math.max(1, cols.length));
  const head = 24;
  const rh = phone ? 44 : Math.max(narrow ? 40 : 19, Math.min(narrow ? 48 : 30, (area.h - head - 4) / Math.max(1, rows.length)));
  const tall = rh - above;
  const every = Math.ceil(74 / cw);
  const fill = ['var(--board-ok,#dcebe6)', env.palette[2] ?? '#ce7c11', 'var(--mark,#dd1b51)', 'var(--text-muted)'];
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const show = (c: BoardCell, e: { clientX: number; clientY: number }, r: string, m: string) => {
    const b = box.current!.getBoundingClientRect();
    setTip({
      x: e.clientX - b.left,
      y: Math.min(e.clientY - b.top + box.current!.scrollTop, box.current!.scrollTop + area.h - 120),
      title: `${r}, ${m}`,
      rows: [[env.fieldLabel(queries.mainKeys[2] ?? measure), c.stateText], [env.fieldLabel(measure), env.valueText(measure, c.amount)], ...(queries.fields.tooltips ?? []).map((f, i): [string, string] => [env.fieldLabel(f), env.valueText(f, c.tips[i] ?? null)])],
    });
  };
  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.board')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <p className="flex shrink-0 flex-wrap gap-x-5 gap-y-1 px-3 pb-1 text-[13.5px] text-[var(--text-secondary)]">
        {states.map((s, i) => (
          <span key={s} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-3.5 w-3.5 rounded-[3px]" style={{ background: fill[Math.min(i, 3)] }} />
            {s}
          </span>
        ))}
      </p>
      <div ref={box} className="relative mx-3 min-h-0 flex-1 overflow-auto" style={phone ? { flex: 'none', height: head + rh * rows.length + (cw * cols.length > area.w ? 14 : 0) } : undefined} onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={nameW + cw * cols.length} height={head + rh * rows.length} className="block">
            {cols.map((c, j) => ((cols.length - 1 - j) % every === 0 ? <text key={c.label} x={Math.max(textWidth(c.label, 12.5) + 1, nameW + (j + 1) * cw)} y={14} textAnchor="end" fontSize={12.5} fill="var(--text-muted)">{c.label}</text> : null))}
            {rows.map((r, i) => (
              <g key={r.label}>
                <text x={0} y={head + i * rh + (narrow ? 11 : rh / 2)} dominantBaseline="middle" fontSize={13.5} fill="var(--text-primary)">{r.label}</text>
                {cols.map((c, j) => {
                  const cell = cells.get(JSON.stringify([r.value, c.value]));
                  if (!cell) return null;
                  const [x, y] = [nameW + j * cw, head + i * rh + above];
                  const dim = active && !active.has(selectionKey([r.value, c.value]));
                  return (
                    <g
                      key={c.label}
                      role="button"
                      tabIndex={cell.state > 0 ? 0 : -1}
                      aria-label={`${r.label}, ${c.label}: ${cell.stateText}, ${env.valueText(measure, cell.amount)}`}
                      className="cursor-pointer outline-none [&:focus-visible_rect]:stroke-[var(--focus)] [&:focus-visible_rect]:[stroke-width:2]"
                      style={{ opacity: dim ? 0.3 : 1 }}
                      onClick={(e) => onPoint([{ field: rowF, value: r.value }, { field: colF, value: c.value }], e.ctrlKey || e.metaKey)}
                      onKeyDown={(e) => e.key === 'Enter' && onPoint([{ field: rowF, value: r.value }, { field: colF, value: c.value }], false)}
                      onMouseMove={(e) => show(cell, e, r.label, c.label)}
                    >
                      <rect x={x + 1} y={y + 1} width={cw - 2} height={tall - 2} rx={3} fill={fill[Math.min(cell.state, 3)]} />
                      {cell.state > 0 && cw >= 12 && <text x={x + cw / 2} y={y + tall / 2 + 0.5} textAnchor="middle" dominantBaseline="middle" fontSize={Math.min(13, tall - 6)} fontWeight={800} fill="#fff" pointerEvents="none">{cell.state === 1 ? '?' : '!'}</text>}
                    </g>
                  );
                })}
              </g>
            ))}
          </svg>
        )}
        <SvgTip tip={tip} width={area.w} />
      </div>
    </div>
  );
}
