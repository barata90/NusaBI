import type { MessageKey } from '../../i18n';
import type { VisualConfig, VisualType } from '../../report/types';

/** Ajakan mengeklik menurut bentuk visualnya. Visual tanpa entri tidak menanggapi klik. */
const HINT: Partial<Record<VisualType, MessageKey>> = {
  bar: 'click.bar',
  column: 'click.bar',
  waterfall: 'click.bar',
  funnel: 'click.bar',
  walk: 'click.bar',
  pyramid: 'click.bar',
  breakdown: 'click.bar',
  line: 'click.point',
  area: 'click.point',
  scatter: 'click.point',
  dots: 'click.point',
  groups: 'click.point',
  map: 'click.area',
  pie: 'click.part',
  table: 'click.row',
  matrix: 'click.row',
  drivers: 'click.row',
  compare: 'click.row',
  changes: 'click.row',
  timeline: 'click.bar',
  heatmap: 'click.box',
  treemap: 'click.box',
  board: 'click.box',
  calendar: 'click.box',
  cohort: 'click.box',
  flow: 'click.line',
  lines: 'click.line',
  multiples: 'click.chart',
  parameter: 'click.slide',
};

const TOUCH = typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;

/** Di layar sentuh orang mengetuk, bukan mengeklik. */
export const asTouch = (text: string, touch = TOUCH): string =>
  touch
    ? text
        .replace(/\bclicked\b/g, 'tapped')
        .replace(/\bClick\b/g, 'Tap')
        .replace(/\bclick\b/g, 'tap')
        .replace(/mengeklik/g, 'mengetuk')
        .replace(/\bKlik\b/g, 'Ketuk')
        .replace(/\bklik\b/g, 'ketuk')
    : text;

export function clickHint(visual: Pick<VisualConfig, 'type'>): MessageKey | null {
  return HINT[visual.type] ?? null;
}

/** Visual yang pilihannya dapat menyaring visual lain di halamannya. Kohor dan penggeser menanggapi klik, tetapi tidak menyaring. */
export const filtersOthers = (type: VisualType): boolean => type === 'slicer' || (!!HINT[type] && type !== 'cohort' && type !== 'parameter');

/** Urutan visual untuk contoh: yang jawabannya paling mudah dibaca lebih dulu. */
export const EXAMPLE_ORDER: VisualType[] = ['drivers', 'bar', 'column', 'walk', 'compare', 'multiples', 'pyramid', 'heatmap', 'board', 'flow', 'treemap', 'funnel', 'dots', 'table', 'line'];
