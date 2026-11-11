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
import { exactInteger, type QueryEngine } from '../result';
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
    readonly code: 'unsupportedFormat' | 'legacyExcel' | 'emptyFile' | 'parseFailed' | 'noSheets' | 'encoding',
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
  csvDetected?: Required<Pick<CsvOptions, 'delimiter' | 'header' | 'decimalSeparator'>> & { dateFormat?: string; encoding?: CsvOptions['encoding'] };
  sheets?: string[];
  warnings: string[];
}

/** Data hasil parse di JavaScript (Excel/JSON/Parquet) yang siap dimasukkan ke DuckDB. */
export interface ParsedTable {
  columns: InferredColumn[];
  rows: unknown[][];
  sheets?: string[];
  /** Kode peringatan untuk pengguna (mis. `bigIntText:kolom`). */
  warnings?: string[];
}

const PREVIEW_ROWS = 50;

let fileCounter = 0;
function virtualName(fileName: string): string {
  fileCounter++;
  return `nusabi_${Date.now().toString(36)}_${fileCounter}_${fileName.replace(/[^\w.]+/g, '_')}`;
}

async function readTextSample(file: Blob, bytes = 64 * 1024, encoding?: CsvOptions['encoding']): Promise<string> {
  const buf = new Uint8Array(await file.slice(0, bytes).arrayBuffer());
  return new TextDecoder(encoding === 'windows-1252' || encoding === 'latin-1' ? 'windows-1252' : encoding === 'utf-16' ? 'utf-16le' : 'utf-8').decode(buf, { stream: true });
}

/**
 * Menebak encoding berkas teks dari awal berkas (T07): BOM UTF-16, lalu UTF-8 yang sah, selain itu
 * Windows-1252 (ekspor CSV khas Excel Windows; himpunan bagian Latin-1 untuk huruf beraksen).
 */
export async function detectEncoding(file: Blob): Promise<'utf-8' | 'utf-16' | 'windows-1252'> {
  const bytes = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff)) return 'utf-16';
  try {
    // `stream: true` agar karakter multibita yang terpotong di akhir potongan tidak dianggap rusak.
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/**
 * Mendaftarkan berkas CSV ke engine. Windows-1252 didekode di JavaScript lalu didaftarkan sebagai
 * teks UTF-8; opsi yang dikembalikan dipakai untuk `read_csv`.
 */
async function registerCsv(engine: ImportEngine, name: string, file: File, opts: CsvOptions): Promise<CsvOptions> {
  if (opts.encoding !== 'windows-1252') {
    await engine.registerFile(name, file);
    return opts;
  }
  await engine.registerText(name, new TextDecoder('windows-1252').decode(await file.arrayBuffer()));
  return { ...opts, encoding: undefined };
}

/** Galat DuckDB karena byte yang tidak sesuai encoding menjadi pesan yang menuntun ke opsi Encoding (T08). */
export function encodingError(e: unknown, encoding: string): ImportError | null {
  const msg = e instanceof Error ? e.message : String(e);
  if (/not (utf-8|utf-16|latin-1) encoded|invalid unicode|byte sequence mismatch|unicode \(byte sequence/i.test(msg)) return new ImportError('encoding', encoding);
  return null;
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

/** Batas atas BIGINT (2^63, sebagai DOUBLE); kolom DOUBLE yang seluruh nilainya bulat dan melampaui ini berasal dari ID panjang. */
const BIGINT_LIMIT = 2 ** 63;

/**
 * Kolom DOUBLE yang semua nilainya bilangan bulat dan ada yang di luar rentang BIGINT: DuckDB memilih
 * DOUBLE untuk bilangan bulat yang terlalu besar, sehingga digit di luar 15–17 angka penting hilang (T05).
 */
async function hugeIntegerColumns(engine: QueryEngine, relationSql: string, columns: ColumnMeta[]): Promise<string[]> {
  const candidates = columns.filter((c) => /^(DOUBLE|FLOAT|REAL)$/i.test(c.sqlType));
  if (!candidates.length) return [];
  const exprs = candidates.flatMap((c) => {
    const q = quoteIdent(c.name);
    return [`count(*) FILTER (WHERE ${q} IS NOT NULL AND ${q} <> trunc(${q}))`, `max(abs(${q}))`];
  });
  const row = (await engine.query(`SELECT ${exprs.join(', ')} FROM ${relationSql}`)).rows[0] ?? [];
  return candidates.filter((_, i) => Number(row[i * 2] ?? 1) === 0 && Number(row[i * 2 + 1] ?? 0) >= BIGINT_LIMIT).map((c) => c.name);
}

export async function previewCsv(engine: ImportEngine, file: File, requested: CsvOptions, rules = 1): Promise<ImportPreview> {
  const name = virtualName(file.name);
  // Aturan impor 2: encoding ditebak bila pengguna belum memilih, lalu dibekukan di opsi impor.
  const detectedEncoding = rules >= 2 && requested.encoding === undefined ? await detectEncoding(file) : undefined;
  const chosenEncoding = requested.encoding ?? detectedEncoding;
  const opts = await registerCsv(engine, name, file, { ...requested, encoding: chosenEncoding === 'utf-8' ? undefined : chosenEncoding });
  try {
    const sample = await readTextSample(file, undefined, chosenEncoding);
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
    let rel = csvReadSql(name, effective);
    let columns: ColumnMeta[];
    try {
      columns = await describeRelation(engine, `SELECT * FROM ${rel}`);
      if (rules >= 2) {
        // Pratinjau memeriksa 100 ribu baris pertama; impor memeriksa seluruh berkas.
        const huge = await hugeIntegerColumns(engine, `(SELECT * FROM ${rel} LIMIT 100000)`, columns);
        if (huge.length) {
          rel = csvReadSql(name, effective, { types: Object.fromEntries(huge.map((c) => [c, 'VARCHAR'])) });
          columns = await describeRelation(engine, `SELECT * FROM ${rel}`);
          warnings.push(`bigIntText:${huge.join(', ')}`);
        }
      }
    } catch (e) {
      throw encodingError(e, chosenEncoding ?? 'utf-8') ?? new ImportError('parseFailed', e instanceof Error ? e.message : String(e));
    }
    let res;
    try {
      res = await engine.query(`SELECT ${selectListForPreview(columns)} FROM ${rel} LIMIT ${PREVIEW_ROWS}`);
    } catch (e) {
      throw encodingError(e, chosenEncoding ?? 'utf-8') ?? e;
    }
    return {
      columns,
      rows: res.rows,
      csvDetected: { delimiter: delimiter!, header: header!, decimalSeparator, dateFormat, ...(detectedEncoding && detectedEncoding !== 'utf-8' ? { encoding: detectedEncoding } : {}) },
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
  rules = 1,
): Promise<{ warnings: string[] }> {
  const name = virtualName(file.name);
  const requested = opts;
  opts = await registerCsv(engine, name, file, opts);
  const warnings: string[] = [];
  try {
    const target = quoteIdent(sqlName);
    const attempts: Array<{ sampleAll?: boolean; allVarchar?: boolean }> = [{ sampleAll: true }, { allVarchar: true }];
    let lastError: unknown = null;
    for (const extra of attempts) {
      try {
        await engine.exec(`CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${csvReadSql(name, opts, extra)}`);
        if (extra.allVarchar) warnings.push('csvAllVarchar');
        else if (rules >= 2) {
          // Aturan impor 2 (T05): bilangan bulat di luar BIGINT dibaca ulang sebagai teks agar digitnya tetap.
          const huge = await hugeIntegerColumns(engine, target, await tableColumns(engine, sqlName));
          if (huge.length) {
            const types = Object.fromEntries(huge.map((c) => [c, 'VARCHAR']));
            await engine.exec(`CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${csvReadSql(name, opts, { ...extra, types })}`);
            // Hanya kolom yang teksnya memang digit bilangan bulat (bukan mis. notasi ilmiah "1e20") tetap teks.
            const kept: string[] = [];
            for (const c of huge) {
              const q = quoteIdent(c);
              const bad = await engine.query(`SELECT count(*) FROM ${target} WHERE trim(${q}) <> '' AND NOT regexp_full_match(trim(${q}), '[+-]?[0-9]+')`);
              if (Number(bad.rows[0]?.[0] ?? 0) > 0) await engine.exec(`ALTER TABLE ${target} ALTER ${q} SET DATA TYPE DOUBLE USING TRY_CAST(${q} AS DOUBLE)`);
              else kept.push(c);
            }
            if (kept.length) warnings.push(`bigIntText:${kept.join(', ')}`);
          }
        }
        return { warnings };
      } catch (e) {
        lastError = e;
      }
    }
    throw encodingError(lastError, requested.encoding ?? 'utf-8') ?? new ImportError('parseFailed', lastError instanceof Error ? lastError.message : String(lastError));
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
        if (typeof v === 'bigint') return exactInteger(v);
        if (typeof v === 'object') return JSON.stringify(v);
        return v as Scalar;
      }),
    ),
    sheets: parsed.sheets,
    warnings: parsed.warnings ?? [],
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
