import { useMemo, useState } from 'react';
import { compareView } from './analysisData';
import { countText, Note, NotEnough, outcomeText, QUIET, roundTicks, tickText, Verdict } from './analysisParts';
import { selectionKey, type VisualBodyProps } from './common';
import { SvgTip, useArea, type TipState } from './SvgTip';

/** Uji beda: apakah beda antarkelompok nyata, atau masih dapat dijelaskan oleh kebetulan. */
export function CompareVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const [box, area] = useArea();
  const [tip, setTip] = useState<TipState | null>(null);
  const view = useMemo(() => compareView(queries, results, env, visual.options), [queries, results, env, visual.options]);
  const { t } = env;
  if (view.groups.length < 2) return <NotEnough>{t('cmp.one')}</NotEnough>;
  const { say, gap } = outcomeText(env, queries);
  const field = queries.mainKeys[0]!;
  const share = view.kind === 'share';
  const base = view.groups[view.base]!;
  const rest = view.groups.filter((g) => g.versus);
  const sure = rest.filter((g) => g.versus!.sure);
  const byRate = [...view.groups].sort((a, b) => b.rate - a.rate);
  const need = rest.length === 1 ? rest[0]!.versus!.need : Infinity;
  const verdict = () => {
    if (rest.length === 1) {
      const [g, d] = [rest[0]!, rest[0]!.versus!];
      const parts = { name: g.label, base: base.label, a: say(g.rate), b: say(base.rate) };
      if (!d.sure) return `${t('cmp.unsure', { ...parts, low: gap(d.low, true), high: gap(d.high, true) })}${Number.isFinite(need) && need < 1e7 ? ` ${t('cmp.need', { n: countText(env, Number(need.toPrecision(2))) })}` : ''}`;
      const [near, far] = [d.low, d.high].map(Math.abs).sort((a, b) => a - b);
      return `${t('cmp.sure', { ...parts, direction: t(d.diff > 0 ? 'cmp.higher' : 'cmp.lower') })} ${t('cmp.range', { low: gap(near!), high: gap(far!) })}`;
    }
    if (!sure.length) return t('cmp.none', { m: rest.length, base: base.label });
    return t('cmp.some', { n: sure.length, m: rest.length, base: base.label, name: byRate[0]!.label, a: say(byRate[0]!.rate), last: byRate.at(-1)!.label, z: say(byRate.at(-1)!.rate) });
  };

  const narrow = area.w > 0 && area.w < 520;
  const labelW = narrow ? 0 : Math.min(220, area.w * 0.32);
  const valueW = narrow ? 0 : 158;
  const plot = Math.max(60, area.w - labelW - valueW - 16);
  const axisH = 22;
  const rowH = Math.max(narrow ? 62 : 40, Math.min(64, (area.h - axisH) / view.groups.length));
  const [min, max] = [Math.min(...view.groups.map((g) => g.low)), Math.max(...view.groups.map((g) => g.high))];
  const pad = (max - min || Math.abs(max) || 1) * 0.06;
  const [from, to] = share ? [Math.max(0, min - pad), Math.min(1, max + pad)] : [min - pad, max + pad];
  const x = (v: number) => labelW + 8 + ((v - from) / (to - from || 1)) * plot;
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const height = rowH * view.groups.length;
  const ticks = roundTicks(from, to, narrow ? 3 : 5);
  const writeTick = tickText(env, share ? { ...queries.mainMeasures[0]!, format: { kind: 'percent' } } : queries.mainMeasures[0]!, ticks);
  return (
    <div className="analysis" role="group" aria-label={visual.title ?? t('vt.compare')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <Verdict>{verdict()}</Verdict>
      <div ref={box} className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto" onMouseLeave={() => setTip(null)}>
        {area.w > 0 && (
          <svg width={area.w} height={height + axisH} className="block">
            {ticks.map((v) => (
              <g key={v}>
                <line x1={x(v)} x2={x(v)} y1={0} y2={height} stroke="var(--border)" />
                <text x={x(v)} y={height + 15} textAnchor="middle" fontSize={12} fill="var(--text-muted)">
                  {writeTick(v)}
                </text>
              </g>
            ))}
            <line x1={x(base.rate)} x2={x(base.rate)} y1={0} y2={height} stroke="var(--text-secondary)" strokeDasharray="3 4" />
            {view.groups.map((g, i) => {
              const isBase = i === view.base;
              const clear = !!g.versus?.sure;
              const color = isBase ? 'var(--text-primary)' : clear ? env.palette[0]! : QUIET;
              const mid = i * rowH + (narrow ? rowH - 16 : rowH / 2);
              const status = isBase ? t('cmp.base') : clear ? t(g.versus!.diff > 0 ? 'cmp.higher' : 'cmp.lower') : t('cmp.no');
              const size = g.versus ? gap(g.versus.diff, true) : '';
              return (
                <g
                  key={selectionKey([g.value])}
                  role="button"
                  tabIndex={0}
                  aria-label={`${g.label}: ${say(g.rate)}, ${status}`}
                  className="cursor-pointer outline-none [&:focus-visible_circle]:stroke-[var(--focus)]"
                  style={{ opacity: active && !active.has(selectionKey([g.value])) ? 0.35 : 1 }}
                  onClick={(e) => onPoint([{ field, value: g.value }], e.ctrlKey || e.metaKey)}
                  onKeyDown={(e) => e.key === 'Enter' && onPoint([{ field, value: g.value }], false)}
                  onMouseMove={(e) => {
                    const r = box.current!.getBoundingClientRect();
                    setTip({
                      x: e.clientX - r.left,
                      y: e.clientY - r.top + box.current!.scrollTop,
                      title: g.label,
                      rows: [
                        [env.fieldLabel(queries.mainMeasures[0]!), say(g.rate)],
                        [`${Math.round(view.level * 100)}%`, `${say(g.low)} – ${say(g.high)}`],
                        ...(g.versus ? ([[`${status}, p`, g.versus.p < 0.001 ? '< 0.001' : g.versus.p.toFixed(3)]] as Array<[string, string]>) : []),
                      ],
                    });
                  }}
                >
                  <rect x={0} y={i * rowH} width={area.w} height={rowH} fill="transparent" />
                  <text x={0} y={narrow ? i * rowH + 18 : mid} dominantBaseline={narrow ? 'auto' : 'middle'} fontSize={14.5} fontWeight={isBase || clear ? 650 : 450} fill="var(--text-primary)">
                    {g.label}
                  </text>
                  <line x1={x(g.low)} x2={x(g.high)} y1={mid} y2={mid} stroke={color} strokeWidth={7} strokeLinecap="round" opacity={0.32} />
                  <circle cx={x(g.rate)} cy={mid} r={7} fill={color} stroke="var(--surface)" strokeWidth={2} />
                  <text x={area.w} y={narrow ? i * rowH + 18 : mid - 8} textAnchor="end" dominantBaseline={narrow ? 'auto' : 'middle'} fontSize={15} fontWeight={700} fill="var(--text-primary)" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {say(g.rate)}
                  </text>
                  <text x={area.w} y={narrow ? i * rowH + 34 : mid + 10} textAnchor="end" dominantBaseline={narrow ? 'auto' : 'middle'} fontSize={12.5} fill="var(--text-secondary)">
                    {clear ? `${size} ${status}`.replace(/^[+−]/, '') : status}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        <SvgTip tip={tip} width={area.w} />
      </div>
      <Note>
        {[
          t(share ? 'cmp.method.share' : 'cmp.method.average', { level: Math.round(view.level * 100) }),
          rest.length > 1 ? t('cmp.corrected', { m: rest.length }) : '',
          view.small ? t('cmp.small', { n: view.small }) : '',
        ]
          .filter(Boolean)
          .join(' ')}
      </Note>
    </div>
  );
}
