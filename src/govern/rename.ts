import { columnKey, tableKey, type Governance } from './types';

/** Kolom yang diganti nama diikuti oleh aturan, kamus, dan peran. */
export function renameInGovernance(g: Governance, tableId: string, map: ReadonlyMap<string, string>): Governance {
  const col = (id: string, c: string) => (id === tableId ? (map.get(c) ?? c) : c);
  const entries = { ...g.entries };
  for (const [from, to] of map) {
    const old = columnKey(tableId, from);
    if (!entries[old]) continue;
    entries[columnKey(tableId, to)] = entries[old];
    delete entries[old];
  }
  return {
    rules: g.rules.map((r) => ({ ...r, ...(r.column !== undefined ? { column: col(r.tableId, r.column) } : {}), ...(r.other ? { other: { tableId: r.other.tableId, column: col(r.other.tableId, r.other.column) } } : {}) })),
    entries,
    roles: g.roles.map((x) => ({ ...x, rules: x.rules.map((r) => ({ ...r, column: col(r.tableId, r.column) })) })),
  };
}

/** Tabel yang dihapus membawa serta aturannya, keterangannya, dan bagian perannya. */
export function withoutTable(g: Governance, tableId: string): Governance {
  return {
    rules: g.rules.filter((r) => r.tableId !== tableId && r.other?.tableId !== tableId),
    entries: Object.fromEntries(Object.entries(g.entries).filter(([k]) => k !== tableKey(tableId) && !k.startsWith(`column:${tableId}:`))),
    roles: g.roles.map((x) => ({ ...x, rules: x.rules.filter((r) => r.tableId !== tableId) })),
  };
}
