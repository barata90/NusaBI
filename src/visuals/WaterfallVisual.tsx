import { useMemo, useRef } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type PointKey, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { namesFit, textWidth, wrapText } from './fit';
import { formatCompact } from './format';
import { waterfallView } from './models2c2';
import { seriesColor } from './theme';
import { waterfallBarLabel, waterfallKindLabel } from './labels2c2';
import { useArea } from './SvgTip';
import { nameList, Notes, StripeSwatch, Swatch, stripeFill } from './VisualNotes';
import type { WaterfallBar } from './waterfallData';
import { CustomChart } from 'echarts/charts';

registerCharts(CustomChart);


/**
 * Waterfall: batang mengambang dari total berjalan sebelumnya ke total berjalan baru. Kenaikan
 * memakai warna slot 1 palet, penurunan warna slot 2 dengan pola garis, subtotal/total abu-abu
 * netral dari nol. Label data bertanda (+/−) sehingga arah tidak hanya dibaca dari warna.
 *
 * Saat dibaca di tempat yang sempit, batang dengan nama yang tidak muat di bawahnya digambar mendatar: nama di kiri, angka di kanan.
 */
export function WaterfallVisual({ visual, queries, results, env, selectedKeys, onPoint, reading, phone }: VisualBodyProps) {
  const view = useMemo(() => waterfallView(visual, queries, results), [visual, queries, results]);
  const { model } = view;
  const tokens = env.tokens;
  const colors = useMemo(
    () => ({ increase: seriesColor(env.palette, 0, tokens), decrease: seriesColor(env.palette, 1, tokens), total: tokens.other }),
    [env.palette, tokens],
  );
  const labels = useMemo(() => model.bars.map((b) => waterfallBarLabel(b, view, env)), [model.bars, view, env]);

  const [box, area] = useArea();
  const w = Math.round(area.w / 8) * 8;
  const turned = useRef(false);
  if (reading && w > 0 && (w < 560 || phone)) turned.current ||= !namesFit(labels, (w - 60) / Math.max(1, labels.length) - 5);
  const across = turned.current;
  // Di ponsel tingginya mengikuti banyaknya batang, dan tidak menyusut saat pilihan menyaring isinya.
  const tallest = useRef(0);
  if (phone && w > 0) tallest.current = Math.max(tallest.current, across ? labels.length * 30 + 16 : 300);

  const option = useMemo((): EChartsCoreOption | null => {
    if (w === 0) return null;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const showLabels = visual.options.dataLabels ?? true;
    const signed = (v: number) => (v > 0 ? `+${formatCompact(v, env.locale)}` : v < 0 ? `−${formatCompact(-v, env.locale)}` : formatCompact(0, env.locale));
    const barText = (bar: WaterfallBar) => (bar.kind === 'subtotal' || bar.kind === 'total' ? formatCompact(bar.value, env.locale) : signed(bar.value));
    const names = across ? labels.map((n) => wrapText(n, w * 0.36, 13, 2)) : null;
    const numberRoom = across && showLabels ? 14 + Math.max(0, ...model.bars.map((b) => textWidth(barText(b), 13, 600))) : 0;
    const decreaseFill = stripeFill('rgba(255,255,255,0.55)', colors.decrease);
    const look = (bar: WaterfallBar) => {
      const negative = bar.kind === 'decrease' || (bar.kind === 'other' && bar.value < 0);
      const fill = negative ? decreaseFill : bar.kind === 'increase' || bar.kind === 'other' ? colors.increase : colors.total;
      const tuple = tupleOf(bar, !!view.group);
      const selected = !hasSelection || (tuple !== null && selectedKeys!.has(selectionKey(tuple)));
      return { selected, style: { fill, stroke: negative ? colors.decrease : undefined, lineWidth: negative ? 1 : 0, opacity: selected ? 1 : 0.3 } };
    };
    /** Batang mendatar: angkanya rata kanan di ujung barisnya, dan garis tegak menghubungkannya dengan batang berikutnya. */
    const lyingBar = (i: number, bar: WaterfallBar, api: CustomApi) => {
      const from = api.coord([Math.min(bar.start, bar.end), i]);
      const to = api.coord([Math.max(bar.start, bar.end), i]);
      const band = api.size([0, 1])[1]!;
      const height = Math.min(20, band * 0.62);
      const { style, selected } = look(bar);
      const children: unknown[] = [{ type: 'rect', shape: { x: from[0], y: from[1]! - height / 2, width: Math.max(1.5, to[0]! - from[0]!), height, r: 2 }, style }];
      if (showLabels) {
        children.push({ type: 'text', style: { x: api.getWidth() - 2, y: from[1], text: barText(bar), align: 'right', verticalAlign: 'middle', fill: tokens.textPrimary, opacity: selected ? 1 : 0.45, fontSize: 13, fontWeight: 600, fontFamily: baseTextStyle(env).fontFamily } });
      }
      if (model.bars[i + 1]) {
        const x = api.coord([bar.kind === 'subtotal' || bar.kind === 'total' ? bar.value : bar.end, i])[0];
        children.push({ type: 'line', shape: { x1: x, y1: from[1]! + height / 2, x2: x, y2: from[1]! + band - height / 2 }, style: { stroke: tokens.axis, lineWidth: 1, lineDash: [3, 3] }, silent: true });
      }
      return { type: 'group', children };
    };
    /** Kotak label yang sudah ditempatkan pada render ini (renderItem dipanggil berurutan per batang). */
    const placed: Array<{ x1: number; x2: number; y1: number; y2: number }> = [];
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: across ? { left: 0, right: numberRoom, top: 2, bottom: 2, containLabel: true } : { left: 8, right: 16, top: showLabels ? 28 : 12, bottom: 8, containLabel: true },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { dataIndex: number }) => {
          const bar = model.bars[p.dataIndex];
          if (!bar) return '';
          let html = tooltipHeader(labels[p.dataIndex] ?? '');
          const color = bar.kind === 'decrease' || (bar.kind === 'other' && bar.value < 0) ? colors.decrease : bar.kind === 'increase' || bar.kind === 'other' ? colors.increase : colors.total;
          html += tooltipRow(color, waterfallKindLabel(bar, env.t), bar.kind === 'subtotal' || bar.kind === 'total' ? env.valueText(view.value, bar.value) : signed(bar.value), env);
          if (bar.kind === 'increase' || bar.kind === 'decrease' || bar.kind === 'other') {
            html += tooltipRow(null, env.fieldLabel(view.value), env.valueText(view.value, bar.value), env);
            html += tooltipRow(null, env.t('wf.start'), env.valueText(view.value, bar.start), env);
            html += tooltipRow(null, env.t('wf.end'), env.valueText(view.value, bar.end), env);
          }
          if (bar.kind === 'subtotal' && bar.groupValue != null) html += tooltipRow(null, env.t('wf.groupValue'), env.valueText(view.value, bar.groupValue), env);
          if (view.group && bar.group !== undefined && bar.kind !== 'subtotal') html += tooltipRow(null, env.fieldLabel(view.group), env.keyText(view.group, bar.group), env);
          if (bar.row !== undefined) {
            view.tooltips.forEach((f, i) => {
              html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, view.rows[bar.row!]?.[view.offset + 1 + i] ?? null), env);
            });
          }
          return html;
        },
      },
      ...(across
        ? {
            // Angkanya sudah tertulis di setiap baris, sehingga garis bantu dan angka sumbu tidak diperlukan.
            xAxis: { type: 'value', axisLabel: { show: false }, splitLine: { show: false } },
            yAxis: {
              type: 'category',
              data: labels,
              inverse: true,
              axisLabel: { ...baseTextStyle(env), fontSize: 13, lineHeight: 14, interval: 0, formatter: (_: string, i: number) => names![i]?.join('\n') ?? '' },
              axisLine: { onZero: true, lineStyle: { color: tokens.axis } },
              axisTick: { show: false },
            },
          }
        : {
            xAxis: {
              type: 'category',
              data: labels,
              axisLabel: { ...baseTextStyle(env), color: tokens.muted, hideOverlap: true, rotate: labels.length > 6 ? 30 : 0, width: 110, overflow: 'truncate' },
              axisLine: { lineStyle: { color: tokens.axis } },
              axisTick: { show: false },
            },
            yAxis: {
              type: 'value',
              axisLabel: { ...baseTextStyle(env), color: tokens.muted, formatter: (v: number) => formatCompact(v, env.locale) },
              splitLine: { lineStyle: { color: tokens.grid } },
            },
          }),
      series: [
        {
          type: 'custom',
          encode: across ? { x: [1, 2], y: 0 } : { x: 0, y: [1, 2] },
          data: model.bars.map((b, i) => [i, b.start, b.end]),
          renderItem: (params: { dataIndex: number }, api: CustomApi) => {
            const i = params.dataIndex;
            const bar = model.bars[i]!;
            if (across) return lyingBar(i, bar, api);
            const lo = api.coord([i, Math.min(bar.start, bar.end)]);
            const hi = api.coord([i, Math.max(bar.start, bar.end)]);
            const band = api.size([1, 0])[0];
            const width = Math.min(48, band * 0.62);
            const x = lo[0] - width / 2;
            const { style } = look(bar);
            const goesDown = bar.end < bar.start;
            const text = barText(bar);
            if (i === 0) placed.length = 0;
            // Label disembunyikan bila menimpa label sebelumnya; angka tetap ada di tooltip dan tabel.
            const labelW = text.length * 7 + 4;
            const labelY = goesDown ? lo[1] + 4 : hi[1] - 18;
            const box = { x1: lo[0] - labelW / 2, x2: lo[0] + labelW / 2, y1: labelY, y2: labelY + 14 };
            const fits = showLabels && band >= 24 && !placed.some((b) => b.x1 < box.x2 && box.x1 < b.x2 && b.y1 < box.y2 && box.y1 < b.y2);
            if (fits) placed.push(box);
            const children: unknown[] = [
              {
                type: 'rect',
                shape: { x, y: hi[1], width, height: Math.max(1, lo[1] - hi[1]), r: 2 },
                style,
                ...(fits
                  ? {
                      textContent: { style: { text, fill: tokens.textSecondary, fontSize: 12, fontFamily: baseTextStyle(env).fontFamily } },
                      textConfig: { position: goesDown ? 'bottom' : 'top', distance: 4 },
                    }
                  : {}),
              },
            ];
            const next = model.bars[i + 1];
            if (next) {
              // Garis penghubung dari ujung batang ini ke batang berikutnya (total berjalan).
              const y = api.coord([i, bar.kind === 'subtotal' || bar.kind === 'total' ? bar.value : bar.end])[1];
              const nx = api.coord([i + 1, 0])[0] - width / 2;
              children.push({ type: 'line', shape: { x1: x + width, y1: y, x2: nx, y2: y }, style: { stroke: tokens.axis, lineWidth: 1, lineDash: [3, 3] }, silent: true });
            }
            return { type: 'group', children };
          },
        },
      ],
    };
  }, [model, labels, colors, env, tokens, view, visual.options.dataLabels, selectedKeys, across, w]);

  const pick = (i: number, native?: MouseEvent) => {
    const bar = model.bars[i];
    if (!bar) return;
    const multi = Boolean(native && (native.ctrlKey || native.metaKey));
    if (bar.kind === 'increase' || bar.kind === 'decrease') {
      const keys: PointKey[] = [{ field: view.category, value: bar.key }];
      if (view.group) keys.push({ field: view.group, value: bar.group ?? null });
      onPoint(keys, multi);
    } else if (bar.kind === 'subtotal' && view.group) {
      onPoint([{ field: view.group, value: bar.key }], multi);
    }
  };

  const groupName = (g: Scalar) => (view.group ? env.keyText(view.group, g) : '');
  return (
    <div className="flex h-full flex-col">
      <div ref={box} className="min-h-0 flex-1" style={phone ? { flex: 'none', height: tallest.current || 300 } : undefined}>
        {option && (
          <EChart
            option={option}
            onClick={(e: ECElementEvent, native) => pick(e.dataIndex, native)}
            onPlot={reading ? (x, y, native) => pick(Math.round(across ? y : x), native) : undefined}
            along={across ? 'y' : 'x'}
            ariaLabel={visual.title ?? env.t('vt.waterfall')}
          />
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-2 pb-1 text-xs text-[var(--text-secondary)]" aria-label={env.t('wf.legend')} role="list">
        <span role="listitem" className="flex items-center gap-1">
          <Swatch color={colors.increase} />+ {env.t('wf.increase')}
        </span>
        <span role="listitem" className="flex items-center gap-1">
          <StripeSwatch fg="rgba(255,255,255,0.7)" bg={colors.decrease} />− {env.t('wf.decrease')}
        </span>
        <span role="listitem" className="flex items-center gap-1">
          <Swatch color={colors.total} />
          {view.group && visual.options.subtotals !== false ? `${env.t('wf.subtotal')} / ${env.t('wf.total')}` : env.t('wf.total')}
        </span>
      </div>
      <Notes
        items={[
          view.truncated && env.t('wf.otherNote', { n: view.limit }),
          model.skipped.length > 0 &&
            env.t('wf.skipped', {
              n: model.skipped.length,
              names: nameList(
                model.skipped.map((s) => (view.group ? `${groupName(s.group ?? null)} · ${env.keyText(view.category, s.category)}` : env.keyText(view.category, s.category))),
                env.t,
              ),
            }),
          model.mismatch && env.t('wf.mismatch', { steps: env.valueText(view.value, model.mismatch.stepsSum), total: env.valueText(view.value, model.mismatch.total) }),
          ...model.groupMismatches.map((g) =>
            env.t('wf.groupMismatch', { name: groupName(g.group), steps: env.valueText(view.value, g.stepsSum), total: env.valueText(view.value, g.total) }),
          ),
        ]}
      />
    </div>
  );
}

/** Tuple cross-filter batang (urutan sama dengan kunci onClick). */
function tupleOf(bar: WaterfallBar, hasGroup: boolean): Scalar[] | null {
  if (bar.kind === 'increase' || bar.kind === 'decrease') return hasGroup ? [bar.key, bar.group ?? null] : [bar.key];
  if (bar.kind === 'subtotal') return [bar.key];
  return null;
}

/** Bagian API seri kustom ECharts yang dipakai renderItem. */
interface CustomApi {
  coord(v: number[]): number[];
  size(v: number[]): number[];
  getWidth(): number;
}
