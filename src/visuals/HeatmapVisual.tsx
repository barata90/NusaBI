import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { ColorScaleId } from '../report/types';
import { scaleColor } from './colorScale';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { compactLabel } from './format';
import { HEATMAP_MAX_COLS, HEATMAP_MAX_ROWS } from './heatmapData';
import { heatmapView } from './models2c2';
import { Notes, ScaleLegend, stripeFill } from './VisualNotes';
import { HeatmapChart } from 'echarts/charts';

registerCharts(HeatmapChart);

/** Label angka ditampilkan bila sel tidak terlalu banyak agar tetap terbaca. */
const MAX_LABELLED_CELLS = 400;

/**
 * Heatmap: kisi baris × kolom berwarna menurut skala gradasi (tema dan palet aman buta warna,
 * lihat `colorScale.ts`). Angka tampil di sel dan tooltip; sel tanpa nilai berpola garis.
 */
export function HeatmapVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const view = useMemo(() => heatmapView(queries, results), [queries, results]);
  const { model } = view;
  const scale: ColorScaleId = visual.options.colorScale ?? 'blue';
  const blankFill = useMemo(() => stripeFill(env.tokens.axis, env.tokens.surface), [env.tokens]);

  const option = useMemo((): EChartsCoreOption => {
    const tokens = env.tokens;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const showLabels = (visual.options.dataLabels ?? true) && model.cells.length <= MAX_LABELLED_CELLS;
    const rowLabels = model.rows.map((r) => env.keyText(view.row, r));
    const colLabels = model.cols.map((c) => env.keyText(view.column, c));
    // Lebar satu kolom menurut tata letak halaman: nama kolom baru dimiringkan bila memang tidak muat.
    const share = window.innerWidth < 640 ? 1 : visual.layout.w / 24;
    const colWidth = (Math.min(window.innerWidth, 1280) * share - 180) / Math.max(1, colLabels.length);
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: { left: 8, right: 12, top: 8, bottom: 8, containLabel: true },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { dataIndex: number; color: string }) => {
          const c = model.cells[p.dataIndex];
          if (!c) return '';
          let html = tooltipHeader(`${rowLabels[c.ri]} · ${colLabels[c.ci]}`);
          html += tooltipRow(null, env.fieldLabel(view.value), env.valueText(view.value, c.value), env);
          view.tooltips.forEach((f, i) => {
            html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, c.extra[i] ?? null), env);
          });
          return html;
        },
      },
      xAxis: {
        type: 'category',
        data: colLabels,
        position: 'top',
        axisLabel: { ...baseTextStyle(env), color: tokens.muted, interval: 0, rotate: Math.max(...colLabels.map((l) => l.length), 0) * 6.8 > colWidth ? 30 : 0, width: 100, overflow: 'truncate' },
        axisLine: { show: false },
        axisTick: { show: false },
        splitArea: { show: false },
      },
      yAxis: {
        type: 'category',
        data: rowLabels,
        inverse: true,
        axisLabel: { ...baseTextStyle(env), color: tokens.muted, interval: 0, hideOverlap: true, width: 150, overflow: model.rows.length <= 14 ? 'break' : 'truncate', lineHeight: 15 },
        axisLine: { show: false },
        axisTick: { show: false },
        splitArea: { show: false },
      },
      series: [
        {
          type: 'heatmap',
          progressive: 0,
          emphasis: { itemStyle: { borderColor: tokens.textPrimary, borderWidth: 2 } },
          data: model.cells.map((c) => {
            const selected = !hasSelection || selectedKeys!.has(selectionKey([model.rows[c.ri]!, model.cols[c.ci]!])) || selectedKeys!.has(selectionKey([model.rows[c.ri]!]));
            if (c.value === null || !model.domain) {
              return { value: [c.ci, c.ri, 0], itemStyle: { color: blankFill, borderColor: tokens.surface, borderWidth: 2, opacity: selected ? 1 : 0.3 }, label: { show: false } };
            }
            const { fill, ink } = scaleColor(c.value, model.domain, scale, env.mode);
            return {
              value: [c.ci, c.ri, c.value],
              itemStyle: { color: fill, borderColor: tokens.surface, borderWidth: 2, opacity: selected ? 1 : 0.3 },
              label: { show: showLabels, color: ink, fontSize: 12, formatter: () => compactLabel(c.value!, env.locale, view.value.format) },
            };
          }),
        },
      ],
    };
  }, [model, env, view, scale, blankFill, visual.options.dataLabels, selectedKeys, visual.layout.w]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const c = model.cells[e.dataIndex];
    if (!c) return;
    onPoint(
      [
        { field: view.row, value: model.rows[c.ri]! },
        { field: view.column, value: model.cols[c.ci]! },
      ],
      Boolean(native && (native.ctrlKey || native.metaKey)),
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.heatmap')} />
      </div>
      {model.domain && (
        <ScaleLegend
          scale={scale}
          mode={env.mode}
          minText={env.valueText(view.value, model.domain.min)}
          maxText={env.valueText(view.value, model.domain.max)}
          blank={model.blankCells > 0 ? { label: env.t('scale.blank'), fg: env.tokens.axis, bg: env.tokens.surface } : null}
          t={env.t}
        />
      )}
      <Notes
        items={[
          model.blankCells > 0 && env.t('hm.blankCells', { n: model.blankCells }),
          (model.truncatedRows || view.truncated) && env.t('hm.truncatedRows', { n: HEATMAP_MAX_ROWS }),
          model.truncatedCols && env.t('hm.truncatedCols', { n: HEATMAP_MAX_COLS }),
          model.nonNumeric > 0 && env.t('hm.nonNumeric', { n: model.nonNumeric }),
        ]}
      />
    </div>
  );
}
