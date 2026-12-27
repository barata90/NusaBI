import type { ColumnFilter, FieldTarget } from '../model/filters';
import { localToday, paneFilters } from './filterPane';
import type { CrossFilter, DrillState, FieldRef, FilterCard, Page, VisualConfig } from './types';

export function columnTarget(ref: FieldRef | undefined): FieldTarget | null {
  if (!ref || ref.kind !== 'column') return null;
  return ref.datePart ? { tableId: ref.tableId, column: ref.column, datePart: ref.datePart } : { tableId: ref.tableId, column: ref.column };
}

/** Sumur hierarki visual (dipakai untuk drill-down). */
export function hierarchyFields(visual: VisualConfig): FieldRef[] {
  if (['pie', 'waterfall', 'funnel', 'treemap'].includes(visual.type)) return visual.fields.category ?? [];
  if (['bar', 'column', 'line', 'area'].includes(visual.type)) return visual.fields.axis ?? [];
  // Heatmap: drill pada sumbu baris; kolom tetap.
  if (visual.type === 'heatmap') return visual.fields.rows ?? [];
  return [];
}

/** Level drill yang berlaku, dibatasi oleh jumlah level hierarki saat ini. */
export function effectiveDrill(visual: VisualConfig, drill: DrillState | undefined): DrillState {
  const levels = hierarchyFields(visual).length;
  if (!drill || levels === 0) return { level: 0, path: [] };
  const level = Math.min(drill.level, levels - 1);
  return { level, path: drill.path.slice(0, level) };
}

/** Apakah pilihan di grafik lain mengenai visual ini. */
export function crossReaches(visual: VisualConfig, crossFilter: CrossFilter | null | undefined): crossFilter is CrossFilter {
  return !!crossFilter && crossFilter.sourceVisualId !== visual.id && !(visual.options.ignores?.includes(crossFilter.sourceVisualId) ?? false);
}

/** Visual yang dapat menampilkan semuanya sambil menandai pilihannya: batang dan kolom dengan satu ukuran dan tanpa legenda. */
export function canMark(visual: VisualConfig): boolean {
  return (visual.type === 'bar' || visual.type === 'column') && !visual.fields.legend?.length && visual.fields.values?.length === 1;
}

export const marksSelection = (visual: VisualConfig): boolean => visual.options.follow === 'mark' && canMark(visual);

export interface FilterContextOptions {
  /** Kartu filter tingkat laporan. */
  reportFilters?: FilterCard[];
  /** Tanggal acuan filter tanggal relatif (YYYY-MM-DD); bawaan hari ini menurut perangkat. */
  today?: string;
  /** Kartu filter yang kolomnya tidak ada lagi dilewati (dilaporkan di panel Filter). */
  columnExists?: (target: FieldTarget) => boolean;
}

/**
 * Konteks filter untuk sebuah visual pada halamannya (semuanya diiriskan):
 * - kartu panel Filter tingkat laporan, halaman, dan visual itu (Top N dihitung terpisah),
 * - pilihan slicer lain di halaman yang sama (slicer yang disinkronkan sudah berbagi pilihan),
 * - cross-filter dari visual lain (bukan dari visual itu sendiri),
 *   keduanya kecuali dari visual yang diabaikan (`options.ignores`),
 * - jalur drill visual itu sendiri.
 */
export function filtersForVisual(
  page: Page,
  visual: VisualConfig,
  crossFilter: CrossFilter | null | undefined,
  drill: DrillState | undefined,
  opts: FilterContextOptions = {},
): ColumnFilter[] {
  const pane = paneFilters(opts.reportFilters, page, visual, opts.today ?? localToday());
  const filters: ColumnFilter[] = opts.columnExists ? pane.filter((f) => opts.columnExists!(f.target)) : pane;
  const ignored = (id: string) => visual.options.ignores?.includes(id) ?? false;
  for (const other of page.visuals) {
    if (other.id === visual.id || other.type !== 'slicer' || !other.selection || ignored(other.id)) continue;
    const target = columnTarget(other.fields.field?.[0]);
    if (target) filters.push({ target, predicate: other.selection });
  }
  if (crossReaches(visual, crossFilter)) {
    for (const f of crossFilter.filters) {
      filters.push({ target: f.target, predicate: { kind: 'in', values: f.values } });
    }
  }
  const eff = effectiveDrill(visual, drill);
  const levels = hierarchyFields(visual);
  eff.path.forEach((step, i) => {
    const target = columnTarget(levels[i]);
    if (step && target) filters.push({ target, predicate: { kind: 'in', values: [step.value] } });
  });
  return filters;
}
