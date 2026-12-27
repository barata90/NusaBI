import { useEffect, useRef } from 'react';
import { AriaComponent, GridComponent, LegendComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption, ECElementEvent, EChartsType } from 'echarts/core';

// Komponen bersama. Jenis grafik didaftarkan oleh modul visual masing-masing (`registerCharts`),
// sehingga kode grafik yang jarang dipakai (peta, treemap, gauge, …) ikut dimuat malas bersama visualnya.
echarts.use([GridComponent, TooltipComponent, LegendComponent, MarkLineComponent, MarkPointComponent, AriaComponent, CanvasRenderer]);

/** Mendaftarkan jenis grafik ECharts yang dipakai sebuah modul visual (dipanggil saat modul dimuat). */
export function registerCharts(...extensions: Parameters<typeof echarts.use>[0][]): void {
  echarts.use(extensions.flat());
}

/** Mendaftarkan GeoJSON ke registry peta ECharts (nama unik per isi; lihat MapVisual). */
export function registerGeoMap(name: string, geoJson: object): void {
  echarts.registerMap(name, geoJson as Parameters<typeof echarts.registerMap>[1]);
}

export type ChartClick = (e: ECElementEvent, native: MouseEvent | undefined) => void;

/** Klik di bidang gambar, di luar batang atau titiknya: letaknya menurut kedua sumbu (sumbu kategori: nomor kategorinya). */
export type PlotClick = (x: number, y: number, native: MouseEvent | undefined) => void;

interface Props {
  option: EChartsCoreOption;
  onClick?: ChartClick;
  onPlot?: PlotClick;
  /** Arah kategorinya: `x` untuk kolom dan garis, `y` untuk batang mendatar. */
  along?: 'x' | 'y';
  ariaLabel: string;
}

/**
 * Pembungkus ECharts: satu instans per komponen, ukuran mengikuti kontainer
 * (ResizeObserver), dan opsi diganti penuh agar seri lama tidak tertinggal.
 *
 * Atribut `data-chart-ready` bernilai "true" setelah ECharts selesai menggambar opsi terakhir
 * (peristiwa `finished`) dan kembali "false" saat opsi atau ukuran berubah. Test e2e menunggu
 * sinyal ini sebelum mengklik posisi pada kanvas, sehingga tidak bergantung pada waktu tunggu.
 */
export function EChart({ option, onClick, onPlot, along = 'x', ariaLabel }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const clickRef = useRef<ChartClick | undefined>(onClick);
  clickRef.current = onClick;
  const plotRef = useRef({ onPlot, along });
  plotRef.current = { onPlot, along };

  useEffect(() => {
    const el = ref.current!;
    const instance = echarts.init(el, undefined, { renderer: 'canvas' });
    chart.current = instance;
    instance.on('click', (e) => clickRef.current?.(e as ECElementEvent, (e as ECElementEvent).event?.event as MouseEvent | undefined));
    // Batang yang pendek dan garis tanpa titik sulit dikenai: seluruh barisnya, atau seluruh kolomnya beserta tulisan di bawahnya, ikut menerima klik.
    const zr = instance.getZr();
    const inside = (e: { offsetX: number; offsetY: number; target?: unknown }) => {
      const { onPlot: active, along: way } = plotRef.current;
      if (!active || e.target) return false;
      const [x, y, middle] = [e.offsetX, e.offsetY, instance.getHeight() / 2];
      return instance.containPixel({ gridIndex: 0 }, way === 'y' ? [instance.getWidth() / 2, y] : [x, y > middle ? middle : y]);
    };
    zr.on('mousemove', (e) => {
      if (inside(e)) zr.setCursorStyle('pointer');
    });
    zr.on('click', (e) => {
      if (!inside(e)) return;
      const [x, y] = instance.convertFromPixel({ gridIndex: 0 }, [e.offsetX, e.offsetY]) as number[];
      plotRef.current.onPlot?.(x!, y!, e.event as MouseEvent | undefined);
    });
    instance.on('finished', () => {
      el.dataset.chartReady = 'true';
    });
    const ro = new ResizeObserver(() => {
      el.dataset.chartReady = 'false';
      instance.resize();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    if (ref.current) ref.current.dataset.chartReady = 'false';
    chart.current?.setOption(option, { notMerge: true, lazyUpdate: true });
  }, [option]);

  return <div ref={ref} className="h-full w-full" role="img" aria-label={ariaLabel} data-chart-ready="false" />;
}
