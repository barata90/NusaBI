import type { TableMeta } from '../../model/types';
import { referencedTables } from './types';

/** Tabel yang dibutuhkan sebuah tabel: tabel dasar (tabel turunan), sumber rentang tabel tanggal, dan rujukan merge/append aktif. */
export function tableDependencies(table: TableMeta): string[] {
  const deps = new Set<string>();
  if (table.source.format === 'derived' && table.source.baseTableId) deps.add(table.source.baseTableId);
  if (table.source.format === 'calendar' && table.source.calendar) deps.add(table.source.calendar.tableId);
  for (const step of table.steps ?? []) {
    if (!step.enabled) continue;
    for (const id of referencedTables(step)) deps.add(id);
  }
  deps.delete(table.id);
  return [...deps];
}

/**
 * Urutan materialisasi: setiap tabel setelah tabel yang dibutuhkannya. Tabel dalam siklus
 * dikembalikan terpisah (tidak dapat dihitung) agar UI dapat melaporkannya.
 */
export function dependencyOrder(tables: TableMeta[]): { order: string[]; cyclic: string[] } {
  const ids = new Set(tables.map((t) => t.id));
  const deps = new Map(tables.map((t) => [t.id, tableDependencies(t).filter((d) => ids.has(d))]));
  const order: string[] = [];
  const state = new Map<string, 0 | 1 | 2>();
  const cyclic = new Set<string>();
  const visit = (id: string, stack: string[]): void => {
    const s = state.get(id) ?? 0;
    if (s === 2) return;
    if (s === 1) {
      stack.slice(stack.indexOf(id)).forEach((x) => cyclic.add(x));
      return;
    }
    state.set(id, 1);
    for (const d of deps.get(id) ?? []) visit(d, [...stack, id]);
    state.set(id, 2);
    if (!cyclic.has(id)) order.push(id);
  };
  for (const t of tables) visit(t.id, []);
  return { order: order.filter((id) => !cyclic.has(id) && !(deps.get(id) ?? []).some((d) => cyclic.has(d))), cyclic: [...cyclic] };
}

/** Tabel yang (langsung atau tidak langsung) bergantung pada `tableId`, dalam urutan materialisasi. */
export function dependentsOf(tableId: string, tables: TableMeta[]): string[] {
  const affected = new Set<string>([tableId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const t of tables) {
      if (affected.has(t.id)) continue;
      if (tableDependencies(t).some((d) => affected.has(d))) {
        affected.add(t.id);
        changed = true;
      }
    }
  }
  affected.delete(tableId);
  return dependencyOrder(tables).order.filter((id) => affected.has(id));
}

/** Apakah menambah ketergantungan `from` → `to` akan menimbulkan siklus. */
export function wouldCreateCycle(fromTableId: string, toTableId: string, tables: TableMeta[]): boolean {
  if (fromTableId === toTableId) return true;
  return dependentsOf(fromTableId, tables).includes(toTableId);
}
