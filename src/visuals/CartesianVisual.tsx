import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { formatCompact } from './format';
import { readableInk, seriesColor } from './theme';
import { keyComparator } from './query';
import { CF_SYMBOL, chartCf, type ChartPointStyle } from './chartCf';
import { ChartCfLegend, chartCfTooltip } from './CfDecor';
import { BarChart, LineChart } from 'echarts/charts';

registerCharts(BarChart, LineChart);

const MAX_SERIES = 20;

interface SeriesData {
  name: string;
  values: Array<number | null>;
  legendValue?: Scalar;
  /** Baris hasil query utama per kategori (untuk format kondisional). */
  rows: Array<Scalar[] | null>;
  /** Indeks measure seri dalam `mainMeasures`. */
  measureIndex: number;
}

/** Pola isi batang sesuai penanda aturan, agar aturan dapat dibedakan tanpa warna. */
function cfDecal(style: ChartPointStyle) {
  return {
    symbol: CF_SYMBOL[style.mark!.icon],
    symbolSize: 0.7,
    color: readableInk(style.color) === '#ffffff' ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.45)',
    dashArrayX: 7,
    dashArrayY: 7,
  };
}

/** Batang, kolom, garis, dan area — dengan atau tanpa legenda. */
export function CartesianVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const { mainKeys, mainMeasures, limit = 100 } = queries;
  const axis = mainKeys[0]!;
  const legend = mainKeys[1];
  const valueFields = useMemo(
    () => (legend ? mainMeasures.slice(0, 1) : mainMeasures.filter((m) => !queries.fields.tooltips?.includes(m))),
    [legend, mainMeasures, queries.fields.tooltips],
  );
  const tooltipFields = useMemo(() => (legend ? [] : (queries.fields.tooltips ?? [])), [legend, queries.fields.tooltips]);

  const model = useMemo(() => {
    const main = results.main!;
    let categories: Scalar[];
    let truncated: boolean;
    const series: SeriesData[] = [];
    let tooltipValues: Array<Array<Scalar>> = [];
    if (!legend) {
      const rows = main.rows.slice(0, limit);
      truncated = main.rows.length > limit;
      categories = rows.map((r) => r[0]!);
      valueFields.forEach((f, i) =>
        series.push({ name: env.fieldLabel(f), values: rows.map((r) => r[1 + i] as number | null), rows, measureIndex: mainMeasures.indexOf(f) }),
      );
      tooltipValues = rows.map((r) => tooltipFields.map((_, i) => r[1 + valueFields.length + i]!));
    } else {
      const totals = results.axisTotals!;
      truncated = totals.rows.length > limit;
      categories = totals.rows.slice(0, limit).map((r) => r[0]!);
      const catIndex = new Map(categories.map((c, i) => [selectionKey([c]), i]));
      const legendValues: Scalar[] = [];
      const seen = new Set<string>();
      for (const r of main.rows) {
        const k = selectionKey([r[1]!]);
        if (!seen.has(k)) {
          seen.add(k);
          legendValues.push(r[1]!);
        }
      }
      legendValues.sort(keyComparator(results, 1));
      if (legendValues.length > MAX_SERIES) truncated = true;
      const shown = legendValues.slice(0, MAX_SERIES);
      const sIndex = new Map(shown.map((v, i) => [selectionKey([v]), i]));
      shown.forEach((v) =>
        series.push({ name: env.keyText(legend, v), values: new Array(categories.length).fill(null), legendValue: v, rows: new Array(categories.length).fill(null), measureIndex: 0 }),
      );
      for (const r of main.rows) {
        const ci = catIndex.get(selectionKey([r[0]!]));
        const si = sIndex.get(selectionKey([r[1]!]));
        if (ci !== undefined && si !== undefined) {
          series[si]!.values[ci] = r[2] as number | null;
          series[si]!.rows[ci] = r;
        }
      }
    }
    return { categories, series, truncated, tooltipValues };
  }, [results, legend, limit, valueFields, tooltipFields, env, mainMeasures]);

  // Format kondisional: warna dan penanda per batang/titik dari aturan atau gradasi.
  const cf = useMemo(() => chartCf(visual, queries, results, env.mode), [visual, queries, results, env.mode]);
  const pointStyle = (s: SeriesData, ci: number): ChartPointStyle | null => {
    const row = s.rows[ci];
    return cf && row ? cf.style(row, s.measureIndex) : null;
  };

  const option = useMemo((): EChartsCoreOption => {
    const { categories, series } = model;
    const type = visual.type;
    const horizontal = type === 'bar';
    const isLine = type === 'line' || type === 'area';
    const stacking = visual.options.stacking ?? 'clustered';
    const stacked = (type !== 'line' && stacking !== 'clustered') || false;
    const percent = stacking === 'percent' && type !== 'line';
    const tokens = env.tokens;

    // Persentase 100% dihitung dari nilai seri yang ditampilkan per kategori.
    const totalsPerCat = categories.map((_, ci) => series.reduce((s, x) => s + Math.abs(x.values[ci] ?? 0), 0));
    const display = (v: number | null, ci: number) => (percent ? (v == null || !totalsPerCat[ci] ? null : v / totalsPerCat[ci]!) : v);

    const catLabels = categories.map((c) => env.keyText(axis, c));
    const selection = selectedKeys;
    const isSelected = (ci: number, s: SeriesData) => {
      if (!selection || selection.size === 0) return true;
      const keyVals = legend ? [categories[ci]!, s.legendValue ?? null] : [categories[ci]!];
      return selection.has(selectionKey(keyVals)) || selection.has(selectionKey([categories[ci]!]));
    };

    const valueAxis = {
      type: 'value',
      max: percent ? 1 : undefined,
      axisLabel: {
        ...baseTextStyle(env),
        color: tokens.muted,
        formatter: (v: number) => (percent ? `${Math.round(v * 100)}%` : formatCompact(v, env.locale)),
      },
      splitLine: { lineStyle: { color: tokens.grid, width: 1, type: 'solid' } },
      axisLine: { show: false },
    };
    const categoryAxis = {
      type: 'category',
      data: catLabels,
      inverse: horizontal,
      boundaryGap: !isLine,
      axisLabel: {
        ...baseTextStyle(env),
        color: tokens.muted,
        hideOverlap: true,
        // Kategori panjang di sumbu horizontal dimiringkan dan dipotong agar tidak bertumpuk.
        rotate: !horizontal && !isLine && categories.length > 6 ? 30 : 0,
        width: horizontal ? 120 : 110,
        overflow: 'truncate',
      },
      axisLine: { lineStyle: { color: tokens.axis } },
      axisTick: { show: false },
    };

    const echSeries = series.map((s, si) => {
      const color = seriesColor(env.palette, si, tokens);
      const radius = stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
      return {
        name: s.name,
        type: isLine ? 'line' : 'bar',
        stack: stacked || (type === 'area' && stacking !== 'clustered') ? 'total' : undefined,
        data: s.values.map((v, ci) => {
          const st = pointStyle(s, ci);
          return {
            value: display(v, ci),
            raw: v,
            itemStyle: { opacity: isSelected(ci, s) ? 1 : 0.3, ...(st ? { color: st.color } : {}), ...(st?.mark && !isLine ? { decal: cfDecal(st) } : {}) },
            ...(st?.mark && isLine ? { symbol: CF_SYMBOL[st.mark.icon], symbolSize: 11 } : {}),
          };
        }),
        color,
        barMaxWidth: 24,
        barGap: '15%',
        itemStyle: isLine
          ? { color, borderColor: tokens.surface, borderWidth: 2 }
          : { color, borderRadius: radius, borderColor: stacked ? tokens.surface : undefined, borderWidth: stacked ? 1 : 0 },
        lineStyle: isLine ? { width: 2, color, cap: 'round', join: 'round' } : undefined,
        areaStyle: type === 'area' ? { opacity: stacking === 'clustered' ? 0.1 : 0.25, color } : undefined,
        symbol: 'circle',
        symbolSize: 8,
        showSymbol: isLine && (categories.length <= 60 || !!cf),
        smooth: isLine && visual.options.smooth ? 0.3 : false,
        connectNulls: false,
        emphasis: { focus: 'series' },
        label: visual.options.dataLabels
          ? {
              show: true,
              position: stacked ? 'inside' : horizontal ? 'right' : 'top',
              color: stacked ? '#ffffff' : tokens.textSecondary,
              fontSize: 12,
              formatter: (p: { data: { raw: number | null; value: number | null } }) =>
                p.data.raw == null ? '' : percent ? `${Math.round((p.data.value ?? 0) * 100)}%` : env.valueText(valueFields[legend ? 0 : si] ?? valueFields[0]!, p.data.raw),
            }
          : undefined,
      };
    });

    const showLegend = (visual.options.showLegend ?? true) && series.length > 1;
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: { left: 8, right: horizontal && visual.options.dataLabels ? 72 : 16, top: showLegend ? 36 : visual.options.dataLabels && !horizontal ? 24 : 12, bottom: 8, containLabel: true },
      legend: showLegend
        ? { type: 'scroll', top: 0, left: 0, textStyle: { ...baseTextStyle(env), color: tokens.textSecondary }, icon: 'circle', itemWidth: 10, itemHeight: 10 }
        : undefined,
      tooltip: {
        ...tooltipBase(env),
        trigger: 'axis',
        axisPointer: isLine ? { type: 'line', lineStyle: { color: tokens.axis } } : { type: 'shadow', shadowStyle: { color: env.mode === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)' } },
        formatter: (params: Array<{ dataIndex: number; seriesIndex: number; color: string }>) => {
          const ci = params[0]?.dataIndex ?? 0;
          let html = tooltipHeader(catLabels[ci] ?? '');
          for (const p of params) {
            const s = series[p.seriesIndex]!;
            const raw = s.values[ci] ?? null;
            const field = valueFields[legend ? 0 : p.seriesIndex] ?? valueFields[0]!;
            let text = env.valueText(field, raw);
            if (percent && raw != null && totalsPerCat[ci]) text += ` (${Math.round((raw / totalsPerCat[ci]!) * 1000) / 10}%)`;
            html += tooltipRow(seriesColor(env.palette, p.seriesIndex, tokens), s.name, text, env);
            for (const line of chartCfTooltip(pointStyle(s, ci), env)) html += tooltipRow(null, line, '', env);
          }
          if (!legend) {
            tooltipFields.forEach((f, i) => {
              html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, model.tooltipValues[ci]?.[i] ?? null), env);
            });
          }
          return html;
        },
      },
      xAxis: horizontal ? valueAxis : categoryAxis,
      yAxis: horizontal ? categoryAxis : valueAxis,
      series: echSeries,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pointStyle bergantung pada cf dan model
  }, [model, visual.type, visual.options, env, axis, legend, valueFields, tooltipFields, selectedKeys, cf]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    if (e.componentType !== 'series') return;
    const cat = model.categories[e.dataIndex];
    if (cat === undefined) return;
    const keys = [{ field: axis, value: cat }];
    const s = model.series[e.seriesIndex ?? 0];
    if (legend && s) keys.push({ field: legend, value: s.legendValue ?? null });
    onPoint(keys, Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t(`vt.${visual.type}`)} />
      </div>
      {cf && <ChartCfLegend cf={cf} measures={mainMeasures} env={env} />}
      {model.truncated && <p className="px-2 pb-1 text-xs text-[var(--text-muted)]">{env.t('visual.truncated', { n: limit })}</p>}
    </div>
  );
}
