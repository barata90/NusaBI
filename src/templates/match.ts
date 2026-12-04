import type { ColumnMeta, DataType, TableMeta } from '../model/types';
import type { ColumnChoice, TableSource, TemplateColumn, TemplateColumnType, TemplateDef, TemplateMapping, TemplateTable, TemplateLocale, ValueCategory } from './types';

/**
 * Saran pencocokan otomatis (murni, tanpa engine): sumber tiap tabel template, kolom pengguna untuk tiap
 * kolom template, dan kategori untuk nilai kolom kategori. Saran selalu dapat diubah pengguna di dialog;
 * validasi tipe dan isi dilakukan terpisah (`validate.ts`).
 */

/** Huruf kecil tanpa diakritik, spasi, garis bawah, dan tanda baca: "Customer ID" → "customerid". */
export function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** Kecocokan tipe kolom pengguna dengan tipe kolom template. */
export type TypeFit = 'exact' | 'convert' | 'incompatible';

export function typeFit(template: TemplateColumnType, user: DataType): TypeFit {
  switch (template) {
    case 'date':
      if (user === 'date') return 'exact';
      // Waktu dipotong menjadi tanggal; teks dan angka (serial Excel) dicoba dikonversi.
      return user === 'datetime' || user === 'text' || user === 'integer' || user === 'decimal' ? 'convert' : 'incompatible';
    case 'number':
      if (user === 'integer' || user === 'decimal') return 'exact';
      return user === 'text' ? 'convert' : 'incompatible';
    case 'text':
      return user === 'text' ? 'exact' : user === 'other' ? 'incompatible' : 'convert';
  }
}

/** Skor kecocokan nama kolom pengguna dengan kolom template (0 = tidak cocok). */
export function nameScore(column: TemplateColumn, userName: string): number {
  const n = normalizeName(userName);
  if (!n) return 0;
  const exact = [column.id, column.name.id, column.name.en, ...column.synonyms].map(normalizeName).filter(Boolean);
  if (exact.includes(n)) return 100;
  let best = 0;
  for (const s of exact) {
    if (s.length < 3) continue;
    // Sinonim di awal nama ("invoicedate" ↔ "invoice") lebih kuat daripada di tengah.
    if (n.startsWith(s) || n.endsWith(s)) best = Math.max(best, 70 + Math.min(10, s.length));
    else if (n.includes(s)) best = Math.max(best, 60 + Math.min(10, s.length));
    else if (s.includes(n) && n.length >= 4) best = Math.max(best, 55);
  }
  return best;
}

function columnScore(column: TemplateColumn, user: ColumnMeta): number {
  const base = nameScore(column, user.name);
  if (!base) return 0;
  const fit = typeFit(column.type, user.dataType);
  if (fit === 'incompatible') return 0;
  return base + (fit === 'exact' ? 15 : 0);
}

const MIN_SCORE = 55;

/**
 * Pemetaan kolom satu tabel template ke kolom pengguna: pasangan diurutkan menurut skor lalu dipilih
 * rakus, satu kolom pengguna untuk satu kolom template. Kolom yang dipakai tabel lain (`taken`) dilewati.
 */
export function suggestColumns(table: TemplateTable, userColumns: ColumnMeta[], taken: ReadonlySet<string> = new Set()): Record<string, string | null> {
  const pairs: Array<{ col: string; user: string; score: number; order: number }> = [];
  table.columns.forEach((c, order) => {
    for (const u of userColumns) {
      if (taken.has(u.name)) continue;
      const score = columnScore(c, u);
      if (score >= MIN_SCORE) pairs.push({ col: c.id, user: u.name, score, order });
    }
  });
  // Skor sama: kolom wajib dan urutan template didahulukan.
  const required = new Set(table.columns.filter((c) => c.required).map((c) => c.id));
  pairs.sort((a, b) => b.score - a.score || Number(required.has(b.col)) - Number(required.has(a.col)) || a.order - b.order);
  const out: Record<string, string | null> = Object.fromEntries(table.columns.map((c) => [c.id, null]));
  const used = new Set<string>();
  for (const p of pairs) {
    if (out[p.col] !== null || used.has(p.user)) continue;
    out[p.col] = p.user;
    used.add(p.user);
  }
  return out;
}

/** Skor tabel pengguna sebagai sumber tabel template: kecocokan nama dan cakupan kolom. */
export function tableScore(table: TemplateTable, user: Pick<TableMeta, 'name' | 'columns' | 'source'>): number {
  const names = [user.name, user.source.fileName.replace(/\.[^.]+$/, '')].map(normalizeName);
  const syn = [table.id, table.name.id, table.name.en, ...table.synonyms].map(normalizeName);
  const nameHit = names.some((n) => syn.some((s) => s.length >= 3 && (n === s || n.includes(s)))) ? 30 : 0;
  const cols = suggestColumns(table, user.columns);
  const mapped = table.columns.filter((c) => cols[c.id]);
  const requiredMissing = table.columns.filter((c) => c.required && !cols[c.id] && !(c.derive ?? []).some((d) => d.needs.every((n) => cols[n]))).length;
  // Dimensi tanpa kolom kunci tidak dapat dipakai sebagai tabel sendiri.
  if (table.role === 'dimension' && table.key && !cols[table.key]) return 0;
  return nameHit + mapped.length * 10 - requiredMissing * 25;
}

/** Saran kategori untuk satu nilai pengguna (null bila tidak ada kata kunci yang cocok). */
export function suggestCategory(categories: ValueCategory[], value: string): string | null {
  const n = normalizeName(value);
  if (!n) return null;
  for (const c of categories) if ([c.id, c.label.id, c.label.en, ...c.synonyms].map(normalizeName).includes(n)) return c.id;
  for (const c of categories) {
    if (c.synonyms.map(normalizeName).some((s) => s.length >= 4 && (n.startsWith(s) || n.endsWith(s)))) return c.id;
  }
  return null;
}

export function suggestValues(categories: ValueCategory[], values: string[]): Record<string, string | null> {
  return Object.fromEntries(values.map((v) => [v, suggestCategory(categories, v)]));
}

/** Kolom pengguna yang tersedia untuk tabel template dengan sumber tertentu. */
export function sourceColumns(tpl: TemplateDef, mapping: TemplateMapping, tableId: string, tables: TableMeta[]): ColumnMeta[] {
  const userTable = sourceTable(tpl, mapping, tableId, tables);
  return userTable?.columns ?? [];
}

/** Tabel pengguna yang menjadi sumber kolom tabel template (untuk dimensi `fromFact`: tabel fakta). */
export function sourceTable(tpl: TemplateDef, mapping: TemplateMapping, tableId: string, tables: TableMeta[]): TableMeta | null {
  const source = mapping.tables[tableId]?.source;
  if (!source || source.kind === 'none') return null;
  if (source.kind === 'table') return tables.find((t) => t.id === source.userTableId) ?? null;
  const def = tpl.tables.find((t) => t.id === tableId);
  if (!def?.fromFact) return null;
  return sourceTable(tpl, mapping, def.fromFact.table, tables);
}

/**
 * Pemetaan awal: fakta = tabel pengguna dengan skor tertinggi; dimensi = tabel pengguna lain yang memuat
 * kolom kunci, atau dibentuk dari tabel fakta bila kolom kunci faktanya terpetakan, atau tidak dipakai.
 */
export function suggestMapping(tpl: TemplateDef, tables: TableMeta[], locale: TemplateLocale): TemplateMapping {
  const candidates = tables.filter((t) => t.source.format !== 'calendar' && !t.dateTable);
  const mapping: TemplateMapping = { templateId: tpl.id, locale, currency: tpl.currency, tables: {} };
  const used = new Set<string>();
  const order = [...tpl.tables.filter((t) => t.role === 'fact'), ...tpl.tables.filter((t) => t.role === 'dimension')];
  for (const table of order) {
    // Fakta wajib selalu diisi tabel terbaik (validasi menunjukkan kolom yang kurang); tabel lain hanya bila skornya positif.
    const ranked = candidates
      .filter((u) => !used.has(u.id))
      .map((u) => ({ u, score: tableScore(table, u) }))
      .filter((x) => x.score > 0 || (table.role === 'fact' && table.required))
      .sort((a, b) => b.score - a.score);
    let source: TableSource = { kind: 'none' };
    const best = ranked[0];
    if (table.role === 'fact') {
      if (best && (best.score >= 20 || table.required)) source = { kind: 'table', userTableId: best.u.id };
    } else if (best && best.score >= 30) {
      source = { kind: 'table', userTableId: best.u.id };
    } else if (table.fromFact) {
      const fact = mapping.tables[table.fromFact.table];
      if (fact?.source.kind === 'table' && fact.columns[table.fromFact.factKey]?.userColumn) source = { kind: 'fromFact' };
    }
    if (source.kind === 'table') used.add(source.userTableId);
    mapping.tables[table.id] = { source, columns: {} };
    mapping.tables[table.id]!.columns = suggestTableColumns(tpl, mapping, table.id, tables);
  }
  return mapping;
}

/** Saran kolom untuk satu tabel template sesuai sumbernya saat ini. */
export function suggestTableColumns(tpl: TemplateDef, mapping: TemplateMapping, tableId: string, tables: TableMeta[]): Record<string, ColumnChoice> {
  const def = tpl.tables.find((t) => t.id === tableId)!;
  const source = mapping.tables[tableId]?.source ?? { kind: 'none' };
  if (source.kind === 'none') return Object.fromEntries(def.columns.map((c) => [c.id, { userColumn: null }]));
  const cols = sourceColumns(tpl, mapping, tableId, tables);
  if (source.kind === 'fromFact' && def.fromFact && def.key) {
    // Kunci dimensi = kolom kunci fakta; atribut dicari di antara kolom fakta lainnya.
    const factKey = mapping.tables[def.fromFact.table]?.columns[def.fromFact.factKey]?.userColumn ?? null;
    const taken = new Set(Object.values(mapping.tables[def.fromFact.table]?.columns ?? {}).map((c) => c.userColumn).filter((x): x is string => !!x));
    const attrs = suggestColumns({ ...def, columns: def.columns.filter((c) => c.id !== def.key) }, cols, taken);
    return Object.fromEntries(def.columns.map((c) => [c.id, { userColumn: c.id === def.key ? factKey : (attrs[c.id] ?? null) }]));
  }
  const s = suggestColumns(def, cols);
  return Object.fromEntries(def.columns.map((c) => [c.id, { userColumn: s[c.id] ?? null }]));
}
