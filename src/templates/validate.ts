import { chooseDateFormat, countConversionFailures, inspectNumberText } from '../engine/import/importer';
import { chooseNumberFormat, type NumberParse } from '../engine/import/numbers';
import type { QueryEngine } from '../engine/result';
import { quoteIdent } from '../engine/sql';
import type { Scalar } from '../model/filters';
import type { TableMeta } from '../model/types';
import { sourceTable, suggestCategory, typeFit, type TypeFit } from './match';
import type { TemplateColumn, TemplateDef, TemplateMapping, TemplateTable } from './types';

/**
 * Validasi pemetaan template terhadap data pengguna (dijalankan di DuckDB, tanpa mengubah data):
 * kecocokan tipe dan jumlah nilai yang gagal dikonversi, kolom wajib, keunikan kunci dimensi, baris fakta
 * tanpa pasangan di dimensi, atribut ganda per kunci pada dimensi yang dibentuk dari fakta, dan nilai
 * kolom kategori. Galat menghalangi penerapan; peringatan ditampilkan dan dicatat di ringkasan.
 */

export type IssueCode =
  | 'factMissing'
  | 'tableRequired'
  | 'tableUsedTwice'
  | 'requiredMissing'
  | 'incompatibleType'
  | 'columnNotFound'
  | 'duplicateColumn'
  | 'conversionFailures'
  | 'timeDropped'
  | 'keyMissing'
  | 'keyDuplicates'
  | 'keyBlanks'
  | 'orphanRows'
  | 'attributeConflicts'
  | 'categoryUnmapped'
  | 'categoryEmpty'
  | 'derived'
  | 'optionalMissing'
  | 'tableSkipped';

export interface Issue {
  code: IssueCode;
  /** Id tabel template. */
  table: string;
  /** Id kolom template (bila berlaku). */
  column?: string;
  params: Record<string, string | number>;
  sample?: Scalar[];
}

export interface ColumnCheck {
  table: string;
  column: string;
  /** `mapped` = kolom pengguna dipakai; `derived` = dibentuk dari kolom lain; `missing` = tidak tersedia. */
  state: 'mapped' | 'derived' | 'missing';
  userColumn?: string;
  fit?: TypeFit;
  failures?: number;
  sample?: Scalar[];
  /** Format tanggal teks yang dipakai (pilihan pengguna atau otomatis). */
  dateFormat?: string;
  /** Tafsir angka teks yang dipakai. */
  number?: NumberParse;
  /** Aturan turunan yang dipakai (indeks di `derive`). */
  deriveIndex?: number;
}

export interface CategoryValue {
  value: string;
  rows: number;
  category: string | null;
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  columns: ColumnCheck[];
  /** Nilai kolom kategori (sampai `CATEGORY_LIMIT` nilai terbanyak) beserta kategori terpilih/sarannya. */
  categories: Record<string, CategoryValue[]>;
  /** Kolom pengguna yang tidak dipakai template, per tabel template bersumber tabel pengguna. */
  unused: Record<string, string[]>;
}

export const CATEGORY_LIMIT = 100;

const q = quoteIdent;

export const categoryKey = (table: string, column: string) => `${table}.${column}`;

/** Ketersediaan kolom template: dipetakan, dibentuk dari kolom lain (aturan pertama yang terpenuhi), atau tidak ada. */
export function columnAvailability(table: TemplateTable, mapped: (column: string) => boolean): Map<string, { state: 'mapped' | 'derived' | 'missing'; deriveIndex?: number }> {
  const out = new Map<string, { state: 'mapped' | 'derived' | 'missing'; deriveIndex?: number }>();
  const visiting = new Set<string>();
  const resolve = (c: TemplateColumn): boolean => {
    const known = out.get(c.id);
    if (known) return known.state !== 'missing';
    if (mapped(c.id)) {
      out.set(c.id, { state: 'mapped' });
      return true;
    }
    if (visiting.has(c.id)) return false;
    visiting.add(c.id);
    const idx = (c.derive ?? []).findIndex((d) =>
      d.needs.every((n) => {
        const dep = table.columns.find((x) => x.id === n);
        return dep ? resolve(dep) : false;
      }),
    );
    visiting.delete(c.id);
    out.set(c.id, idx >= 0 ? { state: 'derived', deriveIndex: idx } : { state: 'missing' });
    return idx >= 0;
  };
  for (const c of table.columns) resolve(c);
  return out;
}

const tableName = (tpl: TemplateDef, id: string, locale: TemplateMapping['locale']) => tpl.tables.find((t) => t.id === id)?.name[locale] ?? id;

export async function validateMapping(engine: QueryEngine, tpl: TemplateDef, mapping: TemplateMapping, tables: TableMeta[]): Promise<ValidationResult> {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const columns: ColumnCheck[] = [];
  const categories: Record<string, CategoryValue[]> = {};
  const unused: Record<string, string[]> = {};
  const L = mapping.locale;
  const colName = (t: TemplateTable, c: string) => t.columns.find((x) => x.id === c)?.name[L] ?? c;

  // Satu tabel pengguna hanya dapat menjadi sumber satu tabel template (tabel diubah di tempat).
  const usedBy = new Map<string, string>();
  for (const table of tpl.tables) {
    const source = mapping.tables[table.id]?.source;
    if (source?.kind !== 'table') continue;
    const prev = usedBy.get(source.userTableId);
    if (prev) {
      const user = tables.find((t) => t.id === source.userTableId);
      errors.push({ code: 'tableUsedTwice', table: table.id, params: { user: user?.name ?? source.userTableId, a: tableName(tpl, prev, L), b: table.name[L] } });
    } else usedBy.set(source.userTableId, table.id);
  }

  for (const table of tpl.tables) {
    const choice = mapping.tables[table.id] ?? { source: { kind: 'none' as const }, columns: {} };
    const tn = table.name[L];
    if (choice.source.kind === 'none') {
      if (table.role === 'fact' && table.required) errors.push({ code: 'factMissing', table: table.id, params: { table: tn } });
      else if (table.required) errors.push({ code: 'tableRequired', table: table.id, params: { table: tn } });
      else warnings.push({ code: 'tableSkipped', table: table.id, params: { table: tn } });
      continue;
    }
    const user = sourceTable(tpl, mapping, table.id, tables);
    if (!user) {
      errors.push({ code: 'tableRequired', table: table.id, params: { table: tn } });
      continue;
    }
    const from = q(user.sqlName);
    const userCol = (c: string) => choice.columns[c]?.userColumn ?? null;

    // Kolom pengguna yang dipakai lebih dari sekali dalam satu tabel template.
    const seen = new Map<string, string>();
    for (const c of table.columns) {
      const u = userCol(c.id);
      if (!u) continue;
      const prev = seen.get(u);
      // Kunci dimensi `fromFact` sama dengan kunci fakta; atribut boleh tidak sama dengan kolom lain.
      if (prev) errors.push({ code: 'duplicateColumn', table: table.id, column: c.id, params: { table: tn, user: u, a: colName(table, prev), b: colName(table, c.id) } });
      else seen.set(u, c.id);
    }

    const avail = columnAvailability(table, (c) => {
      const u = userCol(c);
      return !!u && user.columns.some((x) => x.name === u);
    });

    for (const c of table.columns) {
      const u = userCol(c.id);
      const meta = u ? user.columns.find((x) => x.name === u) : undefined;
      if (u && !meta) {
        errors.push({ code: 'columnNotFound', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id), user: u } });
        continue;
      }
      const a = avail.get(c.id)!;
      if (!meta) {
        if (a.state === 'derived') {
          columns.push({ table: table.id, column: c.id, state: 'derived', deriveIndex: a.deriveIndex });
          warnings.push({ code: 'derived', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id), rule: c.derive![a.deriveIndex!]!.label[L] } });
        } else {
          columns.push({ table: table.id, column: c.id, state: 'missing' });
          if (c.required) errors.push({ code: 'requiredMissing', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id) } });
          else warnings.push({ code: 'optionalMissing', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id) } });
        }
        continue;
      }
      const fit = typeFit(c.type, meta.dataType);
      const check: ColumnCheck = { table: table.id, column: c.id, state: 'mapped', userColumn: meta.name, fit };
      columns.push(check);
      if (fit === 'incompatible') {
        errors.push({ code: 'incompatibleType', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id), user: meta.name, type: meta.dataType } });
        continue;
      }
      if (fit === 'convert') {
        if (c.type === 'date' && meta.dataType === 'datetime') {
          warnings.push({ code: 'timeDropped', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id), user: meta.name } });
        } else if (c.type === 'date') {
          check.dateFormat = choice.columns[c.id]?.dateFormat ?? (await chooseDateFormat(engine, user.sqlName, meta.name, 'date'));
          const r = await countConversionFailures(engine, user.sqlName, meta.name, 'date', check.dateFormat);
          check.failures = r.failures;
          check.sample = r.sample;
        } else if (c.type === 'number') {
          check.number = choice.columns[c.id]?.number ?? chooseNumberFormat(await inspectNumberText(engine, user.sqlName, meta.name)).parse;
          const r = await countConversionFailures(engine, user.sqlName, meta.name, 'decimal', undefined, check.number);
          check.failures = r.failures;
          check.sample = r.sample;
        }
        if (check.failures) {
          warnings.push({
            code: 'conversionFailures',
            table: table.id,
            column: c.id,
            params: { table: tn, column: colName(table, c.id), user: meta.name, n: check.failures },
            sample: check.sample,
          });
        }
      }
      if (c.categories) {
        const r = await engine.query(
          `SELECT CAST(${q(meta.name)} AS VARCHAR) AS v, count(*) AS n FROM ${from} WHERE ${q(meta.name)} IS NOT NULL GROUP BY 1 ORDER BY n DESC, v LIMIT ${CATEGORY_LIMIT}`,
        );
        const chosen = choice.columns[c.id]?.values;
        const values = r.rows.map((row) => {
          const value = String(row[0]);
          return { value, rows: Number(row[1]), category: chosen && value in chosen ? (chosen[value] ?? null) : suggestCategory(c.categories!, value) };
        });
        categories[categoryKey(table.id, c.id)] = values;
        const skipped = values.filter((v) => !v.category);
        if (!values.some((v) => v.category)) {
          errors.push({ code: 'categoryEmpty', table: table.id, column: c.id, params: { table: tn, column: colName(table, c.id), user: meta.name } });
        } else if (skipped.length) {
          warnings.push({
            code: 'categoryUnmapped',
            table: table.id,
            column: c.id,
            params: { table: tn, column: colName(table, c.id), n: skipped.length, rows: skipped.reduce((s, v) => s + v.rows, 0) },
            sample: skipped.slice(0, 5).map((v) => v.value),
          });
        }
      }
    }

    if (choice.source.kind === 'table') {
      const used = new Set(table.columns.map((c) => userCol(c.id)).filter(Boolean));
      unused[table.id] = user.columns.map((c) => c.name).filter((n) => !used.has(n));
    }

    // Dimensi: kunci unik dan tanpa BLANK (tabel sendiri) atau atribut tunggal per kunci (dibentuk dari fakta).
    if (table.role === 'dimension' && table.key) {
      const key = userCol(table.key);
      const keyMeta = key ? user.columns.find((x) => x.name === key) : undefined;
      if (!keyMeta) {
        if (!errors.some((e) => e.table === table.id && e.column === table.key)) {
          errors.push({ code: 'keyMissing', table: table.id, column: table.key, params: { table: tn, column: colName(table, table.key) } });
        }
        continue;
      }
      const k = q(keyMeta.name);
      if (choice.source.kind === 'table') {
        const dup = await engine.query(`SELECT CAST(${k} AS VARCHAR) FROM ${from} WHERE ${k} IS NOT NULL GROUP BY 1 HAVING count(*) > 1 ORDER BY 1 LIMIT 5`);
        const dupN = Number((await engine.query(`SELECT count(*) FROM (SELECT ${k} FROM ${from} WHERE ${k} IS NOT NULL GROUP BY 1 HAVING count(*) > 1)`)).rows[0]?.[0] ?? 0);
        if (dupN) errors.push({ code: 'keyDuplicates', table: table.id, column: table.key, params: { table: tn, column: keyMeta.name, n: dupN }, sample: dup.rows.map((r) => r[0]!) });
        const blanks = Number((await engine.query(`SELECT count(*) FROM ${from} WHERE ${k} IS NULL OR trim(CAST(${k} AS VARCHAR)) = ''`)).rows[0]?.[0] ?? 0);
        if (blanks) warnings.push({ code: 'keyBlanks', table: table.id, column: table.key, params: { table: tn, column: keyMeta.name, n: blanks } });
      } else if (choice.source.kind === 'fromFact') {
        const attrs = table.columns.filter((c) => c.id !== table.key && userCol(c.id) && user.columns.some((x) => x.name === userCol(c.id)));
        if (attrs.length) {
          const cond = attrs.map((c) => `count(DISTINCT ${q(userCol(c.id)!)}) > 1`).join(' OR ');
          const sql = `SELECT CAST(${k} AS VARCHAR) FROM ${from} WHERE ${k} IS NOT NULL GROUP BY ${k} HAVING ${cond}`;
          const n = Number((await engine.query(`SELECT count(*) FROM (${sql})`)).rows[0]?.[0] ?? 0);
          if (n) {
            const sample = (await engine.query(`${sql} ORDER BY 1 LIMIT 5`)).rows.map((r) => r[0]!);
            warnings.push({ code: 'attributeConflicts', table: table.id, params: { table: tn, column: keyMeta.name, n }, sample });
          }
        }
      }
    }
  }

  // Baris fakta tanpa pasangan di dimensi bersumber tabel pengguna (dibandingkan sebagai teks).
  for (const rel of tpl.relationships) {
    const dim = tpl.tables.find((t) => t.id === rel.to.table)!;
    const fact = tpl.tables.find((t) => t.id === rel.from.table)!;
    if (mapping.tables[dim.id]?.source.kind !== 'table' || mapping.tables[fact.id]?.source.kind !== 'table') continue;
    const fu = sourceTable(tpl, mapping, fact.id, tables);
    const du = sourceTable(tpl, mapping, dim.id, tables);
    const fk = mapping.tables[fact.id]!.columns[rel.from.column]?.userColumn;
    const dk = mapping.tables[dim.id]!.columns[rel.to.column]?.userColumn;
    if (!fu || !du || !fk || !dk || !fu.columns.some((c) => c.name === fk) || !du.columns.some((c) => c.name === dk)) continue;
    if (errors.some((e) => e.table === dim.id && e.code === 'keyDuplicates')) continue;
    const where = `${q(fk)} IS NOT NULL AND CAST(${q(fk)} AS VARCHAR) NOT IN (SELECT CAST(${q(dk)} AS VARCHAR) FROM ${q(du.sqlName)} WHERE ${q(dk)} IS NOT NULL)`;
    const n = Number((await engine.query(`SELECT count(*) FROM ${q(fu.sqlName)} WHERE ${where}`)).rows[0]?.[0] ?? 0);
    if (n) {
      const sample = (await engine.query(`SELECT DISTINCT CAST(${q(fk)} AS VARCHAR) AS v FROM ${q(fu.sqlName)} WHERE ${where} ORDER BY v LIMIT 5`)).rows.map((r) => r[0]!);
      warnings.push({ code: 'orphanRows', table: fact.id, column: rel.from.column, params: { table: tableName(tpl, fact.id, L), dim: tableName(tpl, dim.id, L), n }, sample });
    }
  }

  return { ok: errors.length === 0, errors, warnings, columns, categories, unused };
}
