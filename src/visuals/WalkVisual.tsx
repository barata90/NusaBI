import { useMemo, useState } from 'react';
import { selectionKey, type VisualBodyProps } from './common';
import { walkSteps } from './peopleData';
import { HALO, SvgTip, useArea, type TipState } from './SvgTip';

/** Neraca orang: jumlah awal, setiap alasan jumlahnya berubah, dan jumlah akhir. Satu baris per langkah. */
export function WalkVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const { steps, low, high, kinds } = useMemo(() => walkSteps(queries, results, env), [queries, results, env]);
  const measure = queries.mainMeasures[0]!;
  const field = queries.mainKeys[0]!;
  const narrow = area.w > 0 && area.w < 560;
  const labelW = narrow ? 0 : Math.min(330, area.w * 0.36);
  const valueW = 96;
  const plot = Math.max(80, area.w - labelW - valueW);
  const rowH = phone ? 46 : Math.max(narrow ? 46 : 30, Math.min(narrow ? 56 : 48, area.h / Math.max(1, steps.length)));
  const bar = Math.min(20, rowH * (narrow ? 0.36 : 0.52));
  const x = (v: number) => labelW + ((Math.max(v, low) - low) / Math.max(1, high - low)) * plot;
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const slots = visual.options.slots;
  const color = (kind: number) => (kind === 0 ? 'var(--walk-level,#5b5470)' : slots ? (env.palette[slots[kind - 1] ?? kind - 1] ?? env.palette[0]!) : kind === kinds.length - 1 && kinds.length > 3 ? 'var(--mark,#dd1b51)' : (env.palette[kind - 1] ?? env.palette[0]!));
  const sign = (s: (typeof steps)[number]) => (s.kind === 0 ? '' : s.amount > 0 ? '+' : s.amount < 0 ? '−' : '');
  return (
    <div className="flex h-full flex-col" role="group" aria-label={visual.title ?? env.t('vt.walk')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <div ref={box} className="relative mx-3 min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={phone ? { flex: 'none', height: rowH * steps.length } : undefined} onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={area.w} height={rowH * steps.length} className="block">
            {steps.map((s, i) => {
              const top = i * rowH + (narrow ? rowH - bar - 6 : (rowH - bar) / 2);
              const [a, b] = s.kind === 0 ? [labelW, x(s.to)] : [x(Math.min(s.from, s.to)), x(Math.max(s.from, s.to))];
              const next = steps[i + 1];
              const text = `${sign(s)}${env.valueText(measure, Math.abs(s.amount))}`;
              return (
                <g
                  key={String(s.value)}
                  role="button"
                  tabIndex={0}
                  aria-label={`${s.label}: ${text}`}
                  className="cursor-pointer outline-none [&:focus-visible_rect]:stroke-[var(--focus)] [&:focus-visible_rect]:[stroke-width:2]"
                  style={{ opacity: active && !active.has(selectionKey([s.value])) ? 0.35 : 1 }}
                  onClick={(e) => onPoint([{ field, value: s.value }], e.ctrlKey || e.metaKey)}
                  onKeyDown={(e) => e.key === 'Enter' && onPoint([{ field, value: s.value }], false)}
                  onMouseMove={(e) => {
                    const r = box.current!.getBoundingClientRect();
                    setTip({ x: e.clientX - r.left, y: e.clientY - r.top + box.current!.scrollTop, title: s.label, rows: [[env.fieldLabel(measure), text]] });
                  }}
                >
                  <rect x={0} y={i * rowH} width={area.w} height={rowH} fill="transparent" />
                  <text x={0} y={narrow ? i * rowH + 15 : i * rowH + rowH / 2} dominantBaseline={narrow ? 'auto' : 'middle'} fontSize={narrow ? 14 : 14.5} fontWeight={s.kind === 0 ? 700 : 450} fill="var(--text-primary)" {...(narrow ? HALO : {})}>
                    {s.label}
                  </text>
                  <rect x={a} y={top} width={Math.max(2, b - a)} height={bar} rx={3} fill={color(s.kind)} />
                  {s.kind === 0 && low > 0 && <path d={`M${labelW + 10} ${top - 2}l5 ${bar / 2 + 2}l-5 ${bar / 2 + 2}`} fill="none" stroke="var(--surface)" strokeWidth={3} />}
                  {next && <line x1={x(s.to)} x2={x(s.to)} y1={top + bar} y2={(i + 1) * rowH + (narrow ? rowH - bar - 6 : (rowH - bar) / 2)} stroke="var(--border-strong)" />}
                  <text x={area.w} y={narrow ? i * rowH + 15 : i * rowH + rowH / 2} textAnchor="end" dominantBaseline={narrow ? 'auto' : 'middle'} fontSize={14.5} fontWeight={650} fill="var(--text-primary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {text}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        <SvgTip tip={tip} width={area.w} />
      </div>
      {low > 0 && <p className="shrink-0 px-3 pt-1 pb-1 text-[13px] text-[var(--text-muted)]">{env.t('walk.axis', { low: env.valueText(measure, Math.round(low / 1000) * 1000) })}</p>}
    </div>
  );
}
