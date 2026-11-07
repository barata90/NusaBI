import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { pieView } from './models2c2';
import { inkOn, seriesColor } from './theme';
import { PieChart } from 'echarts/charts';

registerCharts(PieChart);

export function PieVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const { mainKeys, mainMeasures } = queries;
  const category = mainKeys[0]!;
  const value = mainMeasures[0]!;
  const tooltipFields = useMemo(() => mainMeasures.slice(1), [mainMeasures]);

  const view = useMemo(() => pieView(visual, queries, results), [visual, queries, results]);
  const { limit } = view;
  const othersValue = view.others && view.others.value !== null && view.others.value > 0 ? view.others.value : null;
  const othersCount = view.others ? env.t(view.others.atLeast ? 'others.countAtLeast' : 'others.count', { n: view.others.count }) : '';

  const model = useMemo(() => {
    const truncated = view.truncated;
    const shown = view.rows;
    const negative = shown.some((r) => typeof r[1] === 'number' && r[1] < 0);
    const usable = shown.filter((r) => typeof r[1] === 'number' && r[1] > 0);
    // Warna mengikuti entitas: urutan warna berdasarkan nilai kunci, bukan peringkat nilai.
    const colorOrder = [...usable].map((r) => r[0]!).sort((a, b) => (a === null ? 1 : b === null ? -1 : a < b ? -1 : a > b ? 1 : 0));
    const colorIndex = new Map(colorOrder.map((k, i) => [selectionKey([k]), i]));
    return { usable, truncated, negative, colorIndex };
  }, [view]);

  const option = useMemo((): EChartsCoreOption => {
    const tokens = env.tokens;
    const total = model.usable.reduce((s, r) => s + (r[1] as number), 0) + (othersValue ?? 0);
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const othersColor = seriesColor(env.palette, 99, tokens);
    const othersData =
      othersValue !== null
        ? [
            {
              name: env.t('others.label'),
              value: othersValue,
              key: null,
              others: true,
              extra: [] as Scalar[],
              itemStyle: { color: othersColor, opacity: hasSelection ? 0.3 : 1 },
              label: { color: inkOn(othersColor) },
            },
          ]
        : [];
    const data = model.usable.map((r) => {
      const key = r[0]!;
      const sel = !hasSelection || selectedKeys!.has(selectionKey([key]));
      return {
        name: env.keyText(category, key),
        value: r[1] as number,
        key,
        extra: r.slice(2),
        itemStyle: {
          color: seriesColor(env.palette, model.colorIndex.get(selectionKey([key])) ?? 99, tokens),
          opacity: sel ? 1 : 0.3,
        },
        label: { color: inkOn(seriesColor(env.palette, model.colorIndex.get(selectionKey([key])) ?? 99, tokens)) },
      };
    });
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      legend:
        visual.options.showLegend ?? true
          ? { type: 'scroll', orient: 'horizontal', bottom: 0, left: 'center', textStyle: { ...baseTextStyle(env) }, icon: 'circle', itemWidth: 10, itemHeight: 10 }
          : undefined,
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { data: { name: string; value: number; extra: Scalar[]; others?: boolean }; color: string }) => {
          const share = total ? Math.round((p.data.value / total) * 1000) / 10 : 0;
          let html = tooltipHeader(p.data.others ? `${p.data.name} (${othersCount})` : p.data.name);
          html += tooltipRow(p.color, env.fieldLabel(value), `${env.valueText(value, p.data.value)} (${share.toLocaleString(env.locale)}%)`, env);
          tooltipFields.forEach((f, i) => {
            html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, p.data.extra[i] ?? null), env);
          });
          return html;
        },
      },
      series: [
        {
          type: 'pie',
          radius: visual.options.donut ? ['42%', '66%'] : [0, '66%'],
          center: visual.options.showLegend ?? true ? ['50%', '46%'] : ['50%', '50%'],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: tokens.surface, borderWidth: 2, borderRadius: 4 },
          // Label persen diletakkan di dalam irisan (teks putih/hitam sesuai luminansi warna irisan).
          label: {
            show: visual.options.dataLabels ?? true,
            position: 'inside',
            fontSize: 12,
            fontWeight: 600,
            formatter: (p: { percent: number }) => `${(p.percent ?? 0).toLocaleString(env.locale, { maximumFractionDigits: 1 })}%`,
          },
          labelLayout: { hideOverlap: true },
          minShowLabelAngle: 14,
          data: [...data, ...othersData],
        },
      ],
    };
  }, [model, env, category, value, tooltipFields, visual.options, selectedKeys, othersValue, othersCount]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const d = e.data as { key: Scalar; others?: boolean } | undefined;
    // "Lainnya" bukan satu nilai kunci, sehingga tidak menjadi sumber cross-filter atau drill.
    if (!d || d.others) return;
    onPoint([{ field: category, value: d.key }], Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.pie')} />
      </div>
      {(model.truncated || model.negative || view.others) && (
        <p className="px-2 pb-1 text-xs text-[var(--text-muted)]" data-testid="visual-notes">
          {model.truncated ? env.t('visual.truncated', { n: limit }) : ''} {model.negative ? env.t('visual.negativeIgnored') : ''}{' '}
          {view.others ? env.t(othersValue === null ? 'others.notDrawn' : 'others.note', { count: othersCount, value: env.valueText(value, view.others.value) }) : ''}
        </p>
      )}
    </div>
  );
}
