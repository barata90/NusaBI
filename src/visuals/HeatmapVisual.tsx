import { useMemo, useRef } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { ColorScaleId } from '../report/types';
import { scaleColor } from './colorScale';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { namesFit, textWidth, wrapText } from './fit';
import { compactLabel, formatNumber } from './format';
import { HEATMAP_MAX_COLS, HEATMAP_MAX_ROWS } from './heatmapData';
import { heatmapView } from './models2c2';
import { useArea } from './SvgTip';
import { Notes, ScaleLegend, stripeFill } from './VisualNotes';
import { HeatmapChart } from 'echarts/charts';

registerCharts(HeatmapChart);

/** Label angka ditampilkan bila sel tidak terlalu banyak agar tetap terbaca. */
const MAX_LABELLED_CELLS = 400;

/**
 * Heatmap: kisi baris × kolom berwarna menurut skala gradasi (tema dan palet aman buta warna,
 * lihat `colorScale.ts`). Angka tampil di sel dan tooltip; sel tanpa nilai berpola garis.
 */
export function HeatmapVisual({ visual, queries, results, env, selectedKeys, onPoint, phone }: VisualBodyProps) {
  const view = useMemo(() => heatmapView(queries, results), [queries, results]);
  const { model } = view;
  const scale: ColorScaleId = visual.options.colorScale ?? 'blue';
  const blankFill = useMemo(() => stripeFill(env.tokens.axis, env.tokens.surface), [env.tokens]);

  const [box, area] = useArea();
  const [w, h] = [Math.round(area.w / 8) * 8, Math.round(area.h / 8) * 8];
  // Di ponsel tingginya mengikuti banyaknya baris, dan tidak menyusut saat pilihan menyaring isinya.
  const tallest = useRef(0);
  if (phone && w > 0) tallest.current = Math.max(tallest.current, model.rows.length * (model.rows.some((r) => textWidth(env.keyText(view.row, r), 12) > w * 0.4) ? 31 : 27) + 66);

  const option = useMemo((): EChartsCoreOption | null => {
    if (w === 0) return null;
    const tokens = env.tokens;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const showLabels = (visual.options.dataLabels ?? true) && model.cells.length <= MAX_LABELLED_CELLS;
    const rowLabels = model.rows.map((r) => env.keyText(view.row, r));
    const colLabels = model.cols.map((c) => env.keyText(view.column, c));
    // Setiap nama tertulis: nama baris dalam dua baris bila tempatnya cukup, nama kolom di bawah satu sama lain selama muat.
    const band = (h - 40) / Math.max(1, rowLabels.length);
    const names = rowLabels.map((n) => wrapText(n, w < 480 ? w * (band >= 29 ? 0.33 : 0.4) : 170, 12, band >= 29 ? 2 : 1));
    const nameWidth = Math.max(0, ...names.flatMap((lines) => lines.map((l) => textWidth(l, 12))));
    const cell = (w - 28 - nameWidth) / Math.max(1, colLabels.length);
    const heads = [12, 11].find((size) => namesFit(colLabels, cell - 1, size));
    // Angka di kotak yang sempit ditulis tanpa desimal; bila tetap tidak muat, hurufnya mengecil.
    const wide = (write: (v: number) => string, size: number) => Math.max(0, ...model.cells.map((c) => (c.value === null ? 0 : textWidth(write(c.value), size))));
    const full = (v: number) => compactLabel(v, env.locale, view.value.format);
    const brief = (v: number) => formatNumber(v, env.locale, { ...(view.value.format ?? { kind: 'auto' }), decimals: 0, ...(view.value.format?.kind === 'percent' ? {} : { compact: true }) });
    // Yang paling singkat: tanpa lambang mata uang, yang tetap tertulis di legendanya.
    const bare = (v: number) => (view.value.format?.kind === 'percent' ? brief(v) : formatNumber(v, env.locale, { kind: 'number', decimals: 0, compact: true }));
    const write = !showLabels || wide(full, 12) <= cell - 5 ? full : wide(brief, 11) <= cell - 4 ? brief : bare;
    const labelSize = !showLabels ? 12 : ([12, 11].find((size) => wide(write, size) <= cell - 4) ?? 10.5);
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
        axisLabel: { ...baseTextStyle(env), color: tokens.muted, ...(heads ? { interval: 0, fontSize: heads, lineHeight: 14, formatter: (n: string) => wrapText(n, cell - 1, heads, 3).join('\n') } : { interval: cell >= 15 ? 0 : 'auto', rotate: 30, width: 100, overflow: 'truncate' }) },
        axisLine: { show: false },
        axisTick: { show: false },
        splitArea: { show: false },
      },
      yAxis: {
        type: 'category',
        data: rowLabels,
        inverse: true,
        axisLabel: { ...baseTextStyle(env), color: tokens.muted, interval: band >= 12 ? 0 : 'auto', hideOverlap: band < 12, lineHeight: 14, formatter: (_: string, i: number) => names[i]?.join('\n') ?? '' },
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
            const { fill, ink } = scaleColor(c.value, model.domain, scale, env.mode, env.palette[0]);
            return {
              value: [c.ci, c.ri, c.value],
              itemStyle: { color: fill, borderColor: tokens.surface, borderWidth: 2, opacity: selected ? 1 : 0.3 },
              label: { show: showLabels, color: ink, fontSize: labelSize, formatter: () => write(c.value!) },
            };
          }),
        },
      ],
    };
  }, [model, env, view, scale, blankFill, visual.options.dataLabels, selectedKeys, w, h]);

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
      <div ref={box} className="min-h-0 flex-1" style={phone ? { flex: 'none', height: tallest.current || 300 } : undefined}>
        {option && <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.heatmap')} />}
      </div>
      {model.domain && (
        <ScaleLegend
          scale={scale}
          own={env.palette[0]}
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
