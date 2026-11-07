import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type PointKey, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { formatCompact, formatNumber } from './format';
import { treemapView } from './models2c2';
import { inkOn, seriesColor } from './theme';
import type { TreemapNode } from './treemapData';
import { nameList, Notes } from './VisualNotes';
import { TreemapChart } from 'echarts/charts';

registerCharts(TreemapChart);

interface EchNode {
  name: string;
  value: number;
  path: Scalar[];
  /** Persegi "Lainnya" (gabungan kategori level teratas). */
  others?: boolean;
  children?: EchNode[];
  itemStyle: { color: string; opacity: number };
  label: { color: string };
  upperLabel?: { color: string };
}

/**
 * Treemap: luas sebanding dengan nilai. Warna mengikuti entitas level teratas (urutan nilai kunci,
 * sama dengan pai); pada tampilan bertingkat anak memakai warna induknya, dipisahkan celah dan
 * diberi label, sehingga identitas tidak hanya dibaca dari warna.
 */
export function TreemapVisual({ visual, queries, results, env, selectedKeys, onPoint }: VisualBodyProps) {
  const view = useMemo(() => treemapView(queries, results), [queries, results]);
  const { model } = view;
  const depth = view.levels.length;
  const othersValue = view.others && view.others.value !== null && view.others.value > 0 ? view.others.value : null;
  const total = useMemo(() => model.nodes.reduce((s, n) => s + n.value, 0) + (othersValue ?? 0), [model.nodes, othersValue]);
  const othersLabel = view.others ? env.t('others.label') : '';
  const othersCount = view.others ? env.t(view.others.atLeast ? 'others.countAtLeast' : 'others.count', { n: view.others.count }) : '';

  const option = useMemo((): EChartsCoreOption => {
    const tokens = env.tokens;
    const hasSelection = selectedKeys && selectedKeys.size > 0;
    const isSelected = (path: Scalar[]) => {
      if (!hasSelection) return true;
      // Tuple pilihan: level terdalam lebih dulu (lihat onClick).
      for (let k = path.length; k >= 1; k--) if (selectedKeys!.has(selectionKey(path.slice(0, k).reverse()))) return true;
      return false;
    };
    const toEch = (n: TreemapNode): EchNode => {
      const color = seriesColor(env.palette, n.colorIndex, tokens);
      return {
        name: env.keyText(view.levels[n.path.length - 1]!, n.key),
        value: n.value,
        path: n.path,
        itemStyle: { color, opacity: isSelected(n.path) ? 1 : 0.3 },
        label: { color: inkOn(color) },
        ...(n.children ? { upperLabel: { color: inkOn(color) }, children: n.children.map(toEch) } : {}),
      };
    };
    const showLabels = visual.options.dataLabels ?? true;
    const nodeByPath = new Map<string, TreemapNode>();
    const index = (n: TreemapNode) => {
      nodeByPath.set(selectionKey(n.path), n);
      n.children?.forEach(index);
    };
    model.nodes.forEach(index);
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      tooltip: {
        ...tooltipBase(env),
        trigger: 'item',
        formatter: (p: { data?: EchNode; color: string }) => {
          const d = p.data;
          if (!d) return '';
          if (d.others) {
            let html = tooltipHeader(`${othersLabel} (${othersCount})`);
            html += tooltipRow(p.color, env.fieldLabel(view.value), env.valueText(view.value, d.value), env);
            if (total > 0) html += tooltipRow(null, env.t('visual.share'), formatNumber(d.value / total, env.locale, { kind: 'percent', decimals: 1 }), env);
            return html;
          }
          const node = nodeByPath.get(selectionKey(d.path));
          if (!node) return '';
          let html = tooltipHeader(d.path.map((v, i) => env.keyText(view.levels[i]!, v)).join(' › '));
          html += tooltipRow(p.color, env.fieldLabel(view.value), env.valueText(view.value, node.engineValue ?? node.value), env);
          if (total > 0) html += tooltipRow(null, env.t('visual.share'), formatNumber(node.value / total, env.locale, { kind: 'percent', decimals: 1 }), env);
          if (node.row !== undefined) {
            view.tooltips.forEach((f, i) => {
              html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, view.rows[node.row!]?.[depth + 1 + i] ?? null), env);
            });
          }
          return html;
        },
      },
      series: [
        {
          type: 'treemap',
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          left: 4,
          right: 4,
          top: 4,
          bottom: 4,
          sort: 'desc',
          visibleMin: 1,
          itemStyle: { borderColor: tokens.surface, borderWidth: 1, gapWidth: 1 },
          label: {
            show: showLabels,
            fontSize: 12,
            overflow: 'truncate',
            formatter: (p: { name: string; value: number }) => `${p.name}\n${formatCompact(p.value, env.locale)}`,
          },
          upperLabel: depth > 1 ? { show: true, height: 22, fontSize: 12, fontWeight: 600, overflow: 'truncate' } : { show: false },
          levels:
            depth > 1
              ? [
                  { itemStyle: { borderColor: tokens.surface, borderWidth: 0, gapWidth: 3 } },
                  ...Array.from({ length: depth - 1 }, () => ({ itemStyle: { borderColor: tokens.surface, borderWidth: 2, gapWidth: 1 } })),
                ]
              : undefined,
          data: [
            ...model.nodes.map(toEch),
            ...(othersValue !== null
              ? [
                  {
                    name: othersLabel,
                    value: othersValue,
                    path: [],
                    others: true,
                    itemStyle: { color: seriesColor(env.palette, 99, tokens), opacity: hasSelection ? 0.3 : 1 },
                    label: { color: inkOn(seriesColor(env.palette, 99, tokens)) },
                  },
                ]
              : []),
          ],
        },
      ],
    };
  }, [model, env, view, depth, total, visual.options.dataLabels, selectedKeys, othersValue, othersLabel, othersCount]);

  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    const data = e.data as { path?: Scalar[]; others?: boolean } | undefined;
    // "Lainnya" bukan satu nilai kunci, sehingga tidak menjadi sumber cross-filter atau drill.
    const path = data?.path;
    if (!path || data?.others) return;
    // Level terdalam dari persegi yang diklik lebih dulu: dipakai sebagai nilai drill.
    const keys: PointKey[] = path.map((value, i) => ({ field: view.levels[i]!, value })).reverse();
    onPoint(keys, Boolean(native && (native.ctrlKey || native.metaKey)));
  };

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} ariaLabel={visual.title ?? env.t('vt.treemap')} />
      </div>
      <Notes
        items={[
          view.truncated && env.t('tm.truncated', { n: view.limit }),
          view.others && env.t(othersValue === null ? 'others.notDrawn' : 'others.note', { count: othersCount, value: env.valueText(view.value, view.others.value) }),
          model.excluded.length > 0 &&
            env.t('tm.excluded', {
              n: model.excluded.length,
              names: nameList(
                model.excluded.map((x) => `${x.path.map((v, i) => env.keyText(view.levels[i]!, v)).join(' › ')} (${env.t(`visual.reason.${x.reason}`)})`),
                env.t,
              ),
            }),
        ]}
      />
    </div>
  );
}
