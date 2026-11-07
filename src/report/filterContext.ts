import type { ColumnFilter, FieldTarget } from '../model/filters';
import type { CrossFilter, DrillState, FieldRef, Page, VisualConfig } from './types';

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

/**
 * Konteks filter untuk sebuah visual pada halamannya:
 * - pilihan slicer lain di halaman yang sama,
 * - cross-filter dari visual lain (bukan dari visual itu sendiri),
 * - jalur drill visual itu sendiri.
 */
export function filtersForVisual(
  page: Page,
  visual: VisualConfig,
  crossFilter: CrossFilter | null | undefined,
  drill: DrillState | undefined,
): ColumnFilter[] {
  const filters: ColumnFilter[] = [];
  for (const other of page.visuals) {
    if (other.id === visual.id || other.type !== 'slicer' || !other.selection) continue;
    const target = columnTarget(other.fields.field?.[0]);
    if (target) filters.push({ target, predicate: other.selection });
  }
  if (crossFilter && crossFilter.sourceVisualId !== visual.id) {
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
