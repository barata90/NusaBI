import { useMemo } from 'react';
import { smallCharts, type SmallChart } from './analysisData';
import { axisText } from './analysisExplain';
import { Note, QUIET } from './analysisParts';
import { selectionKey, type VisualBodyProps } from './common';
import { formatNumber } from './format';
import { useArea } from './SvgTip';

/** Grafik kecil berjajar: gambar yang sama untuk setiap kelompok, sehingga bentuknya mudah dibandingkan. */
export function MultiplesVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const [box, area] = useArea();
  const o = visual.options;
  const view = useMemo(() => smallCharts(queries, results, env, o), [queries, results, env, o]);
  const { t } = env;
  const group = queries.mainKeys[0]!;
  const axis = axisText(env, queries, view.axis);
  const measure = queries.mainMeasures[0]!;
  const cols = Math.max(1, Math.min(view.charts.length, Math.floor((area.w + 24) / (area.w < 520 ? 160 : 214))));
  const lines = Math.ceil(view.charts.length / cols);
  const cellW = (area.w - 24 * (cols - 1)) / cols;
  const cellH = Math.max(118, Math.min(230, (area.h - 18 * (lines - 1)) / lines));
  const plotH = cellH - 62;
  const n = view.axis.length;
  const bars = o.shape === 'column';
  const active = selectedKeys && selectedKeys.size > 0 ? selectedKeys : null;
  const x = (i: number) => (n < 2 ? cellW / 2 : bars ? ((i + 0.5) / n) * cellW : 3 + (i / (n - 1)) * (cellW - 6));
  const scale = (c: SmallChart): [number, number] => {
    if (!o.ownScale) return [view.low, view.high];
    const v = c.series.flat().filter((s): s is number => s !== null);
    const [a, b] = [Math.min(...v), Math.max(...v)];
    const pad = (b - a || Math.abs(b) || 1) * 0.08;
    return bars ? [Math.min(0, a), Math.max(0, b)] : [a - pad, b + pad];
  };
  const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${formatNumber(Math.abs(v), env.locale, { kind: 'percent', decimals: 1 })}`;
  return (
    <div className="analysis" role="group" aria-label={visual.title ?? t('vt.multiples')} data-chart-ready={area.w > 0 ? 'true' : undefined}>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto">
        {area.w > 0 && (
          <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, ${cellW}px)`, columnGap: 24, rowGap: 18 }}>
            {view.charts.map((c) => {
              const [low, high] = scale(c);
              const y = (v: number) => plotH - 3 - ((v - low) / (high - low || 1)) * (plotH - 8);
              const on = !active || active.has(selectionKey([c.value]));
              return (
                <button
                  key={selectionKey([c.value])}
                  type="button"
                  className="analysis-row block min-w-0 text-left"
                  style={{ opacity: on ? 1 : 0.35, height: cellH }}
                  aria-pressed={!!active && on}
                  onClick={(e) => onPoint([{ field: group, value: c.value }], e.ctrlKey || e.metaKey)}
                  data-testid="small-chart"
                >
                  <span className="block truncate text-[14px] leading-tight font-semibold text-[var(--text-primary)]" title={c.label}>
                    {c.label}
                  </span>
                  <span className="mt-0.5 flex items-baseline gap-2 text-[13px]">
                    <span className="font-bold tabular-nums">{c.last === null ? '' : env.valueText(measure, c.last)}</span>
                    {c.change !== null && measure.format?.kind !== 'percent' && <span className="text-[var(--text-secondary)] tabular-nums">{signed(c.change)}</span>}
                  </span>
                  <svg width={cellW} height={plotH} className="mt-1 block" aria-hidden="true">
                    {low <= 0 && high >= 0 && <line x1={0} x2={cellW} y1={y(0)} y2={y(0)} stroke="var(--border-strong)" />}
                    {[...c.series.keys()].reverse().map((j) => {
                      const color = j === 0 ? env.palette[0]! : QUIET;
                      const s = c.series[j]!;
                      if (bars && j === 0)
                        return s.map((v, i) => (v === null ? null : <rect key={i} x={x(i) - (cellW / n) * 0.38} width={Math.max(1, (cellW / n) * 0.76)} y={Math.min(y(v), y(Math.max(low, 0)))} height={Math.max(1, Math.abs(y(v) - y(Math.max(low, 0))))} rx={1.5} fill={color} />));
                      let pen = false;
                      const d = s.map((v, i) => (v === null ? ((pen = false), '') : `${pen ? 'L' : ((pen = true), 'M')}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join('');
                      const end = s.findLastIndex((v) => v !== null);
                      return (
                        <g key={j}>
                          <path d={d} fill="none" stroke={color} strokeWidth={j === 0 ? 2.25 : 1.5} strokeLinejoin="round" strokeLinecap="round" />
                          {j === 0 && end >= 0 && <circle cx={x(end)} cy={y(s[end]!)} r={3.5} fill={color} />}
                        </g>
                      );
                    })}
                  </svg>
                  <span className="flex justify-between text-[11.5px] text-[var(--text-muted)]">
                    <span>{axis(view.axis[0] ?? null)}</span>
                    <span>{n > 1 ? axis(view.axis.at(-1) ?? null) : ''}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <Note>{[t(o.ownScale ? 'mul.own' : 'mul.same'), view.rest ? t('mul.rest', { n: view.rest }) : ''].filter(Boolean).join(' ')}</Note>
    </div>
  );
}
