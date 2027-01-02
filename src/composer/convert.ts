import type { FieldRef, VisualConfig, VisualOptions, VisualType } from '../report/types';
import { VISUALS } from '../visuals/registry';

/** Kelompok dan angka sebuah visual menurut urutan kepentingannya, dari sumur mana pun. */
export function partsOf(v: Pick<VisualConfig, 'fields'>): { groups: FieldRef[]; measures: FieldRef[] } {
  const take = (wells: Array<keyof VisualConfig['fields']>) => wells.flatMap((w) => v.fields[w] ?? []);
  const unique = (list: FieldRef[]) => list.filter((f, i) => list.findIndex((x) => JSON.stringify(x) === JSON.stringify(f)) === i);
  return {
    groups: unique(take(['axis', 'category', 'rows', 'details', 'location', 'columns', 'group', 'legend', 'when', 'field']).filter((f) => f.kind === 'column')),
    measures: unique(take(['values', 'x', 'y', 'size']).filter((f) => f.kind !== 'column')),
  };
}

/** Yang masih berarti sesudah bentuknya berganti. */
const CARRIED: Array<keyof VisualOptions> = ['subtitle', 'sort', 'dataLabels', 'showLegend', 'maxCategories', 'guides', 'highlight', 'ignores', 'stacking', 'colorScale', 'map'];

/** Visual yang sama dengan bentuk lain; null bila isinya tidak cukup untuk bentuk itu. */
export function convertVisual(v: VisualConfig, type: VisualType): VisualConfig | null {
  if (v.type === type) return v;
  const { groups, measures } = partsOf(v);
  const [g, second] = groups;
  const [m, other] = measures;
  const fields: VisualConfig['fields'] = {};
  switch (type) {
    case 'card':
    case 'kpi':
    case 'gauge':
      if (!m) return null;
      fields.values = [m];
      break;
    case 'bar':
    case 'column':
    case 'line':
    case 'area':
      if (!g || !m) return null;
      Object.assign(fields, { axis: [g], ...(second ? { legend: [second], values: [m] } : { values: measures }) });
      break;
    case 'pie':
    case 'treemap':
    case 'funnel':
    case 'waterfall':
      if (!g || !m) return null;
      Object.assign(fields, { category: type === 'treemap' ? groups.slice(0, 2) : [g], values: [m] });
      break;
    case 'table':
      if (!g) return null;
      Object.assign(fields, { columns: groups, values: measures });
      break;
    case 'matrix':
      if (!g || !m) return null;
      Object.assign(fields, { rows: [g], ...(second ? { columns: [second] } : {}), values: measures });
      break;
    case 'heatmap':
      if (!g || !second || !m) return null;
      Object.assign(fields, { rows: [g], columns: [second], values: [m] });
      break;
    case 'scatter':
      if (!g || !m || !other) return null;
      Object.assign(fields, { details: [g], x: [m], y: [other], ...(second ? { legend: [second] } : {}) });
      break;
    case 'map':
      if (!g || !m) return null;
      Object.assign(fields, { location: [g], values: [m] });
      break;
    default:
      return null;
  }
  const own = VISUALS[type].defaultOptions;
  const kept = Object.fromEntries(CARRIED.filter((k) => v.options[k] !== undefined && !(k === 'map' && type !== 'map') && !(k === 'guides' && !['bar', 'column', 'line', 'area'].includes(type)) && !(k === 'sort' && type === 'line')).map((k) => [k, v.options[k]]));
  return { ...v, type, fields, options: { ...own, ...kept, ...(type === 'line' || type === 'area' ? { sort: 'axisAsc' as const } : {}) } };
}
