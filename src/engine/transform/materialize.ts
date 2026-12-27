import { isGeneratedTable, type StepIssue, type TableMeta } from '../../model/types';
import { tableColumns, tableRowCount } from '../import/importer';
import type { QueryEngine } from '../result';
import { makeSqlTableName, quoteIdent } from '../sql';
import { calendarSource } from './calendar';
import { dependencyOrder, dependentsOf } from './deps';
import { TransformError } from './errors';
import { materializeSql, runPipeline, tableSource, type PipelineResult, type PipelineSource } from './pipeline';

/**
 * Materialisasi tabel model dari data mentah + langkah transformasi. Modul ini tidak
 * bergantung pada browser sehingga dapat diuji dengan DuckDB di Node.
 */

export interface MaterializeEngine extends QueryEngine {
  exec(sql: string): Promise<void>;
}

/** Tabel fisik data mentah (sama dengan hasil akhir bila tabel belum punya langkah). */
export function rawTableName(meta: TableMeta): string {
  return meta.rawSqlName ?? meta.sqlName;
}

/** Semua nama tabel fisik yang dipakai model (hasil akhir dan data mentah). */
export function physicalNames(tables: TableMeta[]): string[] {
  return tables.flatMap((t) => [t.sqlName, ...(t.rawSqlName ? [t.rawSqlName] : [])]);
}

/**
 * Memisahkan data mentah dari tabel hasil (dipanggil sebelum langkah pertama ditambahkan).
 * Mengembalikan patch metadata; tabel turunan tidak memiliki data mentah sendiri.
 */
export async function separateRaw(engine: MaterializeEngine, meta: TableMeta, tables: TableMeta[]): Promise<Partial<TableMeta>> {
  if (meta.rawSqlName || isGeneratedTable(meta)) return {};
  const raw = makeSqlTableName(`${meta.name} sumber`, physicalNames(tables));
  await engine.exec(`ALTER TABLE ${quoteIdent(meta.sqlName)} RENAME TO ${quoteIdent(raw)}`);
  return { rawSqlName: raw, rawColumns: meta.columns };
}

/**
 * Sumber pipeline sebuah tabel: data mentahnya, hasil akhir tabel dasar untuk tabel turunan,
 * atau deret tanggal untuk tabel tanggal yang dibangkitkan.
 */
export async function pipelineSource(engine: QueryEngine, meta: TableMeta, tables: TableMeta[], live = false): Promise<PipelineSource> {
  if (meta.source.format === 'calendar') {
    if (!meta.source.calendar) throw new TransformError('missingParam', { param: 'calendar' });
    if (meta.source.calendar.tableId === meta.id) throw new TransformError('circularReference', { table: meta.name });
    return calendarSource(engine, meta.source.calendar, tables, live);
  }
  if (meta.source.format === 'derived') {
    const base = tables.find((t) => t.id === meta.source.baseTableId);
    if (!base) throw new TransformError('tableNotFound', { table: meta.source.baseTableId ?? '' });
    if (base.id === meta.id) throw new TransformError('circularReference', { table: base.name });
    return tableSource(base.sqlName, await tableColumns(engine, base.sqlName));
  }
  const raw = rawTableName(meta);
  return tableSource(raw, await tableColumns(engine, raw));
}

export interface MaterializeOutcome {
  patch: Partial<TableMeta>;
  result: PipelineResult | null;
  /** Galat yang mencegah pipeline berjalan sama sekali (mis. tabel dasar hilang). */
  sourceError?: TransformError;
}

function issuesOf(result: PipelineResult): StepIssue[] {
  return result.steps
    .filter((s) => s.status === 'error' && s.error)
    .map((s) => ({
      stepId: s.stepId,
      code: s.error!.code,
      params: { ...s.error!.params, ...(s.error!.detail ? { ...s.error!.detail.params, exprCode: s.error!.detail.code } : {}) },
    }));
}

/** Membangun ulang tabel hasil sebuah tabel model. */
export async function materializeTable(engine: MaterializeEngine, meta: TableMeta, tables: TableMeta[]): Promise<MaterializeOutcome> {
  const hasPipeline = isGeneratedTable(meta) || !!meta.rawSqlName;
  if (!hasPipeline) {
    // Tanpa langkah: tabel mentah adalah tabel hasil.
    return {
      patch: { columns: await tableColumns(engine, meta.sqlName), rowCount: await tableRowCount(engine, meta.sqlName), stepIssues: [] },
      result: null,
    };
  }
  let source: PipelineSource;
  try {
    source = await pipelineSource(engine, meta, tables);
  } catch (e) {
    const err = e instanceof TransformError ? e : new TransformError('sqlError', { message: e instanceof Error ? e.message : String(e) });
    // Tabel hasil dikosongkan agar visual tidak memakai data usang; skema terakhir dipertahankan.
    const cols = meta.columns.length ? meta.columns.map((c) => `CAST(NULL AS ${c.sqlType}) AS ${quoteIdent(c.name)}`) : ['CAST(NULL AS VARCHAR) AS "Kolom 1"'];
    await engine.exec(`CREATE OR REPLACE TABLE ${quoteIdent(meta.sqlName)} AS SELECT ${cols.join(', ')} WHERE FALSE`);
    return {
      patch: { rowCount: 0, stepIssues: [{ stepId: '__source', code: err.code, params: err.params }] },
      result: null,
      sourceError: err,
    };
  }
  const result = await runPipeline(meta.steps ?? [], source, { query: engine.query, tables, selfTableId: meta.id });
  await engine.exec(materializeSql(result, meta.sqlName));
  const patch: Partial<TableMeta> = {
    columns: await tableColumns(engine, meta.sqlName),
    rowCount: await tableRowCount(engine, meta.sqlName),
    stepIssues: issuesOf(result),
  };
  if (!isGeneratedTable(meta)) patch.rawColumns = source.columns;
  return { patch, result };
}

/**
 * Materialisasi sebuah tabel beserta seluruh tabel yang bergantung padanya, berurutan.
 * `getTables` dibaca ulang setiap langkah agar tabel dependen melihat kolom terbaru.
 */
export async function materializeWithDependents(
  engine: MaterializeEngine,
  tableId: string,
  getTables: () => TableMeta[],
  update: (id: string, patch: Partial<TableMeta>) => void,
): Promise<MaterializeOutcome[]> {
  const order = [tableId, ...dependentsOf(tableId, getTables())];
  const outcomes: MaterializeOutcome[] = [];
  for (const id of order) {
    const meta = getTables().find((t) => t.id === id);
    if (!meta) continue;
    const outcome = await materializeTable(engine, meta, getTables());
    update(id, outcome.patch);
    outcomes.push(outcome);
  }
  return outcomes;
}

/** Materialisasi semua tabel dalam urutan dependensi (dipakai saat laporan dibuka). */
export async function materializeAll(
  engine: MaterializeEngine,
  getTables: () => TableMeta[],
  update: (id: string, patch: Partial<TableMeta>) => void,
): Promise<{ cyclic: string[] }> {
  const { order, cyclic } = dependencyOrder(getTables());
  for (const id of order) {
    const meta = getTables().find((t) => t.id === id);
    if (!meta) continue;
    update(id, (await materializeTable(engine, meta, getTables())).patch);
  }
  for (const id of cyclic) {
    update(id, { stepIssues: [{ stepId: '__source', code: 'circularReference', params: { table: id } }] });
  }
  return { cyclic };
}
