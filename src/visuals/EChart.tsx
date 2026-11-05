import { useEffect, useRef } from 'react';
import { BarChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import { AriaComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption, ECElementEvent, EChartsType } from 'echarts/core';

echarts.use([BarChart, LineChart, PieChart, ScatterChart, GridComponent, TooltipComponent, LegendComponent, AriaComponent, CanvasRenderer]);

export type ChartClick = (e: ECElementEvent, native: MouseEvent | undefined) => void;

interface Props {
  option: EChartsCoreOption;
  onClick?: ChartClick;
  ariaLabel: string;
}

/**
 * Pembungkus ECharts: satu instans per komponen, ukuran mengikuti kontainer
 * (ResizeObserver), dan opsi diganti penuh agar seri lama tidak tertinggal.
 */
export function EChart({ option, onClick, ariaLabel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const clickRef = useRef<ChartClick | undefined>(onClick);
  clickRef.current = onClick;

  useEffect(() => {
    const el = ref.current!;
    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chart.current = instance;
    instance.on('click', (e) => clickRef.current?.(e as ECElementEvent, (e as ECElementEvent).event?.event as MouseEvent | undefined));
    const ro = new ResizeObserver(() => instance.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

  return <div ref={ref} className="h-full w-full" role="img" aria-label={ariaLabel} />;
}
