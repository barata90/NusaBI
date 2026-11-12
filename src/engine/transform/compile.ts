import { MeasureCompiler } from '../measure/compiler';
import { MeasureError } from '../measure/errors';
import { castExpr } from '../import/importer';
import { EXCEL_SERIAL_FORMAT } from '../import/csv';
import type { QueryResult } from '../result';
import { quoteIdent, quoteString } from '../sql';
import { sqlLiteral, type Scalar } from '../../model/filters';
import { typesCompatible } from '../../model/relationships';
import { isNumericType, isTemporalType, sqlTypeForDataType, type ColumnMeta, type DataType, type TableMeta } from '../../model/types';
import { TransformError } from './errors';
import type { FilterCondition, GroupAgg, StepParams, TransformStep } from './types';

/** Kolom urutan tersembunyi yang dibawa sepanjang rantai langkah (menjaga urutan baris deterministik). */
export const RN_COLUMN = '__nusabi_rn';
export const RN = quoteIdent(RN_COLUMN);
const PART = quoteIdent('__nusabi_part');
const POS = quoteIdent('__nusabi_pos');

export const MAX_SPLIT_COLUMNS = 50;
export const MAX_PIVOT_COLUMNS = 200;
export const MAX_TRANSPOSE_ROWS = 200;
/** Nama kolom pivot untuk nilai kunci BLANK. */
export const PIVOT_NULL_NAME = '(null)';

export type DiagnosticKey = 'conversionFailures' | 'ambiguousNumbers' | 'roundedNumbers' | 'joinUnmatched' | 'splitNotFound' | 'unpivotNullsSkipped';

export interface DiagnosticQuery {
  key: DiagnosticKey;
  /** Ekspresi skalar SQL; boleh merujuk CTE masukan (`input.name`). */
  sql: string;
  params: Record<string, string | number>;
}

export interface CompiledStep {
  /** SELECT yang membaca CTE masukan dan menghasilkan kolom RN + kolom pengguna. */
  sql: string;
  diagnostics: DiagnosticQuery[];
}

export interface CompileContext {
  input: { name: string; columns: ColumnMeta[] };
  /** Tabel model (hasil akhir) untuk merge/append. */
  tables: TableMeta[];
  selfTableId: string;
  /** Menjalankan SELECT atas rantai CTE sejauh ini (untuk langkah yang bergantung data). */
  query(selectSql: string): Promise<QueryResult>;
}

const q = quoteIdent;
const lower = (s: string) => s.toLowerCase();

function col(ctx: CompileContext, name: string | undefined): ColumnMeta {
  if (!name) throw new TransformError('missingParam', { param: 'column' });
  const found = ctx.input.columns.find((c) => c.name === name);
  if (!found) throw new TransformError('columnNotFound', { column: name });
  return found;
}

function cols(ctx: CompileContext, names: string[] | undefined): ColumnMeta[] {
  const list = (names ?? []).map((n) => col(ctx, n));
  const seen = new Set<string>();
  for (const c of list) {
    if (seen.has(lower(c.name))) throw new TransformError('duplicateColumnName', { column: c.name });
    seen.add(lower(c.name));
  }
  return list;
}

/** Validasi nama kolom baru: tidak kosong, tidak memakai awalan internal, dan unik (DuckDB tidak peka huruf). */
function checkNewName(name: string | undefined, taken: string[]): string {
  const n = (name ?? '').trim();
  if (!n) throw new TransformError('invalidName', { name: name ?? '' });
  if (lower(n).startsWith('__nusabi')) throw new TransformError('reservedName', { name: n });
  if (taken.some((t) => lower(t) === lower(n))) throw new TransformError('duplicateColumnName', { column: n });
  return n;
}

function checkUnique(names: string[]): void {
  const seen = new Set<string>();
  for (const n of names) {
    if (seen.has(lower(n))) throw new TransformError('duplicateColumnName', { column: n });
    seen.add(lower(n));
  }
}

function literal(value: Scalar | undefined, c: ColumnMeta): string {
  if (value === undefined || value === null || value === '') {
    if (value === '' && c.dataType === 'text') return "''";
    return 'NULL';
  }
  const dt: DataType = c.dataType === 'other' || c.dataType === 'time' ? 'text' : c.dataType;
  const lit = sqlLiteral(value, dt);
  if (lit === null) throw new TransformError('invalidValue', { column: c.name, value: String(value) });
  return lit;
}

const asText = (c: ColumnMeta) => (c.dataType === 'text' ? q(c.name) : `CAST(${q(c.name)} AS VARCHAR)`);
const blankExpr = (c: ColumnMeta) => `(${q(c.name)} IS NULL OR trim(CAST(${q(c.name)} AS VARCHAR)) = '')`;

function requireText(c: ColumnMeta): void {
  if (c.dataType !== 'text') throw new TransformError('notTextColumn', { column: c.name });
}

function requireNumeric(c: ColumnMeta): void {
  if (!isNumericType(c.dataType)) throw new TransformError('notNumericColumn', { column: c.name });
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// -----------------------------------------------------------------------------

function filterCondition(ctx: CompileContext, cond: FilterCondition): string {
  const c = col(ctx, cond.column);
  const x = q(c.name);
  const text = (expr: string) => (cond.ignoreCase ? `lower(${expr})` : expr);
  const textLit = (v: Scalar | undefined) => text(quoteString(String(v ?? '')));
  switch (cond.op) {
    case 'isNull':
      return `${x} IS NULL`;
    case 'isNotNull':
      return `${x} IS NOT NULL`;
    case 'isEmpty':
      return blankExpr(c);
    case 'isNotEmpty':
      return `NOT ${blankExpr(c)}`;
    case 'isTrue':
      return `${x} = TRUE`;
    case 'isFalse':
      return `${x} = FALSE`;
    case 'eq': {
      if (cond.value === null || cond.value === undefined) return `${x} IS NULL`;
      if (c.dataType === 'text') return `${text(x)} = ${textLit(cond.value)}`;
      return `${x} = ${literal(cond.value, c)}`;
    }
    case 'neq': {
      // Seperti Power Query, baris BLANK dipertahankan pada perbandingan "tidak sama dengan".
      if (cond.value === null || cond.value === undefined) return `${x} IS NOT NULL`;
      const cmp = c.dataType === 'text' ? `${text(x)} <> ${textLit(cond.value)}` : `${x} <> ${literal(cond.value, c)}`;
      return `(${cmp} OR ${x} IS NULL)`;
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const op = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[cond.op];
      return `${x} ${op} ${literal(cond.value, c)}`;
    }
    case 'between':
      return `${x} BETWEEN ${literal(cond.value, c)} AND ${literal(cond.value2, c)}`;
    case 'contains':
      return `contains(${text(asText(c))}, ${textLit(cond.value)})`;
    case 'notContains':
      return `(NOT contains(${text(asText(c))}, ${textLit(cond.value)}) OR ${x} IS NULL)`;
    case 'startsWith':
      return `starts_with(${text(asText(c))}, ${textLit(cond.value)})`;
    case 'endsWith':
      return `ends_with(${text(asText(c))}, ${textLit(cond.value)})`;
    case 'in':
    case 'notIn': {
      const values = cond.values ?? [];
      const hasNull = values.some((v) => v === null);
      const lits = values.filter((v) => v !== null).map((v) => (c.dataType === 'text' ? textLit(v) : literal(v, c)));
      const lhs = c.dataType === 'text' ? text(x) : x;
      const parts: string[] = [];
      if (lits.length) parts.push(`${lhs} IN (${lits.join(', ')})`);
      if (hasNull) parts.push(`${x} IS NULL`);
      const positive = parts.length ? `(${parts.join(' OR ')})` : 'FALSE';
      if (cond.op === 'in') return positive;
      return hasNull ? `NOT COALESCE(${positive}, FALSE)` : `(NOT COALESCE(${positive}, FALSE) OR ${x} IS NULL)`;
    }
  }
}

const GROUP_AGG_SQL: Record<GroupAgg, (c: string) => string> = {
  sum: (c) => `SUM(${c})`,
  avg: (c) => `AVG(${c})`,
  median: (c) => `MEDIAN(${c})`,
  min: (c) => `MIN(${c})`,
  max: (c) => `MAX(${c})`,
  count: (c) => `COUNT(${c})`,
  countRows: () => 'COUNT(*)',
  countDistinct: (c) => `COUNT(DISTINCT ${c})`,
};

/** Tipe SQL bersama untuk nilai unpivot: sama → tipe itu; angka → DOUBLE/BIGINT; selain itu teks. */
export function commonSqlType(columns: ColumnMeta[]): string {
  const types = new Set(columns.map((c) => c.dataType));
  if (types.size === 1) {
    const only = columns[0]!;
    return only.dataType === 'other' ? 'VARCHAR' : sqlTypeForDataType(only.dataType);
  }
  if ([...types].every((t) => isNumericType(t))) return types.has('decimal') ? 'DOUBLE' : 'BIGINT';
  if ([...types].every((t) => isTemporalType(t))) return 'TIMESTAMP';
  return 'VARCHAR';
}

// -----------------------------------------------------------------------------

export async function compileStep(step: TransformStep, ctx: CompileContext): Promise<CompiledStep> {
  const P = q(ctx.input.name);
  const inputNames = ctx.input.columns.map((c) => c.name);
  const ok = (sql: string, diagnostics: DiagnosticQuery[] = []): CompiledStep => ({ sql, diagnostics });
  const s = step as StepParams;

  switch (s.kind) {
    case 'selectColumns': {
      const list = cols(ctx, s.columns);
      if (!list.length) throw new TransformError('noColumns');
      return ok(`SELECT ${RN}, ${list.map((c) => q(c.name)).join(', ')} FROM ${P}`);
    }

    case 'removeColumns': {
      const list = cols(ctx, s.columns);
      if (!list.length) return ok(`SELECT * FROM ${P}`);
      if (list.length >= ctx.input.columns.length) throw new TransformError('noColumns');
      return ok(`SELECT * EXCLUDE (${list.map((c) => q(c.name)).join(', ')}) FROM ${P}`);
    }

    case 'renameColumns': {
      const map = new Map<string, string>();
      for (const r of s.renames) {
        const c = col(ctx, r.from);
        const to = (r.to ?? '').trim();
        if (!to) throw new TransformError('invalidName', { name: r.to ?? '' });
        if (lower(to).startsWith('__nusabi')) throw new TransformError('reservedName', { name: to });
        map.set(c.name, to);
      }
      const finalNames = inputNames.map((n) => map.get(n) ?? n);
      checkUnique(finalNames);
      const list = ctx.input.columns.map((c) => (map.has(c.name) ? `${q(c.name)} AS ${q(map.get(c.name)!)}` : q(c.name)));
      return ok(`SELECT ${RN}, ${list.join(', ')} FROM ${P}`);
    }

    case 'changeType': {
      if (!s.changes.length) return ok(`SELECT * FROM ${P}`);
      const seen = new Set<string>();
      const replaces: string[] = [];
      const diagnostics: DiagnosticQuery[] = [];
      for (const change of s.changes) {
        const c = col(ctx, change.column);
        if (seen.has(c.name)) throw new TransformError('duplicateColumnName', { column: c.name });
        seen.add(c.name);
        // Format tanggal hanya berlaku untuk masukan teks; kolom yang sudah bertipe tanggal/waktu
        // (mis. terdeteksi otomatis saat impor) cukup di-cast agar nilainya tidak menjadi BLANK.
        if (change.number && !['plain', 'id', 'en'].includes(change.number.format)) {
          throw new TransformError('invalidValue', { column: c.name, value: String(change.number.format) });
        }
        const fromText = c.dataType === 'text';
        const numeric = change.to === 'integer' || change.to === 'decimal';
        // Serial tanggal Excel juga berlaku untuk kolom angka (T13); format tanggal lain hanya untuk teks.
        const serial = change.dateFormat === EXCEL_SERIAL_FORMAT && (c.dataType === 'integer' || c.dataType === 'decimal');
        const expr = castExpr(c.name, change.to, fromText || serial ? change.dateFormat : undefined, fromText ? change.number : undefined);
        replaces.push(`${expr} AS ${q(c.name)}`);
        diagnostics.push({
          key: 'conversionFailures',
          sql: `(SELECT COUNT(*) FROM ${P} WHERE ${q(c.name)} IS NOT NULL AND trim(CAST(${q(c.name)} AS VARCHAR)) <> '' AND (${expr}) IS NULL)`,
          params: { column: c.name },
        });
        if (fromText && numeric) {
          // Nilai yang maknanya bergantung pada tafsir pemisah (mis. "2.300" dibaca 2,3) dan, untuk CAST
          // lama ke bilangan bulat, pecahan yang dibulatkan: dilaporkan, bukan diubah diam-diam (T03).
          const raw = `trim(CAST(${q(c.name)} AS VARCHAR))`;
          const format = change.number?.format ?? 'plain';
          if (format !== 'id') {
            diagnostics.push({
              key: 'ambiguousNumbers',
              sql: `(SELECT COUNT(*) FROM ${P} WHERE regexp_full_match(${raw}, '[+-]?[1-9][0-9]{0,2}\\.[0-9]{3}') AND (${expr}) IS NOT NULL)`,
              params: { column: c.name },
            });
          }
          if (!change.number && change.to === 'integer') {
            diagnostics.push({
              key: 'roundedNumbers',
              sql: `(SELECT COUNT(*) FROM ${P} WHERE regexp_full_match(${raw}, '[+-]?[0-9]*\\.[0-9]*[1-9][0-9]*') AND (${expr}) IS NOT NULL)`,
              params: { column: c.name },
            });
          }
        }
      }
      return ok(`SELECT * REPLACE (${replaces.join(', ')}) FROM ${P}`, diagnostics);
    }

    case 'filterRows': {
      if (!s.conditions.length) return ok(`SELECT * FROM ${P}`);
      const joiner = s.combine === 'or' ? ' OR ' : ' AND ';
      const where = s.conditions.map((c) => `(${filterCondition(ctx, c)})`).join(joiner);
      // Kondisi yang bernilai NULL dianggap tidak lolos (sama dengan Power Query).
      return ok(`SELECT * FROM ${P} WHERE COALESCE(${where}, FALSE)`);
    }

    case 'sortRows': {
      if (!s.keys.length) return ok(`SELECT * FROM ${P}`);
      // Urutan stabil; BLANK di awal untuk menaik dan di akhir untuk menurun (konvensi Power Query).
      const order = s.keys.map((k) => {
        const c = col(ctx, k.column);
        return k.dir === 'desc' ? `${q(c.name)} DESC NULLS LAST` : `${q(c.name)} ASC NULLS FIRST`;
      });
      return ok(`SELECT row_number() OVER (ORDER BY ${order.join(', ')}, ${RN}) AS ${RN}, * EXCLUDE (${RN}) FROM ${P}`);
    }

    case 'removeDuplicates': {
      const list = s.columns.length ? cols(ctx, s.columns) : ctx.input.columns;
      if (!list.length) return ok(`SELECT * FROM ${P}`);
      return ok(
        `SELECT * FROM ${P} QUALIFY row_number() OVER (PARTITION BY ${list.map((c) => q(c.name)).join(', ')} ORDER BY ${RN}) = 1`,
      );
    }

    case 'removeRows': {
      const count = (): number => {
        const n = Number(s.count);
        if (!Number.isInteger(n) || n < 0) throw new TransformError('invalidValue', { column: '', value: String(s.count ?? '') });
        return n;
      };
      switch (s.mode) {
        case 'blank': {
          const all = ctx.input.columns.map(blankExpr).join(' AND ');
          return ok(`SELECT * FROM ${P} WHERE NOT (${all || 'FALSE'})`);
        }
        case 'blankInColumns': {
          const list = cols(ctx, s.columns);
          if (!list.length) throw new TransformError('missingParam', { param: 'columns' });
          return ok(`SELECT * FROM ${P} WHERE NOT (${list.map(blankExpr).join(' OR ')})`);
        }
        case 'values': {
          const c = col(ctx, s.column);
          const values = s.values ?? [];
          const hasNull = values.some((v) => v === null);
          const lits = values.filter((v) => v !== null).map((v) => literal(v, c));
          const conds: string[] = [];
          if (lits.length) conds.push(`NOT COALESCE(${q(c.name)} IN (${lits.join(', ')}), FALSE)`);
          if (hasNull) conds.push(`${q(c.name)} IS NOT NULL`);
          return ok(`SELECT * FROM ${P}${conds.length ? ` WHERE ${conds.join(' AND ')}` : ''}`);
        }
        // Catatan: pola `QUALIFY row_number() ... <= N` memicu galat internal optimizer DuckDB 1.5.4
        // bila dibungkus query lain, sehingga dipakai ORDER BY + LIMIT/OFFSET yang setara.
        case 'top':
          return ok(`SELECT * FROM ${P} ORDER BY ${RN} OFFSET ${count()}`);
        case 'bottom':
          return ok(`SELECT * FROM ${P} QUALIFY row_number() OVER (ORDER BY ${RN} DESC) > ${count()}`);
        case 'keepTop':
          return ok(`SELECT * FROM ${P} ORDER BY ${RN} LIMIT ${count()}`);
      }
      throw new TransformError('missingParam', { param: 'mode' });
    }

    case 'replaceValues': {
      const list = cols(ctx, s.columns);
      if (!list.length) return ok(`SELECT * FROM ${P}`);
      const replaces = list.map((c) => {
        const x = q(c.name);
        if (s.matchWhole) {
          const rep = literal(s.replace, c);
          if (s.find === null || s.find === undefined || (s.find === '' && c.dataType !== 'text')) {
            return `CASE WHEN ${x} IS NULL THEN ${rep} ELSE ${x} END AS ${x}`;
          }
          const find = literal(s.find, c);
          const cond = c.dataType === 'text' && s.ignoreCase ? `lower(${x}) = lower(${find})` : `${x} = ${find}`;
          return `CASE WHEN ${cond} THEN ${rep} ELSE ${x} END AS ${x}`;
        }
        requireText(c);
        const find = String(s.find ?? '');
        if (!find) throw new TransformError('missingParam', { param: 'find' });
        const rep = String(s.replace ?? '');
        if (s.ignoreCase) {
          const repEscaped = rep.replace(/\\/g, '\\\\');
          return `regexp_replace(${x}, ${quoteString(escapeRegex(find))}, ${quoteString(repEscaped)}, 'gi') AS ${x}`;
        }
        return `replace(${x}, ${quoteString(find)}, ${quoteString(rep)}) AS ${x}`;
      });
      return ok(`SELECT * REPLACE (${replaces.join(', ')}) FROM ${P}`);
    }

    case 'fill': {
      const list = cols(ctx, s.columns);
      if (!list.length) return ok(`SELECT * FROM ${P}`);
      const frame =
        s.direction === 'up'
          ? (x: string) => `first_value(${x} IGNORE NULLS) OVER (ORDER BY ${RN} ROWS BETWEEN CURRENT ROW AND UNBOUNDED FOLLOWING)`
          : (x: string) => `last_value(${x} IGNORE NULLS) OVER (ORDER BY ${RN} ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`;
      return ok(`SELECT * REPLACE (${list.map((c) => `${frame(q(c.name))} AS ${q(c.name)}`).join(', ')}) FROM ${P}`);
    }

    case 'splitColumn': {
      const c = col(ctx, s.column);
      const x = asText(c);
      let parts: string[];
      const diagnostics: DiagnosticQuery[] = [];
      if (s.mode === 'positions') {
        const positions = s.positions ?? [];
        const valid =
          positions.length > 0 &&
          positions.every((p, i) => Number.isInteger(p) && p >= 0 && (i === 0 || p > positions[i - 1]!));
        if (!valid) throw new TransformError('invalidPositions', { positions: positions.join(', ') });
        if (positions.length > MAX_SPLIT_COLUMNS) throw new TransformError('tooManyColumns', { n: positions.length, max: MAX_SPLIT_COLUMNS });
        // Bagian yang dimulai di luar panjang teks menjadi BLANK.
        parts = positions.map((p, i) => {
          const next = positions[i + 1];
          const len = next === undefined ? '' : `, ${next - p}`;
          return `CASE WHEN length(${x}) > ${p} THEN substr(${x}, ${p + 1}${len}) ELSE NULL END`;
        });
      } else {
        const d = s.delimiter ?? '';
        if (!d) throw new TransformError('emptyDelimiter');
        const D = quoteString(d);
        diagnostics.push({
          key: 'splitNotFound',
          sql: `(SELECT COUNT(*) FROM ${P} WHERE ${q(c.name)} IS NOT NULL AND strpos(${x}, ${D}) = 0)`,
          params: { column: c.name },
        });
        const at = s.at ?? 'each';
        if (at === 'each') {
          const res = await ctx.query(`SELECT max(len(string_split(${x}, ${D}))) FROM ${P}`);
          const k = Math.max(1, Number(res.rows[0]?.[0] ?? 1));
          if (k > MAX_SPLIT_COLUMNS) throw new TransformError('tooManyColumns', { n: k, max: MAX_SPLIT_COLUMNS });
          parts = Array.from({ length: k }, (_, i) => `string_split(${x}, ${D})[${i + 1}]`);
        } else {
          // Posisi kemunculan pertama/terakhir; bila tidak ditemukan seluruh teks masuk ke bagian pertama.
          const pos =
            at === 'first'
              ? `strpos(${x}, ${D})`
              : `CASE WHEN strpos(${x}, ${D}) > 0 THEN length(${x}) - strpos(reverse(${x}), reverse(${D})) - length(${D}) + 2 ELSE 0 END`;
          parts = [
            `CASE WHEN ${pos} > 0 THEN substr(${x}, 1, ${pos} - 1) ELSE ${x} END`,
            `CASE WHEN ${pos} > 0 THEN substr(${x}, ${pos} + length(${D})) ELSE NULL END`,
          ];
        }
      }
      const newNames = parts.map((_, i) => `${c.name}.${i + 1}`);
      const others = inputNames.filter((n) => n !== c.name);
      checkUnique([...others, ...newNames]);
      const select = ctx.input.columns.flatMap((ic) =>
        ic.name === c.name ? parts.map((p, i) => `${p} AS ${q(newNames[i]!)}`) : [q(ic.name)],
      );
      return ok(`SELECT ${RN}, ${select.join(', ')} FROM ${P}`, diagnostics);
    }

    case 'mergeColumns': {
      const list = cols(ctx, s.columns);
      if (!list.length) throw new TransformError('missingParam', { param: 'columns' });
      const remaining = inputNames.filter((n) => !list.some((c) => c.name === n));
      const name = checkNewName(s.newName, remaining);
      const expr = `concat_ws(${quoteString(s.separator ?? '')}, ${list.map((c) => `CAST(${q(c.name)} AS VARCHAR)`).join(', ')})`;
      const first = list[0]!.name;
      const select = ctx.input.columns.flatMap((ic) => {
        if (ic.name === first) return [`${expr} AS ${q(name)}`];
        if (list.some((c) => c.name === ic.name)) return [];
        return [q(ic.name)];
      });
      return ok(`SELECT ${RN}, ${select.join(', ')} FROM ${P}`);
    }

    case 'formatText': {
      const list = cols(ctx, s.columns);
      list.forEach(requireText);
      if (!list.length) return ok(`SELECT * FROM ${P}`);
      const fn = s.op === 'trim' ? 'trim' : s.op === 'upper' ? 'upper' : 'lower';
      return ok(`SELECT * REPLACE (${list.map((c) => `${fn}(${q(c.name)}) AS ${q(c.name)}`).join(', ')}) FROM ${P}`);
    }

    case 'addColumn': {
      const name = checkNewName(s.name, inputNames);
      const stepTable: TableMeta = {
        id: '__step',
        name: '__step',
        sqlName: '__step',
        rowCount: 0,
        columns: ctx.input.columns,
        source: { format: 'csv', fileName: '' },
      };
      const compiler = new MeasureCompiler({ tables: [stepTable], relationships: [], measures: [] });
      let expr: string;
      try {
        const frag = compiler.compileRowExpression(s.expression ?? '', '__step');
        expr = frag.type === 'blank' ? 'CAST(NULL AS VARCHAR)' : frag.render({ col: (r) => q(r.column), atom: () => 'NULL' });
      } catch (e) {
        if (e instanceof MeasureError) {
          throw new TransformError('invalidExpression', {}, { code: e.code, params: e.params, start: e.span.start, end: e.span.end });
        }
        throw e;
      }
      return ok(`SELECT *, ${expr} AS ${q(name)} FROM ${P}`);
    }

    case 'groupBy': {
      const keys = cols(ctx, s.keys);
      const names: string[] = keys.map((k) => k.name);
      const aggs = s.aggregations.map((a) => {
        const name = checkNewName(a.name, names);
        names.push(name);
        if (a.op === 'countRows') return `COUNT(*) AS ${q(name)}`;
        const c = col(ctx, a.column);
        if (a.op === 'sum' || a.op === 'avg' || a.op === 'median') requireNumeric(c);
        return `${GROUP_AGG_SQL[a.op](q(c.name))} AS ${q(name)}`;
      });
      if (!keys.length && !aggs.length) throw new TransformError('noColumns');
      if (!keys.length) return ok(`SELECT 1 AS ${RN}, ${aggs.join(', ')} FROM ${P}`);
      const k = keys.map((c) => q(c.name)).join(', ');
      // Grup diurutkan menurut kemunculan pertama (perilaku Power Query).
      return ok(
        `SELECT row_number() OVER (ORDER BY min(${RN})) AS ${RN}, ${[k, ...aggs].join(', ')} FROM ${P} GROUP BY ${k}`,
      );
    }

    case 'merge': {
      if (s.tableId === ctx.selfTableId) throw new TransformError('circularReference', { table: s.tableId });
      const right = ctx.tables.find((t) => t.id === s.tableId);
      if (!right) throw new TransformError('tableNotFound', { table: s.tableId });
      if (!s.leftKeys.length || s.leftKeys.length !== s.rightKeys.length) throw new TransformError('keyCountMismatch');
      const lk = s.leftKeys.map((k) => col(ctx, k));
      const rk = s.rightKeys.map((k) => {
        const c = right.columns.find((x) => x.name === k);
        if (!c) throw new TransformError('columnNotFound', { column: `${right.name}[${k}]` });
        return c;
      });
      lk.forEach((l, i) => {
        const r = rk[i]!;
        if (!typesCompatible(l.dataType, r.dataType)) {
          throw new TransformError('keyTypeMismatch', { left: l.name, right: r.name });
        }
      });
      const expand = (s.columns && s.columns.length ? s.columns : right.columns.map((c) => c.name)).map((n) => {
        const c = right.columns.find((x) => x.name === n);
        if (!c) throw new TransformError('columnNotFound', { column: `${right.name}[${n}]` });
        return c;
      });
      const prefix = s.prefix ?? `${right.name}.`;
      const outNames = expand.map((c) => `${prefix}${c.name}`);
      checkUnique([...inputNames, ...outNames]);
      outNames.forEach((n) => checkNewName(n, []));
      // BLANK cocok dengan BLANK, sama dengan Power Query.
      const on = lk.map((l, i) => `l.${q(l.name)} IS NOT DISTINCT FROM r.${q(rk[i]!.name)}`).join(' AND ');
      const R = `(SELECT rowid AS ${RN}, * FROM ${q(right.sqlName)})`;
      const join = { inner: 'INNER JOIN', left: 'LEFT JOIN', leftAnti: 'LEFT JOIN', right: 'RIGHT JOIN', rightAnti: 'RIGHT JOIN', full: 'FULL OUTER JOIN' }[
        s.joinKind
      ];
      const where = s.joinKind === 'leftAnti' ? ` WHERE r.${RN} IS NULL` : s.joinKind === 'rightAnti' ? ` WHERE l.${RN} IS NULL` : '';
      const select = [
        `row_number() OVER (ORDER BY l.${RN} ASC NULLS LAST, r.${RN} ASC NULLS LAST) AS ${RN}`,
        ...ctx.input.columns.map((c) => `l.${q(c.name)}`),
        ...expand.map((c, i) => `r.${q(c.name)} AS ${q(outNames[i]!)}`),
      ];
      const rightSide = s.joinKind === 'right' || s.joinKind === 'rightAnti';
      const unmatched = rightSide
        ? `(SELECT COUNT(*) FROM ${q(right.sqlName)} AS r WHERE NOT EXISTS (SELECT 1 FROM ${P} AS l WHERE ${on}))`
        : `(SELECT COUNT(*) FROM ${P} AS l WHERE NOT EXISTS (SELECT 1 FROM ${q(right.sqlName)} AS r WHERE ${on}))`;
      return ok(`SELECT ${select.join(', ')} FROM ${P} AS l ${join} ${R} AS r ON ${on}${where}`, [
        { key: 'joinUnmatched', sql: unmatched, params: { table: right.name, side: rightSide ? 'right' : 'left' } },
      ]);
    }

    case 'append': {
      if (!s.tableIds.length) return ok(`SELECT * FROM ${P}`);
      const parts = s.tableIds.map((id, i) => {
        if (id === ctx.selfTableId) throw new TransformError('circularReference', { table: id });
        const t = ctx.tables.find((x) => x.id === id);
        if (!t) throw new TransformError('tableNotFound', { table: id });
        return `SELECT ${i + 1} AS ${PART}, rowid AS ${RN}, * FROM ${q(t.sqlName)}`;
      });
      // UNION BY NAME: kolom dicocokkan berdasarkan nama; kolom yang tidak ada diisi BLANK.
      const union = [`SELECT 0 AS ${PART}, * FROM ${P}`, ...parts].join(' UNION ALL BY NAME ');
      return ok(`SELECT row_number() OVER (ORDER BY ${PART}, ${RN}) AS ${RN}, * EXCLUDE (${PART}, ${RN}) FROM (${union})`);
    }

    case 'pivot': {
      const key = col(ctx, s.column);
      const val = col(ctx, s.valueColumn);
      if (key.name === val.name) throw new TransformError('duplicateColumnName', { column: key.name });
      if (s.agg === 'sum' || s.agg === 'avg') requireNumeric(val);
      const res = await ctx.query(
        `SELECT DISTINCT CAST(${q(key.name)} AS VARCHAR) AS v FROM ${P} ORDER BY v NULLS LAST LIMIT ${MAX_PIVOT_COLUMNS + 1}`,
      );
      if (res.rows.length > MAX_PIVOT_COLUMNS) throw new TransformError('tooManyColumns', { n: `> ${MAX_PIVOT_COLUMNS}`, max: MAX_PIVOT_COLUMNS });
      const values = res.rows.map((r) => (r[0] === null ? null : String(r[0])));
      const groups = ctx.input.columns.filter((c) => c.name !== key.name && c.name !== val.name);
      const valueNames = values.map((v) => (v === null ? PIVOT_NULL_NAME : v));
      checkUnique([...groups.map((g) => g.name), ...valueNames]);
      valueNames.forEach((n) => {
        if (!n.trim()) throw new TransformError('invalidName', { name: n });
      });
      const V = q(val.name);
      const cells = values.map((v, i) => {
        const cond = v === null ? `${q(key.name)} IS NULL` : `CAST(${q(key.name)} AS VARCHAR) = ${quoteString(v)}`;
        const name = q(valueNames[i]!);
        if (s.agg === 'count') {
          return `CASE WHEN COUNT(*) FILTER (WHERE ${cond}) = 0 THEN NULL ELSE COUNT(${V}) FILTER (WHERE ${cond}) END AS ${name}`;
        }
        const fn = { sum: 'SUM', avg: 'AVG', min: 'MIN', max: 'MAX' }[s.agg];
        return `${fn}(${V}) FILTER (WHERE ${cond}) AS ${name}`;
      });
      const g = groups.map((c) => q(c.name)).join(', ');
      const select = [...(g ? [g] : []), ...cells];
      if (!select.length) return ok(`SELECT 1 AS ${RN} FROM ${P} LIMIT 0`);
      if (!g) return ok(`SELECT 1 AS ${RN}, ${select.join(', ')} FROM ${P}`);
      return ok(`SELECT row_number() OVER (ORDER BY min(${RN})) AS ${RN}, ${select.join(', ')} FROM ${P} GROUP BY ${g}`);
    }

    case 'unpivot': {
      const chosen = cols(ctx, s.columns);
      const valueCols = s.mode === 'others' ? ctx.input.columns.filter((c) => !chosen.some((x) => x.name === c.name)) : chosen;
      if (!valueCols.length) throw new TransformError('noColumns');
      const kept = ctx.input.columns.filter((c) => !valueCols.some((x) => x.name === c.name));
      const keptNames = kept.map((c) => c.name);
      const attr = checkNewName(s.attributeName, keptNames);
      const value = checkNewName(s.valueName, [...keptNames, attr]);
      const T = commonSqlType(valueCols);
      const names = `[${valueCols.map((c) => quoteString(c.name)).join(', ')}]`;
      const vals = `[${valueCols.map((c) => `CAST(${q(c.name)} AS ${T})`).join(', ')}]`;
      const positions = `[${valueCols.map((_, i) => i + 1).join(', ')}]`;
      const keptSel = kept.map((c) => q(c.name));
      const inner = `SELECT ${[RN, ...keptSel, `unnest(${names}) AS ${q(attr)}`, `unnest(${vals}) AS ${q(value)}`, `unnest(${positions}) AS ${POS}`].join(', ')} FROM ${P}`;
      const where = s.includeNulls ? '' : ` WHERE ${q(value)} IS NOT NULL`;
      // Sel BLANK yang tidak dijadikan baris (perilaku bawaan Power Query) dihitung agar terlihat.
      const diagnostics: DiagnosticQuery[] = s.includeNulls
        ? []
        : [{ key: 'unpivotNullsSkipped', sql: `(SELECT COUNT(*) FROM (${inner}) WHERE ${q(value)} IS NULL)`, params: { column: value } }];
      return ok(`SELECT row_number() OVER (ORDER BY ${RN}, ${POS}) AS ${RN}, * EXCLUDE (${RN}, ${POS}) FROM (${inner})${where}`, diagnostics);
    }

    case 'promoteHeaders': {
      const head = await ctx.query(`SELECT * EXCLUDE (${RN}) FROM ${P} ORDER BY ${RN} LIMIT 1`);
      const first = head.rows[0];
      // Tanpa baris, nama kolom tidak berubah (tidak ada baris yang dapat dijadikan header).
      if (!first) return ok(`SELECT * FROM ${P}`);
      const used = new Set<string>();
      const names = ctx.input.columns.map((c, i) => {
        const raw = first[i];
        // Sel header BLANK/kosong mempertahankan nama kolom lama; nama ganda diberi akhiran _1, _2, ….
        const base = raw === null || raw === undefined || String(raw).trim() === '' ? c.name : String(raw).trim();
        if (lower(base).startsWith('__nusabi')) throw new TransformError('reservedName', { name: base });
        let name = base;
        for (let n = 1; used.has(lower(name)); n++) name = `${base}_${n}`;
        used.add(lower(name));
        return name;
      });
      // Sama dengan langkah "hapus N baris teratas": ORDER BY + OFFSET (lihat catatan DuckDB 1.5.4).
      const rest = `(SELECT * FROM ${P} ORDER BY ${RN} OFFSET 1)`;
      const exprs = ctx.input.columns.map((c) => q(c.name));
      if (s.detectTypes !== false) {
        const texts = ctx.input.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.dataType === 'text');
        if (texts.length) {
          const probes = texts.flatMap(({ c }) => {
            const x = `trim(${q(c.name)})`;
            const filled = `${q(c.name)} IS NOT NULL AND ${x} <> ''`;
            // Angka berawalan nol (mis. kode "007") tidak dijadikan angka agar kodenya tidak berubah.
            const leadingZero = `regexp_matches(${x}, '^[+-]?0[0-9]')`;
            return [
              `COUNT(*) FILTER (WHERE ${filled})`,
              // Pola eksplisit: CAST teks '1.5' ke BIGINT di DuckDB membulatkan, bukan gagal.
              `COUNT(*) FILTER (WHERE ${filled} AND (NOT regexp_matches(${x}, '^[+-]?[0-9]{1,18}$') OR ${leadingZero}))`,
              `COUNT(*) FILTER (WHERE ${filled} AND (NOT regexp_matches(${x}, '^[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)([eE][+-]?[0-9]+)?$') OR ${leadingZero}))`,
              `COUNT(*) FILTER (WHERE ${filled} AND TRY_CAST(${x} AS DATE) IS NULL)`,
              `COUNT(*) FILTER (WHERE ${filled} AND lower(${x}) NOT IN ('true', 'false'))`,
            ];
          });
          const res = await ctx.query(`SELECT ${probes.join(', ')} FROM ${rest}`);
          const row = (res.rows[0] ?? []).map((v) => Number(v ?? 0));
          texts.forEach(({ c, i }, k) => {
            const [filled, notInt, notNum, notDate, notBool] = row.slice(k * 5, k * 5 + 5) as [number, number, number, number, number];
            if (!filled) return;
            const x = `trim(${q(c.name)})`;
            if (!notInt) exprs[i] = `TRY_CAST(${x} AS BIGINT)`;
            else if (!notNum) exprs[i] = `TRY_CAST(${x} AS DOUBLE)`;
            else if (!notDate) exprs[i] = `TRY_CAST(${x} AS DATE)`;
            else if (!notBool) exprs[i] = `(lower(${x}) = 'true')`;
          });
        }
      }
      return ok(`SELECT ${RN}, ${exprs.map((e, i) => `${e} AS ${q(names[i]!)}`).join(', ')} FROM ${rest}`);
    }

    case 'transpose': {
      const res = await ctx.query(`SELECT COUNT(*) FROM ${P}`);
      const n = Number(res.rows[0]?.[0] ?? 0);
      if (n > MAX_TRANSPOSE_ROWS) throw new TransformError('tooManyRows', { n, max: MAX_TRANSPOSE_ROWS });
      const names = `[${ctx.input.columns.map((c) => quoteString(c.name)).join(', ')}]`;
      const vals = `[${ctx.input.columns.map((c) => `CAST(${q(c.name)} AS VARCHAR)`).join(', ')}]`;
      const positions = `[${ctx.input.columns.map((_, i) => i + 1).join(', ')}]`;
      const numbered = `(SELECT row_number() OVER (ORDER BY ${RN}) AS ri, * FROM ${P})`;
      const long = `(SELECT ri, unnest(${names}) AS k, unnest(${vals}) AS v, unnest(${positions}) AS pos FROM ${numbered})`;
      const cells = Array.from({ length: n }, (_, i) => `max(v) FILTER (WHERE ri = ${i + 1}) AS ${q(`Baris ${i + 1}`)}`);
      // Masukan tanpa baris tetap menghasilkan satu baris per kolom asal.
      const source = n === 0 ? `(SELECT unnest(${names}) AS k, unnest(${positions}) AS pos, NULL AS v, NULL AS ri)` : long;
      return ok(`SELECT pos AS ${RN}, ${['k AS "Kolom"', ...cells].join(', ')} FROM ${source} GROUP BY pos, k`);
    }
  }
}
