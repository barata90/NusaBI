import type { MessageKey } from '../i18n';
import type { VisualOptions, VisualType, WellId } from '../report/types';

export interface WellDef {
  id: WellId;
  label: MessageKey;
  /** column = kolom dimensi; measure = measure atau kolom teragregasi. */
  accepts: 'column' | 'measure';
  max?: number;
  /** Beberapa kolom membentuk hierarki (drill-down). */
  hierarchy?: boolean;
  required?: boolean;
}

export interface VisualDef {
  type: VisualType;
  label: MessageKey;
  wells: WellDef[];
  defaultSize: { w: number; h: number };
  defaultOptions: VisualOptions;
}

const cartesianWells: WellDef[] = [
  { id: 'axis', label: 'well.axis', accepts: 'column', hierarchy: true, max: 4, required: true },
  { id: 'legend', label: 'well.legend', accepts: 'column', max: 1 },
  { id: 'values', label: 'well.values', accepts: 'measure', required: true },
  { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
];

export const VISUALS: Record<VisualType, VisualDef> = {
  card: {
    type: 'card',
    label: 'vt.card',
    wells: [{ id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true }],
    defaultSize: { w: 5, h: 5 },
    defaultOptions: {},
  },
  kpi: {
    type: 'kpi',
    label: 'vt.kpi',
    wells: [
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'target', label: 'well.target', accepts: 'measure', max: 1 },
      { id: 'trend', label: 'well.trend', accepts: 'column', max: 1 },
    ],
    defaultSize: { w: 6, h: 6 },
    defaultOptions: {},
  },
  bar: {
    type: 'bar',
    label: 'vt.bar',
    wells: cartesianWells,
    defaultSize: { w: 10, h: 10 },
    defaultOptions: { stacking: 'clustered', showLegend: true, sort: 'valueDesc', maxCategories: 50 },
  },
  column: {
    type: 'column',
    label: 'vt.column',
    wells: cartesianWells,
    defaultSize: { w: 12, h: 10 },
    defaultOptions: { stacking: 'clustered', showLegend: true, sort: 'axisAsc', maxCategories: 50 },
  },
  line: {
    type: 'line',
    label: 'vt.line',
    wells: cartesianWells,
    defaultSize: { w: 12, h: 10 },
    defaultOptions: { showLegend: true, sort: 'axisAsc', maxCategories: 500 },
  },
  area: {
    type: 'area',
    label: 'vt.area',
    wells: cartesianWells,
    defaultSize: { w: 12, h: 10 },
    defaultOptions: { stacking: 'clustered', showLegend: true, sort: 'axisAsc', maxCategories: 500 },
  },
  pie: {
    type: 'pie',
    label: 'vt.pie',
    wells: [
      { id: 'category', label: 'well.category', accepts: 'column', hierarchy: true, max: 4, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 8, h: 10 },
    defaultOptions: { donut: true, showLegend: true, sort: 'valueDesc', maxCategories: 8 },
  },
  scatter: {
    type: 'scatter',
    label: 'vt.scatter',
    wells: [
      { id: 'details', label: 'well.details', accepts: 'column', max: 1, required: true },
      { id: 'legend', label: 'well.legend', accepts: 'column', max: 1 },
      { id: 'x', label: 'well.x', accepts: 'measure', max: 1, required: true },
      { id: 'y', label: 'well.y', accepts: 'measure', max: 1, required: true },
      { id: 'size', label: 'well.size', accepts: 'measure', max: 1 },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 10, h: 10 },
    defaultOptions: { showLegend: true, maxCategories: 2000 },
  },
  table: {
    type: 'table',
    label: 'vt.table',
    wells: [
      { id: 'columns', label: 'well.columns', accepts: 'column', required: true },
      { id: 'values', label: 'well.values', accepts: 'measure' },
    ],
    defaultSize: { w: 12, h: 10 },
    defaultOptions: { totals: true },
  },
  matrix: {
    type: 'matrix',
    label: 'vt.matrix',
    wells: [
      { id: 'rows', label: 'well.rows', accepts: 'column', required: true, max: 4 },
      { id: 'columns', label: 'well.columns', accepts: 'column', max: 2 },
      { id: 'values', label: 'well.values', accepts: 'measure', required: true },
    ],
    defaultSize: { w: 14, h: 10 },
    defaultOptions: { totals: true },
  },
  slicer: {
    type: 'slicer',
    label: 'vt.slicer',
    wells: [{ id: 'field', label: 'well.field', accepts: 'column', max: 1, required: true }],
    defaultSize: { w: 5, h: 8 },
    defaultOptions: { slicerMode: 'list' },
  },
  waterfall: {
    type: 'waterfall',
    label: 'vt.waterfall',
    wells: [
      { id: 'category', label: 'well.category', accepts: 'column', hierarchy: true, max: 4, required: true },
      { id: 'group', label: 'well.group', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 12, h: 10 },
    defaultOptions: { sort: 'axisAsc', maxCategories: 50, dataLabels: true, showTotal: true, subtotals: true },
  },
  funnel: {
    type: 'funnel',
    label: 'vt.funnel',
    wells: [
      { id: 'category', label: 'well.category', accepts: 'column', hierarchy: true, max: 4, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 10, h: 10 },
    defaultOptions: { sort: 'valueDesc', maxCategories: 20, dataLabels: true, funnelPercent: 'first' },
  },
  gauge: {
    type: 'gauge',
    label: 'vt.gauge',
    wells: [
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'min', label: 'well.min', accepts: 'measure', max: 1 },
      { id: 'max', label: 'well.max', accepts: 'measure', max: 1 },
      { id: 'target', label: 'well.target', accepts: 'measure', max: 1 },
    ],
    defaultSize: { w: 7, h: 8 },
    defaultOptions: {},
  },
  treemap: {
    type: 'treemap',
    label: 'vt.treemap',
    wells: [
      { id: 'category', label: 'well.category', accepts: 'column', hierarchy: true, max: 4, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 10, h: 10 },
    defaultOptions: { maxCategories: 100, dataLabels: true },
  },
  heatmap: {
    type: 'heatmap',
    label: 'vt.heatmap',
    wells: [
      { id: 'rows', label: 'well.rows', accepts: 'column', hierarchy: true, max: 4, required: true },
      { id: 'columns', label: 'well.columns', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 14, h: 10 },
    defaultOptions: { colorScale: 'blue', dataLabels: true },
  },
  map: {
    type: 'map',
    label: 'vt.map',
    wells: [
      { id: 'location', label: 'well.location', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 10, h: 10 },
    defaultOptions: { colorScale: 'blue', dataLabels: true },
  },
  insight: {
    type: 'insight',
    label: 'vt.insight',
    wells: [
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'axis', label: 'well.time', accepts: 'column', max: 1 },
      { id: 'category', label: 'well.dimensions', accepts: 'column', max: 6 },
    ],
    defaultSize: { w: 10, h: 14 },
    defaultOptions: {},
  },
  text: {
    type: 'text',
    label: 'vt.text',
    wells: [],
    defaultSize: { w: 24, h: 3 },
    defaultOptions: { text: { heading: '', body: '' } },
  },
  timeline: {
    type: 'timeline',
    label: 'vt.timeline',
    wells: [
      { id: 'details', label: 'well.details', accepts: 'column', max: 1, required: true },
      { id: 'start', label: 'well.start', accepts: 'column', max: 1, required: true },
      { id: 'end', label: 'well.end', accepts: 'column', max: 1, required: true },
      { id: 'group', label: 'well.group', accepts: 'column', max: 1 },
      { id: 'legend', label: 'well.legend', accepts: 'column', max: 1 },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'column', max: 4 },
    ],
    defaultSize: { w: 24, h: 16 },
    defaultOptions: { showLegend: true },
  },
  changes: {
    type: 'changes',
    label: 'vt.changes',
    wells: [
      { id: 'when', label: 'well.when', accepts: 'column', max: 1, required: true },
      { id: 'details', label: 'well.details', accepts: 'column', max: 1, required: true },
      { id: 'before', label: 'well.before', accepts: 'column', max: 1, required: true },
      { id: 'after', label: 'well.after', accepts: 'column', max: 1, required: true },
      { id: 'group', label: 'well.group', accepts: 'column', max: 1 },
      { id: 'size', label: 'well.weight', accepts: 'column', max: 1 },
    ],
    defaultSize: { w: 24, h: 16 },
    defaultOptions: {},
  },
  lines: {
    type: 'lines',
    label: 'vt.lines',
    wells: [
      { id: 'details', label: 'well.stop', accepts: 'column', max: 1, required: true },
      { id: 'group', label: 'well.line', accepts: 'column', max: 1 },
      { id: 'legend', label: 'well.status', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.above', accepts: 'measure', max: 1, required: true },
      { id: 'y', label: 'well.below', accepts: 'measure', max: 1 },
      { id: 'target', label: 'well.normal', accepts: 'measure', max: 1 },
    ],
    defaultSize: { w: 24, h: 18 },
    defaultOptions: {},
  },
  calendar: {
    type: 'calendar',
    label: 'vt.calendar',
    wells: [
      { id: 'when', label: 'well.when', accepts: 'column', max: 1, required: true },
      { id: 'legend', label: 'well.kind', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 24, h: 12 },
    defaultOptions: { colorScale: 'diverging' },
  },
  dots: {
    type: 'dots',
    label: 'vt.dots',
    wells: [
      { id: 'legend', label: 'well.state', accepts: 'column', max: 1, required: true },
      { id: 'group', label: 'well.group', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.count', accepts: 'measure', max: 1, required: true },
    ],
    defaultSize: { w: 24, h: 12 },
    defaultOptions: {},
  },
  process: {
    type: 'process',
    label: 'vt.process',
    wells: [
      { id: 'start', label: 'well.from', accepts: 'column', max: 1, required: true },
      { id: 'end', label: 'well.to', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.count', accepts: 'measure', max: 1, required: true },
      { id: 'legend', label: 'well.path', accepts: 'column', max: 1 },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 24, h: 14 },
    defaultOptions: {},
  },
  reading: {
    type: 'reading',
    label: 'vt.reading',
    wells: [
      { id: 'axis', label: 'well.compare', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
    ],
    defaultSize: { w: 24, h: 5 },
    defaultOptions: {},
  },
  walk: {
    type: 'walk',
    label: 'vt.walk',
    wells: [
      { id: 'axis', label: 'well.step', accepts: 'column', max: 1, required: true },
      { id: 'legend', label: 'well.change', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.people', accepts: 'measure', max: 1, required: true },
    ],
    defaultSize: { w: 24, h: 12 },
    defaultOptions: {},
  },
  pyramid: {
    type: 'pyramid',
    label: 'vt.pyramid',
    wells: [
      { id: 'axis', label: 'well.band', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.left', accepts: 'measure', max: 1, required: true },
      { id: 'y', label: 'well.right', accepts: 'measure', max: 1, required: true },
    ],
    defaultSize: { w: 12, h: 14 },
    defaultOptions: {},
  },
  flow: {
    type: 'flow',
    label: 'vt.flow',
    wells: [
      { id: 'start', label: 'well.from', accepts: 'column', max: 1, required: true },
      { id: 'end', label: 'well.to', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.people', accepts: 'measure', max: 1, required: true },
    ],
    defaultSize: { w: 24, h: 14 },
    defaultOptions: {},
  },
  board: {
    type: 'board',
    label: 'vt.board',
    wells: [
      { id: 'rows', label: 'well.rows', accepts: 'column', max: 1, required: true },
      { id: 'columns', label: 'well.columns', accepts: 'column', max: 1, required: true },
      { id: 'legend', label: 'well.status', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.tooltips', accepts: 'measure' },
    ],
    defaultSize: { w: 24, h: 16 },
    defaultOptions: {},
  },
  compare: {
    type: 'compare',
    label: 'vt.compare',
    wells: [
      { id: 'group', label: 'well.groups', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.outcome', accepts: 'measure', max: 1, required: true },
      { id: 'size', label: 'well.outOf', accepts: 'measure', max: 1 },
    ],
    defaultSize: { w: 14, h: 12 },
    defaultOptions: { level: 95 },
  },
  drivers: {
    type: 'drivers',
    label: 'vt.drivers',
    wells: [
      { id: 'values', label: 'well.outcome', accepts: 'measure', max: 1, required: true },
      { id: 'size', label: 'well.outOf', accepts: 'measure', max: 1 },
      { id: 'category', label: 'well.factors', accepts: 'column', max: 8, required: true },
    ],
    defaultSize: { w: 24, h: 16 },
    defaultOptions: {},
  },
  breakdown: {
    type: 'breakdown',
    label: 'vt.breakdown',
    wells: [
      { id: 'values', label: 'well.values', accepts: 'measure', max: 1, required: true },
      { id: 'category', label: 'well.factors', accepts: 'column', max: 8, required: true },
    ],
    defaultSize: { w: 24, h: 14 },
    defaultOptions: {},
  },
  groups: {
    type: 'groups',
    label: 'vt.groups',
    wells: [
      { id: 'details', label: 'well.entity', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.features', accepts: 'measure', max: 6, required: true },
    ],
    defaultSize: { w: 24, h: 16 },
    defaultOptions: {},
  },
  cohort: {
    type: 'cohort',
    label: 'vt.cohort',
    wells: [
      { id: 'details', label: 'well.person', accepts: 'column', max: 1 },
      { id: 'when', label: 'well.when', accepts: 'column', max: 1, required: true },
      { id: 'start', label: 'well.cohortStart', accepts: 'column', max: 1 },
      { id: 'values', label: 'well.cohortPeople', accepts: 'measure', max: 1 },
    ],
    defaultSize: { w: 24, h: 14 },
    defaultOptions: {},
  },
  multiples: {
    type: 'multiples',
    label: 'vt.multiples',
    wells: [
      { id: 'group', label: 'well.eachChart', accepts: 'column', max: 1, required: true },
      { id: 'axis', label: 'well.axis', accepts: 'column', max: 1, required: true },
      { id: 'values', label: 'well.values', accepts: 'measure', max: 2, required: true },
    ],
    defaultSize: { w: 24, h: 16 },
    defaultOptions: { sort: 'valueDesc', maxCategories: 12 },
  },
  parameter: {
    type: 'parameter',
    label: 'vt.parameter',
    wells: [{ id: 'values', label: 'well.parameter', accepts: 'measure', max: 1, required: true }],
    defaultSize: { w: 8, h: 4 },
    defaultOptions: {},
  },
  sensitivity: {
    type: 'sensitivity',
    label: 'vt.sensitivity',
    wells: [
      { id: 'values', label: 'well.result', accepts: 'measure', max: 1, required: true },
      { id: 'tooltips', label: 'well.parameters', accepts: 'measure', max: 8 },
    ],
    defaultSize: { w: 14, h: 12 },
    defaultOptions: {},
  },
  button: {
    type: 'button',
    label: 'vt.button',
    wells: [],
    defaultSize: { w: 4, h: 3 },
    defaultOptions: { button: { label: '', icon: 'arrowRight', style: 'primary', action: { kind: 'none' } } },
  },
};

/** Visual yang mendukung format kondisional. */
export const CF_VISUALS: VisualType[] = ['table', 'matrix', 'card', 'kpi', 'bar', 'column', 'line', 'area', 'scatter'];

export const VISUAL_ORDER: VisualType[] = [
  'card',
  'kpi',
  'column',
  'bar',
  'line',
  'area',
  'pie',
  'scatter',
  'table',
  'matrix',
  'waterfall',
  'funnel',
  'gauge',
  'treemap',
  'heatmap',
  'map',
  'insight',
  'timeline',
  'changes',
  'lines',
  'calendar',
  'dots',
  'process',
  'reading',
  'walk',
  'pyramid',
  'flow',
  'board',
  'compare',
  'drivers',
  'breakdown',
  'groups',
  'cohort',
  'multiples',
  'parameter',
  'sensitivity',
  'text',
  'slicer',
  'button',
];

/** Visual berbasis grafik: tombol tampilan tabel alternatif dan sinyal `data-chart-ready`. */
export const CHART_VISUALS: VisualType[] = ['bar', 'column', 'line', 'area', 'pie', 'scatter', 'waterfall', 'funnel', 'gauge', 'treemap', 'heatmap', 'map'];
