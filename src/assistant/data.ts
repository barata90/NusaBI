import { columnRefText } from '../engine/measure/compiler';
import type { QueryResult } from '../engine/result';
import { quoteIdent, quoteString } from '../engine/sql';
import type { Scalar } from '../model/filters';
import type { ModelSnapshot, TableMeta } from '../model/types';
import { VisualQueryBuilder } from '../visuals/query';
import { SAMPLE_LIMIT, SAMPLE_MAX_DISTINCT, sampleCandidates, sampleKey, type SampleValues } from './context';

/**
 * Query data untuk asisten (Sub-fase 3C, dipakai alat agen sejak 3E). Semua query berjalan di DuckDB
 * browser; yang dikirim ke model hanya hasil yang diizinkan pengguna atau nilai yang ditanyakan model
 * sendiri (pencocokan ejaan).
 */

export type Query = (sql: string) => Promise<QueryResult>;

/** Batas kolom teks yang diperiksa saat mencari nilai di kolom lain. */
const SEARCH_COLUMNS = 80;

/**
 * Contoh nilai kolom teks berkardinalitas rendah (hanya dipanggil atas izin pengguna). Kolom dengan
 * lebih dari SAMPLE_MAX_DISTINCT nilai unik dilewati; yang lain menyumbang nilai paling sering.
 */
export async function collectSamples(model: ModelSnapshot, query: Query): Promise<SampleValues> {
  const out: SampleValues = {};
  for (const { table, column } of sampleCandidates(model)) {
    const col = quoteIdent(column);
    const res = await query(
      `SELECT v FROM (SELECT ${col} AS v, count(*) AS n FROM ${quoteIdent(table.sqlName)} WHERE ${col} IS NOT NULL GROUP BY 1) ORDER BY n DESC, v LIMIT ${SAMPLE_MAX_DISTINCT + 1}`,
    );
    if (res.rows.length === 0 || res.rows.length > SAMPLE_MAX_DISTINCT) continue;
    out[sampleKey(table, column)] = res.rows.slice(0, SAMPLE_LIMIT).map((r) => String(r[0]));
  }
  return out;
}

export type ValueMatch =
  | { kind: 'exact' }
  /** Ada di kolom yang sama dengan huruf besar/kecil berbeda. */
  | { kind: 'case'; spelled: string }
  /** Ada di kolom teks lain (tanpa membedakan huruf besar/kecil). */
  | { kind: 'elsewhere'; column: string; spelled: string }
  | { kind: 'missing' };

/**
 * Mencari ejaan sebuah nilai teks di data: kolomnya sendiri lebih dulu, lalu kolom teks lain. Hanya nilai
 * yang ditanyakan (dan ejaannya di data) yang dikembalikan, bukan isi kolom.
 */
export async function findValue(model: ModelSnapshot, table: TableMeta, column: string, value: string, query: Query): Promise<ValueMatch> {
  const exact = await query(`SELECT count(*) FROM ${quoteIdent(table.sqlName)} WHERE ${quoteIdent(column)} = ${quoteString(value)}`);
  if (Number(exact.rows[0]?.[0] ?? 0) > 0) return { kind: 'exact' };
  const candidates = [
    { table, column },
    ...model.tables.flatMap((t) => t.columns.filter((c) => c.dataType === 'text' && !(t.id === table.id && c.name === column)).map((c) => ({ table: t, column: c.name }))),
  ].slice(0, SEARCH_COLUMNS);
  for (const cand of candidates) {
    const c = quoteIdent(cand.column);
    const res = await query(`SELECT ${c} FROM ${quoteIdent(cand.table.sqlName)} WHERE lower(${c}) = lower(${quoteString(value)}) LIMIT 1`);
    if (!res.rows.length) continue;
    const spelled = String(res.rows[0]![0]);
    if (cand.table.id === table.id && cand.column === column) return { kind: 'case', spelled };
    return { kind: 'elsewhere', column: columnRefText(cand.table.name, cand.column), spelled };
  }
  return { kind: 'missing' };
}

export interface MeasureTotal {
  value: Scalar;
  /** Tipe hasil kompilasi (decimal, integer, text, date, boolean). */
  type: string;
}

/** Nilai total measure tanpa filter laporan. */
export async function measureTotal(model: ModelSnapshot, measureId: string, query: Query): Promise<MeasureTotal> {
  const builder = new VisualQueryBuilder(model);
  const compiled = builder.compile(builder.resolve({ kind: 'measure', measureId }));
  const res = await query(builder.plan([], [compiled], []).sql);
  return { value: res.rows[0]?.[0] ?? null, type: compiled.type };
}
