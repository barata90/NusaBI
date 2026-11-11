import type { Table } from 'apache-arrow';
import type { Scalar } from '../../model/filters';
import {
  dataTypeFromSql,
  sqlTypeForDataType,
  type ColumnMeta,
  type CsvOptions,
  type DataType,
  type SourceFormat,
} from '../../model/types';
import type { QueryEngine } from '../result';
import { quoteIdent, quoteString } from '../sql';
import { csvReadSql, guessDecimalSeparator, guessDelimiter } from './csv';
import { buildArrowTable, cleanColumnNames, inferColumns, type InferredColumn } from './infer';
import { emptyStats, numberParseExpr, numberStatsSql, statsFromRow, type NumberParse, type NumberStats } from './numbers';

/** Kemampuan engine yang dibutuhkan proses impor (diimplementasikan browser & test). */
export interface ImportEngine extends QueryEngine {
  exec(sql: string): Promise<void>;
  registerFile(name: string, file: File): Promise<void>;
  registerText(name: string, text: string): Promise<void>;
  dropFile(name: string): Promise<void>;
  insertArrow(table: Table, name: string, create: boolean): Promise<void>;
}

export class ImportError extends Error {
  constructor(
    readonly code: 'unsupportedFormat' | 'legacyExcel' | 'emptyFile' | 'parseFailed' | 'noSheets',
    readonly detail = '',
  ) {
    super(`${code}${detail ? `: ${detail}` : ''}`);
    this.name = 'ImportError';
  }
}

export function detectFormat(fileName: string): SourceFormat | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (['csv', 'tsv', 'txt'].includes(ext)) return 'csv';
  if (['xlsx', 'xlsm'].includes(ext)) return 'excel';
  if (ext === 'xls') throw new ImportError('legacyExcel');
  if (ext === 'parquet' || ext === 'pq') return 'parquet';
  if (['json', 'ndjson', 'jsonl'].includes(ext)) return 'json';
  return null;
}

export function defaultTableName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : 'Data';
}

/**
 * Kolom CSV yang angkanya hanya berbentuk "12.500" (satu sampai tiga digit, lalu kelompok tiga digit
 * bertitik, tanpa bagian desimal) sehingga titiknya dapat berarti pemisah ribuan atau desimal (T02).
 */
export interface NumberAmbiguity {
  columns: string[];
  examples: string[];
  /** Pemisah desimal yang dipakai pratinjau (',' = titik dibaca sebagai pemisah ribuan). */
  decimalSeparator: '.' | ',';
  /** true bila pemisah dipilih otomatis (pengguna belum memilih). */
  auto: boolean;
}

export interface ImportPreview {
  columns: ColumnMeta[];
  rows: Scalar[][];
  numberAmbiguity?: NumberAmbiguity;
  /** Opsi CSV hasil deteksi (untuk ditampilkan dan dapat diubah pengguna). */
  csvDetected?: Required<Pick<CsvOptions, 'delimiter' | 'header' | 'decimalSeparator'>> & { dateFormat?: string };
  sheets?: string[];
  warnings: string[];
}

/** Data hasil parse di JavaScript (Excel/JSON/Parquet) yang siap dimasukkan ke DuckDB. */
export interface ParsedTable {
  columns: InferredColumn[];
  rows: unknown[][];
  sheets?: string[];
}

const PREVIEW_ROWS = 50;

let fileCounter = 0;
function virtualName(fileName: string): string {
  fileCounter++;
  return `nusabi_${Date.now().toString(36)}_${fileCounter}_${fileName.replace(/[^\w.]+/g, '_')}`;
}

async function readTextSample(file: Blob, bytes = 64 * 1024): Promise<string> {
  return file.slice(0, bytes).text();
}

export async function describeRelation(engine: QueryEngine, relationSql: string): Promise<ColumnMeta[]> {
  const res = await engine.query(`SELECT column_name, column_type FROM (DESCRIBE ${relationSql})`);
  return res.rows.map(([name, type]) => ({
    name: String(name),
    sqlType: String(type),
    dataType: dataTypeFromSql(String(type)),
  }));
}

/** Kolom bertipe kompleks dicast ke teks agar dapat ditampilkan. */
export function selectListForPreview(columns: ColumnMeta[], alias = ''): string {
  const prefix = alias ? `${alias}.` : '';
  return columns
    .map((c) => {
      const id = `${prefix}${quoteIdent(c.name)}`;
      if (c.dataType === 'other' || /^(DECIMAL|NUMERIC|HUGEINT|UHUGEINT)/i.test(c.sqlType)) {
        const target = /^(DECIMAL|NUMERIC|HUGEINT|UHUGEINT)/i.test(c.sqlType) ? 'DOUBLE' : 'VARCHAR';
        return `CAST(${id} AS ${target}) AS ${quoteIdent(c.name)}`;
      }
      return id;
    })
    .join(', ');
}

// -----------------------------------------------------------------------------
// CSV

export async function previewCsv(engine: ImportEngine, file: File, opts: CsvOptions): Promise<ImportPreview> {
  const name = virtualName(file.name);
  await engine.registerFile(name, file);
  try {
    const sample = await readTextSample(file);
    if (!sample.trim()) throw new ImportError('emptyFile');
    const warnings: string[] = [];
    let delimiter = opts.delimiter;
    let header = opts.header;
    let dateFormat: string | undefined;
    if (delimiter === undefined || header === undefined) {
      try {
        const sniff = await engine.query(
          `SELECT Delimiter, HasHeader, DateFormat FROM sniff_csv(${quoteString(name)}${
            opts.encoding && opts.encoding !== 'utf-8' ? `, encoding = ${quoteString(opts.encoding)}` : ''
          })`,
        );
        const [d, h, df] = sniff.rows[0] ?? [];
        delimiter ??= typeof d === 'string' && d ? d : guessDelimiter(sample);
        header ??= typeof h === 'boolean' ? h : true;
        dateFormat = typeof df === 'string' && df ? df : undefined;
      } catch {
        delimiter ??= guessDelimiter(sample);
        header ??= true;
      }
    }
    let decimalSeparator = opts.decimalSeparator ?? guessDecimalSeparator(sample, delimiter);
    // T02: kolom yang hanya berisi angka seperti "12.500" bermakna ganda. Bila tidak ada angka lain di
    // berkas yang memastikan titik sebagai desimal, berkas berpemisah titik koma (kebiasaan ekspor Excel
    // berbahasa Indonesia) dibaca dengan titik sebagai pemisah ribuan. Pilihan selalu ditampilkan.
    const amb = decimalSeparator === '.' || opts.decimalSeparator !== undefined ? await thousandsAmbiguity(engine, name, { ...opts, delimiter, header }) : null;
    let numberAmbiguity: NumberAmbiguity | undefined;
    if (amb && amb.columns.length) {
      const auto = opts.decimalSeparator === undefined;
      if (auto && !amb.dotDecimalEvidence && delimiter === ';') decimalSeparator = ',';
      numberAmbiguity = { columns: amb.columns, examples: amb.examples, decimalSeparator, auto };
    }
    const effective: CsvOptions = { ...opts, delimiter, header, decimalSeparator };
    const rel = csvReadSql(name, effective);
    let columns: ColumnMeta[];
    try {
      columns = await describeRelation(engine, `SELECT * FROM ${rel}`);
    } catch (e) {
      throw new ImportError('parseFailed', e instanceof Error ? e.message : String(e));
    }
    const res = await engine.query(`SELECT ${selectListForPreview(columns)} FROM ${rel} LIMIT ${PREVIEW_ROWS}`);
    return {
      columns,
      rows: res.rows,
      csvDetected: { delimiter: delimiter!, header: header!, decimalSeparator, dateFormat },
      numberAmbiguity,
      warnings,
    };
  } finally {
    await engine.dropFile(name).catch(() => undefined);
  }
}

const THOUSANDS_ONLY = String.raw`[+-]?[1-9][0-9]{0,2}(\.[0-9]{3})+`;
const SINGLE_GROUP = String.raw`[+-]?[1-9][0-9]{0,2}\.[0-9]{3}`;
const PLAIN_INT = String.raw`[+-]?[0-9]+`;
const DOT_DECIMAL = String.raw`[+-]?[0-9]*\.[0-9]+`;

/**
 * Memeriksa teks mentah setiap kolom CSV: kolom bermakna ganda bila ada nilai "12.500" dan semua
 * nilai tidak kosong berbentuk ribuan bertitik atau bilangan bulat polos. `dotDecimalEvidence`
 * menandai angka desimal bertitik yang tidak mungkin ribuan (mis. "1.5", "0.125", "12.3456").
 */
async function thousandsAmbiguity(
  engine: ImportEngine,
  name: string,
  opts: CsvOptions,
): Promise<{ columns: string[]; examples: string[]; dotDecimalEvidence: boolean } | null> {
  const rel = csvReadSql(name, { ...opts, decimalSeparator: '.' }, { allVarchar: true });
  let cols: ColumnMeta[];
  try {
    cols = (await describeRelation(engine, `SELECT * FROM ${rel}`)).slice(0, 300);
  } catch {
    return null;
  }
  if (!cols.length) return null;
  const parts: string[] = [];
  for (const c of cols) {
    const v = `trim(${quoteIdent(c.name)})`;
    const m = (re: string) => `regexp_full_match(${v}, ${quoteString(re)})`;
    parts.push(
      `count(*) FILTER (WHERE ${v} <> '')`,
      `count(*) FILTER (WHERE ${m(THOUSANDS_ONLY)} OR ${m(PLAIN_INT)})`,
      `count(*) FILTER (WHERE ${m(SINGLE_GROUP)})`,
      `count(*) FILTER (WHERE ${m(DOT_DECIMAL)} AND NOT ${m(THOUSANDS_ONLY)})`,
    );
  }
  let row: Scalar[];
  try {
    row = (await engine.query(`SELECT ${parts.join(', ')} FROM ${rel}`)).rows[0] ?? [];
  } catch {
    return null;
  }
  const columns: string[] = [];
  let dotDecimalEvidence = false;
  cols.forEach((c, i) => {
    const [n, fits, single, dotDec] = [0, 1, 2, 3].map((k) => Number(row[i * 4 + k] ?? 0));
    if (dotDec! > 0) dotDecimalEvidence = true;
    if (n! > 0 && single! > 0 && fits === n) columns.push(c.name);
  });
  if (!columns.length) return { columns, examples: [], dotDecimalEvidence };
  const ex = await engine.query(
    `SELECT DISTINCT v FROM (${columns.map((c) => `SELECT trim(${quoteIdent(c)}) AS v FROM ${rel}`).join(' UNION ALL ')}) WHERE regexp_full_match(v, ${quoteString(SINGLE_GROUP)}) ORDER BY v LIMIT 3`,
  );
  return { columns, examples: ex.rows.map((r) => String(r[0])), dotDecimalEvidence };
}

/**
 * Impor CSV dengan tiga tingkat ketahanan: deteksi tipe dari seluruh file; bila tetap gagal
 * konversi, ulangi dengan semua kolom teks agar tidak ada baris yang hilang diam-diam.
 */
export async function importCsv(
  engine: ImportEngine,
  file: File,
  sqlName: string,
  opts: CsvOptions,
): Promise<{ warnings: string[] }> {
  const name = virtualName(file.name);
  await engine.registerFile(name, file);
  const warnings: string[] = [];
  try {
    const target = quoteIdent(sqlName);
    const attempts: Array<{ sampleAll?: boolean; allVarchar?: boolean }> = [{ sampleAll: true }, { allVarchar: true }];
    let lastError: unknown = null;
    for (const extra of attempts) {
      try {
        await engine.exec(`CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${csvReadSql(name, opts, extra)}`);
        if (extra.allVarchar) warnings.push('csvAllVarchar');
        return { warnings };
      } catch (e) {
        lastError = e;
      }
    }
    throw new ImportError('parseFailed', lastError instanceof Error ? lastError.message : String(lastError));
  } finally {
    await engine.dropFile(name).catch(() => undefined);
  }
}

// -----------------------------------------------------------------------------
// Sumber yang diparse di JavaScript

export function previewParsed(parsed: ParsedTable): ImportPreview {
  return {
    columns: parsed.columns.map((c) => ({ name: c.name, sqlType: sqlTypeForDataType(c.dataType), dataType: c.dataType })),
    rows: parsed.rows.slice(0, PREVIEW_ROWS).map((r) =>
      r.map((v) => {
        if (v === undefined || v === null || v === '') return null;
        if (v instanceof Date) return v.toISOString().slice(0, v.getUTCHours() || v.getUTCMinutes() ? 19 : 10).replace('T', ' ');
        if (typeof v === 'bigint') return Number(v);
        if (typeof v === 'object') return JSON.stringify(v);
        return v as Scalar;
      }),
    ),
    sheets: parsed.sheets,
    warnings: [],
  };
}

const INSERT_BATCH = 100_000;

export async function importParsed(engine: ImportEngine, parsed: ParsedTable, sqlName: string): Promise<void> {
  await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(sqlName)}`);
  if (parsed.rows.length === 0) {
    const cols = parsed.columns.map((c) => `${quoteIdent(c.name)} ${sqlTypeForDataType(c.dataType)}`).join(', ');
    await engine.exec(`CREATE TABLE ${quoteIdent(sqlName)} (${cols || '"Kolom 1" VARCHAR'})`);
    return;
  }
  for (let start = 0; start < parsed.rows.length; start += INSERT_BATCH) {
    const chunk = parsed.rows.slice(start, start + INSERT_BATCH);
    await engine.insertArrow(buildArrowTable(parsed.columns, chunk), sqlName, start === 0);
  }
}

/** Mengubah baris mentah (baris pertama = header bila `header`) menjadi ParsedTable. */
export function rowsToParsed(raw: unknown[][], header: boolean): ParsedTable {
  const width = raw.reduce((w, r) => Math.max(w, r.length), 0);
  const headerRow = header ? (raw[0] ?? []) : [];
  const names = cleanColumnNames(Array.from({ length: width }, (_, i) => (header ? headerRow[i] : `Kolom ${i + 1}`)));
  const body = (header ? raw.slice(1) : raw).filter((r) => r.some((v) => v !== null && v !== undefined && v !== ''));
  const rows = body.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null));
  return { columns: inferColumns(names, rows), rows };
}

// -----------------------------------------------------------------------------
// Metadata & penggantian tipe

export async function tableColumns(engine: QueryEngine, sqlName: string): Promise<ColumnMeta[]> {
  return describeRelation(engine, quoteIdent(sqlName));
}

export async function tableRowCount(engine: QueryEngine, sqlName: string): Promise<number> {
  const r = await engine.query(`SELECT COUNT(*) FROM ${quoteIdent(sqlName)}`);
  return Number(r.rows[0]?.[0] ?? 0);
}

/**
 * Ekspresi konversi tipe yang aman (gagal → NULL), juga dipakai langkah transformasi. `number` (untuk
 * teks ke angka) menetapkan tafsir pemisah ribuan/desimal; tanpa `number` dipakai CAST DuckDB seperti
 * versi sebelumnya agar langkah lama memberi angka yang sama.
 */
export function castExpr(column: string, to: DataType, dateFormat?: string, number?: NumberParse): string {
  const c = quoteIdent(column);
  if (number && (to === 'integer' || to === 'decimal')) return numberParseExpr(column, to, number);
  if ((to === 'date' || to === 'datetime') && dateFormat) {
    const parsed = `TRY_STRPTIME(CAST(${c} AS VARCHAR), ${quoteString(dateFormat)})`;
    return to === 'date' ? `CAST(${parsed} AS DATE)` : parsed;
  }
  if (to === 'boolean') {
    // Terima juga ya/tidak dan 1/0 yang umum di data Indonesia.
    return `CASE lower(trim(CAST(${c} AS VARCHAR))) WHEN 'ya' THEN TRUE WHEN 'tidak' THEN FALSE ELSE TRY_CAST(${c} AS BOOLEAN) END`;
  }
  return `TRY_CAST(${c} AS ${sqlTypeForDataType(to)})`;
}

/** Jumlah nilai non-kosong yang akan menjadi BLANK bila tipe kolom diganti. */
export async function countConversionFailures(
  engine: QueryEngine,
  sqlName: string,
  column: string,
  to: DataType,
  dateFormat?: string,
  number?: NumberParse,
): Promise<{ failures: number; sample: Scalar[] }> {
  const c = quoteIdent(column);
  const where = `${c} IS NOT NULL AND trim(CAST(${c} AS VARCHAR)) <> '' AND (${castExpr(column, to, dateFormat, number)}) IS NULL`;
  const count = await engine.query(`SELECT COUNT(*) FROM ${quoteIdent(sqlName)} WHERE ${where}`);
  const sample = await engine.query(
    `SELECT DISTINCT CAST(${c} AS VARCHAR) FROM ${quoteIdent(sqlName)} WHERE ${where} LIMIT 5`,
  );
  return { failures: Number(count.rows[0]?.[0] ?? 0), sample: sample.rows.map((r) => r[0]!) };
}

/** Statistik bukti format angka kolom teks beserta contoh nilai bertafsir ganda (lihat numbers.ts). */
export async function inspectNumberText(engine: QueryEngine, sqlName: string, column: string): Promise<NumberStats> {
  const q = numberStatsSql(quoteIdent(sqlName), column);
  const r = (await engine.query(q.stats)).rows[0];
  if (!r) return emptyStats();
  const stats = statsFromRow(r);
  for (const scope of ['plain', 'local', 'localParens'] as const) {
    const a = stats.ambiguity[scope];
    if (a.dot) a.examplesDot = (await engine.query(q.examples(scope, 'dot'))).rows.map((x) => String(x[0]));
    if (a.comma) a.examplesComma = (await engine.query(q.examples(scope, 'comma'))).rows.map((x) => String(x[0]));
  }
  return stats;
}

export async function changeColumnType(
  engine: ImportEngine,
  sqlName: string,
  column: string,
  to: DataType,
  dateFormat?: string,
): Promise<void> {
  await engine.exec(
    `ALTER TABLE ${quoteIdent(sqlName)} ALTER ${quoteIdent(column)} SET DATA TYPE ${sqlTypeForDataType(to)} USING ${castExpr(column, to, dateFormat)}`,
  );
}
