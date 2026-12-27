import { dataTypeFromSql, type ColumnMeta, type TableMeta } from '../../model/types';
import type { QueryEngine } from '../result';
import { quoteIdent } from '../sql';
import { compileStep, RN, RN_COLUMN, type DiagnosticKey } from './compile';
import { TransformError } from './errors';
import type { TransformStep } from './types';

/**
 * Pipeline transformasi: langkah aktif dikompilasi berurutan menjadi rantai CTE
 * (`__s0` = sumber, `__s1` … `__sN`). Setelah tiap langkah, skema hasil dibaca dengan
 * DESCRIBE sehingga galat (kolom hilang, ekspresi salah, galat SQL) melekat pada langkah
 * penyebabnya. Langkah setelah galat tidak diterapkan; tabel memakai hasil langkah valid terakhir.
 */

export type StepStatus = 'ok' | 'error' | 'disabled' | 'skipped';

export interface StepDiagnostic {
  key: DiagnosticKey;
  value: number;
  params: Record<string, string | number>;
}

export interface StepResult {
  stepId: string;
  status: StepStatus;
  error?: TransformError;
  /** Kolom masukan langkah (keluaran langkah aktif sebelumnya). */
  inputColumns: ColumnMeta[];
  /** Kolom keluaran (sama dengan masukan bila langkah tidak diterapkan). */
  columns: ColumnMeta[];
  /** Nama CTE keluaran langkah (hanya untuk status ok). */
  cte?: string;
  rowsBefore?: number;
  rowsAfter?: number;
  diagnostics: StepDiagnostic[];
}

export interface PipelineSource {
  /** SELECT sumber yang menghasilkan kolom RN + kolom data. */
  sql: string;
  columns: ColumnMeta[];
}

export interface PipelineResult {
  ctes: Array<[string, string]>;
  /** CTE hasil langkah valid terakhir. */
  finalCte: string;
  columns: ColumnMeta[];
  steps: StepResult[];
  sourceRows?: number;
  /** Indeks langkah pertama yang galat, -1 bila tidak ada. */
  errorIndex: number;
}

export interface PipelineEnv extends QueryEngine {
  tables: TableMeta[];
  selfTableId: string;
}

export function withChain(ctes: Array<[string, string]>, select: string): string {
  if (!ctes.length) return select;
  return `WITH ${ctes.map(([name, sql]) => `${quoteIdent(name)} AS (${sql})`).join(',\n')}\n${select}`;
}

/** Sumber pipeline dari tabel fisik: rowid menjadi kolom urutan. */
export function tableSource(sqlName: string, columns: ColumnMeta[]): PipelineSource {
  return { sql: `SELECT rowid AS ${RN}, * FROM ${quoteIdent(sqlName)}`, columns };
}

async function describe(env: QueryEngine, ctes: Array<[string, string]>, cte: string): Promise<ColumnMeta[]> {
  const res = await env.query(
    withChain(ctes, `SELECT column_name, column_type FROM (DESCRIBE SELECT * FROM ${quoteIdent(cte)})`),
  );
  const all = res.rows.map(([name, type]) => ({
    name: String(name),
    sqlType: String(type),
    dataType: dataTypeFromSql(String(type)),
  }));
  if (!all.some((c) => c.name === RN_COLUMN)) throw new TransformError('sqlError', { message: 'row order column lost' });
  return all.filter((c) => c.name !== RN_COLUMN);
}

function sqlErrorOf(e: unknown): TransformError {
  if (e instanceof TransformError) return e;
  const message = (e instanceof Error ? e.message : String(e)).split('\n')[0] ?? '';
  return new TransformError('sqlError', { message });
}

export async function runPipeline(
  steps: TransformStep[],
  source: PipelineSource,
  env: PipelineEnv,
  options: { diagnostics?: boolean } = {},
): Promise<PipelineResult> {
  const ctes: Array<[string, string]> = [['__s0', source.sql]];
  if (source.columns.some((c) => c.name === RN_COLUMN)) {
    throw new TransformError('reservedName', { name: RN_COLUMN });
  }
  let current = '__s0';
  let columns = source.columns;
  let errorIndex = -1;
  const results: StepResult[] = [];
  const diagQueries: Array<{ step: number; key: DiagnosticKey; sql: string; params: Record<string, string | number> }> = [];

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const base: StepResult = { stepId: step.id, status: 'ok', inputColumns: columns, columns, diagnostics: [] };
    if (!step.enabled) {
      results.push({ ...base, status: 'disabled' });
      continue;
    }
    if (errorIndex >= 0) {
      results.push({ ...base, status: 'skipped' });
      continue;
    }
    const name = `__s${ctes.length}`;
    try {
      const compiled = await compileStep(step, {
        input: { name: current, columns },
        tables: env.tables,
        selfTableId: env.selfTableId,
        query: (select) => env.query(withChain(ctes, select)),
      });
      const candidate: Array<[string, string]> = [...ctes, [name, compiled.sql]];
      const outColumns = await describe(env, candidate, name);
      ctes.push([name, compiled.sql]);
      for (const d of compiled.diagnostics) diagQueries.push({ step: i, key: d.key, sql: d.sql, params: d.params });
      results.push({ ...base, columns: outColumns, cte: name });
      current = name;
      columns = outColumns;
    } catch (e) {
      errorIndex = i;
      results.push({ ...base, status: 'error', error: sqlErrorOf(e) });
    }
  }

  const result: PipelineResult = { ctes, finalCte: current, columns, steps: results, errorIndex };
  if (options.diagnostics) await addDiagnostics(env, result, diagQueries);
  return result;
}

const WARNING_ONLY = new Set<DiagnosticKey>(['ambiguousNumbers', 'roundedNumbers']);

/** Jumlah baris per langkah dan diagnostik khusus dihitung dalam satu query. */
async function addDiagnostics(
  env: QueryEngine,
  result: PipelineResult,
  diags: Array<{ step: number; key: DiagnosticKey; sql: string; params: Record<string, string | number> }>,
): Promise<void> {
  const exprs: string[] = [`(SELECT COUNT(*) FROM ${quoteIdent('__s0')})`];
  const okSteps = result.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.status === 'ok');
  for (const { s } of okSteps) exprs.push(`(SELECT COUNT(*) FROM ${quoteIdent(s.cte!)})`);
  for (const d of diags) exprs.push(d.sql);
  const res = await env.query(withChain(result.ctes, `SELECT ${exprs.join(', ')}`));
  const row = res.rows[0] ?? [];
  result.sourceRows = Number(row[0] ?? 0);
  let prev = result.sourceRows;
  okSteps.forEach(({ s }, k) => {
    const n = Number(row[k + 1] ?? 0);
    s.rowsBefore = prev;
    s.rowsAfter = n;
    prev = n;
  });
  diags.forEach((d, k) => {
    const value = Number(row[okSteps.length + 1 + k] ?? 0);
    // Peringatan tafsir angka hanya dicantumkan bila ada nilai yang terdampak.
    if (value === 0 && WARNING_ONLY.has(d.key)) return;
    result.steps[d.step]!.diagnostics.push({ key: d.key, value, params: d.params });
  });
}

/** SQL pratinjau hasil sebuah CTE (tanpa kolom urutan, terurut). */
export function previewSql(result: PipelineResult, cte: string, limit: number): string {
  const ctes = result.ctes.slice(0, result.ctes.findIndex(([n]) => n === cte) + 1);
  return withChain(ctes, `SELECT * EXCLUDE (${RN}) FROM ${quoteIdent(cte)} ORDER BY ${RN} LIMIT ${limit}`);
}

/** Isi tabel model sebagai satu SELECT; urutan baris mengikuti datanya. */
export function resultSql(result: PipelineResult): string {
  return withChain(result.ctes, `SELECT * EXCLUDE (${RN}) FROM ${quoteIdent(result.finalCte)} ORDER BY ${RN}`);
}

/** SQL pembentuk tabel model dari hasil pipeline; urutan baris disimpan sebagai urutan rowid. */
export function materializeSql(result: PipelineResult, targetSqlName: string): string {
  return `CREATE OR REPLACE TABLE ${quoteIdent(targetSqlName)} AS ${resultSql(result)}`;
}
