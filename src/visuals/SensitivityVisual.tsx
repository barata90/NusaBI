import { useMemo } from 'react';
import { useModelStore } from '../model/store';
import type { ResolvedField } from './query';
import { swings, type Swing } from './analysisData';
import { Note, NotEnough, QUIET, Verdict } from './analysisParts';
import type { VisualBodyProps } from './common';
import { SvgTip, useArea, type TipState } from './SvgTip';
import { useState } from 'react';

/** Kepekaan: seberapa jauh hasil berubah bila satu penggeser digerakkan, dan nilai yang diperlukan untuk mencapai target. */
export function SensitivityVisual({ visual, queries, results, env, goal, onGoal }: VisualBodyProps & { goal: number | undefined; onGoal(v: number | undefined): void }) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const measures = useModelStore((s) => s.measures);
  const { now, items } = useMemo(() => swings(queries, results, goal), [queries, results, goal]);
  const { t } = env;
  if (now === null || items.length === 0) return <NotEnough>{t('visual.noData')}</NotEnough>;
  const result = queries.mainMeasures[0]!;
  const say = (v: number) => env.valueText(result, v);
  /** Nilai penggeser ditulis menurut formatnya sendiri. */
  const own = (i: Swing, v: number) => {
    const m = measures.find((x) => x.id === i.measureId);
    const field: ResolvedField = { ...result, name: i.name, ...(m?.format ? { format: m.format } : {}) };
    return env.valueText(field, Number(v.toPrecision(3)));
  };
  const all = [now, ...(goal === undefined ? [] : [goal]), ...items.flatMap((i) => [i.first.value, i.last.value])];
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const narrow = area.w > 0 && area.w < 560;
  const labelW = narrow ? 0 : Math.min(230, area.w * 0.34);
  const side = 84;
  const plot = Math.max(60, area.w - labelW - side * 2);
  const x = (v: number) => labelW + side + ((v - low) / (high - low || 1)) * plot;
  const rowH = Math.max(narrow ? 66 : 46, Math.min(70, (area.h - 26) / items.length));
  const height = rowH * items.length;
  // Di layar sempit nama berada di atas batangnya, jadi garisnya berhenti di bawah setiap nama.
  const spans = narrow ? items.map((_, r) => [r * rowH + 26, (r + 1) * rowH] as const) : [[0, height] as const];
  const top = items[0]!;
  const [a, b] = [Math.min(top.first.value, top.last.value), Math.max(top.first.value, top.last.value)];
  return (
    <div className="analysis" role="group" aria-label={visual.title ?? t('vt.sensitivity')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <Verdict>{t('sen.head', { name: top.name, low: say(a), high: say(b) })}</Verdict>
      <label className="flex shrink-0 flex-wrap items-center gap-2 text-[13.5px] text-[var(--text-secondary)]">
        {t('sen.goal')}
        <input type="number" className="input h-9 w-36" value={goal ?? ''} placeholder={String(Number(now.toPrecision(4)))} onChange={(e) => onGoal(e.target.value.trim() === '' || !Number.isFinite(Number(e.target.value)) ? undefined : Number(e.target.value))} data-testid="goal" />
      </label>
      {goal !== undefined && (
        <ul className="shrink-0 text-[14.5px] leading-normal font-medium" data-testid="reach" aria-live="polite">
          {items.map((i) => (
            <li key={i.measureId}>{i.reach === null ? t('sen.never', { name: i.name }) : t(Math.abs(i.reach! - i.now) < 1e-9 ? 'sen.there' : 'sen.reach', { name: i.name, v: own(i, i.reach!) })}</li>
          ))}
        </ul>
      )}
      <div ref={box} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto" onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={area.w} height={height + 24} className="block" role="img" aria-label={t('sen.note')}>
            {items.map((i, r) => {
              const [p, q] = [i.first.value <= i.last.value ? i.first : i.last, i.first.value <= i.last.value ? i.last : i.first];
              const mid = r * rowH + (narrow ? rowH - 20 : rowH / 2);
              const bar = 18;
              return (
                <g
                  key={i.measureId}
                  onMouseMove={(e) => {
                    const c = box.current!.getBoundingClientRect();
                    setTip({ x: e.clientX - c.left, y: e.clientY - c.top + box.current!.scrollTop, title: i.name, rows: [[own(i, i.first.at), say(i.first.value)], [t('sen.now', { v: own(i, i.now) }), say(now)], [own(i, i.last.at), say(i.last.value)]] });
                  }}
                >
                  <rect x={0} y={r * rowH} width={area.w} height={rowH} fill="transparent" />
                  <text x={0} y={narrow ? r * rowH + 16 : mid} dominantBaseline={narrow ? 'auto' : 'middle'} fontSize={14.5} fontWeight={650} fill="var(--text-primary)">
                    {i.name}
                  </text>
                  <rect x={x(p.value)} y={mid - bar / 2} width={Math.max(1, x(now) - x(p.value))} height={bar} rx={3} fill={QUIET} />
                  <rect x={x(now)} y={mid - bar / 2} width={Math.max(1, x(q.value) - x(now))} height={bar} rx={3} fill={env.palette[0]} />
                  <text x={x(p.value) - 6} y={mid} textAnchor="end" dominantBaseline="middle" fontSize={12.5} fill="var(--text-secondary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {own(i, p.at)}
                  </text>
                  <text x={x(q.value) + 6} y={mid} dominantBaseline="middle" fontSize={12.5} fill="var(--text-secondary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {own(i, q.at)}
                  </text>
                </g>
              );
            })}
            {spans.map(([from, to]) => <line key={from} x1={x(now)} x2={x(now)} y1={from} y2={to} stroke="var(--text-primary)" strokeWidth={1.5} />)}
            <text x={x(now)} y={height + 17} textAnchor="middle" fontSize={13} fontWeight={650} fill="var(--text-primary)">
              {t('sen.now', { v: say(now) })}
            </text>
            {goal !== undefined && spans.map(([from, to]) => <line key={from} x1={x(goal)} x2={x(goal)} y1={from} y2={to} stroke="var(--danger)" strokeWidth={2} strokeDasharray="5 4" />)}
          </svg>
        )}
        <SvgTip tip={tip} width={area.w} />
      </div>
      <Note>{t('sen.note')}</Note>
    </div>
  );
}
