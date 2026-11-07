import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { GeoAsset, VisualConfig } from '../report/types';
import { selectionKey } from './common';
import { buildFunnel, type FunnelModel } from './funnelData';
import { buildGauge, type GaugeModel } from './gaugeData';
import { matchGeo, suggestProperty, type GeoMatch } from './geo';
import { buildHeatmap, type HeatmapModel } from './heatmapData';
import { othersSelectionFor, othersSlice, type OthersSlice } from './othersData';
import type { ResolvedField, VisualQueries } from './query';
import { buildTreemap, type TreemapModel } from './treemapData';
import { buildWaterfall, type WaterfallModel } from './waterfallData';

/**
 * Penghubung hasil query visual → model data visual Sub-fase 2C-2. Dipakai oleh renderer,
 * tampilan tabel alternatif, dan test integrasi, sehingga ketiganya membaca angka yang sama.
 */

type Results = Record<string, QueryResult>;

const cmp = (a: Scalar, b: Scalar) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1);

export interface WaterfallView {
  model: WaterfallModel;
  category: ResolvedField;
  group?: ResolvedField;
  value: ResolvedField;
  tooltips: ResolvedField[];
  /** Baris hasil query yang ditampilkan (setelah batas). */
  rows: Scalar[][];
  offset: number;
  truncated: boolean;
  limit: number;
}

export function waterfallView(visual: VisualConfig, queries: VisualQueries, results: Results): WaterfallView {
  const { mainKeys, mainMeasures } = queries;
  const hasGroup = mainKeys.length === 2;
  const group = hasGroup ? mainKeys[0] : undefined;
  const category = mainKeys[hasGroup ? 1 : 0]!;
  const offset = mainKeys.length;
  const limit = queries.limit ?? 50;
  const all = results.main?.rows ?? [];
  const rows = all.slice(0, limit);
  const truncated = all.length > limit;
  const total = results.total?.rows[0]?.[0];
  const groupTotals = hasGroup ? new Map((results.groupTotals?.rows ?? []).map((r) => [selectionKey([r[0] ?? null]), typeof r[1] === 'number' ? r[1] : null])) : undefined;
  const model = buildWaterfall({
    rows: rows.map((r) => ({ category: r[hasGroup ? 1 : 0] ?? null, ...(hasGroup ? { group: r[0] ?? null } : {}), value: r[offset] ?? null })),
    hasGroup,
    total: typeof total === 'number' ? total : null,
    groupTotals,
    showTotal: visual.options.showTotal !== false,
    subtotals: visual.options.subtotals !== false,
    truncated,
  });
  return { model, category, group, value: mainMeasures[0]!, tooltips: mainMeasures.slice(1), rows, offset, truncated, limit };
}

export interface FunnelView {
  model: FunnelModel;
  category: ResolvedField;
  value: ResolvedField;
  tooltips: ResolvedField[];
  rows: Scalar[][];
  truncated: boolean;
  limit: number;
}

export function funnelView(queries: VisualQueries, results: Results): FunnelView {
  const limit = queries.limit ?? 20;
  const all = results.main?.rows ?? [];
  const rows = all.slice(0, limit);
  return {
    model: buildFunnel(rows.map((r) => ({ key: r[0] ?? null, value: r[1] ?? null }))),
    category: queries.mainKeys[0]!,
    value: queries.mainMeasures[0]!,
    tooltips: queries.mainMeasures.slice(1),
    rows,
    truncated: all.length > limit,
    limit,
  };
}

export interface GaugeView {
  model: GaugeModel;
  value: ResolvedField;
  min?: ResolvedField;
  max?: ResolvedField;
  target?: ResolvedField;
}

export function gaugeView(visual: VisualConfig, queries: VisualQueries, results: Results): GaugeView {
  const row = results.main?.rows[0] ?? [];
  const has = (w: 'min' | 'max' | 'target') => (queries.fields[w]?.length ?? 0) > 0;
  let i = 1;
  const at = (w: 'min' | 'max' | 'target') => (has(w) ? i++ : -1);
  const [mi, ma, ti] = [at('min'), at('max'), at('target')];
  const pick = (idx: number) => (idx >= 0 ? (row[idx] ?? null) : undefined);
  return {
    model: buildGauge({ value: row[0] ?? null, min: pick(mi), max: pick(ma), target: pick(ti), optMin: visual.options.gaugeMin, optMax: visual.options.gaugeMax }),
    value: queries.mainMeasures[0]!,
    min: mi >= 0 ? queries.mainMeasures[mi] : undefined,
    max: ma >= 0 ? queries.mainMeasures[ma] : undefined,
    target: ti >= 0 ? queries.mainMeasures[ti] : undefined,
  };
}

export interface PieView {
  /** Baris irisan yang tampil (kunci, nilai, tooltip), sesuai urutan tampilan. */
  rows: Scalar[][];
  /** Irisan "Lainnya" (nilai dari engine) bila ada kategori yang digabung. */
  others: OthersSlice | null;
  truncated: boolean;
  limit: number;
}

/**
 * Pai/donat: tanpa "Lainnya", N kategori pertama menurut urutan pengaturan dan catatan bila terpotong.
 * Dengan "Lainnya", kategori yang tampil dipilih dari peringkat nilai lalu diurutkan sesuai
 * pengaturan; sisanya menjadi satu irisan yang nilainya dihitung engine.
 */
export function pieView(visual: VisualConfig, queries: VisualQueries, results: Results): PieView {
  const limit = queries.limit ?? 8;
  const all = results.main?.rows ?? [];
  if (!queries.others) return { rows: all.slice(0, limit), others: null, truncated: all.length > limit, limit };
  const sel = othersSelectionFor(queries.others, results);
  const shown = new Set(sel.shown.map((k) => selectionKey([k])));
  const rows = all.slice(0, queries.others.fetch).filter((r) => shown.has(selectionKey([r[0] ?? null])));
  switch (visual.options.sort) {
    case 'valueAsc':
      rows.reverse();
      break;
    case 'axisAsc':
      rows.sort((a, b) => cmp(a[0] ?? null, b[0] ?? null));
      break;
    case 'axisDesc':
      rows.sort((a, b) => cmp(b[0] ?? null, a[0] ?? null));
      break;
    default:
      break;
  }
  return { rows, others: othersSlice(sel, results.others?.rows, results.othersCount?.rows), truncated: false, limit };
}

export interface TreemapView {
  model: TreemapModel;
  levels: ResolvedField[];
  value: ResolvedField;
  tooltips: ResolvedField[];
  rows: Scalar[][];
  truncated: boolean;
  limit: number;
  /** Persegi "Lainnya" di level teratas (nilai dari engine) bila ada kategori yang digabung. */
  others: OthersSlice | null;
  /** Baris yang tidak digambar sendiri karena kategorinya digabung ke "Lainnya". */
  groupedRows: number;
}

export function treemapView(queries: VisualQueries, results: Results): TreemapView {
  const depth = queries.mainKeys.length;
  const limit = queries.limit ?? 100;
  const all = results.main?.rows ?? [];
  let rows = all.slice(0, limit);
  let others: OthersSlice | null = null;
  let groupedRows = 0;
  if (queries.others) {
    const sel = othersSelectionFor(queries.others, results);
    if (sel.grouped) {
      const shown = new Set(sel.shown.map((k) => selectionKey([k])));
      const kept = rows.filter((r) => shown.has(selectionKey([r[0] ?? null])));
      groupedRows = rows.length - kept.length;
      rows = kept;
      others = othersSlice(sel, results.others?.rows, results.othersCount?.rows);
    }
  }
  const parentTotals: Array<Map<string, number | null> | undefined> = [];
  for (let p = 1; p < depth; p++) {
    parentTotals[p] = new Map((results[`parent${p}`]?.rows ?? []).map((r) => [selectionKey(r.slice(0, p)), typeof r[p] === 'number' ? (r[p] as number) : null]));
  }
  return {
    model: buildTreemap(
      rows.map((r) => ({ keys: r.slice(0, depth), value: r[depth] ?? null })),
      depth,
      parentTotals,
    ),
    levels: queries.mainKeys,
    value: queries.mainMeasures[0]!,
    tooltips: queries.mainMeasures.slice(1),
    rows,
    truncated: all.length > limit,
    limit,
    others,
    groupedRows,
  };
}

export interface HeatmapView {
  model: HeatmapModel;
  row: ResolvedField;
  column: ResolvedField;
  value: ResolvedField;
  tooltips: ResolvedField[];
  /** Hasil query melebihi batas baris (kombinasi), sehingga sebagian sel bisa hilang. */
  truncated: boolean;
}

export function heatmapView(queries: VisualQueries, results: Results): HeatmapView {
  const limit = queries.limit ?? 50_000;
  const all = results.main?.rows ?? [];
  const rows = all.slice(0, limit);
  const rowKeys: Scalar[] = [];
  const seenRows = new Set<string>();
  const colKeys: Scalar[] = [];
  const seenCols = new Set<string>();
  for (const r of rows) {
    const rk = selectionKey([r[0] ?? null]);
    if (!seenRows.has(rk)) {
      seenRows.add(rk);
      rowKeys.push(r[0] ?? null);
    }
    const ck = selectionKey([r[1] ?? null]);
    if (!seenCols.has(ck)) {
      seenCols.add(ck);
      colKeys.push(r[1] ?? null);
    }
  }
  colKeys.sort(cmp);
  return {
    model: buildHeatmap(rows, rowKeys, colKeys),
    row: queries.mainKeys[0]!,
    column: queries.mainKeys[1]!,
    value: queries.mainMeasures[0]!,
    tooltips: queries.mainMeasures.slice(1),
    truncated: all.length > limit,
  };
}

export type MapState = 'noGeo' | 'missingGeo' | 'missingData' | 'ready';

export interface MapView {
  state: MapState;
  asset?: GeoAsset;
  property?: string;
  match?: GeoMatch;
  location: ResolvedField;
  value: ResolvedField;
  tooltips: ResolvedField[];
  rows: Scalar[][];
  truncated: boolean;
  limit: number;
}

export function mapView(visual: VisualConfig, queries: VisualQueries, results: Results, geo: GeoAsset[]): MapView {
  const limit = queries.limit ?? 5000;
  const all = results.main?.rows ?? [];
  const rows = all.slice(0, limit);
  const base = { location: queries.mainKeys[0]!, value: queries.mainMeasures[0]!, tooltips: queries.mainMeasures.slice(1), rows, truncated: all.length > limit, limit };
  const geoId = visual.options.map?.geoId;
  if (!geoId) return { ...base, state: 'noGeo' };
  const asset = geo.find((g) => g.id === geoId);
  if (!asset) return { ...base, state: 'missingGeo' };
  if (!asset.data) return { ...base, state: 'missingData', asset };
  const keys = rows.map((r) => r[0] ?? null);
  const property = visual.options.map?.property && asset.properties.includes(visual.options.map.property) ? visual.options.map.property : suggestProperty(asset.data, asset.properties, keys);
  const match = property ? matchGeo(asset.data, property, keys) : undefined;
  return { ...base, state: 'ready', asset, property, match };
}
