import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { VisualConfig } from '../report/types';
import { breakdownColumns, cohortView, compareView, driversView } from '../visuals/analysisData';
import { axisText } from '../visuals/analysisExplain';
import { autoTitle, type ChartEnv } from '../visuals/chartEnv';
import { keyComparator, type VisualQueries } from '../visuals/query';
import { verdictOf } from '../visuals/verdicts';
import type { CellValue, SheetColumn } from './xlsx';

/** Isi satu visual untuk dibawa keluar: tabel, bentuk grafiknya, dan kesimpulan otomatisnya. */
export interface VisualContent {
  id: string;
  type: VisualConfig['type'];
  title: string;
  subtitle?: string;
  /** Kalimat penyusun laporan untuk panduan halaman. */
  say?: string;
  conclusion?: string;
  columns: SheetColumn[];
  rows: CellValue[][];
  chart: { kind: 'bar' | 'column' | 'line' | 'pie'; stacked: boolean; categories: string[]; series: Array<{ name: string; values: Array<number | null> }>; percent: boolean; format: string } | null;
}

export interface PageContent {
  name: string;
  /** Angka tunggal di halaman (kartu dan KPI). */
  figures: Array<{ id: string; label: string; text: string }>;
  /** Kepala blok teks pertama, dengan angkanya sudah diisi. */
  heading?: string;
  visuals: VisualContent[];
}

const CHART: Partial<Record<VisualConfig['type'], 'bar' | 'column' | 'line' | 'pie'>> = { bar: 'bar', column: 'column', line: 'line', area: 'line', pie: 'pie', funnel: 'bar' };
/** Visual dengan dua kunci yang dibaca sebagai baris dan kolom. */
const CROSS: Array<VisualConfig['type']> = ['heatmap', 'multiples', 'calendar'];
export const SKIP: Array<VisualConfig['type']> = ['text', 'button', 'slicer', 'parameter', 'sensitivity', 'insight', 'gauge'];
const EXCEL: Record<string, string> = { percent: '0.0%', currency: '#,##0', number: '#,##0', auto: '#,##0.##' };

export type Results = Record<string, QueryResult>;

const text = (label: string): SheetColumn => ({ label, dataType: 'text' });
const count = (label: string): SheetColumn => ({ label, dataType: 'integer' });

/** Tabel khusus visual analisis, yang hasil query-nya tidak berbentuk satu tabel. */
function analysisTable(v: VisualConfig, queries: VisualQueries, results: Results, env: ChartEnv): { columns: SheetColumn[]; rows: CellValue[][] } | null {
  const { t } = env;
  const share = queries.outcome === 'share';
  const measure = queries.mainMeasures[0];
  const rate = (label: string): SheetColumn => ({ label, dataType: 'decimal', format: share ? { kind: 'percent', decimals: 1 } : (measure?.format ?? { kind: 'auto' }) });
  if (v.type === 'drivers') {
    const view = driversView(queries, results, env);
    if (!view?.tested) return null;
    const list = [...view.up, ...view.down];
    return { columns: [text(t('well.factors')), text(t('out.group')), rate(env.fieldLabel(measure!)), rate(t('out.others')), count(t('out.records'))], rows: list.map((d) => [env.fieldLabel(queries.mainKeys[d.factor]!), d.label, d.rate, d.rest, d.n]) };
  }
  if (v.type === 'compare') {
    const view = compareView(queries, results, env, v.options);
    return { columns: [text(env.fieldLabel(queries.mainKeys[0]!)), rate(env.fieldLabel(measure!)), rate(t('out.from')), rate(t('out.to')), count(t('out.records')), text(t('q.col.state'))], rows: view.groups.map((g, i) => [g.label, g.rate, g.low, g.high, g.n, i === view.base ? t('cmp.base') : g.versus?.sure ? t(g.versus.diff > 0 ? 'cmp.higher' : 'cmp.lower') : t('cmp.no')]) };
  }
  if (v.type === 'breakdown') {
    const view = breakdownColumns(queries, results, env);
    const last = view.columns.at(-1);
    if (!last) return null;
    return { columns: [text(env.fieldLabel(queries.mainKeys[last.factor]!)), { label: env.fieldLabel(measure!), dataType: 'decimal', ...(measure?.format ? { format: measure.format } : {}) }], rows: last.items.map((i) => [i.label, i.amount]) };
  }
  if (v.type === 'cohort') {
    const view = cohortView(results, { summed: queries.mainMeasures.length > 0, rows: v.options.maxCategories ?? 13 });
    if (!view) return null;
    const month = (n: number) => new Intl.DateTimeFormat(env.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(Math.floor(n / 12), n % 12, 1));
    return { columns: [text(t('coh.start')), count(t('coh.size')), ...Array.from({ length: view.months - 1 }, (_, k): SheetColumn => ({ label: String(k + 1), dataType: 'decimal', format: { kind: 'percent', decimals: 0 } }))], rows: view.rows.map((r) => [month(r.start), r.size, ...Array.from({ length: view.months - 1 }, (_, k) => r.kept[k + 1] ?? null)]) };
  }
  return null;
}

/** Isi satu visual dari hasil query-nya; `null` bila tidak ada yang dapat dibawa. */
export function visualContent(v: VisualConfig, queries: VisualQueries, results: Results, env: ChartEnv): VisualContent | null {
  const conclusion = verdictOf(v, queries, results, env);
  const common = { id: v.id, type: v.type, title: v.title?.trim() || autoTitle(v, queries.fields, env.t), ...(v.options.subtitle ? { subtitle: v.options.subtitle } : {}), ...(v.options.say ? { say: v.options.say } : {}), ...(conclusion ? { conclusion } : {}) };
  if (v.type === 'reading') return conclusion ? { ...common, columns: [], rows: [], chart: null } : null;
  const special = analysisTable(v, queries, results, env);
  if (special) return { ...common, ...special, chart: null };
  const main = results.main;
  if (!main?.rows.length) return null;
  const { mainKeys, mainMeasures } = queries;
  const kind = CHART[v.type];
  const limit = queries.limit ?? 5000;
  let rows = main.rows;
  if (kind && mainKeys.length === 2 && results.axisTotals) {
    // Dengan legenda, batasnya berlaku untuk kategori sumbu, bukan untuk baris: setiap kategori membawa semua serinya.
    const place = new Map(results.axisTotals.rows.slice(0, limit).map((r, i) => [JSON.stringify(r[0] ?? null), i]));
    rows = rows.filter((r) => place.has(JSON.stringify(r[0] ?? null))).sort((a, b) => place.get(JSON.stringify(a[0] ?? null))! - place.get(JSON.stringify(b[0] ?? null))!);
  } else rows = rows.slice(0, limit);
  // Tanggal bulanan ditulis "Jul 2011", bukan "1 Jul 2011".
  const write = mainKeys.map((_, i) => axisText(env, queries, [...new Set(rows.map((r) => r[i] ?? null))], i));
  if (CROSS.includes(v.type) && mainKeys.length === 2 && mainMeasures.length) {
    const unique = (i: number) => [...new Map(rows.map((r) => [JSON.stringify(r[i] ?? null), r[i] ?? null])).values()];
    const down = unique(0).sort(keyComparator(results, 0));
    const across = unique(1).sort(keyComparator(results, 1));
    const at = new Map(rows.map((r) => [JSON.stringify([r[0] ?? null, r[1] ?? null]), r[2] ?? null]));
    const f = mainMeasures[0]!;
    return { ...common, columns: [text(env.fieldLabel(mainKeys[0]!)), ...across.map((a): SheetColumn => ({ label: write[1]!(a), dataType: f.dataType, ...(f.format ? { format: f.format } : {}) }))], rows: down.map((d) => [write[0]!(d), ...across.map((a) => at.get(JSON.stringify([d, a])) ?? null)]), chart: null };
  }
  const fields = [...mainKeys, ...mainMeasures];
  const asDate = (i: number) => mainKeys[i] && !mainKeys[i]!.datePart && (mainKeys[i]!.dataType === 'date' || mainKeys[i]!.dataType === 'datetime');
  const columns = fields.map((f, i): SheetColumn => ({ label: env.fieldLabel(f), dataType: i < mainKeys.length ? (asDate(i) ? f.dataType : 'text') : f.dataType, ...(f.format ? { format: f.format } : {}) }));
  const cells = rows.map((r) => fields.map((_, i): CellValue => (i < mainKeys.length && !asDate(i) ? write[i]!(r[i] ?? null) : (r[i] ?? null))));
  let chart: VisualContent['chart'] = null;
  if (kind && mainKeys.length <= 2 && mainMeasures.length) {
    const legend = mainKeys[1] ? write[1]! : null;
    const cats = [...new Map(rows.map((r) => [JSON.stringify(r[0] ?? null), write[0]!(r[0] ?? null)])).entries()];
    const at = new Map(cats.map(([k], i) => [k, i]));
    const names = legend ? [...new Map(rows.map((r) => [JSON.stringify(r[1] ?? null), r[1] ?? null])).values()].sort(keyComparator(results, 1)).map(legend) : mainMeasures.filter((m) => !queries.fields.tooltips?.includes(m)).map((m) => env.fieldLabel(m));
    const series = names.map((name) => ({ name, values: new Array<number | null>(cats.length).fill(null) }));
    const n = (x: Scalar | undefined) => (typeof x === 'number' ? x : null);
    for (const r of rows) {
      const i = at.get(JSON.stringify(r[0] ?? null))!;
      if (legend) series.find((s) => s.name === legend(r[1] ?? null))!.values[i] = n(r[2]);
      else series.forEach((s, j) => (s.values[i] = n(r[1 + j])));
    }
    const f = mainMeasures[0]!.format;
    chart = { kind, stacked: v.options.stacking === 'stacked' || v.options.stacking === 'percent', categories: cats.map(([, c]) => c), series, percent: f?.kind === 'percent', format: EXCEL[f?.kind ?? 'auto']! };
  }
  return { ...common, columns, rows: cells, chart };
}
