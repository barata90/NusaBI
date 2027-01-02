import { create } from 'zustand';
import { renameInExpression } from './rename';
import { renameInMeasures, renameInRelationships, renameInTable } from './columnRename';
import { EMPTY_GOVERNANCE, isEmptyGovernance, type Governance } from '../govern/types';
import { renameInGovernance, withoutTable } from '../govern/rename';
import type { Measure, ModelSnapshot, Relationship, TableMeta } from './types';

export function newId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

interface ModelState extends ModelSnapshot {
  govern: Governance;
  /** Naik setiap kali isi data berubah (impor, ganti tipe, hapus) agar cache query kedaluwarsa. */
  dataVersion: number;
  /** Naik setiap kali model berubah (untuk penanda "belum disimpan"). */
  revision: number;

  addTable(table: TableMeta): void;
  updateTable(id: string, patch: Partial<TableMeta>): void;
  renameTable(id: string, name: string): void;
  removeTable(id: string): void;

  addRelationship(rel: Relationship): void;
  updateRelationship(id: string, patch: Partial<Relationship>): void;
  removeRelationship(id: string): void;

  upsertMeasure(measure: Measure): void;
  removeMeasure(id: string): void;

  /** Menyembunyikan tabel/kolom/measure dari panel field laporan (data dan query tidak berubah). */
  setTableHidden(id: string, hidden: boolean): void;
  setColumnHidden(tableId: string, column: string, hidden: boolean): void;
  setMeasureHidden(id: string, hidden: boolean): void;
  /** Nama kolom di grafik; kosong = nama aslinya. */
  setColumnLabel(tableId: string, column: string, label: string): void;
  /** Urutkan kolom menurut kolom lain (null = urutan nilai kolom itu sendiri). */
  setSortBy(tableId: string, column: string, sortColumn: string | null): void;

  /** Aturan kualitas, kamus, dan peran; data dan query tidak berubah. */
  setGovern(change: (g: Governance) => Governance): void;

  bumpData(): void;
  /** Mengikutkan relasi, measure, dan metadata tabel saat kolom diganti nama lewat transformasi (T19). */
  renameColumnRefs(tableId: string, map: ReadonlyMap<string, string>): void;
  replaceAll(snapshot: ModelSnapshot): void;
  reset(): void;
}

const empty = { tables: [], relationships: [], measures: [], govern: EMPTY_GOVERNANCE };

export const useModelStore = create<ModelState>((set) => ({
  ...empty,
  dataVersion: 0,
  revision: 0,

  addTable: (table) =>
    set((s) => ({ tables: [...s.tables, table], dataVersion: s.dataVersion + 1, revision: s.revision + 1 })),

  updateTable: (id, patch) =>
    set((s) => ({
      tables: s.tables.map((t) => (t.id === id ? { ...t, ...patch } : t)),
      dataVersion: s.dataVersion + 1,
      revision: s.revision + 1,
    })),

  renameTable: (id, name) =>
    set((s) => {
      const table = s.tables.find((t) => t.id === id);
      if (!table || table.name === name) return s;
      return {
        tables: s.tables.map((t) => (t.id === id ? { ...t, name } : t)),
        measures: s.measures.map((m) => ({ ...m, expression: renameInExpression(m.expression, 'table', table.name, name) })),
        revision: s.revision + 1,
        dataVersion: s.dataVersion + 1,
      };
    }),

  removeTable: (id) =>
    set((s) => ({
      tables: s.tables.filter((t) => t.id !== id),
      relationships: s.relationships.filter((r) => r.fromTableId !== id && r.toTableId !== id),
      measures: s.measures.map((m) => (m.tableId === id ? { ...m, tableId: s.tables.find((t) => t.id !== id)?.id ?? '' } : m)),
      govern: withoutTable(s.govern, id),
      dataVersion: s.dataVersion + 1,
      revision: s.revision + 1,
    })),

  addRelationship: (rel) =>
    set((s) => ({ relationships: [...s.relationships, rel], dataVersion: s.dataVersion + 1, revision: s.revision + 1 })),

  updateRelationship: (id, patch) =>
    set((s) => ({
      relationships: s.relationships.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      dataVersion: s.dataVersion + 1,
      revision: s.revision + 1,
    })),

  removeRelationship: (id) =>
    set((s) => ({
      relationships: s.relationships.filter((r) => r.id !== id),
      dataVersion: s.dataVersion + 1,
      revision: s.revision + 1,
    })),

  upsertMeasure: (measure) =>
    set((s) => {
      const existing = s.measures.find((m) => m.id === measure.id);
      let measures = existing ? s.measures.map((m) => (m.id === measure.id ? measure : m)) : [...s.measures, measure];
      if (existing && existing.name !== measure.name) {
        measures = measures.map((m) =>
          m.id === measure.id ? m : { ...m, expression: renameInExpression(m.expression, 'measure', existing.name, measure.name) },
        );
      }
      return { measures, revision: s.revision + 1 };
    }),

  removeMeasure: (id) => set((s) => ({ measures: s.measures.filter((m) => m.id !== id), revision: s.revision + 1 })),

  setTableHidden: (id, hidden) =>
    set((s) => ({
      tables: s.tables.map((t) => {
        if (t.id !== id) return t;
        const next = { ...t };
        if (hidden) next.hidden = true;
        else delete next.hidden;
        return next;
      }),
      revision: s.revision + 1,
    })),

  setColumnHidden: (tableId, column, hidden) =>
    set((s) => ({
      tables: s.tables.map((t) => {
        if (t.id !== tableId) return t;
        const list = (t.hiddenColumns ?? []).filter((c) => c !== column);
        if (hidden) list.push(column);
        const next = { ...t };
        if (list.length) next.hiddenColumns = list;
        else delete next.hiddenColumns;
        return next;
      }),
      revision: s.revision + 1,
    })),

  setMeasureHidden: (id, hidden) =>
    set((s) => ({
      measures: s.measures.map((m) => {
        if (m.id !== id) return m;
        const next = { ...m };
        if (hidden) next.hidden = true;
        else delete next.hidden;
        return next;
      }),
      revision: s.revision + 1,
    })),

  setColumnLabel: (tableId, column, label) =>
    set((s) => ({
      tables: s.tables.map((t) => {
        if (t.id !== tableId) return t;
        const { labels, ...next } = t;
        const map = { ...labels };
        if (label.trim() && label.trim() !== column) map[column] = label.trim();
        else delete map[column];
        return Object.keys(map).length ? { ...next, labels: map } : next;
      }),
      revision: s.revision + 1,
    })),

  setSortBy: (tableId, column, sortColumn) =>
    set((s) => ({
      tables: s.tables.map((t) => {
        if (t.id !== tableId) return t;
        const map = { ...(t.sortBy ?? {}) };
        if (sortColumn && sortColumn !== column) map[column] = sortColumn;
        else delete map[column];
        const next = { ...t };
        if (Object.keys(map).length) next.sortBy = map;
        else delete next.sortBy;
        return next;
      }),
      // Urutan memengaruhi SQL visual (ORDER BY), sehingga cache query ikut diperbarui.
      dataVersion: s.dataVersion + 1,
      revision: s.revision + 1,
    })),

  setGovern: (change) => set((s) => ({ govern: change(s.govern), revision: s.revision + 1 })),

  bumpData: () => set((s) => ({ dataVersion: s.dataVersion + 1 })),

  renameColumnRefs: (tableId, map) =>
    set((s) => {
      const table = s.tables.find((t) => t.id === tableId);
      if (!table || !map.size) return s;
      return {
        tables: s.tables.map((t) => (t.id === tableId ? { ...t, ...renameInTable(t, map) } : t)),
        relationships: renameInRelationships(s.relationships, tableId, map),
        measures: renameInMeasures(s.measures, table.name, map),
        govern: renameInGovernance(s.govern, tableId, map),
        dataVersion: s.dataVersion + 1,
        revision: s.revision + 1,
      };
    }),

  replaceAll: (snapshot) =>
    set((s) => ({ ...snapshot, govern: snapshot.govern ?? EMPTY_GOVERNANCE, dataVersion: s.dataVersion + 1, revision: 0 })),

  reset: () => set((s) => ({ ...empty, dataVersion: s.dataVersion + 1, revision: 0 })),
}));

export function modelSnapshot(): ModelSnapshot {
  const { tables, relationships, measures, govern } = useModelStore.getState();
  return { tables, relationships, measures, ...(isEmptyGovernance(govern) ? {} : { govern }) };
}
