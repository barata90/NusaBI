import { MeasureCompiler } from '../engine/measure/compiler';
import type { QueryResult } from '../engine/result';
import { quoteIdent, quoteString, sqlNumber } from '../engine/sql';
import type { Scalar } from '../model/filters';
import { QueryPlanner } from '../model/planner';
import { isNumericType, type ModelSnapshot, type TableMeta } from '../model/types';
import type { QualityRule, RuleKind } from './types';

/**
 * Aturan kualitas data. Setiap aturan menjadi satu query yang menghitung banyaknya baris yang diperiksa dan
 * banyaknya yang melanggar; contoh barisnya diambil terpisah, hanya bila diminta. Tanggal hari ini (`today`, ISO) diberikan
 * dari luar, karena DuckDB di browser tidak memuat fungsi `current_date`.
 */

const literal = (v: Scalar): string => (v === null ? 'NULL' : typeof v === 'number' ? sqlNumber(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : quoteString(String(v)));

const tableOf = (model: ModelSnapshot, id: string): TableMeta | undefined => model.tables.find((t) => t.id === id);

/** Aturan yang merujuk tabel atau kolom yang sudah tidak ada tidak dapat dijalankan. */
export function ruleProblem(rule: QualityRule, model: ModelSnapshot): 'noTable' | 'noColumn' | null {
  const table = tableOf(model, rule.tableId);
  if (!table) return 'noTable';
  if (rule.kind === 'measure') return model.measures.some((m) => m.id === rule.measureId) ? null : 'noColumn';
  if (rule.kind !== 'rows' && !table.columns.some((c) => c.name === rule.column)) return 'noColumn';
  if (rule.kind === 'inTable') {
    const other = rule.other && tableOf(model, rule.other.tableId);
    if (!other) return 'noTable';
    if (!other.columns.some((c) => c.name === rule.other!.column)) return 'noColumn';
  }
  return null;
}

/** Syarat SQL untuk baris yang melanggar. Nilai kosong hanya diperiksa oleh aturan `notEmpty`. */
function broken(rule: QualityRule, table: TableMeta, model: ModelSnapshot, today: string): string {
  const col = quoteIdent(rule.column!);
  const text = table.columns.find((c) => c.name === rule.column)?.dataType === 'text';
  switch (rule.kind) {
    case 'notEmpty':
      return text ? `(${col} IS NULL OR trim(${col}) = '')` : `${col} IS NULL`;
    case 'oneOf':
      return `(${col} IS NOT NULL AND ${col} NOT IN (${(rule.values ?? []).map(literal).join(', ') || 'NULL'}))`;
    case 'range': {
      const parts = [rule.min !== undefined ? `${col} < ${sqlNumber(rule.min)}` : '', rule.max !== undefined ? `${col} > ${sqlNumber(rule.max)}` : ''].filter(Boolean);
      return parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
    }
    case 'pattern':
      return `(${col} IS NOT NULL AND NOT regexp_full_match(CAST(${col} AS VARCHAR), ${quoteString(rule.pattern ?? '.*')}))`;
    case 'inTable':
      return `(${col} IS NOT NULL AND ${col} NOT IN (SELECT ${quoteIdent(rule.other!.column)} FROM ${quoteIdent(tableOf(model, rule.other!.tableId)!.sqlName)} WHERE ${quoteIdent(rule.other!.column)} IS NOT NULL))`;
    case 'unique':
      return `(${col} IS NOT NULL AND ${col} IN (SELECT ${col} FROM ${quoteIdent(table.sqlName)} GROUP BY 1 HAVING count(*) > 1))`;
    case 'notFuture':
      return `CAST(${col} AS DATE) > DATE ${quoteString(today)}`;
    default:
      return 'FALSE';
  }
}

/** Satu baris: banyaknya baris, banyaknya yang melanggar, dan nilai yang ditemukan (`fresh`: tanggal terbaru). */
export function ruleSql(rule: QualityRule, model: ModelSnapshot, today: string): string {
  const table = tableOf(model, rule.tableId)!;
  const from = quoteIdent(table.sqlName);
  if (rule.kind === 'measure') {
    const compiler = new MeasureCompiler(model);
    const value = new QueryPlanner(compiler.graph).plan({ keys: [], measures: [compiler.compileMeasure(model.measures.find((m) => m.id === rule.measureId)!)], filters: [] }).sql;
    const v = 'CAST(x.v AS DOUBLE)';
    const out = [rule.min !== undefined ? `${v} < ${sqlNumber(rule.min)}` : '', rule.max !== undefined ? `${v} > ${sqlNumber(rule.max)}` : ''].filter(Boolean).join(' OR ') || 'FALSE';
    return `SELECT 1 AS n, CASE WHEN x.v IS NULL OR ${out} THEN 1 ELSE 0 END AS bad, CAST(x.v AS VARCHAR) AS found FROM (${value}) AS x(v)`;
  }
  if (rule.kind === 'rows') return `SELECT count(*) AS n, CASE WHEN count(*) < ${sqlNumber(rule.min ?? 1)} THEN 1 ELSE 0 END AS bad, NULL AS found FROM ${from}`;
  if (rule.kind === 'fresh') {
    const col = `max(CAST(${quoteIdent(rule.column!)} AS DATE))`;
    return `SELECT count(*) AS n, CASE WHEN ${col} IS NULL OR ${col} < DATE ${quoteString(today)} - ${sqlNumber(rule.days ?? 30)} THEN 1 ELSE 0 END AS bad, CAST(${col} AS VARCHAR) AS found FROM ${from}`;
  }
  return `SELECT count(*) AS n, count(*) FILTER (WHERE ${broken(rule, table, model, today)}) AS bad, NULL AS found FROM ${from}`;
}

/** Beberapa baris yang melanggar, dengan kolom yang diperiksa di depan. */
export function examplesSql(rule: QualityRule, model: ModelSnapshot, today: string, limit = 5): string | null {
  if (rule.kind === 'rows' || rule.kind === 'fresh' || rule.kind === 'measure') return null;
  const table = tableOf(model, rule.tableId)!;
  const columns = [rule.column!, ...table.columns.map((c) => c.name).filter((c) => c !== rule.column)].slice(0, 6);
  return `SELECT ${columns.map(quoteIdent).join(', ')} FROM ${quoteIdent(table.sqlName)} WHERE ${broken(rule, table, model, today)} LIMIT ${limit}`;
}

export interface RuleResult {
  rows: number;
  bad: number;
  /** Aturan seluruh tabel (`rows`, `fresh`) hanya lulus atau tidak; sisanya dihitung sebagai bagian baris. */
  share: number;
  found: string | null;
  ok: boolean;
}

export function readRule(rule: QualityRule, result: QueryResult): RuleResult {
  const [n, bad, found] = result.rows[0] ?? [0, 0, null];
  const rows = Number(n ?? 0);
  const wrong = Number(bad ?? 0);
  const whole = rule.kind === 'rows' || rule.kind === 'fresh' || rule.kind === 'measure';
  const share = whole ? wrong : rows ? wrong / rows : 0;
  return { rows, bad: wrong, share, found: found === null || found === undefined ? null : String(found), ok: whole ? wrong === 0 : share <= (rule.allow ?? 0) };
}

// ---------------------------------------------------------------- Usulan aturan dari isi data

export interface ColumnProfile {
  column: string;
  filled: number;
  distinct: number;
  min: number | null;
  max: number | null;
  /** Nilai yang ada, bila jumlahnya sedikit. */
  values: string[] | null;
}

const FEW = 12;

/** Satu query per tabel: isi, nilai berbeda, dan rentang setiap kolom. */
export function profileSql(table: TableMeta): string {
  const parts = table.columns.map((c, i) => {
    const col = quoteIdent(c.name);
    const number = isNumericType(c.dataType);
    return [`count(${c.dataType === 'text' ? `nullif(trim(${col}), '')` : col}) AS f${i}`, `approx_count_distinct(${col}) AS d${i}`, number ? `CAST(min(${col}) AS DOUBLE) AS lo${i}, CAST(max(${col}) AS DOUBLE) AS hi${i}` : `NULL AS lo${i}, NULL AS hi${i}`].join(', ');
  });
  return `SELECT count(*) AS n, ${parts.join(', ')} FROM ${quoteIdent(table.sqlName)}`;
}

export const valuesSql = (table: TableMeta, column: string) => `SELECT DISTINCT ${quoteIdent(column)} FROM ${quoteIdent(table.sqlName)} WHERE ${quoteIdent(column)} IS NOT NULL ORDER BY 1 LIMIT ${FEW + 1}`;

export function readProfile(table: TableMeta, result: QueryResult): { rows: number; columns: ColumnProfile[] } {
  const r = result.rows[0] ?? [];
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return { rows: Number(r[0] ?? 0), columns: table.columns.map((c, i) => ({ column: c.name, filled: Number(r[1 + i * 4] ?? 0), distinct: Number(r[2 + i * 4] ?? 0), min: n(r[3 + i * 4]), max: n(r[4 + i * 4]), values: null })) };
}

type Draft = Omit<QualityRule, 'id'>;

/**
 * Aturan yang sudah dipenuhi data hari ini, sehingga pelanggarannya besok berarti ada yang berubah. Yang diusulkan
 * hanya yang masuk akal: kunci tetap unik, kolom penuh tetap penuh, daftar pilihan tidak bertambah, dan relasi tetap utuh.
 */
export function suggestRules(table: TableMeta, model: ModelSnapshot, profile: { rows: number; columns: ColumnProfile[] }, exists: QualityRule[]): Draft[] {
  const out: Draft[] = [];
  const add = (d: Draft) => {
    if (![...exists, ...out].some((x) => x.tableId === d.tableId && x.column === d.column && x.kind === d.kind)) out.push(d);
  };
  const rows = profile.rows;
  if (rows > 0) add({ tableId: table.id, kind: 'rows', min: Math.max(1, Math.floor(rows * 0.9)), level: 'stop' });
  // Kolom bantu yang disembunyikan (mis. pengurut) tidak perlu aturan sendiri.
  const hidden = new Set(table.hiddenColumns ?? []);
  for (const p of profile.columns) {
    if (hidden.has(p.column)) continue;
    const col = table.columns.find((c) => c.name === p.column)!;
    const base = { tableId: table.id, column: p.column };
    const one = model.relationships.some((r) => r.toTableId === table.id && r.toColumn === p.column);
    const many = model.relationships.find((r) => r.fromTableId === table.id && r.fromColumn === p.column);
    if (rows > 0 && p.filled === rows) add({ ...base, kind: 'notEmpty', level: one ? 'stop' : 'note' });
    if (one) add({ ...base, kind: 'unique', level: 'stop' });
    if (many) add({ ...base, kind: 'inTable', other: { tableId: many.toTableId, column: many.toColumn }, level: 'stop' });
    if (col.dataType === 'text' && p.values && p.values.length > 0 && p.values.length <= FEW && rows >= p.values.length * 5 && !many) add({ ...base, kind: 'oneOf', values: p.values, level: 'note' });
    if (isNumericType(col.dataType) && p.min !== null && p.max !== null && p.min >= 0) add({ ...base, kind: 'range', min: 0, ...(p.max <= 1 && col.dataType === 'decimal' ? { max: 1 } : {}), level: 'note' });
    if (col.dataType === 'date' || col.dataType === 'datetime') add({ ...base, kind: 'notFuture', level: 'note' });
  }
  return out;
}

export const RULE_KINDS: RuleKind[] = ['notEmpty', 'unique', 'oneOf', 'range', 'pattern', 'inTable', 'rows', 'fresh', 'notFuture', 'measure'];
