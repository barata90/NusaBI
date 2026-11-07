import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { formatCompact } from './format';
import { seriesColor } from './theme';
import { keyComparator } from './query';
import { CF_SYMBOL, chartCf, type ChartPointStyle } from './chartCf';
import { ChartCfLegend, chartCfTooltip } from './CfDecor';
import { ScatterChart } from 'echarts/charts';

registerCharts(ScatterChart);

export function ScatterVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const { mainKeys, mainMeasures, limit = 2000 } = queries;
  const details = mainKeys[0]!;
  const legend = mainKeys[1];
  const offset = mainKeys.length;
  const hasSize = (queries.fields.size?.length ?? 0) > 0;
  const [xField, yField] = [mainMeasures[0]!, mainMeasures[1]!];
  const sizeField = hasSize ? mainMeasures[2] : undefined;
  const tooltipFields = useMemo(() => mainMeasures.slice(hasSize ? 3 : 2), [mainMeasures, hasSize]);

  const model = useMemo(() => {
    const rows = results.main!.rows.slice(0, limit).filter((r) => typeof r[offset] === 'number' && typeof r[offset + 1] === 'number');
    const groups = new Map<string, { legendValue: Scalar; rows: Scalar[][] }>();
    for (const r of rows) {
      const lv = legend ? r[1]! : null;
      const k = selectionKey([lv]);
      if (!groups.has(k)) groups.set(k, { legendValue: lv, rows: [] });
      groups.get(k)!.rows.push(r);
    }
    const compare = keyComparator(results, 1);
    const ordered = [...groups.values()].sort((a, b) => compare(a.legendValue, b.legendValue));
    const sizes = sizeField ? rows.map((r) => Math.abs((r[offset + 2] as number) ?? 0)) : [];
    const maxSize = Math.max(1, ...sizes);
    return { groups: ordered, truncated: results.main!.rows.length > limit, maxSize };
  }, [results, limit, legend, offset, sizeField]);

  // Format kondisional: warna dan bentuk titik dari aturan/gradasi pada X, Y, ukuran, atau tooltip.
  const cf = useMemo(() => chartCf(visual, queries, results, env.mode), [visual, queries, results, env.mode]);
  const pointStyle = (r: Scalar[]): ChartPointStyle | null => {
    let out: ChartPointStyle | null = null;
    if (cf) mainMeasures.forEach((_, m) => (out = cf.style(r, m) ?? out));
    return out;
  };

  const option = useMemo((): EChartsCoreOption => {
    const tokens = env.tokens;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const axisCommon = {
      type: 'value',
      scale: true,
      nameTextStyle: { ...baseTextStyle(env), color: tokens.textSecondary },
      axisLabel: { ...baseTextStyle(env), color: tokens.muted, formatter: (v: number) => formatCompact(v, env.locale) },
      splitLine: { lineStyle: { color: tokens.grid } },
      axisLine: { lineStyle: { color: tokens.axis } },
    };
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: { left: 28, right: 24, top: legend && (visual.options.showLegend ?? true) ? 36 : 16, bottom: 24, containLabel: true },
      legend:
        legend && (visual.options.showLegend ?? true)
          ? { type: 'scroll', top: 0, textStyle: baseTextStyle(env), icon: 'circle', itemWidth: 10, itemHeight: 10 }
          : undefined,
      xAxis: { ...axisCommon, name: env.fieldLabel(xField), nameLocation: 'middle', nameGap: 28 },
      yAxis: { ...axisCommon, name: env.fieldLabel(yField), nameLocation: 'middle', nameRotate: 90, nameGap: 52 },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { data: { row: Scalar[] }; color: string }) => {
          const r = p.data.row;
          let html = tooltipHeader(env.keyText(details, r[0]!));
          if (legend) html += tooltipRow(p.color, env.fieldLabel(legend), env.keyText(legend, r[1]!), env);
          html += tooltipRow(null, env.fieldLabel(xField), env.valueText(xField, r[offset]!), env);
          html += tooltipRow(null, env.fieldLabel(yField), env.valueText(yField, r[offset + 1]!), env);
          if (sizeField) html += tooltipRow(null, env.fieldLabel(sizeField), env.valueText(sizeField, r[offset + 2]!), env);
          tooltipFields.forEach((f, i) => {
            html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, r[offset + (sizeField ? 3 : 2) + i]!), env);
          });
          for (const line of chartCfTooltip(pointStyle(r), env)) html += tooltipRow(null, line, '', env);
          return html;
        },
      },
      series: model.groups.map((g, gi) => ({
        type: 'scatter',
        name: legend ? env.keyText(legend, g.legendValue) : env.fieldLabel(yField),
        color: seriesColor(env.palette, gi, tokens),
        itemStyle: { borderColor: tokens.surface, borderWidth: 2 },
        data: g.rows.map((r) => {
          const sel = !hasSelection || selectedKeys!.has(selectionKey(legend ? [r[0]!, r[1]!] : [r[0]!])) || selectedKeys!.has(selectionKey([r[0]!]));
          const size = sizeField ? 8 + Math.sqrt(Math.abs((r[offset + 2] as number) ?? 0) / model.maxSize) * 32 : 10;
          const st = pointStyle(r);
          return {
            value: [r[offset], r[offset + 1]],
            row: r,
            symbolSize: size,
            ...(st?.mark ? { symbol: CF_SYMBOL[st.mark.icon] } : {}),
            itemStyle: { opacity: sel ? 0.85 : 0.2, ...(st ? { color: st.color } : {}) },
          };
        }),
      })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pointStyle bergantung pada cf
  }, [model, env, details, legend, xField, yField, sizeField, tooltipFields, offset, visual.options, selectedKeys, cf]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const row = (e.data as { row?: Scalar[] } | undefined)?.row;
    if (!row) return;
    const keys = [{ field: details, value: row[0]! }];
    if (legend) keys.push({ field: legend, value: row[1]! });
    onPoint(keys, Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.scatter')} />
      </div>
      {cf && <ChartCfLegend cf={cf} measures={mainMeasures} env={env} />}
      {model.truncated && <p className="px-2 pb-1 text-xs text-[var(--text-muted)]">{env.t('visual.truncated', { n: limit })}</p>}
    </div>
  );
}
