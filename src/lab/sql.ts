import { quoteIdent, quoteString } from '../engine/sql';
import type { Relationship, TableMeta } from '../model/types';

/** Paling banyak baris yang ditampilkan di layar. */
export const LAB_LIMIT = 2000;

export type LabProblem = 'empty' | 'several' | 'notRead';

/**
 * Potongan teks di luar string, nama berkutip, dan komentar. Dipakai untuk mencari titik koma dan kata pertama tanpa
 * tertipu isi teks.
 */
export function bareSql(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('-') || m.startsWith('/') ? ' ' : 'x'));
}

/** Hanya satu perintah baca. Data dan model tidak pernah berubah dari sini. */
export function labProblem(sql: string): LabProblem | null {
  const bare = bareSql(sql).trim().replace(/;\s*$/, '');
  if (!bare.trim()) return 'empty';
  if (bare.includes(';')) return 'several';
  return /^\s*\(*\s*(select|with|from|values|pivot|unpivot)\b/i.test(bare) ? null : 'notRead';
}

/** Tabel yang disebut dalam query, dengan nama tampilannya. */
export function usedTables(sql: string, tables: TableMeta[]): TableMeta[] {
  const text = sql.toLowerCase();
  return tables.filter((t) => text.includes(t.name.toLowerCase()));
}

/**
 * Query pembaca dijalankan sebagai subquery, dengan setiap tabel dikenal lewat nama tampilannya. Bentuk ini juga
 * membuat perintah selain baca ditolak oleh DuckDB sendiri.
 */
export function labSql(sql: string, tables: TableMeta[], limit: number | null = LAB_LIMIT + 1): string {
  const body = sql.trim().replace(/;\s*$/, '');
  const named = usedTables(body, tables)
    .filter((t) => t.name !== t.sqlName)
    .map((t) => `${quoteIdent(t.name)} AS (SELECT * FROM ${quoteIdent(t.sqlName)})`);
  return `${named.length ? `WITH ${named.join(', ')} ` : ''}SELECT * FROM (\n${body}\n)${limit === null ? '' : ` LIMIT ${limit}`}`;
}

/** SQL sebuah visual dengan nama tabel yang dikenal pembaca. */
export function readableSql(sql: string, tables: TableMeta[]): string {
  let out = sql;
  for (const t of [...tables].sort((a, b) => b.sqlName.length - a.sqlName.length)) out = out.replaceAll(quoteIdent(t.sqlName), quoteIdent(t.name));
  return out;
}

/** Baris baru di depan setiap bagian utama, supaya query satu baris enak dibaca. */
export function layoutSql(sql: string): string {
  let depth = 0;
  let out = '';
  const parts = sql.split(/('(?:[^']|'')*'|"(?:[^"]|"")*"|\(|\)|\s+)/);
  for (const [i, p] of parts.entries()) {
    if (p === '(') depth++;
    if (p === ')') depth--;
    const next = (parts[i + 1] ?? '') + (parts[i + 2] ?? '') + (parts[i + 3] ?? '');
    if (/^\s+$/.test(p) && depth <= 1 && /^(select|from|where|group by|order by|having|limit|left join|join|union)\b/i.test(next.trimStart())) out += `\n${'  '.repeat(depth)}`;
    else out += /^\s+$/.test(p) ? ' ' : p;
  }
  return out.trim();
}

/** Contoh query yang benar-benar dapat dijalankan pada model yang sedang dibuka. */
export function starterSql(tables: TableMeta[], relationships: Relationship[] = [], current?: string): Array<{ key: 'peek' | 'top' | 'empty'; sql: string }> {
  // Tabel yang sedang dibuka; selain itu tabel fakta, yaitu yang paling banyak menunjuk ke tabel lain.
  const links = (x: TableMeta) => relationships.filter((r) => r.fromTableId === x.id).length;
  const usable = tables.filter((x) => x.columns.some((c) => c.dataType === 'text') && x.columns.some((c) => c.dataType === 'integer' || c.dataType === 'decimal'));
  const t = tables.find((x) => x.id === current) ?? usable.reduce<TableMeta | undefined>((a, b) => (a && links(a) >= links(b) ? a : b), undefined) ?? tables[0];
  if (!t) return [];
  const text = t.columns.find((c) => c.dataType === 'text');
  // Jumlah orang atau stok tidak boleh dijumlahkan antarbulan, jadi contohnya memakai tanggal terakhir saja.
  const date = t.columns.find((c) => c.dataType === 'date' && relationships.some((r) => r.fromTableId === t.id && r.fromColumn === c.name));
  const latest = date ? `\nWHERE ${quoteIdent(date.name)} = (SELECT MAX(${quoteIdent(date.name)}) FROM ${quoteIdent(t.name)})` : '';
  const number = t.columns.find((c) => (c.dataType === 'integer' || c.dataType === 'decimal') && !(t.hiddenColumns ?? []).includes(c.name));
  const out: ReturnType<typeof starterSql> = [{ key: 'peek', sql: `SELECT *\nFROM ${quoteIdent(t.name)}\nLIMIT 100` }];
  if (text && number) out.push({ key: 'top', sql: `SELECT ${quoteIdent(text.name)}, SUM(${quoteIdent(number.name)}) AS total, COUNT(*) AS n\nFROM ${quoteIdent(t.name)}${latest}\nGROUP BY 1\nORDER BY total DESC` });
  out.push({ key: 'empty', sql: `SELECT ${t.columns.slice(0, 6).map((c) => `COUNT(*) - COUNT(${quoteIdent(c.name)}) AS ${quoteIdent(c.name)}`).join(',\n       ')}\nFROM ${quoteIdent(t.name)}` });
  return out;
}

const PYTHON_TYPES: Record<string, string> = { TINYINT: 'BIGINT', SMALLINT: 'BIGINT', INTEGER: 'BIGINT' };

/** Skrip Python yang menjalankan query yang sama atas data yang sama, dan hasilnya menjadi DataFrame pandas. */
export function pythonScript(sql: string, tables: TableMeta[], title: string): string {
  const used = usedTables(sql, tables);
  const file = (t: TableMeta) => `data/${t.sqlName.replace(/^tbl_/, '')}.csv`;
  const types = (t: TableMeta) => `{${t.columns.map((c) => `${quoteString(c.name)}: ${quoteString(PYTHON_TYPES[c.sqlType] ?? c.sqlType)}`).join(', ')}}`;
  return `"""${title.replace(/"""/g, "'''")}

The same query on the same data as in NusaBI. The result is a pandas table.

    pip install duckdb pandas matplotlib
    python analysis.py
"""

import duckdb

con = duckdb.connect()
${used
  .map((t) => `con.execute("""CREATE VIEW ${quoteIdent(t.name)} AS SELECT * FROM read_csv('${file(t)}', header = true, columns = ${types(t)})""")`)
  .join('\n')}

df = con.execute(
    """
${sql.trim().replace(/;\s*$/, '')}
    """
).df()

print(df.to_string(max_rows=40))
print(len(df), "rows")

# A first picture: the first text or date column against the first number.
numbers = df.select_dtypes("number").columns
others = [c for c in df.columns if c not in numbers]
if len(numbers) and others and len(df) > 1:
    import matplotlib

    matplotlib.use("Agg")
    ax = df.head(30).plot.barh(x=others[0], y=numbers[0], legend=False, figsize=(8, 0.3 * min(len(df), 30) + 1))
    ax.invert_yaxis()
    ax.set_xlabel(numbers[0])
    ax.figure.savefig("chart.png", dpi=150, bbox_inches="tight")
    print("chart.png")
`;
}
