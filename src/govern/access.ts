import { quoteIdent } from '../engine/sql';
import type { ModelSnapshot, TableMeta } from '../model/types';
import type { AccessRole } from './types';
import { quoteString, sqlNumber } from '../engine/sql';
import type { Scalar } from '../model/filters';

/**
 * Akses per peran. Baris yang tidak boleh dilihat dibuang dari tabelnya, lalu dari semua tabel yang merujuknya lewat
 * relasi, sehingga tidak ada yang tersisa di berkas. Menyembunyikan di layar saja tidak melindungi apa pun, karena
 * aplikasi ini tidak punya server yang dapat menahan data.
 */

const literal = (v: Scalar) => (typeof v === 'number' ? sqlNumber(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : quoteString(String(v)));

/** SELECT per tabel yang dipersempit oleh peran. Tabel yang tidak tersentuh tidak muncul. */
export function roleSelects(model: ModelSnapshot, role: AccessRole): Record<string, string> {
  const out: Record<string, string> = {};
  const byId = new Map(model.tables.map((t) => [t.id, t]));
  const visiting = new Set<string>();
  const build = (table: TableMeta): string | null => {
    if (out[table.id] !== undefined) return out[table.id]!;
    if (visiting.has(table.id)) return null;
    visiting.add(table.id);
    const where: string[] = [];
    for (const r of role.rules) {
      if (r.tableId !== table.id || !table.columns.some((c) => c.name === r.column)) continue;
      const known = r.values.filter((v) => v !== null);
      const parts = [known.length ? `${quoteIdent(r.column)} IN (${known.map(literal).join(', ')})` : '', r.values.some((v) => v === null) ? `${quoteIdent(r.column)} IS NULL` : ''].filter(Boolean);
      // Aturan tanpa nilai berarti tidak ada yang boleh dilihat, bukan semuanya.
      where.push(parts.length ? `(${parts.join(' OR ')})` : 'FALSE');
    }
    for (const rel of model.relationships) {
      if (!rel.active || rel.fromTableId !== table.id) continue;
      const parent = byId.get(rel.toTableId);
      const kept = parent && build(parent);
      if (kept) where.push(`${quoteIdent(rel.fromColumn)} IN (SELECT ${quoteIdent(rel.toColumn)} FROM (${kept}))`);
    }
    visiting.delete(table.id);
    if (!where.length) return null;
    return (out[table.id] = `SELECT * FROM ${quoteIdent(table.sqlName)} WHERE ${where.join(' AND ')}`);
  };
  model.tables.forEach(build);
  return out;
}

/** Tabel jadi untuk pembaca: tanpa langkah transformasi, data mentah, dan keterangan sumbernya. */
export const finishedTable = ({ steps: _steps, rawSqlName: _raw, rawColumns: _columns, stepIssues: _issues, ...t }: TableMeta): TableMeta => ({ ...t, source: { format: 'parquet', fileName: `${t.name}.parquet` } });

export const roleViewName = (sqlName: string) => `${sqlName}__peran`;

/** Model yang sama, dengan tabel yang dipersempit dibaca dari pandangan peran. */
export function modelForRole(model: ModelSnapshot, role: AccessRole): { model: ModelSnapshot; views: Array<{ name: string; sql: string }> } {
  const selects = roleSelects(model, role);
  return {
    model: { ...model, tables: model.tables.map((t) => (selects[t.id] ? { ...t, sqlName: roleViewName(t.sqlName) } : t)) },
    views: model.tables.filter((t) => selects[t.id]).map((t) => ({ name: roleViewName(t.sqlName), sql: selects[t.id]! })),
  };
}
