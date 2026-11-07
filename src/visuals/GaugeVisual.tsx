import { useCallback, useMemo } from 'react';
import type { EChartsCoreOption } from 'echarts/core';
import { cardFormat } from './CardVisual';
import { baseTextStyle, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { formatCompact, formatNumber } from './format';
import { gaugeView } from './models2c2';
import { seriesColor } from './theme';
import { Notes } from './VisualNotes';
import { GaugeChart } from 'echarts/charts';

registerCharts(GaugeChart);

/**
 * Gauge: busur dari minimum ke maksimum, isian sampai nilai, penanda garis untuk target.
 * Nilai lengkap, rentang, dan capaian target ditulis sebagai teks (bukan hanya posisi/warna).
 */
export function GaugeVisual({ visual, queries, results, env }: VisualBodyProps) {
  const view = useMemo(() => gaugeView(visual, queries, results), [visual, queries, results]);
  const g = view.model;
  const valueText = g.value === null ? env.valueText(view.value, null) : formatNumber(g.value, env.locale, cardFormat(view.value, g.value));
  const boundText = useCallback((v: number) => (view.value.format?.kind === 'percent' ? env.valueText(view.value, v) : formatCompact(v, env.locale)), [view.value, env]);
  const targetText = view.target ? env.valueText(view.target, g.target) : null;

  const option = useMemo((): EChartsCoreOption | null => {
    if (g.invalidRange) return null;
    const tokens = env.tokens;
    const color = seriesColor(env.palette, 0, tokens);
    const common = { type: 'gauge', min: g.min, max: g.max, startAngle: 200, endAngle: -20, radius: '88%', center: ['50%', '58%'], splitNumber: 1 };
    const clamp = (v: number) => Math.min(g.max, Math.max(g.min, v));
    const series: unknown[] = [
      {
        ...common,
        progress: { show: g.value !== null, width: 18, roundCap: false, itemStyle: { color } },
        axisLine: { lineStyle: { width: 18, color: [[1, tokens.grid]] } },
        pointer: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        anchor: { show: false },
        title: { show: false },
        axisLabel: { show: false },
        detail: { show: false },
        data: [{ value: g.value === null ? g.min : clamp(g.value) }],
      },
    ];
    if (g.target !== null) {
      series.push({
        ...common,
        axisLine: { show: false },
        progress: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: false },
        anchor: { show: false },
        title: { show: false },
        detail: { show: false },
        // Penanda target: jarum pendek di atas busur.
        pointer: { show: true, icon: 'rect', length: '20%', width: 4, offsetCenter: [0, '-74%'], itemStyle: { color: tokens.textPrimary } },
        data: [{ value: clamp(g.target) }],
      });
    }
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: () => {
          let html = tooltipHeader(env.fieldLabel(view.value));
          html += tooltipRow(color, env.fieldLabel(view.value), env.valueText(view.value, g.value), env);
          html += tooltipRow(null, env.t('gauge.min'), env.valueText(view.min ?? view.value, g.min), env);
          html += tooltipRow(null, env.t('gauge.max'), env.valueText(view.max ?? view.value, g.max), env);
          if (view.target) html += tooltipRow(null, env.fieldLabel(view.target), env.valueText(view.target, g.target), env);
          return html;
        },
      },
      series,
    };
  }, [g, env, view]);

  const name = env.fieldLabel(view.value);
  const aria =
    env.t('gauge.aria', { name, value: env.valueText(view.value, g.value), min: boundText(g.min), max: boundText(g.max) }) +
    (targetText !== null ? env.t('gauge.ariaTarget', { value: targetText }) : '');
  return (
    <div className="flex h-full flex-col">
      {option ? (
        <div className="@container relative min-h-0 flex-1">
          <EChart option={option} ariaLabel={aria} />
          <div className="pointer-events-none absolute inset-x-[22%] top-[42%] flex flex-col items-center text-center">
            <span className="max-w-full truncate text-[clamp(0.95rem,10cqw,1.75rem)] leading-tight font-semibold text-[var(--text-primary)] tabular-nums" title={env.valueText(view.value, g.value)}>
              {valueText}
            </span>
            <span className="line-clamp-2 max-w-full text-xs break-words text-[var(--text-secondary)]" title={name}>
              {name}
            </span>
          </div>
        </div>
      ) : (
        <p role="alert" className="m-2 rounded-md bg-[var(--danger-soft)] p-2 text-sm text-[var(--danger)]">
          {env.t('gauge.invalidRange', { min: boundText(g.min), max: boundText(g.max) })}
        </p>
      )}
      {option && (
        <div className="flex shrink-0 justify-between px-3 text-xs text-[var(--text-muted)] tabular-nums" aria-hidden="true">
          <span title={env.t('gauge.min')}>{boundText(g.min)}</span>
          <span title={env.t('gauge.max')}>{boundText(g.max)}</span>
        </div>
      )}
      {view.target && (
        <p className="shrink-0 px-2 text-center text-xs text-[var(--text-secondary)]">
          {env.t('kpi.target', { value: targetText ?? '' })}
          {g.ofTarget !== null && ` · ${env.t('gauge.ofTarget', { pct: formatNumber(g.ofTarget, env.locale, { kind: 'percent', decimals: 1 }) })}`}
        </p>
      )}
      <Notes
        items={[
          g.valueOutOfRange === 'above' && env.t('gauge.above', { value: env.valueText(view.value, g.value), max: boundText(g.max) }),
          g.valueOutOfRange === 'below' && env.t('gauge.below', { value: env.valueText(view.value, g.value), min: boundText(g.min) }),
          g.targetOutOfRange && env.t('gauge.targetOut', { value: targetText ?? '', min: boundText(g.min), max: boundText(g.max) }),
        ]}
      />
    </div>
  );
}
