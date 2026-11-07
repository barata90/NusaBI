import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { funnelView } from './models2c2';
import { inkOn, seriesColor } from './theme';
import { pctText } from './labels2c2';
import { nameList, Notes } from './VisualNotes';
import { CustomChart } from 'echarts/charts';

registerCharts(CustomChart);


/**
 * Funnel: tahap tersusun dari atas ke bawah sesuai urutan visual (bawaan nilai terbesar dulu).
 * Setiap tahap adalah batang terpusat yang lebarnya tepat sebanding dengan nilainya (bukan
 * trapesium yang meruncing ke nol), dihubungkan bidang abu-abu yang memperlihatkan penyusutan.
 * Label menyebut nama, nilai, dan persentase terhadap tahap pertama atau tahap sebelumnya;
 * tooltip memuat keduanya.
 */
export function FunnelVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const view = useMemo(() => funnelView(queries, results), [queries, results]);
  const { model } = view;
  const relative = visual.options.funnelPercent ?? 'first';

  const option = useMemo((): EChartsCoreOption => {
    const tokens = env.tokens;
    const color = seriesColor(env.palette, 0, tokens);
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const showLabels = visual.options.dataLabels ?? true;
    const pct = (v: number | null) => pctText(v, env.locale);
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { dataIndex: number }) => {
          const s = model.stages[p.dataIndex];
          if (!s) return '';
          let html = tooltipHeader(env.keyText(view.category, s.key));
          html += tooltipRow(color, env.fieldLabel(view.value), env.valueText(view.value, s.value), env);
          html += tooltipRow(null, env.t('fn.pctFirst'), pct(s.pctFirst), env);
          html += tooltipRow(null, env.t('fn.pctPrev'), pct(s.pctPrev), env);
          view.tooltips.forEach((f, i) => {
            html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, view.rows[s.row]?.[2 + i] ?? null), env);
          });
          return html;
        },
      },
      series: [
        {
          type: 'custom',
          coordinateSystem: 'none',
          data: model.stages.map((s, i) => [i, s.value]),
          renderItem: (params: { dataIndex: number }, api: { getWidth(): number; getHeight(): number }) => {
            const i = params.dataIndex;
            const s = model.stages[i]!;
            const n = model.stages.length;
            const pad = 8;
            const W = api.getWidth() - pad * 2;
            const band = (api.getHeight() - pad * 2) / n;
            const h = Math.max(4, band * 0.74);
            const cx = pad + W / 2;
            const y = pad + i * band + (band - h) / 2;
            const widthOf = (v: number) => (model.max > 0 ? (v / model.max) * W : 0);
            const w = widthOf(s.value);
            const selected = !hasSelection || selectedKeys!.has(selectionKey([s.key]));
            const children: unknown[] = [];
            const next = model.stages[i + 1];
            if (next) {
              // Penghubung ke tahap berikutnya: memperlihatkan penyusutan antartahap.
              const nw = widthOf(next.value);
              const y2 = pad + (i + 1) * band + (band - h) / 2;
              children.push({
                type: 'polygon',
                shape: { points: [[cx - w / 2, y + h], [cx + w / 2, y + h], [cx + nw / 2, y2], [cx - nw / 2, y2]] },
                style: { fill: tokens.grid, opacity: selected ? 0.8 : 0.3 },
                silent: true,
              });
            }
            const ratio = relative === 'previous' ? s.pctPrev : s.pctFirst;
            const name = env.keyText(view.category, s.key);
            const detail = `${env.valueText(view.value, s.value)} · ${pct(ratio)}`;
            const twoLines = h >= 34;
            const text = twoLines ? `${name}\n${detail}` : `${name}: ${detail}`;
            const textW = Math.max(...text.split('\n').map((x) => x.length)) * 7 + 12;
            const inside = textW < w;
            children.push({
              type: 'rect',
              shape: { x: cx - w / 2, y, width: Math.max(w, 1), height: h, r: 2 },
              style: { fill: color, opacity: selected ? 1 : 0.3 },
              ...(showLabels
                ? {
                    textContent: {
                      style: {
                        text,
                        fill: inside ? inkOn(color) : tokens.textPrimary,
                        fontSize: 12,
                        lineHeight: 16,
                        fontFamily: baseTextStyle(env).fontFamily,
                        align: 'center',
                        // Label lebih lebar dari batang: teks utama dengan halo agar terbaca di atas batang dan latar.
                        ...(inside ? {} : { textBorderColor: tokens.surface, textBorderWidth: 3 }),
                      },
                    },
                    textConfig: { position: 'inside' },
                  }
                : {}),
            });
            return { type: 'group', children };
          },
        },
      ],
    };
  }, [model, env, view, visual.options.dataLabels, relative, selectedKeys]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const s = model.stages[e.dataIndex];
    if (!s) return;
    onPoint([{ field: view.category, value: s.key }], Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.funnel')} />
      </div>
      <Notes
        items={[
          view.truncated && env.t('visual.truncated', { n: view.limit }),
          model.excluded.length > 0 &&
            env.t('fn.excluded', {
              n: model.excluded.length,
              names: nameList(
                model.excluded.map((x) => `${env.keyText(view.category, x.key)} (${env.t(`visual.reason.${x.reason}`)})`),
                env.t,
              ),
            }),
        ]}
      />
    </div>
  );
}
