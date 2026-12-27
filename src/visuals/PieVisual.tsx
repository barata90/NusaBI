import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { legendRows, textWidth } from './fit';
import { pieView } from './models2c2';
import { useArea } from './SvgTip';
import { inkOn, seriesColor } from './theme';
import { PieChart } from 'echarts/charts';

registerCharts(PieChart);

export function PieVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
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

  const [box, area] = useArea();
  const [w, h] = [Math.round(area.w / 8) * 8, Math.round(area.h / 8) * 8];

  const option = useMemo((): EChartsCoreOption | null => {
    if (w === 0) return null;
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
    const share = (v: number) => (total ? v / total : 0).toLocaleString(env.locale, { style: 'percent', maximumFractionDigits: 1 });
    // Legenda ditulis lengkap dalam beberapa baris selama tidak memakan gambarnya. Porsinya ikut ditulis di situ, karena irisan
    // yang kecil tidak memuat tulisan.
    const labels = visual.options.dataLabels ?? true;
    const shares = new Map([...data, ...othersData].map((d) => [d.name, share(d.value)]));
    const written = (name: string) => (labels ? `${name} ${shares.get(name) ?? ''}` : name);
    const showLegend = visual.options.showLegend ?? true;
    const lines = showLegend ? legendRows([...shares.keys()].map(written), w - 16) : 0;
    const fullLegend = lines <= Math.max(1, Math.floor((h * 0.34) / 22));
    const under = showLegend ? 14 + 22 * (fullLegend ? lines : 1) : 0;
    // Jari-jari dari ruang yang tersisa; cincinnya cukup tebal untuk memuat persentasenya.
    const radius = Math.max(24, Math.min(w - 16, h - under - 12) / 2) * (phone ? 0.96 : 0.86);
    const longest = textWidth(share(0.888 * total), 12, 600);
    const thick = Math.max(radius * 0.38, Math.min(radius * 0.6, longest + 10));
    // Porsi yang sudah tertulis di legenda hanya diulang di irisan yang memuatnya utuh: di atas dan di bawah tulisannya searah
    // busurnya, di kiri dan di kanan searah tebal cincinnya.
    const ring = visual.options.donut ? thick : radius;
    const middle = radius - ring / 2;
    let turned = 0;
    const slices = [...data, ...othersData].map((d) => {
      const angle = total ? (d.value / total) * 2 * Math.PI : 0;
      const at = turned + angle / 2;
      turned += angle;
      const [across, up] = [Math.abs(Math.cos(at)), Math.abs(Math.sin(at))];
      const size = textWidth(share(d.value), 12, 600);
      const fits = angle * middle >= size * across + 14 * up + 6 && ring >= size * up + 14 * across + 8;
      return { ...d, label: { ...d.label, show: labels && (showLegend ? fits : angle > 0.24) } };
    });
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      legend: showLegend
        ? { type: fullLegend ? 'plain' : 'scroll', orient: 'horizontal', bottom: 0, left: 'center', ...(fullLegend ? { width: w - 16 } : {}), formatter: written, textStyle: { ...baseTextStyle(env) }, icon: 'circle', itemWidth: 10, itemHeight: 10 }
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
          radius: visual.options.donut ? [radius - thick, radius] : [0, radius],
          center: ['50%', (h - under) / 2],
          avoidLabelOverlap: true,
          itemStyle: { borderColor: tokens.surface, borderWidth: 2, borderRadius: 4 },
          // Label persen diletakkan di dalam irisan (teks putih/hitam sesuai luminansi warna irisan).
          label: {
            show: labels,
            position: 'inside',
            fontSize: 12,
            fontWeight: 600,
            formatter: (p: { data: { value: number } }) => share(p.data.value),
          },
          labelLayout: { hideOverlap: true },
          data: slices,
        },
      ],
    };
  }, [model, env, category, value, tooltipFields, visual.options, selectedKeys, othersValue, othersCount, w, h, phone]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const d = e.data as { key: Scalar; others?: boolean } | undefined;
    // "Lainnya" bukan satu nilai kunci, sehingga tidak menjadi sumber cross-filter atau drill.
    if (!d || d.others) return;
    onPoint([{ field: category, value: d.key }], Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      <div ref={box} className="min-h-0 flex-1">
        {option && <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.pie')} />}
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
