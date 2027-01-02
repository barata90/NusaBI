import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { legendRows } from './fit';
import { formatCompact } from './format';
import { textWidth } from './fit';
import { seriesColor } from './theme';
import { keyComparator } from './query';
import { CF_SYMBOL, chartCf, type ChartPointStyle } from './chartCf';
import { ChartCfLegend, chartCfTooltip } from './CfDecor';
import { ScatterChart } from 'echarts/charts';
import { fitLine, roundStep } from '../stats/line';
import { Verdict } from './analysisParts';
import { percentText } from './analysisText';
import { useArea } from './SvgTip';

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

  // Garis tren lurus melalui semua titik yang tampil.
  const trend = useMemo(() => {
    if (!visual.options.trend) return null;
    const points = model.groups.flatMap((g) => g.rows.map((r): [number, number] => [r[offset] as number, r[offset + 1] as number]));
    const fit = fitLine(points);
    if (!fit) return null;
    const xs = points.map((p) => p[0]);
    const [a, b] = [Math.min(...xs), Math.max(...xs)];
    return { fit, a, b, step: roundStep(b - a) };
  }, [visual.options.trend, model, offset]);

  const [box, area] = useArea();
  const [w, h] = [Math.round(area.w / 8) * 8, Math.round(area.h / 8) * 8];
  // Di tempat yang sempit nama sumbu tegak ditulis di atas bidangnya, bukan memakan lebarnya, dan legendanya di bawah.
  const narrow = w > 0 && w < 520;

  const option = useMemo((): EChartsCoreOption | null => {
    if (w === 0) return null;
    const tokens = env.tokens;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const names = model.groups.map((g) => (legend ? env.keyText(legend, g.legendValue) : env.fieldLabel(yField)));
    const showLegend = !!legend && (visual.options.showLegend ?? true);
    const lines = showLegend ? legendRows(names, w - 8) : 0;
    const fullLegend = lines <= Math.max(2, Math.floor((h * 0.25) / 24));
    const legendRoom = showLegend ? 12 + 24 * (fullLegend ? lines : 1) : 0;
    const largest = sizeField ? (narrow ? 30 : 40) : 10;
    // Garis tempat X sama dengan Y, sepanjang rentang yang ada di kedua sumbu.
    const both = visual.options.diagonal ? model.groups.flatMap((g) => g.rows.map((r) => [Number(r[offset]), Number(r[offset + 1])])).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b)) : [];
    const edge = (pick: (...n: number[]) => number, i: number) => both.reduce((m, p) => pick(m, p[i]!), both[0]?.[i] ?? 0);
    const diagonal = both.length > 1 ? [Math.max(edge(Math.min, 0), edge(Math.min, 1)), Math.min(edge(Math.max, 0), edge(Math.max, 1))] : null;
    const axisCommon = {
      type: 'value',
      scale: true,
      nameTextStyle: { ...baseTextStyle(env), color: tokens.textSecondary },
      // Angka sumbu cukup jauh dari bidangnya, sehingga titik besar di tepi tidak menutupinya.
      axisLabel: { ...baseTextStyle(env), color: tokens.muted, margin: Math.max(8, largest / 2 + 4), hideOverlap: true, formatter: (v: number) => formatCompact(v, env.locale) },
      splitLine: { lineStyle: { color: tokens.grid } },
      axisLine: { lineStyle: { color: tokens.axis } },
    };
    // Nama sumbu tegak ditaruh di sisi kiri angka sumbunya, berapa pun lebar angkanya.
    const heights = model.groups.flatMap((g) => g.rows.map((r) => Number(r[offset + 1]))).filter(Number.isFinite);
    const digits = Math.max(14, ...[Math.min(...heights), Math.max(...heights)].filter(Number.isFinite).map((v) => textWidth(formatCompact(Math.round(v), env.locale), 12)));
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: narrow ? { left: 0, right: 14, top: 4 + largest / 2, bottom: 26 + legendRoom, containLabel: true } : { left: 26, right: 24, top: Math.max(16, legendRoom), bottom: 24, containLabel: true },
      legend: showLegend ? { type: fullLegend ? 'plain' : 'scroll', ...(narrow ? { bottom: 0 } : { top: 0 }), ...(fullLegend ? { left: 0, width: w - 4 } : {}), textStyle: baseTextStyle(env), icon: 'circle', itemWidth: 10, itemHeight: 10 } : undefined,
      xAxis: { ...axisCommon, name: env.fieldLabel(xField), nameLocation: 'middle', nameGap: 20 + largest / 2, splitNumber: Math.max(2, Math.min(6, Math.floor(w / 90))) },
      yAxis: { ...axisCommon, ...(narrow ? {} : { name: env.fieldLabel(yField), nameLocation: 'middle', nameRotate: 90, nameGap: digits + Math.max(8, largest / 2 + 4) + 16 }) },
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
        markLine:
          gi === 0 && (trend || diagonal)
            ? {
                silent: true, symbol: 'none', animation: false, label: { show: false }, lineStyle: { color: tokens.textSecondary, width: 2, type: 'solid' },
                data: [
                  ...(trend ? [[trend.a, trend.b].map((v) => ({ coord: [v, trend.fit.intercept + trend.fit.slope * v] }))] : []),
                  ...(diagonal ? [[{ coord: [diagonal[0], diagonal[0]], lineStyle: { width: 1.5, type: [5, 4] } }, { coord: [diagonal[1], diagonal[1]] }]] : []),
                ],
              }
            : undefined,
        data: g.rows.map((r) => {
          const sel = !hasSelection || selectedKeys!.has(selectionKey(legend ? [r[0]!, r[1]!] : [r[0]!])) || selectedKeys!.has(selectionKey([r[0]!]));
          const size = sizeField ? 8 + Math.sqrt(Math.abs((r[offset + 2] as number) ?? 0) / model.maxSize) * (largest - 8) : 10;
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
  }, [model, env, details, legend, xField, yField, sizeField, tooltipFields, offset, visual.options, selectedKeys, cf, trend, w, h, narrow]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const row = (e.data as { row?: Scalar[] } | undefined)?.row;
    if (!row) return;
    const keys = [{ field: details, value: row[0]! }];
    if (legend) keys.push({ field: legend, value: row[1]! });
    onPoint(keys, Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      {trend && (
        <div className="px-3 pb-1">
          <Verdict>
            {trend.fit.r2 < 0.1
              ? env.t('trend.weak', { r2: percentText(env, trend.fit.r2, 0), n: trend.fit.n })
              : env.t('trend.note', { x: env.fieldLabel(xField), y: env.fieldLabel(yField), step: env.valueText(xField, trend.step), slope: `${trend.fit.slope > 0 ? '+' : ''}${env.valueText(yField, trend.fit.slope * trend.step)}`, r2: percentText(env, trend.fit.r2, 0), n: trend.fit.n })}
          </Verdict>
        </div>
      )}
      {narrow && <p className="px-3 pb-1 text-[13px] font-semibold text-[var(--text-secondary)]">{env.fieldLabel(yField)}</p>}
      <div ref={box} className="min-h-0 flex-1">
        {option && <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.scatter')} />}
      </div>
      {cf && <ChartCfLegend cf={cf} measures={mainMeasures} env={env} />}
      {model.truncated && <p className="px-2 pb-1 text-xs text-[var(--text-muted)]">{env.t('visual.truncated', { n: limit })}</p>}
    </div>
  );
}
