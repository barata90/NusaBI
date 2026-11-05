/** Utilitas pembentukan SQL DuckDB yang aman dari injeksi lewat nama/nilai pengguna. */

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function quoteString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export function sqlNumber(value: number): string {
  if (Number.isNaN(value)) return "CAST('NaN' AS DOUBLE)";
  if (value === Infinity) return "CAST('Infinity' AS DOUBLE)";
  if (value === -Infinity) return "CAST('-Infinity' AS DOUBLE)";
  // Hindari notasi eksponen JS yang tidak dikenali sebagai literal numerik tertentu.
  if (Number.isInteger(value) && Math.abs(value) < 1e21) return value.toFixed(0);
  return String(value);
}

/** Membuat nama tabel fisik DuckDB yang aman dan unik dari nama tampilan. */
export function makeSqlTableName(displayName: string, taken: Iterable<string>): string {
  const base =
    'tbl_' +
    (displayName
      .normalize('NFKD')
      .replace(/[^\w]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase()
      .slice(0, 40) || 'data');
  const used = new Set(Array.from(taken, (t) => t.toLowerCase()));
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}_${i}`;
    if (!used.has(candidate)) return candidate;
  }
}
