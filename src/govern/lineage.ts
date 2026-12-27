import type { ModelSnapshot } from '../model/types';
import { liveMeasures, liveTextsOf } from '../report/liveText';
import { parseReferences } from './references';
import type { FieldRef, FilterCard, Page, VisualConfig } from '../report/types';
import { columnKey, measureKey, tableKey } from './types';

/**
 * Asal-usul: dari berkas sumber sampai halaman. Dipakai dua arah: dari mana sebuah angka berasal, dan apa saja yang
 * berubah bila sebuah kolom atau measure diubah.
 */
export type NodeKind = 'source' | 'table' | 'column' | 'measure' | 'visual' | 'page';

export interface LineageNode {
  id: string;
  kind: NodeKind;
  name: string;
  /** Tabel pemilik (kolom, measure) atau halaman pemilik (visual). */
  parent?: string;
}

export interface Lineage {
  nodes: Map<string, LineageNode>;
  /** Dari → ke, searah aliran data. */
  edges: Array<[string, string]>;
}

const fieldsOf = (v: VisualConfig, filters: FilterCard[]): FieldRef[] => [
  ...Object.values(v.fields).flatMap((f) => f ?? []),
  ...filters.map((c): FieldRef => ({ kind: 'column', tableId: c.field.tableId, column: c.field.column })),
];

export function buildLineage(model: ModelSnapshot, pages: Page[], title: (v: VisualConfig) => string): Lineage {
  const nodes = new Map<string, LineageNode>();
  const edges = new Map<string, [string, string]>();
  const add = (n: LineageNode) => nodes.has(n.id) || nodes.set(n.id, n);
  const link = (a: string, b: string) => a !== b && nodes.has(a) && nodes.has(b) && edges.set(`${a}>${b}`, [a, b]);
  for (const t of model.tables) {
    add({ id: tableKey(t.id), kind: 'table', name: t.name });
    for (const c of t.columns) {
      add({ id: columnKey(t.id, c.name), kind: 'column', name: c.name, parent: tableKey(t.id) });
      link(tableKey(t.id), columnKey(t.id, c.name));
    }
  }
  for (const t of model.tables) {
    if (t.source.format === 'derived' || t.source.format === 'calendar') continue;
    const id = `source:${t.source.fileName}`;
    add({ id, kind: 'source', name: t.source.fileName });
    link(id, tableKey(t.id));
  }
  // Tabel turunan berasal dari tabel lain lewat langkah transformasinya.
  for (const t of model.tables) for (const step of t.steps ?? []) for (const id of JSON.stringify(step).match(/"(?:tableId|otherTableId|withTableId)":"([^"]+)"/g) ?? []) link(tableKey(id.split('":"')[1]!.slice(0, -1)), tableKey(t.id));
  for (const m of model.measures) add({ id: measureKey(m.id), kind: 'measure', name: m.name, parent: tableKey(m.tableId) });
  for (const m of model.measures) {
    const refs = parseReferences(m.expression, model);
    for (const c of refs.columns) link(columnKey(c.tableId, c.column), measureKey(m.id));
    for (const t of refs.tables) link(tableKey(t), measureKey(m.id));
    for (const x of refs.measures) link(measureKey(x), measureKey(m.id));
  }
  for (const p of pages) {
    const page = `page:${p.id}`;
    add({ id: page, kind: 'page', name: p.name });
    for (const v of p.visuals) {
      // Blok teks hanya ikut bila memuat angka hidup.
      const live = liveMeasures(liveTextsOf(v), model.measures);
      if (v.type === 'button' || (v.type === 'text' && !live.length)) continue;
      const id = `visual:${v.id}`;
      add({ id, kind: 'visual', name: title(v), parent: page });
      link(id, page);
      for (const m of live) link(measureKey(m.id), id);
      for (const f of fieldsOf(v, v.filters ?? [])) link(f.kind === 'measure' ? measureKey(f.measureId) : columnKey(f.tableId, f.column), id);
    }
  }
  return { nodes, edges: [...edges.values()] };
}

/** Semua yang berada di hulu (`up`) atau hilir (`down`) sebuah simpul, tidak termasuk simpul itu sendiri. */
export function reach(lineage: Lineage, id: string, way: 'up' | 'down'): Set<string> {
  const next = new Map<string, string[]>();
  for (const [a, b] of lineage.edges) {
    const [k, v] = way === 'down' ? [a, b] : [b, a];
    (next.get(k) ?? next.set(k, []).get(k)!).push(v);
  }
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length)
    for (const n of next.get(queue.pop()!) ?? []) {
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(n);
    }
  seen.delete(id);
  return seen;
}
