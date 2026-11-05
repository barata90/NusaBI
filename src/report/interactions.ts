import type { FieldTarget, Scalar } from '../model/filters';
import { hierarchyFields } from './filterContext';
import type { CrossFilter, DrillState, VisualConfig } from './types';

const key = (v: unknown) => JSON.stringify(v);

/**
 * Klik pada titik data: pilih, tambah (Ctrl/Cmd), atau batalkan pilihan cross-filter.
 * Filter per kolom dibentuk dari nilai unik setiap posisi tuple.
 */
export function toggleCrossFilter(
  current: CrossFilter | null | undefined,
  visualId: string,
  targets: FieldTarget[],
  tuple: Scalar[],
  multi: boolean,
): CrossFilter | null {
  const sameSource = current?.sourceVisualId === visualId && key(current.filters.map((f) => f.target)) === key(targets);
  let tuples: Scalar[][] = sameSource ? current!.tuples : [];
  const exists = tuples.some((t) => key(t) === key(tuple));
  if (exists) tuples = multi ? tuples.filter((t) => key(t) !== key(tuple)) : tuples.length === 1 ? [] : [tuple];
  else tuples = multi ? [...tuples, tuple] : [tuple];
  if (tuples.length === 0) return null;
  const filters = targets.map((target, i) => {
    const seen = new Map<string, Scalar>();
    for (const t of tuples) seen.set(key(t[i] ?? null), t[i] ?? null);
    return { target, values: [...seen.values()] };
  });
  return { sourceVisualId: visualId, tuples, filters };
}

export function canDrillDown(visual: VisualConfig, drill: DrillState): boolean {
  return drill.level < hierarchyFields(visual).length - 1;
}

export function drillDown(drill: DrillState, value: Scalar): DrillState {
  return { level: drill.level + 1, path: [...drill.path.slice(0, drill.level), { value }] };
}

/** "Tampilkan level berikutnya": turun satu level tanpa memfilter nilai induk. */
export function nextLevel(drill: DrillState): DrillState {
  return { level: drill.level + 1, path: [...drill.path.slice(0, drill.level), null] };
}

export function drillUp(drill: DrillState): DrillState | null {
  if (drill.level <= 0) return null;
  const level = drill.level - 1;
  return level === 0 ? null : { level, path: drill.path.slice(0, level) };
}
