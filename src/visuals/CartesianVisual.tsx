import { useMemo } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { axisNumber } from './format';
import { mixColors, readableInk, seriesColor } from './theme';
import { markedValues } from './marked';
import { colorRank, keyComparator } from './query';
import { medianOf } from '../stats/line';
import { CF_SYMBOL, chartCf, type ChartPointStyle } from './chartCf';
import { ChartCfLegend, chartCfTooltip } from './CfDecor';
import { BarChart, LineChart } from 'echarts/charts';
import { anomalyNotes, anomalyView, type AnomalyView } from './anomalyData';
import { Notes } from './VisualNotes';
import { formatNumber } from './format';
import type { SeriesPoint } from '../insights/stats';
import { forecastNotes, forecastView, type ForecastView } from './forecastData';

registerCharts(BarChart, LineChart);

const MAX_SERIES = 20;
/** Seri bantu pita rentang harapan (deteksi anomali); tidak tampil di legenda dan tooltip. */
const BAND_STACK = '__nusabi_anomali';
const BAND_LOWER = '__nusabi_anomali_bawah';
const BAND_RANGE = '__nusabi_anomali_rentang';
/** Seri bantu peramalan: garis ramalan dan pita interval prediksi (tidak tampil di legenda). */
const FC_STACK = '__nusabi_ramalan';
const FC_LINE = '__nusabi_ramalan_garis';
const FC_LOWER = '__nusabi_ramalan_bawah';
const FC_RANGE = '__nusabi_ramalan_rentang';

/** Penanda anomali: segitiga ke atas (di atas rentang) atau ke bawah (di bawah rentang). */
function anomalyMark(p: SeriesPoint | null | undefined) {
  if (!p || p.anomaly === null) return null;
  return { symbol: 'triangle', symbolRotate: p.anomaly === 1 ? 0 : 180, symbolSize: 15 };
}

interface SeriesData {
  name: string;
  colorIndex: number;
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
export function CartesianVisual({ visual, queries, results, env, selectedKeys, onPoint, derived, reading }: VisualBodyProps) {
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
        series.push({ colorIndex: i, name: env.fieldLabel(f), values: rows.map((r) => r[1 + i] as number | null), rows, measureIndex: mainMeasures.indexOf(f) }),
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
      const rank = colorRank(results, 1);
      shown.forEach((v, i) =>
        series.push({ colorIndex: rank(v, i), name: env.keyText(legend, v), values: new Array(categories.length).fill(null), legendValue: v, rows: new Array(categories.length).fill(null), measureIndex: 0 }),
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

  // Deteksi anomali (garis/area tanpa legenda): pita rentang harapan dan penanda pada seri pertama.
  const anomaly = useMemo((): AnomalyView | null => anomalyView(queries, results, visual.options.stacking), [queries, results, visual.options.stacking]);
  const anomalyActive = !legend && anomaly?.status === 'ok';

  // Peramalan (garis/area tanpa legenda): garis putus-putus dan pita interval sesudah titik latih terakhir.
  const forecast = useMemo((): ForecastView | null => (legend ? null : forecastView(queries, results, derived)), [legend, queries, results, derived]);
  const fcActive = forecast?.status === 'ok';

  // Pilihan di grafik lain, ditandai di dalam batang yang tetap menampilkan semuanya.
  const marked = useMemo(() => (legend ? null : markedValues(results)), [legend, results]);

  const option = useMemo((): EChartsCoreOption => {
    const { categories, series } = model;
    const type = visual.type;
    const horizontal = type === 'bar';
    const isLine = type === 'line' || type === 'area';
    const stacking = visual.options.stacking ?? 'clustered';
    const stacked = (type !== 'line' && stacking !== 'clustered') || false;
    const percent = stacking === 'percent' && type !== 'line';
    const percentValue = valueFields.length > 0 && valueFields.every((f) => f.format?.kind === 'percent');
    const tokens = env.tokens;

    // Persentase 100% dihitung dari nilai seri yang ditampilkan per kategori.
    const totalsPerCat = categories.map((_, ci) => series.reduce((s, x) => s + Math.abs(x.values[ci] ?? 0), 0));
    const display = (v: number | null, ci: number) => (percent ? (v == null || !totalsPerCat[ci] ? null : v / totalsPerCat[ci]!) : v);

    // Deret bulanan (semua tanggal jatuh di tanggal 1) ditulis sebagai bulan dan tahun.
    const monthly = axis.dataType === 'date' && categories.length > 2 && categories.every((c) => /^\d{4}-\d{2}-01/.test(String(c)));
    const month = new Intl.DateTimeFormat(env.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
    const catLabels = [...categories, ...(fcActive ? forecast!.futureKeys : [])].map((c) => (monthly && /^\d{4}-\d{2}-01/.test(String(c)) ? month.format(new Date(`${String(c).slice(0, 10)}T00:00:00Z`)) : env.keyText(axis, c)));
    const manyPoints = categories.length > 30;
    const selection = selectedKeys;
    const isSelected = (ci: number, s: SeriesData) => {
      if (!selection || selection.size === 0) return true;
      const keyVals = legend ? [categories[ci]!, s.legendValue ?? null] : [categories[ci]!];
      return selection.has(selectionKey(keyVals)) || selection.has(selectionKey([categories[ci]!]));
    };

    const top = Math.max(0, ...series.flatMap((s) => s.values.map((v) => Math.abs(v ?? 0))));
    const decimals = percent || top > 0.05 ? 0 : top > 0.005 ? 1 : 2;
    const near = type === 'line' && visual.options.near === true;
    const seen = near ? series.flatMap((s) => s.values.filter((v): v is number => v !== null)) : [];
    const short = axisNumber(seen.length ? Math.min(...seen) : 0, seen.length ? Math.max(...seen) : top, env.locale);
    // Nilai yang sudah tertulis di setiap batang tidak perlu garis bantu dan angka sumbu.
    const written = !isLine && !stacked && visual.options.dataLabels === true && series.length === 1;
    const valueAxis = {
      type: 'value',
      scale: near,
      max: percent ? 1 : undefined,
      axisLabel: {
        show: !written,
        ...baseTextStyle(env),
        color: tokens.muted,
        // Visual sempit (mis. bar horizontal di kolom kecil): label nilai yang bertumpuk disembunyikan.
        hideOverlap: true,
        formatter: (v: number) => (percent || percentValue ? `${(v * 100).toFixed(decimals)}%` : short(v)),
      },
      splitLine: { show: !written, lineStyle: { color: tokens.grid, width: 1, type: 'solid' } },
      axisLine: { show: false },
    };
    const categoryAxis = {
      type: 'category',
      data: catLabels,
      inverse: horizontal,
      boundaryGap: !isLine,
      triggerEvent: !!reading && !legend,
      axisLabel: {
        ...baseTextStyle(env),
        color: horizontal ? tokens.textSecondary : tokens.muted,
        fontSize: horizontal ? 13 : 12,
        hideOverlap: true,
        // Sedikit kategori: setiap nama ditulis, bila perlu dalam dua baris.
        ...(!horizontal && !isLine && categories.length <= 6 ? { interval: 0 } : {}),
        // Kategori panjang di sumbu horizontal dimiringkan dan dipotong agar tidak bertumpuk.
        rotate: !horizontal && !isLine && categories.length > 6 ? 30 : 0,
        // Batang mendatar: nama panjang ditulis dalam dua baris selama kategorinya sedikit.
        width: horizontal ? 150 : !isLine && categories.length <= 6 ? 84 : 110,
        overflow: (horizontal && categories.length <= 14) || (!horizontal && !isLine && categories.length <= 6) ? 'break' : 'truncate',
        lineHeight: 15,
      },
      axisLine: { lineStyle: { color: tokens.axis } },
      axisTick: { show: false },
    };

    // Nama di ujung garis hanya bila grafiknya tetap mendapat ruang; di layar sempit nama panjang pindah ke atas.
    const endRoom = type === 'line' && visual.options.endLabels ? 20 + 7.2 * Math.max(0, ...series.map((x) => x.name.length)) : 0;
    const wide = Math.min(window.innerWidth, 1280) * (window.innerWidth < 640 ? 1 : visual.layout.w / 24);
    const endLabels = endRoom > 0 && endRoom <= wide * 0.45;
    const stackLegend = endRoom > 0 && !endLabels && series.length > 1;

    // Nama di ujung garis: nilai akhir yang berdekatan diberi jarak agar namanya tidak bertumpuk.
    const endOffset: number[] = [];
    if (endLabels) {
      const flat = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
      const unit = Math.max(1e-9, Math.max(...flat) - Math.min(0, ...flat)) / 200;
      const ends = series.map((s, si) => ({ si, y: (s.values.findLast((v) => v !== null) ?? 0) / unit })).sort((a, b) => b.y - a.y);
      let floor = Infinity;
      for (const e of ends) {
        const y = Math.min(e.y, floor - 15);
        endOffset[e.si] = e.y - y;
        floor = y;
      }
    }

    // Garis acuan: rata-rata, median, atau angka tetap; pada batang bertumpuk dihitung dari jumlah per kategori.
    const guideLines = () => {
      const guides = percent ? [] : (visual.options.guides ?? []);
      if (!guides.length || !series.length) return undefined;
      const values = stacked ? categories.map((_, ci) => series.reduce((a, x) => a + (x.values[ci] ?? 0), 0)) : series[0]!.values.filter((v): v is number => v !== null);
      const field = valueFields[0]!;
      const data = guides.flatMap((g) => {
        const at = g.kind === 'fixed' ? g.value : !values.length ? undefined : g.kind === 'median' ? medianOf(values) : values.reduce((a, b) => a + b, 0) / values.length;
        if (at === undefined || !Number.isFinite(at)) return [];
        const name = g.label?.trim() || (g.kind === 'fixed' ? '' : env.t(`guide.${g.kind}`));
        return [{ [horizontal ? 'xAxis' : 'yAxis']: at, label: { formatter: `${name ? `${name} ` : ''}${env.valueText(field, at)}` } }];
      });
      return {
        silent: true,
        symbol: 'none',
        animation: false,
        lineStyle: { color: tokens.textSecondary, width: 1.5, type: [5, 4] },
        label: { show: true, position: horizontal ? 'end' : 'insideEndTop', color: tokens.textPrimary, fontSize: 12, fontWeight: 600, fontFamily: baseTextStyle(env).fontFamily },
        data,
      };
    };

    // Garis: titik yang diklik diberi lingkaran, garis tegak, dan namanya, karena titik pada deret panjang tidak digambar.
    const chosen = isLine && selection && selection.size > 0 ? categories.map((_, ci) => ci) : [];
    const chosenIn = (s: SeriesData) => chosen.filter((ci) => isSelected(ci, s) && s.values[ci] != null);
    const named = series.findIndex((s) => chosenIn(s).length > 0);
    const chosenPoints = (s: SeriesData, si: number, color: string) => {
      const at = chosenIn(s);
      if (!at.length) return undefined;
      const all = series.flatMap((x) => x.values.flatMap((v, ci) => (v === null ? [] : [display(v, ci)!])));
      const [low, high] = [near ? Math.min(...all) : Math.min(0, ...all), Math.max(...all)];
      // Namanya ditulis di ujung garis tegak yang jauh dari titiknya, supaya tidak menutupi garis datanya.
      const upper = (ci: number) => display(s.values[ci]!, ci)! > (low + high) / 2;
      const names = si !== named || at.length > 6 ? [] : at.map((ci) => ({
        coord: [ci, upper(ci) ? low : high],
        symbolSize: 1,
        itemStyle: { color: 'transparent', borderWidth: 0 },
        label: { show: true, formatter: catLabels[ci], position: ci > categories.length * 0.6 ? 'left' : 'right', distance: 7, offset: [0, upper(ci) ? -14 : 14], color: tokens.textPrimary, fontSize: 13, fontWeight: 700, fontFamily: baseTextStyle(env).fontFamily, backgroundColor: tokens.surface, borderRadius: 4, padding: [3, 5] },
      }));
      return {
        silent: true,
        animation: false,
        symbol: 'circle',
        symbolSize: 15,
        itemStyle: { color, borderColor: tokens.surface, borderWidth: 3 },
        label: { show: false },
        data: [...at.map((ci) => ({ coord: [ci, display(s.values[ci]!, ci)] })), ...names],
      };
    };
    const markLines = () => {
      const guides = guideLines();
      const s = series[named];
      const at = s ? chosenIn(s) : [];
      if (!at.length || at.length > 6) return guides;
      const upright = at.map((ci) => ({ xAxis: ci, label: { show: false }, lineStyle: { color: tokens.textSecondary, width: 1, type: 'solid', opacity: 0.55 } }));
      return { silent: true, symbol: 'none', animation: false, ...guides, data: [...(guides?.data ?? []), ...upright] };
    };

    const part = marked && !isLine ? categories.map((c) => marked.get(selectionKey([c])) ?? null) : null;
    const whole = (ci: number) => series[0]!.values[ci] ?? null;
    // Batang yang lebih panjang memuat tulisannya: "120 dari 480" untuk jumlah, "22%, semua: 37%" untuk yang bukan jumlah, dan
    // satu angka saja bila tidak ada yang ditandai atau bila bagiannya sama dengan semuanya.
    const partLonger = (ci: number) => Math.abs(part?.[ci] ?? 0) > Math.abs(whole(ci) ?? 0);
    const markedText = (ci: number) => {
      const [field, mine] = [valueFields[0]!, part?.[ci] ?? null];
      const [own, all] = [env.valueText(field, mine), env.valueText(field, whole(ci))];
      if (mine === null || (mine === 0 && field.adds) || own === all) return all;
      return `${own}${horizontal ? (field.adds ? ' ' : ', ') : '\n'}${env.t(field.adds ? 'mark.ofAll' : 'mark.all', { all })}`;
    };

    const echSeries = series.map((s, si) => {
      const own = seriesColor(env.palette, s.colorIndex, tokens);
      const color = part ? mixColors(tokens.surface, own, 0.28) : own;
      const radius = stacked ? 0 : horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
      return {
        name: s.name,
        type: isLine ? 'line' : 'bar',
        stack: stacked || (type === 'area' && stacking !== 'clustered') ? 'total' : undefined,
        data: s.values.map((v, ci) => {
          const st = pointStyle(s, ci);
          const mark = anomalyActive && si === 0 ? anomalyMark(anomaly!.byCategory[ci]) : null;
          return {
            value: display(v, ci),
            raw: v,
            itemStyle: {
              opacity: isSelected(ci, s) ? 1 : 0.3,
              ...(st ? { color: st.color } : {}),
              ...(st?.mark && !isLine ? { decal: cfDecal(st) } : {}),
              ...(mark ? { color: tokens.critical, borderColor: tokens.surface, borderWidth: 1.5 } : {}),
              ...(v !== null && v < 0 && !isLine && !stacked ? { borderRadius: horizontal ? [4, 0, 0, 4] : [0, 0, 4, 4] } : {}),
            },
            ...(v !== null && v < 0 && !isLine && !stacked && visual.options.dataLabels ? { label: { position: horizontal ? 'left' : 'bottom' } } : {}),
            ...(part && visual.options.dataLabels && partLonger(ci) ? { label: { show: false } } : {}),
            ...(st?.mark && isLine ? { symbol: CF_SYMBOL[st.mark.icon], symbolSize: 11 } : {}),
            // Titik biasa pada deret panjang tidak digambar; hanya anomali yang ditandai.
            ...(mark ?? (anomalyActive && si === 0 && manyPoints && !st ? { symbol: 'none' } : {})),
          };
        }),
        color,
        barMaxWidth: horizontal || categories.length > 12 ? 24 : categories.length > 6 ? 36 : 56,
        barGap: '15%',
        itemStyle: isLine
          ? { color, borderColor: tokens.surface, borderWidth: 2 }
          : { color, borderRadius: radius, borderColor: stacked ? tokens.surface : undefined, borderWidth: stacked ? 1 : 0 },
        lineStyle: isLine ? { width: 2, color, cap: 'round', join: 'round', opacity: chosen.length > 0 && !chosenIn(s).length ? 0.3 : 1 } : undefined,
        areaStyle: type === 'area' ? { opacity: stacking === 'clustered' ? 0.1 : 0.25, color } : undefined,
        symbol: 'circle',
        symbolSize: 8,
        showSymbol: isLine && !visual.options.step && (!manyPoints || !!cf || (anomalyActive && si === 0)),
        smooth: isLine && visual.options.smooth ? 0.3 : false,
        connectNulls: false,
        step: isLine && visual.options.step ? 'middle' : undefined,
        endLabel: endLabels ? { show: true, formatter: s.name, color: tokens.textPrimary, fontSize: 12, fontWeight: 600, distance: 8, offset: [0, endOffset[si] ?? 0] } : undefined,
        emphasis: { focus: 'series' },
        markLine: si === 0 ? markLines() : undefined,
        markPoint: chosenPoints(s, si, color),
        labelLayout: { hideOverlap: true },
        label: visual.options.dataLabels
          ? {
              show: true,
              position: stacked ? 'inside' : horizontal ? 'right' : 'top',
              // Tulisan di dalam batang memakai tinta yang terbaca di atas warnanya.
              color: stacked ? readableInk(color) : tokens.textSecondary,
              fontSize: horizontal && !stacked ? 13 : 12,
              formatter: (p: { dataIndex: number; data: { raw: number | null; value: number | null } }) =>
                p.data.raw == null ? '' : part ? markedText(p.dataIndex) : percent ? `${Math.round((p.data.value ?? 0) * 100)}%` : env.valueText(valueFields[legend ? 0 : si] ?? valueFields[0]!, p.data.raw),
            }
          : undefined,
      };
    });

    // Bagian yang ditandai: batang yang lebih tipis di tengah batangnya, pada sumbu kategori kedua yang tidak digambar.
    const markSeries = !part ? [] : [{
      name: env.t('mark.part'),
      type: 'bar',
      [horizontal ? 'yAxisIndex' : 'xAxisIndex']: 1,
      data: part.map((v, ci) => ({ value: v, raw: v, ...(visual.options.dataLabels && partLonger(ci) ? { label: { show: true } } : {}) })),
      color: seriesColor(env.palette, series[0]?.colorIndex ?? 0, tokens),
      barWidth: '34%',
      barMaxWidth: horizontal || categories.length > 12 ? 11 : categories.length > 6 ? 17 : 26,
      itemStyle: { borderRadius: horizontal ? [0, 3, 3, 0] : [3, 3, 0, 0] },
      label: { show: false, position: horizontal ? 'right' : 'top', color: tokens.textSecondary, fontSize: horizontal ? 13 : 12, formatter: (p: { dataIndex: number }) => markedText(p.dataIndex) },
      emphasis: { disabled: true },
      z: 3,
    }];

    // Pita rentang harapan (deteksi anomali): seri bantu sesudah seri data, sehingga indeks seri data tetap.
    const bandSeries: object[] = [];
    if (anomalyActive) {
      // Batas bawah (tak terlihat) ditumpuk dengan lebar rentang; strategi tumpuk 'all' agar batas
      // bawah negatif tetap menjadi dasar pita.
      const band = (data: Array<number | null>, name: string, area: boolean) => ({
        name,
        type: 'line',
        data,
        stack: BAND_STACK,
        stackStrategy: 'all',
        symbol: 'none',
        showSymbol: false,
        lineStyle: { opacity: 0 },
        ...(area ? { areaStyle: { color: tokens.muted, opacity: 0.2 } } : {}),
        silent: true,
        tooltip: { show: false },
        emphasis: { disabled: true },
        connectNulls: false,
        z: 1,
      });
      const pts = anomaly!.byCategory;
      bandSeries.push(
        band(pts.map((p) => (p ? p.lower : null)), BAND_LOWER, false),
        band(pts.map((p) => (p ? p.upper - p.lower : null)), BAND_RANGE, true),
      );
    }

    // Garis ramalan dan pita interval prediksi: seri bantu sesudah pita anomali.
    const fcSeries: object[] = [];
    if (fcActive) {
      const f = forecast!;
      const color = seriesColor(env.palette, 0, tokens);
      if (f.result!.settings.level) {
        const band = (data: Array<number | null>, name: string, area: boolean) => ({
          name,
          type: 'line',
          data,
          stack: FC_STACK,
          stackStrategy: 'all',
          symbol: 'none',
          showSymbol: false,
          lineStyle: { opacity: 0 },
          ...(area ? { areaStyle: { color, opacity: 0.16 } } : {}),
          silent: true,
          tooltip: { show: false },
          emphasis: { disabled: true },
          connectNulls: false,
          z: 1,
        });
        fcSeries.push(
          band(f.lower, FC_LOWER, false),
          band(
            f.upper.map((u, i) => (u === null || f.lower[i] === null ? null : u - f.lower[i]!)),
            FC_RANGE,
            true,
          ),
        );
      }
      fcSeries.push({
        name: FC_LINE,
        type: 'line',
        data: f.mean,
        symbol: 'circle',
        symbolSize: 5,
        showSymbol: f.mean.filter((v) => v !== null).length <= 60,
        lineStyle: { width: 2, color, type: [6, 4] },
        itemStyle: { color, borderColor: tokens.surface, borderWidth: 1 },
        // Tetap ikut tooltip sumbu agar kategori masa depan (tanpa seri data) punya tooltip; barisnya
        // ditulis sendiri oleh formatter.
        emphasis: { disabled: true },
        connectNulls: false,
        z: 3,
      });
    }

    const both = part ? [categoryAxis, { ...categoryAxis, show: false, triggerEvent: false }] : categoryAxis;
    const showLegend = ((visual.options.showLegend ?? true) && series.length > 1 && !endLabels) || stackLegend;
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: { left: 8, right: endLabels ? endRoom : horizontal && visual.options.dataLabels ? (part ? 150 : 72) : 16, top: stackLegend ? 16 + 22 * series.length : showLegend ? 36 : (visual.options.dataLabels && !horizontal) || (horizontal && visual.options.guides?.length) ? (part ? 40 : 24) : 12, bottom: 8, containLabel: true },
      legend: showLegend
        ? { ...(stackLegend ? { type: 'plain', orient: 'vertical', itemGap: 7 } : { type: 'scroll' }), top: 0, left: 0, data: series.map((x) => x.name), textStyle: { ...baseTextStyle(env), color: tokens.textSecondary }, icon: 'circle', itemWidth: 10, itemHeight: 10 }
        : undefined,
      tooltip: {
        ...tooltipBase(env),
        trigger: 'axis',
        axisPointer: isLine ? { type: 'line', lineStyle: { color: tokens.axis } } : { type: 'shadow', shadowStyle: { color: env.mode === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)' } },
        formatter: (params: Array<{ dataIndex: number; seriesIndex: number; color: string }>) => {
          const ci = params[0]?.dataIndex ?? 0;
          let html = tooltipHeader(catLabels[ci] ?? '');
          // Seri bantu pita anomali (indeks sesudah seri data) dilewati.
          for (const p of params.filter((x) => x.seriesIndex < series.length)) {
            const s = series[p.seriesIndex]!;
            const raw = s.values[ci] ?? null;
            const field = valueFields[legend ? 0 : p.seriesIndex] ?? valueFields[0]!;
            let text = env.valueText(field, raw);
            if (percent && raw != null && totalsPerCat[ci]) text += ` (${Math.round((raw / totalsPerCat[ci]!) * 1000) / 10}%)`;
            if (part) html += tooltipRow(seriesColor(env.palette, s.colorIndex, tokens), env.t('mark.part'), env.valueText(field, part[ci] ?? (field.adds ? 0 : null)), env);
            html += tooltipRow(part ? mixColors(tokens.surface, seriesColor(env.palette, s.colorIndex, tokens), 0.28) : seriesColor(env.palette, s.colorIndex, tokens), part ? env.t('mark.whole') : s.name, text, env);
            for (const line of chartCfTooltip(pointStyle(s, ci), env)) html += tooltipRow(null, line, '', env);
            const ap = anomalyActive && p.seriesIndex === 0 ? anomaly!.byCategory[ci] : null;
            if (ap) {
              const vf = valueFields[0]!;
              html += tooltipRow(null, env.t('anomaly.tip.expected'), env.valueText(vf, ap.expected), env);
              html += tooltipRow(null, env.t('anomaly.tip.range'), `${env.valueText(vf, ap.lower)} – ${env.valueText(vf, ap.upper)}`, env);
              html += tooltipRow(null, env.t('anomaly.tip.z'), formatNumber(ap.z, env.locale, { kind: 'number', decimals: 2 }), env);
              if (ap.anomaly !== null) html += tooltipRow(null, env.t(ap.anomaly === 1 ? 'anomaly.tip.high' : 'anomaly.tip.low'), '', env);
            }
          }
          if (!legend) {
            tooltipFields.forEach((f, i) => {
              html += tooltipRow(null, env.fieldLabel(f), env.valueText(f, model.tooltipValues[ci]?.[i] ?? null), env);
            });
          }
          // Ramalan pada titik uji balik dan masa depan (titik sambung tidak ditampilkan ulang).
          if (fcActive && ci > forecast!.trainEnd && forecast!.mean[ci] != null) {
            const vf = valueFields[0]!;
            const f = forecast!;
            html += tooltipRow(seriesColor(env.palette, 0, tokens), env.t('forecast.tip.forecast'), env.valueText(vf, f.mean[ci]!), env);
            if (f.lower[ci] != null && f.upper[ci] != null) {
              html += tooltipRow(null, env.t('forecast.tip.interval', { level: f.result!.settings.level }), `${env.valueText(vf, f.lower[ci]!)} – ${env.valueText(vf, f.upper[ci]!)}`, env);
            }
          }
          return html;
        },
      },
      xAxis: horizontal ? valueAxis : both,
      yAxis: horizontal ? both : valueAxis,
      series: [...echSeries, ...markSeries, ...bandSeries, ...fcSeries],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pointStyle bergantung pada cf dan model
  }, [model, visual.type, visual.options, visual.layout.w, env, axis, legend, valueFields, tooltipFields, selectedKeys, cf, anomaly, anomalyActive, forecast, fcActive, reading, marked]);

  const isLine = visual.type === 'line' || visual.type === 'area';
  const pick = (ci: number, s: SeriesData | undefined, native?: MouseEvent) => {
    const cat = model.categories[ci];
    if (cat === undefined) return;
    const keys = [{ field: axis, value: cat }];
    if (legend && s) keys.push({ field: legend, value: s.legendValue ?? null });
    onPoint(keys, Boolean(native && (native.ctrlKey || native.metaKey)));
  };
  // Pembaca cukup mengeklik di dekat titiknya: kategorinya menurut letak klik, dan pada garis berlegenda garis yang terdekat.
  const onPlot = (x: number, y: number, native?: MouseEvent) => {
    const [ci, value] = visual.type === 'bar' ? [Math.round(y), x] : [Math.round(x), y];
    const here = model.series.filter((s) => s.values[ci] != null);
    if (!here.length) return;
    if (!legend) return pick(ci, undefined, native);
    if (!isLine) return;
    const sum = here.reduce((a, s) => a + s.values[ci]!, 0);
    let below = 0;
    const tops = here.map((s) => {
      const v = visual.type === 'area' && visual.options.stacking === 'percent' ? s.values[ci]! / (sum || 1) : s.values[ci]!;
      below += v;
      return visual.type === 'area' && (visual.options.stacking ?? 'clustered') !== 'clustered' ? below : v;
    });
    const nearest = tops.reduce((a, v, i) => (Math.abs(v - value) < Math.abs(tops[a]! - value) ? i : a), 0);
    pick(ci, here[nearest], native);
  };
  const onClick = (e: ECElementEvent, native?: MouseEvent) => {
    // Nama kategori di sumbu dapat diklik seperti batangnya.
    if (reading && !legend && (e as { targetType?: string }).targetType === 'axisLabel') return pick(e.dataIndex, undefined, native);
    if (e.componentType !== 'series') return;
    // Bagian yang ditandai diklik seperti batangnya; seri bantu lain (pita anomali, ramalan) dan kategori masa depan bukan sumber cross-filter.
    if (marked && e.seriesIndex === model.series.length) return pick(e.dataIndex, model.series[0], native);
    if ((e.seriesIndex ?? 0) >= model.series.length) return;
    pick(e.dataIndex, model.series[e.seriesIndex ?? 0], native);
  };

  return (
    <div className="flex h-full flex-col">
      {marked && <MarkLegend color={seriesColor(env.palette, model.series[0]?.colorIndex ?? 0, env.tokens)} env={env} />}
      <div className="min-h-0 flex-1">
        <EChart option={option} onClick={onClick} onPlot={reading ? onPlot : undefined} along={visual.type === 'bar' ? 'y' : 'x'} ariaLabel={visual.title ?? env.t(`vt.${visual.type}`)} />
      </div>
      {cf && <ChartCfLegend cf={cf} measures={mainMeasures} env={env} />}
      {anomalyActive && <AnomalyLegend env={env} />}
      {fcActive && <ForecastLegend env={env} level={forecast!.result!.settings.level} />}
      {(anomaly || forecast) && (
        <Notes
          items={[
            ...(anomaly ? anomalyNotes(anomaly, env.t, env.locale) : []),
            ...(forecast ? forecastNotes(forecast, env.t, env.locale, (v) => env.valueText(valueFields[0]!, v)) : []),
          ]}
        />
      )}
      {model.truncated && <p className="px-2 pb-1 text-xs text-[var(--text-muted)]">{env.t('visual.truncated', { n: limit })}</p>}
    </div>
  );
}

/** Keterangan peramalan: garis putus-putus (pembeda bentuk, tidak hanya warna) dan pita interval. */
function ForecastLegend({ env, level }: { env: VisualBodyProps['env']; level: number }) {
  const color = seriesColor(env.palette, 0, env.tokens);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 text-xs text-[var(--text-secondary)]" data-testid="forecast-legend">
      <span className="flex items-center gap-1.5">
        <svg width={18} height={8} viewBox="0 0 18 8" aria-hidden="true" className="shrink-0">
          <path d="M1 4h4M8 4h4M15 4h2" stroke={color} strokeWidth={2} />
        </svg>
        {env.t('forecast.legendLine')}
      </span>
      {level > 0 && (
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm" style={{ backgroundColor: color, opacity: 0.25 }} />
          {env.t('forecast.legendBand', { level })}
        </span>
      )}
    </div>
  );
}

/** Keterangan deteksi anomali: pita rentang harapan dan bentuk penanda (tidak hanya warna). */
/** Keterangan warna saat pilihan di grafik lain ditandai di dalam batangnya. */
function MarkLegend({ color, env }: { color: string; env: VisualBodyProps['env'] }) {
  const swatch = (c: string) => <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm" style={{ backgroundColor: c }} />;
  return (
    <p className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-2 pb-1 text-[13px] text-[var(--text-secondary)]" data-testid="mark-legend">
      <span className="flex items-center gap-1.5">
        {swatch(color)} {env.t('mark.part')}
      </span>
      <span className="flex items-center gap-1.5">
        {swatch(mixColors(env.tokens.surface, color, 0.28))} {env.t('mark.whole')}
      </span>
    </p>
  );
}

function AnomalyLegend({ env }: { env: VisualBodyProps['env'] }) {
  const tri = (rotate: number) => (
    <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden="true" className="shrink-0" style={{ transform: `rotate(${rotate}deg)` }}>
      <path d="M6 1 11 11H1z" fill={env.tokens.critical} />
    </svg>
  );
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-2 pb-1 text-xs text-[var(--text-secondary)]" data-testid="anomaly-legend">
      <span className="flex items-center gap-1.5">
        <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm" style={{ backgroundColor: env.tokens.muted, opacity: 0.35 }} />
        {env.t('anomaly.legendBand')}
      </span>
      <span className="flex items-center gap-1.5">
        {tri(0)}
        {env.t('anomaly.legendHigh')}
      </span>
      <span className="flex items-center gap-1.5">
        {tri(180)}
        {env.t('anomaly.legendLow')}
      </span>
    </div>
  );
}
