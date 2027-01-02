import { useMemo, useRef } from 'react';
import type { ECElementEvent, EChartsCoreOption } from 'echarts/core';
import type { Scalar } from '../model/filters';
import { baseTextStyle, selectionKey, tooltipBase, tooltipHeader, tooltipRow, type VisualBodyProps } from './common';
import { EChart, registerCharts } from './EChart';
import { axisTicks, inSequence, legendRows, looksOrdered, namesFit, shortMonths, textWidth, wrapText } from './fit';
import { axisNumber } from './format';
import { mixColors, readableInk, seriesColor } from './theme';
import { markedValues } from './marked';
import { colorRank, keyComparator } from './query';
import { medianOf } from '../stats/line';
import { CF_SYMBOL, chartCf, type ChartPointStyle } from './chartCf';
import { useArea } from './SvgTip';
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
/** Seri bantu pita dari dua measure (batas bawah dan atas) di sumur Tooltip. */
const RANGE_STACK = '__nusabi_pita';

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
export function CartesianVisual({ visual, queries, results, env, selectedKeys, onPoint, derived, reading, phone }: VisualBodyProps) {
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

  // Deret bulanan (semua tanggal jatuh di tanggal 1) ditulis sebagai bulan dan tahun.
  const catLabels = useMemo(() => {
    const first = /^\d{4}-\d{2}-01/;
    const monthly = axis.dataType === 'date' && model.categories.length > 2 && model.categories.every((c) => first.test(String(c)));
    const month = new Intl.DateTimeFormat(env.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
    return [...model.categories, ...(fcActive ? forecast!.futureKeys : [])].map((c) => (monthly && first.test(String(c)) ? month.format(new Date(`${String(c).slice(0, 10)}T00:00:00Z`)) : env.keyText(axis, c)));
  }, [model.categories, axis, env, fcActive, forecast]);

  // Tata letak mengikuti ukuran yang sebenarnya (dibulatkan, agar tidak dihitung ulang di setiap piksel saat ukurannya digeser).
  const [box, area] = useArea();
  const [w, h] = [Math.round(area.w / 8) * 8, Math.round(area.h / 8) * 8];
  const isLine = visual.type === 'line' || visual.type === 'area';
  // Sumbu yang berurutan (waktu, angka) tidak pernah diputar, karena dibaca dari kiri ke kanan. Yang diurutkan menurut nilainya
  // bukan urutan lagi: di situ setiap nama harus tertulis.
  const ordered = isLine || (axis.datePart || (axis.dataType !== 'text' && axis.dataType !== 'boolean') ? inSequence(model.categories) : looksOrdered(catLabels));
  const stackedBars = !isLine && (visual.options.stacking ?? 'clustered') !== 'clustered';
  // Nilai yang sudah tertulis di setiap batang tidak perlu garis bantu dan angka sumbu.
  const written = !isLine && !stackedBars && visual.options.dataLabels === true && model.series.length === 1;
  // Saat dibaca di tempat yang sempit, kolom dengan nama yang tidak muat di bawahnya digambar mendatar. Sekali diputar, tetap begitu
  // selama halamannya terbuka, juga bila pilihan di grafik lain menyisakan sedikit kolom.
  const turned = useRef(false);
  if (reading && w > 0 && (w < 560 || phone) && visual.type === 'column' && !ordered) turned.current ||= !namesFit(catLabels, (w - (written ? 16 : 60)) / Math.max(1, catLabels.length) - 5);
  const horizontal = visual.type === 'bar' || turned.current;
  // Tempat untuk nama batang: selebar nama terpanjang bila semuanya muat dalam satu baris, selain itu dua baris.
  const longestName = horizontal ? Math.ceil(Math.max(0, ...catLabels.map((n) => textWidth(n, 13)))) + 1 : 0;
  const oneLine = longestName <= (w > 0 && w < 480 ? w * 0.45 : w > 760 ? 210 : 160);
  const nameRoom = oneLine ? longestName : w > 0 && w < 480 ? w * 0.4 : w > 760 ? 190 : 150;
  const legendNames = useMemo(() => model.series.map((s) => s.name), [model.series]);
  // Nama di ujung garis hanya bila grafiknya tetap mendapat ruang; di layar sempit namanya pindah ke atas.
  const endRoom = visual.type === 'line' && visual.options.endLabels ? 14 + Math.max(0, ...legendNames.map((n) => textWidth(n, 12, 600))) : 0;
  const endLabels = endRoom > 0 && (w === 0 || endRoom <= w * 0.45);
  const showLegend = legendNames.length > 1 && !endLabels && ((visual.options.showLegend ?? true) || endRoom > 0);
  const legendLines = showLegend && w > 0 ? legendRows(legendNames, w - 8) : 0;
  // Legenda ditulis lengkap dalam beberapa baris; hanya yang sangat panjang yang dibuka halaman demi halaman.
  const fullLegend = legendLines <= (phone ? 6 : Math.max(2, Math.floor((h * 0.25) / 24)));
  // Tinggi di ponsel mengikuti isinya. Tidak menyusut saat pilihan menyaring isinya, sehingga halamannya tidak bergeser.
  const tallest = useRef(0);
  if (phone && w > 0) {
    tallest.current = Math.max(tallest.current, horizontal ? catLabels.length * (oneLine ? 26 : 35) + (written ? 20 : 44) + legendLines * 24 : 290 + legendLines * 24);
  }

  const option = useMemo((): EChartsCoreOption | null => {
    if (w === 0) return null;
    const { categories, series } = model;
    const type = visual.type;
    const stacking = visual.options.stacking ?? 'clustered';
    const stacked = (type !== 'line' && stacking !== 'clustered') || false;
    const percent = stacking === 'percent' && type !== 'line';
    const percentValue = valueFields.length > 0 && valueFields.every((f) => f.format?.kind === 'percent');
    const tokens = env.tokens;

    // Persentase 100% dihitung dari nilai seri yang ditampilkan per kategori.
    const totalsPerCat = categories.map((_, ci) => series.reduce((s, x) => s + Math.abs(x.values[ci] ?? 0), 0));
    const display = (v: number | null, ci: number) => (percent ? (v == null || !totalsPerCat[ci] ? null : v / totalsPerCat[ci]!) : v);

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
    const part = marked && !isLine ? categories.map((c) => marked.get(selectionKey([c])) ?? null) : null;
    const whole = (ci: number) => series[0]!.values[ci] ?? null;
    // Batang yang lebih panjang memuat tulisannya: "120 dari 480" untuk jumlah, "22%, semua: 37%" untuk yang bukan jumlah, dan
    // satu angka saja bila tidak ada yang ditandai atau bila bagiannya sama dengan semuanya.
    const partLonger = (ci: number) => Math.abs(part?.[ci] ?? 0) > Math.abs(whole(ci) ?? 0);
    const markedText = (ci: number, write = env.valueText) => {
      const [field, mine] = [valueFields[0]!, part?.[ci] ?? null];
      const [own, all] = [write(field, mine), write(field, whole(ci))];
      if (mine === null || (mine === 0 && field.adds) || own === all) return all;
      return `${own}${horizontal ? (field.adds ? ' ' : ', ') : '\n'}${env.t(field.adds ? 'mark.ofAll' : 'mark.all', { all })}`;
    };

    const labels = visual.options.dataLabels === true;
    const count = Math.max(1, catLabels.length);
    const legendRoom = !showLegend ? 0 : 24 * (fullLegend ? legendLines : 1);
    const plotTop = legendRoom + (!horizontal && labels ? (part ? 40 : 24) : horizontal && visual.options.guides?.length ? 24 : 12);
    const plotWidth = Math.max(40, w - 8 - (endLabels ? endRoom : 16) - (written ? 0 : 44));
    const band = horizontal ? Math.max(4, h - plotTop - 8 - (written ? 0 : 24)) / count : plotWidth / count;

    // Batang mendatar: setiap batang bernama, dalam dua baris bila tempatnya cukup.
    const names = horizontal ? catLabels.map((n) => wrapText(n, nameRoom, 13, band >= 30 ? 2 : 1)) : namesFit(catLabels, band - 5) ? catLabels.map((n) => wrapText(n, band - 5, 12, 3)) : null;
    const nameWidth = horizontal ? Math.max(0, ...names!.flatMap((lines) => lines.map((l) => textWidth(l, 13)))) : 0;

    // Angka di atas kolom yang sempit diringkas ("417 rb"), supaya tidak menutupi kolom di sebelahnya.
    const longest = labels && !horizontal && !isLine ? Math.max(0, ...series.flatMap((s, si) => s.values.map((v) => (v === null ? 0 : textWidth(env.valueText(valueFields[legend ? 0 : si] ?? valueFields[0]!, v), 12))))) : 0;
    const write: typeof env.valueText = longest > band + 4 ? (f, v) => (typeof v === 'number' && f.format?.kind !== 'percent' ? formatNumber(v, env.locale, { ...(f.format ?? { kind: 'auto' }), compact: true }) : env.valueText(f, v)) : env.valueText;

    // Batang mendatar yang angkanya tertulis: ujung sumbunya digeser sejauh lebar tulisan terpanjang, ke kanan dan ke kiri.
    const reach = (() => {
      if (!horizontal || !written || !categories.length) return undefined;
      const ends = categories.map((_, ci) => ({ v: (partLonger(ci) ? part![ci] : whole(ci)) ?? 0, w: 12 + textWidth(part ? markedText(ci) : env.valueText(valueFields[0]!, whole(ci)), 13) }));
      const [right, left] = [ends.filter((e) => e.v >= 0), ends.filter((e) => e.v < 0)];
      const [high, low] = [Math.max(0, ...right.map((e) => e.v)), Math.max(0, ...left.map((e) => -e.v))];
      const [roomRight, roomLeft] = [Math.max(0, ...right.map((e) => e.w)), Math.max(0, ...left.map((e) => e.w))];
      const unit = (w - 28 - nameWidth - roomRight - roomLeft) / (high + low);
      return unit > 0 && Number.isFinite(unit) ? [low > 0 ? -(low + roomLeft / unit) : 0, high + roomRight / unit] : undefined;
    })();

    const valueAxis = {
      type: 'value',
      scale: near,
      max: percent ? 1 : reach?.[1],
      min: reach?.[0],
      // Di tempat yang sempit angkanya lebih sedikit, pada jarak yang sama, bukan sebagian yang hilang.
      ...(horizontal ? { splitNumber: Math.max(2, Math.min(5, Math.floor((w - nameWidth) / 72))) } : {}),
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

    // Waktu dan angka: yang pertama, yang terakhir, dan di antaranya pada jarak yang sama; semuanya bila muat.
    const widest = (list: string[]) => Math.max(0, ...list.map((n) => textWidth(n, 12)));
    const crowded = (list: string[]) => count * (widest(list) + 14) > plotWidth;
    // Nama bulan yang tidak muat disingkat lebih dulu ("Jan", "Feb"), baru dijarangkan.
    const months = ordered && !horizontal && crowded(catLabels) ? shortMonths(catLabels) : null;
    const sequence = months ?? catLabels;
    const labelWidth = ordered && !horizontal ? widest(sequence) : 0;
    const ticks = ordered && !horizontal && count * (labelWidth + 14) > plotWidth ? axisTicks(count, labelWidth, plotWidth) : null;
    const nameLabel = horizontal
      ? { interval: band >= 13 ? 0 : 'auto', hideOverlap: band < 13, formatter: (_: string, i: number) => names![i]?.join('\n') ?? '' }
      : ordered
        ? { interval: ticks ? (i: number) => ticks.has(i) : 0, ...(months ? { formatter: (_: string, i: number) => sequence[i] ?? '' } : {}), ...(isLine && labelWidth > 60 && (!ticks || ticks.has(0)) ? { alignMinLabel: 'left' } : {}), ...(labelWidth / 2 > (isLine ? 0 : band / 2) + (endLabels ? endRoom : 14) ? { alignMaxLabel: 'right' } : {}) }
        : names
          ? { interval: 0, formatter: (_: string, i: number) => names[i]?.join('\n') ?? '' }
          : // Nama yang panjang di bawah kolom dimiringkan dan dipotong agar tidak bertumpuk.
            { interval: band >= 15 ? 0 : 'auto', hideOverlap: band < 15, rotate: 30, width: 110, overflow: 'truncate' };
    const categoryAxis = {
      type: 'category',
      data: catLabels,
      inverse: horizontal,
      boundaryGap: !isLine,
      triggerEvent: !!reading && !legend,
      axisLabel: { ...baseTextStyle(env), color: horizontal ? tokens.textSecondary : tokens.muted, fontSize: horizontal ? 13 : 12, lineHeight: 15, ...nameLabel },
      axisLine: { lineStyle: { color: tokens.axis } },
      axisTick: { show: false },
    };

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
        // Sumbu nama pada batang mendatar terbalik, jadi pangkal garisnya ada di atas, tempat ruangnya disediakan.
        label: { show: true, position: horizontal ? 'start' : 'insideEndTop', color: tokens.textPrimary, fontSize: 12, fontWeight: 600, fontFamily: baseTextStyle(env).fontFamily },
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
    // Yang ditunjuk tetap berwarna, yang lain abu-abu. Namanya cocok dengan seri, atau dengan kategori bila serinya hanya satu.
    const wanted = visual.options.highlight?.length ? visual.options.highlight.map(String) : null;
    const nameAt = (s: SeriesData) => wanted?.findIndex((x) => x === s.name || (s.legendValue !== undefined && x === String(s.legendValue))) ?? -1;
    const litSeries = !!wanted && series.some((s) => nameAt(s) >= 0);
    const dim = mixColors(tokens.surface, tokens.other, isLine ? 0.7 : 0.55);
    const seriesInk = (s: SeriesData) => (!litSeries ? seriesColor(env.palette, s.colorIndex, tokens) : nameAt(s) >= 0 ? seriesColor(env.palette, nameAt(s), tokens) : dim);
    const dimmed = (ci: number) => !!wanted && !litSeries && !isLine && !wanted.includes(catLabels[ci] ?? '') && !wanted.includes(String(categories[ci]));

    const markLines = () => {
      const guides = guideLines();
      const s = series[named];
      const at = s ? chosenIn(s) : [];
      if (!at.length || at.length > 6) return guides;
      const upright = at.map((ci) => ({ xAxis: ci, label: { show: false }, lineStyle: { color: tokens.textSecondary, width: 1, type: 'solid', opacity: 0.55 } }));
      return { silent: true, symbol: 'none', animation: false, ...guides, data: [...(guides?.data ?? []), ...upright] };
    };

    const echSeries = series.map((s, si) => {
      const own = seriesInk(s);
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
              ...(st ? { color: st.color } : dimmed(ci) ? { color: dim } : {}),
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
        lineStyle: isLine ? { width: litSeries ? (nameAt(s) >= 0 ? 3 : 1.5) : 2, color, cap: 'round', join: 'round', opacity: chosen.length > 0 && !chosenIn(s).length ? 0.3 : 1 } : undefined,
        areaStyle: type === 'area' ? { opacity: stacking === 'clustered' ? 0.1 : 0.25, color } : undefined,
        symbol: 'circle',
        symbolSize: 8,
        showSymbol: isLine && !visual.options.step && (!manyPoints || !!cf || (anomalyActive && si === 0)),
        // Tanpa ini, ECharts hanya menggambar tanda di titik yang punya label sumbu, sehingga sebagian besar anomali tidak tampak.
        ...(isLine && manyPoints && (!!cf || (anomalyActive && si === 0)) ? { showAllSymbol: true } : {}),
        smooth: isLine && visual.options.smooth ? 0.3 : false,
        connectNulls: false,
        step: isLine && visual.options.step ? 'middle' : undefined,
        endLabel: endLabels ? { show: true, formatter: s.name, color: tokens.textPrimary, fontSize: 12, fontWeight: 600, distance: 8, offset: [0, endOffset[si] ?? 0] } : undefined,
        emphasis: { focus: 'series' },
        ...(litSeries && isLine ? { z: nameAt(s) >= 0 ? 4 : 2 } : {}),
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
                p.data.raw == null ? '' : part ? markedText(p.dataIndex, write) : percent ? `${Math.round((p.data.value ?? 0) * 100)}%` : write(valueFields[legend ? 0 : si] ?? valueFields[0]!, p.data.raw),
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
      label: { show: false, position: horizontal ? 'right' : 'top', color: tokens.textSecondary, fontSize: horizontal ? 13 : 12, formatter: (p: { dataIndex: number }) => markedText(p.dataIndex, write) },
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

    // Pita dari dua measure: batas bawah (tak terlihat) ditumpuk dengan lebarnya.
    if (visual.options.band && isLine && !legend && tooltipFields.length >= 2) {
      const at = (ci: number, i: number) => {
        const v = model.tooltipValues[ci]?.[i];
        return typeof v === 'number' ? v : null;
      };
      const pair = categories.map((_, ci) => [at(ci, 0), at(ci, 1)] as const);
      const band = (data: Array<number | null>, area: boolean) => ({
        name: area ? `${RANGE_STACK}_lebar` : `${RANGE_STACK}_bawah`, type: 'line', data, stack: RANGE_STACK, stackStrategy: 'all', symbol: 'none', showSymbol: false,
        lineStyle: { opacity: 0 }, ...(area ? { areaStyle: { color: seriesInk(series[0]!), opacity: 0.14 } } : {}), silent: true, tooltip: { show: false }, emphasis: { disabled: true }, connectNulls: false, z: 1,
      });
      bandSeries.push(band(pair.map(([low]) => low), false), band(pair.map(([low, high]) => (low === null || high === null ? null : high - low)), true));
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
    return {
      animationDuration: 300,
      textStyle: baseTextStyle(env),
      aria: { enabled: true },
      grid: { left: 8, right: endLabels ? endRoom : reach ? 8 : horizontal && labels ? (part ? 150 : 72) : 16, top: plotTop, bottom: 8, containLabel: true },
      legend: showLegend
        ? { type: fullLegend ? 'plain' : 'scroll', top: 0, left: 0, data: legendNames, textStyle: { ...baseTextStyle(env), color: tokens.textSecondary }, icon: 'circle', itemWidth: 10, itemHeight: 10 }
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
            if (part) html += tooltipRow(seriesInk(s), env.t('mark.part'), env.valueText(field, part[ci] ?? (field.adds ? 0 : null)), env);
            html += tooltipRow(part ? mixColors(tokens.surface, seriesInk(s), 0.28) : seriesInk(s), part ? env.t('mark.whole') : s.name, text, env);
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
  }, [model, visual.type, visual.options, w, h, phone, horizontal, catLabels, env, legend, valueFields, tooltipFields, selectedKeys, cf, anomaly, anomalyActive, forecast, fcActive, reading, marked]);

  const pick = (ci: number, s: SeriesData | undefined, native?: MouseEvent) => {
    const cat = model.categories[ci];
    if (cat === undefined) return;
    const keys = [{ field: axis, value: cat }];
    if (legend && s) keys.push({ field: legend, value: s.legendValue ?? null });
    onPoint(keys, Boolean(native && (native.ctrlKey || native.metaKey)));
  };
  // Pembaca cukup mengeklik di dekat titiknya: kategorinya menurut letak klik, dan pada garis berlegenda garis yang terdekat.
  const onPlot = (x: number, y: number, native?: MouseEvent) => {
    const [ci, value] = horizontal ? [Math.round(y), x] : [Math.round(x), y];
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
      <div ref={box} className="min-h-0 flex-1" style={phone ? { flex: 'none', height: tallest.current || 300 } : undefined}>
        {option && <EChart option={option} onClick={onClick} onPlot={reading ? onPlot : undefined} along={horizontal ? 'y' : 'x'} ariaLabel={visual.title ?? env.t(`vt.${visual.type}`)} />}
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
