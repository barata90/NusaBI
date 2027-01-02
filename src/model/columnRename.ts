import type { TransformStep } from '../engine/transform/types';
import type { FilterCard, Page, VisualConfig } from '../report/types';
import type { FieldRef } from '../report/types';
import { renameColumnInExpression } from './rename';
import type { Measure, Relationship, TableMeta } from './types';

/**
 * Mengikutkan rujukan kolom saat kolom tabel diganti nama lewat langkah transformasi (T19), seperti
 * Power BI: relasi, ekspresi measure, field visual, kartu filter, urutan kolom, penanda tabel tanggal,
 * dan kolom tersembunyi.
 */

/**
 * Kolom lama yang hilang dari hasil akhir → nama barunya, ditelusuri lewat langkah "Ganti nama kolom"
 * yang aktif (termasuk rantai a → b → c). Kolom yang hilang tanpa jejak ganti nama tidak dipetakan.
 */
export function renamedColumns(oldColumns: readonly string[], newColumns: readonly string[], steps: readonly TransformStep[]): Map<string, string> {
  const chain = new Map<string, string>();
  for (const step of steps) {
    if (!step.enabled || step.kind !== 'renameColumns') continue;
    for (const r of step.renames) {
      for (const [k, v] of chain) if (v === r.from) chain.set(k, r.to);
      if (!chain.has(r.from)) chain.set(r.from, r.to);
    }
  }
  const out = new Map<string, string>();
  for (const old of oldColumns) {
    if (newColumns.includes(old)) continue;
    const to = chain.get(old);
    if (to && to !== old && newColumns.includes(to)) out.set(old, to);
  }
  return out;
}

const mapCol = (map: ReadonlyMap<string, string>, c: string) => map.get(c) ?? c;

export function renameInRelationships(rels: Relationship[], tableId: string, map: ReadonlyMap<string, string>): Relationship[] {
  return rels.map((r) => {
    const from = r.fromTableId === tableId ? mapCol(map, r.fromColumn) : r.fromColumn;
    const to = r.toTableId === tableId ? mapCol(map, r.toColumn) : r.toColumn;
    return from === r.fromColumn && to === r.toColumn ? r : { ...r, fromColumn: from, toColumn: to };
  });
}

export function renameInMeasures(measures: Measure[], tableName: string, map: ReadonlyMap<string, string>): Measure[] {
  return measures.map((m) => {
    let expression = m.expression;
    for (const [from, to] of map) expression = renameColumnInExpression(expression, tableName, from, to);
    return expression === m.expression ? m : { ...m, expression };
  });
}

export function renameInTable(t: TableMeta, map: ReadonlyMap<string, string>): Partial<TableMeta> {
  const patch: Partial<TableMeta> = {};
  if (t.sortBy) patch.sortBy = Object.fromEntries(Object.entries(t.sortBy).map(([k, v]) => [mapCol(map, k), mapCol(map, v)]));
  if (t.labels) patch.labels = Object.fromEntries(Object.entries(t.labels).map(([k, v]) => [mapCol(map, k), v]));
  if (t.hiddenColumns) patch.hiddenColumns = t.hiddenColumns.map((c) => mapCol(map, c));
  if (t.dateTable) patch.dateTable = { ...t.dateTable, column: mapCol(map, t.dateTable.column) };
  return patch;
}

function renameRef(ref: FieldRef, tableId: string, map: ReadonlyMap<string, string>): FieldRef {
  if (ref.kind === 'measure' || ref.tableId !== tableId || !map.has(ref.column)) return ref;
  return { ...ref, column: map.get(ref.column)! };
}

function renameCards(cards: FilterCard[] | undefined, tableId: string, map: ReadonlyMap<string, string>): FilterCard[] | undefined {
  if (!cards) return cards;
  return cards.map((c) => (c.field.tableId === tableId && map.has(c.field.column) ? { ...c, field: { ...c.field, column: map.get(c.field.column)! } } : c));
}

export function renameInPages(pages: Page[], tableId: string, map: ReadonlyMap<string, string>): Page[] {
  return pages.map((p) => ({
    ...p,
    filters: renameCards(p.filters, tableId, map),
    visuals: p.visuals.map((v): VisualConfig => {
      const fields = Object.fromEntries(Object.entries(v.fields).map(([well, list]) => [well, (list as FieldRef[]).map((r) => renameRef(r, tableId, map))])) as VisualConfig['fields'];
      return { ...v, fields, filters: renameCards(v.filters, tableId, map) };
    }),
  }));
}

export { renameCards };
