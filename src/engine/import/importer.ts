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
import { AUTO_DATE_CANDIDATES, csvReadSql, EXCEL_SERIAL_FORMAT, guessDecimalSeparator, guessDelimiter, MONTH_NAME_FORMAT } from './csv';
import { buildArrowTable, cleanColumnNames, inferColumns, type InferredColumn } from './infer';
import { detectHeaderRow, detectTotalRow, TOTAL_LABEL } from './layout';
import { emptyStats, numberParseExpr, numberStatsSql, statsFromRow, type NumberParse, type NumberStats } from './numbers';

/** Kemampuan engine yang dibutuhkan proses impor (diimplementasikan browser & test). */
export interface ImportEngine extends QueryEngine {
  exec(sql: string): Promise<void>;
  /** Opsional: perintah yang dapat dibatalkan (browser). Tanpa ini, `exec` dipakai. */
  execCancellable?(sql: string, signal: AbortSignal): Promise<void>;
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

/** Tata letak lembar yang dipakai pratinjau (T09). */
export interface SheetLayout {
  /** Nomor baris header (mulai 1). */
  headerRow: number;
  /** true bila nomor baris header hasil deteksi (pengguna belum memilih). */
  detectedHeader: boolean;
  /** Baris total terakhir yang terverifikasi, beserta apakah dilewati. */
  totalRow: { label: string; columns: string[]; skipped: boolean } | null;
  /** Kolom tanpa nama yang seluruhnya kosong dan tidak diimpor. */
  droppedColumns: string[];
}

export interface ImportPreview {
  columns: ColumnMeta[];
  rows: Scalar[][];
  numberAmbiguity?: NumberAmbiguity;
  layout?: SheetLayout;
  /** Opsi CSV hasil deteksi (untuk ditampilkan dan dapat diubah pengguna). */
  csvDetected?: Required<Pick<CsvOptions, 'delimiter' | 'header' | 'decimalSeparator'>> & Pick<CsvOptions, 'dateFormat' | 'encoding' | 'skipRows' | 'skipTotalRow'>;
  sheets?: string[];
  hiddenSheets?: string[];
  warnings: string[];
}

/** Data hasil parse di JavaScript (Excel/JSON/Parquet) yang siap dimasukkan ke DuckDB. */
export interface ParsedTable {
  columns: InferredColumn[];
  rows: unknown[][];
  sheets?: string[];
  /** Sheet yang tersembunyi di Excel (ditandai di daftar sheet, T14). */
  hiddenSheets?: string[];
  layout?: SheetLayout;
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

/** 50 baris pertama CSV sebagai teks mentah (tanpa header) untuk deteksi baris header (T09). */
async function rawHead(engine: QueryEngine, name: string, opts: CsvOptions): Promise<unknown[][]> {
  const args = [quoteString(name), 'header = false', 'all_varchar = true', 'null_padding = true', 'auto_detect = true'];
  if (opts.delimiter) args.push(`delim = ${quoteString(opts.delimiter)}`);
  if (opts.encoding && opts.encoding !== 'utf-8') args.push(`encoding = ${quoteString(opts.encoding)}`);
  try {
    return (await engine.query(`SELECT * FROM read_csv(${args.join(', ')}) LIMIT 50`)).rows;
  } catch {
    return [];
  }
}

/** Sel pertama yang tidak kosong pada baris terakhir berkas teks (pemeriksaan murah sebelum verifikasi SQL). */
async function lastLineLabel(file: Blob, delimiter: string, encoding?: CsvOptions['encoding']): Promise<string | null> {
  const tail = file.slice(Math.max(0, file.size - 16 * 1024));
  const buf = new Uint8Array(await tail.arrayBuffer());
  const text = new TextDecoder(encoding === 'windows-1252' || encoding === 'latin-1' ? 'windows-1252' : encoding === 'utf-16' ? 'utf-16le' : 'utf-8').decode(buf);
  const line = text.split(/\r?\n/).filter((l) => l.trim()).pop();
  if (!line) return null;
  const cell = line.split(delimiter).map((c) => c.trim().replace(/^"(.*)"$/, '$1')).find((c) => c !== '');
  return cell ?? null;
}

/**
 * Baris terakhir tabel adalah baris total bila sel pertamanya diawali kata total/jumlah dan setiap angka
 * di baris itu sama dengan jumlah kolomnya pada baris-baris sebelumnya (urutan = urutan berkas).
 */
export async function verifyTotalRow(engine: QueryEngine, sqlName: string): Promise<{ label: string; columns: string[] } | null> {
  const t = quoteIdent(sqlName);
  const cols = await tableColumns(engine, sqlName);
  const last = (await engine.query(`SELECT * FROM ${t} WHERE rowid = (SELECT max(rowid) FROM ${t})`)).rows[0];
  if (!last) return null;
  const first = last.find((v) => v !== null && v !== '');
  if (typeof first !== 'string' || !TOTAL_LABEL.test(first.trim())) return null;
  const numeric = cols.map((c, i) => ({ c, i })).filter(({ c, i }) => (c.dataType === 'integer' || c.dataType === 'decimal') && last[i] !== null);
  if (!numeric.length) return null;
  const sums = (
    await engine.query(
      `SELECT ${numeric.map(({ c }) => `sum(${quoteIdent(c.name)}) FILTER (WHERE rowid < (SELECT max(rowid) FROM ${t}))`).join(', ')} FROM ${t}`,
    )
  ).rows[0]!;
  const ok = numeric.every(({ i }, k) => {
    const a = Number(sums[k]);
    const b = Number(last[i]);
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  });
  return ok ? { label: first.trim(), columns: numeric.map(({ c }) => c.name) } : null;
}

/**
 * Kolom TIMESTAMP yang teks mentahnya seluruhnya tanggal tanpa jam (yyyy-mm-dd). DuckDB memilih
 * TIMESTAMP untuk kolom ISO bila berkas juga memakai format tanggal lain (mis. dd/mm/yyyy) sebagai
 * format tanggal berkas (T12). `limit` membatasi baris yang diperiksa (pratinjau).
 */
async function dateOnlyTimestampColumns(engine: QueryEngine, name: string, opts: CsvOptions, columns: ColumnMeta[], limit?: number): Promise<string[]> {
  const candidates = columns.filter((c) => /^TIMESTAMP/i.test(c.sqlType));
  if (!candidates.length) return [];
  const raw = `(SELECT * FROM ${csvReadSql(name, opts, { allVarchar: true })}${limit ? ` LIMIT ${limit}` : ''})`;
  const exprs = candidates.map((c) => {
    const v = `trim(${quoteIdent(c.name)})`;
    return `count(*) FILTER (WHERE ${v} <> '' AND NOT regexp_full_match(${v}, '[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}'))`;
  });
  try {
    const row = (await engine.query(`SELECT ${exprs.join(', ')} FROM ${raw}`)).rows[0] ?? [];
    return candidates.filter((_, i) => Number(row[i] ?? 1) === 0).map((c) => c.name);
  } catch {
    return [];
  }
}

export async function previewCsv(engine: ImportEngine, file: File, requested: CsvOptions, rules = 1): Promise<ImportPreview> {
  const name = virtualName(file.name);
  // Aturan impor 2: encoding ditebak bila pengguna belum memilih, lalu dibekukan di opsi impor.
  const detectedEncoding = rules >= 2 && requested.encoding === undefined ? await detectEncoding(file) : undefined;
  const chosenEncoding = requested.encoding ?? detectedEncoding;
  let opts = await registerCsv(engine, name, file, { ...requested, encoding: chosenEncoding === 'utf-8' ? undefined : chosenEncoding });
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
    // T09: judul laporan di atas baris header (ekspor Excel) dilewati bila terdeteksi.
    let skipRows = opts.skipRows;
    let detectedHeaderRow = false;
    if (rules >= 2 && skipRows === undefined && opts.header !== false) {
      const h = detectHeaderRow(await rawHead(engine, name, { ...opts, delimiter }));
      if (h > 0) {
        skipRows = h;
        header = true;
        detectedHeaderRow = true;
        try {
          const df = (await engine.query(`SELECT DateFormat FROM sniff_csv(${quoteString(name)}, delim = ${quoteString(delimiter!)}, skip = ${h}, header = true)`)).rows[0]?.[0];
          dateFormat = typeof df === 'string' && df ? df : undefined;
        } catch {
          // Format tanggal tetap dari deteksi awal.
        }
      }
    }
    opts = { ...opts, ...(skipRows !== undefined ? { skipRows } : {}) };
    let decimalSeparator = opts.decimalSeparator ?? guessDecimalSeparator(sample, delimiter);
    // T02: kolom yang hanya berisi angka seperti "12.500" bermakna ganda. Bila tidak ada angka lain di
    // berkas yang memastikan titik sebagai desimal, berkas berpemisah titik koma (kebiasaan ekspor Excel
    // berbahasa Indonesia) dibaca dengan titik sebagai pemisah ribuan. Pilihan selalu ditampilkan.
    const amb =
      decimalSeparator === '.' || opts.decimalSeparator !== undefined
        ? await thousandsAmbiguity(engine, name, { ...opts, delimiter, header }, opts.decimalSeparator === undefined && delimiter === ';')
        : null;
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
        const dates = await dateOnlyTimestampColumns(engine, name, effective, columns, 100000);
        if (huge.length || dates.length) {
          rel = csvReadSql(name, effective, { types: Object.fromEntries(huge.map((c) => [c, 'VARCHAR'])) });
          // Tanggal tanpa jam di-cast sesudah dibaca (opsi dateformat berkas berlaku untuk kolom lain).
          if (dates.length) rel = `(SELECT * REPLACE (${dates.map((c) => `CAST(${quoteIdent(c)} AS DATE) AS ${quoteIdent(c)}`).join(', ')}) FROM ${rel})`;
          columns = await describeRelation(engine, `SELECT * FROM ${rel}`);
          if (huge.length) warnings.push(`bigIntText:${huge.join(', ')}`);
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
    // T09: baris total terakhir yang terverifikasi ditawarkan untuk dilewati (bawaan aturan impor 2).
    let layout: SheetLayout | undefined;
    let skipTotalRow = opts.skipTotalRow;
    if (rules >= 2 || skipTotalRow !== undefined) {
      let total: { label: string; columns: string[] } | null = null;
      const label = await lastLineLabel(file, delimiter!, chosenEncoding);
      if (label && TOTAL_LABEL.test(label)) {
        const tmp = `__nusabi_pratinjau_${fileCounter}`;
        try {
          await engine.exec(`CREATE OR REPLACE TEMP TABLE ${quoteIdent(tmp)} AS SELECT * FROM ${rel}`);
          total = await verifyTotalRow(engine, tmp);
        } finally {
          await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(tmp)}`).catch(() => undefined);
        }
      }
      if (rules >= 2 && skipTotalRow === undefined && total) skipTotalRow = true;
      layout = {
        headerRow: (opts.skipRows ?? 0) + 1,
        detectedHeader: detectedHeaderRow,
        totalRow: total ? { ...total, skipped: !!skipTotalRow } : null,
        droppedColumns: [],
      };
    }
    return {
      columns,
      rows: res.rows,
      layout,
      csvDetected: {
        delimiter: delimiter!,
        header: header!,
        decimalSeparator,
        dateFormat,
        ...(detectedEncoding && detectedEncoding !== 'utf-8' ? { encoding: detectedEncoding } : {}),
        ...(detectedHeaderRow ? { skipRows: opts.skipRows } : {}),
        ...(layout?.totalRow && skipTotalRow !== undefined ? { skipTotalRow } : {}),
      },
      numberAmbiguity,
      warnings,
    };
  } finally {
    await engine.dropFile(name).catch(() => undefined);
  }
}

const THOUSANDS_ONLY = String.raw`[+-]?[1-9][0-9]{0,2}(\.[0-9]{3})+`;
const SINGLE_GROUP = String.raw`[+-]?[1-9][0-9]{0,2}\.[0-9]{3}`;
/** Ribuan bertitik tanpa desimal atau bilangan bulat polos. */
const FITS = String.raw`[+-]?([0-9]+|[1-9][0-9]{0,2}(\.[0-9]{3})+)`;
const DOT_DECIMAL = String.raw`[+-]?[0-9]*\.[0-9]+`;
const AMBIGUITY_SAMPLE = 100_000;

/**
 * Memeriksa teks mentah setiap kolom CSV: kolom bermakna ganda bila ada nilai "12.500" dan semua
 * nilai tidak kosong berbentuk ribuan bertitik atau bilangan bulat polos. `dotDecimalEvidence`
 * menandai angka desimal bertitik yang tidak mungkin ribuan (mis. "1.5", "0.125", "12.3456").
 *
 * Hasilnya persis untuk seluruh berkas, tetapi dihitung bertahap agar pratinjau berkas besar tetap
 * cepat: 100 ribu baris pertama menyingkirkan kolom yang sudah memuat nilai lain (kolom itu pasti
 * tidak bermakna ganda), lalu hanya kolom sisanya yang dipindai sampai akhir berkas. Bukti desimal
 * bertitik di kolom lain hanya dicari sampai akhir berkas bila menentukan bawaan (`needEvidence`).
 */
async function thousandsAmbiguity(
  engine: ImportEngine,
  name: string,
  opts: CsvOptions,
  needEvidence: boolean,
): Promise<{ columns: string[]; examples: string[]; dotDecimalEvidence: boolean } | null> {
  const rel = csvReadSql(name, { ...opts, decimalSeparator: '.' }, { allVarchar: true });
  let cols: string[];
  try {
    cols = (await describeRelation(engine, `SELECT * FROM ${rel}`)).slice(0, 300).map((c) => c.name);
  } catch {
    return null;
  }
  if (!cols.length) return null;
  const v = (c: string) => `trim(${quoteIdent(c)})`;
  const m = (c: string, re: string) => `regexp_full_match(${v(c)}, ${quoteString(re)})`;
  const nonFit = (c: string) => `count(*) FILTER (WHERE ${v(c)} <> '' AND NOT ${m(c, FITS)})`;
  const single = (c: string) => `count(*) FILTER (WHERE contains(${v(c)}, '.') AND ${m(c, SINGLE_GROUP)})`;
  const dotDec = (c: string) => `count(*) FILTER (WHERE contains(${v(c)}, '.') AND ${m(c, DOT_DECIMAL)} AND NOT ${m(c, THOUSANDS_ONLY)})`;
  const counts = async (from: string, parts: string[]) => ((await engine.query(`SELECT ${parts.join(', ')} FROM ${from}`)).rows[0] ?? []).map((x) => Number(x ?? 0));
  const sample = `(SELECT * FROM ${rel} LIMIT ${AMBIGUITY_SAMPLE})`;
  try {
    // Tahap 1: sampel awal.
    const first = await counts(sample, ['count(*)', ...cols.flatMap((c) => [nonFit(c), single(c), dotDec(c)])]);
    const whole = first[0]! < AMBIGUITY_SAMPLE;
    let evidence = cols.some((_, i) => first[1 + i * 3 + 2]! > 0);
    const candidates = cols.filter((_, i) => first[1 + i * 3]! === 0);
    let ambiguous = candidates.filter((c) => first[1 + cols.indexOf(c) * 3 + 1]! > 0);
    if (!whole && candidates.length) {
      // Tahap 2: kolom kandidat sampai akhir berkas.
      const withEvidence = needEvidence && !evidence;
      const full = await counts(rel, candidates.flatMap((c) => [nonFit(c), single(c), ...(withEvidence ? [dotDec(c)] : [])]));
      const step = withEvidence ? 3 : 2;
      ambiguous = candidates.filter((_, i) => full[i * step]! === 0 && full[i * step + 1]! > 0);
      if (withEvidence) evidence = candidates.some((_, i) => full[i * step + 2]! > 0);
      // Tahap 3: bukti desimal bertitik di kolom lain, hanya bila menentukan bawaan.
      if (needEvidence && !evidence && ambiguous.length) {
        const others = cols.filter((c) => !ambiguous.includes(c));
        if (others.length) evidence = (await counts(rel, others.map(dotDec))).some((n) => n > 0);
      }
    }
    if (!ambiguous.length) return { columns: [], examples: [], dotDecimalEvidence: evidence };
    const examples = async (from: string) =>
      (
        await engine.query(
          `SELECT DISTINCT v FROM (${ambiguous.map((c) => `SELECT ${v(c)} AS v FROM ${from}`).join(' UNION ALL ')}) WHERE regexp_full_match(v, ${quoteString(SINGLE_GROUP)}) ORDER BY v LIMIT 3`,
        )
      ).rows.map((r) => String(r[0]));
    let ex = await examples(sample);
    if (!ex.length && !whole) ex = await examples(rel);
    return { columns: ambiguous, examples: ex, dotDecimalEvidence: evidence };
  } catch {
    return null;
  }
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
  signal?: AbortSignal,
): Promise<{ warnings: string[] }> {
  const name = virtualName(file.name);
  const requested = opts;
  const run = (sql: string) => (signal && engine.execCancellable ? engine.execCancellable(sql, signal) : engine.exec(sql));
  opts = await registerCsv(engine, name, file, opts);
  const warnings: string[] = [];
  try {
    const target = quoteIdent(sqlName);
    const attempts: Array<{ sampleAll?: boolean; allVarchar?: boolean }> = [{ sampleAll: true }, { allVarchar: true }];
    let lastError: unknown = null;
    for (const extra of attempts) {
      try {
        await run(`CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${csvReadSql(name, opts, extra)}`);
        if (extra.allVarchar) warnings.push('csvAllVarchar');
        else if (rules >= 2) {
          // Aturan impor 2 (T05): bilangan bulat di luar BIGINT dibaca ulang sebagai teks agar digitnya tetap.
          const huge = await hugeIntegerColumns(engine, target, await tableColumns(engine, sqlName));
          if (huge.length) {
            const types = Object.fromEntries(huge.map((c) => [c, 'VARCHAR']));
            await run(`CREATE OR REPLACE TABLE ${target} AS SELECT * FROM ${csvReadSql(name, opts, { ...extra, types })}`);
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
          // T12: kolom TIMESTAMP yang seluruh teksnya tanggal tanpa jam menjadi DATE.
          for (const c of await dateOnlyTimestampColumns(engine, name, opts, await tableColumns(engine, sqlName))) {
            await engine.exec(`ALTER TABLE ${target} ALTER ${quoteIdent(c)} SET DATA TYPE DATE USING CAST(${quoteIdent(c)} AS DATE)`);
          }
        }
        if (requested.skipTotalRow) {
          // Baris total hanya dibuang bila tetap terverifikasi pada data yang dibaca sekarang (T09).
          const total = await verifyTotalRow(engine, sqlName);
          if (total) {
            await engine.exec(`DELETE FROM ${target} WHERE rowid = (SELECT max(rowid) FROM ${target})`);
            warnings.push(`totalRowSkipped:${total.label}`);
          } else warnings.push('totalRowKept');
        }
        return { warnings };
      } catch (e) {
        if (signal?.aborted) throw e;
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
    hiddenSheets: parsed.hiddenSheets,
    layout: parsed.layout,
    warnings: parsed.warnings ?? [],
  };
}

const INSERT_BATCH = 100_000;

export async function importParsed(engine: ImportEngine, parsed: ParsedTable, sqlName: string, signal?: AbortSignal): Promise<void> {
  await engine.exec(`DROP TABLE IF EXISTS ${quoteIdent(sqlName)}`);
  if (parsed.rows.length === 0) {
    const cols = parsed.columns.map((c) => `${quoteIdent(c.name)} ${sqlTypeForDataType(c.dataType)}`).join(', ');
    await engine.exec(`CREATE TABLE ${quoteIdent(sqlName)} (${cols || '"Kolom 1" VARCHAR'})`);
    return;
  }
  for (let start = 0; start < parsed.rows.length; start += INSERT_BATCH) {
    if (signal?.aborted) throw new DOMException('Dibatalkan', 'AbortError');
    const chunk = parsed.rows.slice(start, start + INSERT_BATCH);
    await engine.insertArrow(buildArrowTable(parsed.columns, chunk), sqlName, start === 0);
  }
}

export interface LayoutOptions {
  /** Nomor baris header (mulai 1) yang dipilih/dibekukan. */
  headerRow?: number;
  skipTotalRow?: boolean;
  /** Aturan impor 2: deteksi baris header, baris total, dan kolom kosong tanpa nama. */
  detect?: boolean;
}

/**
 * Mengubah baris mentah menjadi ParsedTable. Tanpa `opts` (aturan impor 1) baris pertama adalah header
 * bila `header`, seperti versi sebelumnya. Dengan `detect`, judul di atas header, baris total yang
 * terverifikasi, dan kolom kosong tanpa nama dikenali (T09) dan dilaporkan di `layout`.
 */
export function rowsToParsed(raw: unknown[][], header: boolean, opts: LayoutOptions = {}): ParsedTable {
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  const start = header ? (opts.headerRow !== undefined ? Math.max(0, Math.floor(opts.headerRow) - 1) : opts.detect ? detectHeaderRow(raw) : 0) : 0;
  const from = raw.slice(start);
  const width = from.reduce((w, r) => Math.max(w, r.length), 0);
  const headerCells = header ? (from[0] ?? []) : [];
  let names = cleanColumnNames(Array.from({ length: width }, (_, i) => (header ? headerCells[i] : `Kolom ${i + 1}`)));
  const body = (header ? from.slice(1) : from).filter((r) => r.some((v) => !empty(v)));
  let rows = body.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? null));
  if (!opts.detect && opts.headerRow === undefined && opts.skipTotalRow === undefined) return { columns: inferColumns(names, rows), rows };

  const total = detectTotalRow(names, rows);
  const skipTotal = !!total && (opts.skipTotalRow ?? !!opts.detect);
  if (total && skipTotal) rows = rows.filter((_, i) => i !== total.index);
  const dropped: string[] = [];
  if (opts.detect && header) {
    const keep = names.map((_, i) => !empty(headerCells[i]) || rows.some((r) => !empty(r[i])));
    names.forEach((n, i) => !keep[i] && dropped.push(n));
    if (dropped.length) {
      names = names.filter((_, i) => keep[i]);
      rows = rows.map((r) => r.filter((_, i) => keep[i]));
    }
  }
  const layout: SheetLayout = {
    headerRow: start + 1,
    detectedHeader: opts.headerRow === undefined,
    totalRow: total ? { label: total.label, columns: total.columns, skipped: skipTotal } : null,
    droppedColumns: dropped,
  };
  return { columns: inferColumns(names, rows), rows, layout };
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
  if ((to === 'date' || to === 'datetime') && dateFormat === MONTH_NAME_FORMAT) {
    const parsed = `TRY_STRPTIME(${monthNamesToNumbers(`CAST(${c} AS VARCHAR)`)}, '%d %m %Y')`;
    return to === 'date' ? `CAST(${parsed} AS DATE)` : parsed;
  }
  if ((to === 'date' || to === 'datetime') && dateFormat === EXCEL_SERIAL_FORMAT) {
    // Serial Excel (sistem 1900, dengan koreksi tahun kabisat 1900 seperti Excel): hari sejak 30-12-1899.
    const v = `trim(CAST(${c} AS VARCHAR))`;
    const n = `TRY_CAST(${v} AS DOUBLE)`;
    const ok = `regexp_full_match(${v}, '[0-9]+([.][0-9]+)?') AND ${n} BETWEEN 1 AND 2958465`;
    return to === 'date'
      ? `(CASE WHEN ${ok} THEN CAST(DATE '1899-12-30' + CAST(floor(${n}) AS INTEGER) AS DATE) END)`
      : `(CASE WHEN ${ok} THEN TIMESTAMP '1899-12-30 00:00:00' + to_milliseconds(CAST(round(${n} * 86400000) AS BIGINT)) END)`;
  }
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

const MONTHS: Array<[string, string]> = [
  ['januari|january|jan', '01'],
  ['februari|february|pebruari|feb|peb', '02'],
  ['maret|march|mar', '03'],
  ['april|apr', '04'],
  ['mei|may', '05'],
  ['juni|june|jun', '06'],
  ['juli|july|jul', '07'],
  ['agustus|august|agu|agt|aug', '08'],
  ['september|sept|sep', '09'],
  ['oktober|october|okt|oct', '10'],
  ['november|nopember|nov|nop', '11'],
  ['desember|december|des|dec', '12'],
];

/** "12 Januari 2024" / "12-Jan-2024" → "12 01 2024" (nama bulan Indonesia/Inggris, tidak peka huruf). */
function monthNamesToNumbers(text: string): string {
  let x = `regexp_replace(lower(trim(${text})), '[^0-9a-z]+', ' ', 'g')`;
  for (const [names, num] of MONTHS) x = `regexp_replace(${x}, '\\b(${names})\\b', '${num}', 'g')`;
  return x;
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

/**
 * Format tanggal otomatis untuk Ubah tipe teks ke tanggal (T13): kandidat pertama yang membaca semua
 * nilai, selain itu kandidat dengan kegagalan paling sedikit (CAST ISO bila seri). Serial Excel hanya
 * dipertimbangkan bila semua nilai bilangan bulat antara 18264 dan 73050 (tahun 1950 sampai 2099), agar
 * kode atau jumlah biasa tidak dibaca sebagai tanggal.
 */
export async function chooseDateFormat(engine: QueryEngine, sqlName: string, column: string, to: DataType): Promise<string | undefined> {
  const c = quoteIdent(column);
  let best: { format: string | undefined; failures: number } | null = null;
  const meta = (await tableColumns(engine, sqlName)).find((x) => x.name === column);
  const numeric = meta?.dataType === 'integer' || meta?.dataType === 'decimal';
  for (const format of numeric ? [undefined, EXCEL_SERIAL_FORMAT] : AUTO_DATE_CANDIDATES) {
    if (format === EXCEL_SERIAL_FORMAT) {
      const v = `trim(CAST(${c} AS VARCHAR))`;
      const r = await engine.query(
        `SELECT count(*) FROM ${quoteIdent(sqlName)} WHERE ${c} IS NOT NULL AND ${v} <> '' AND NOT (regexp_full_match(${v}, '[0-9]+') AND TRY_CAST(${v} AS INTEGER) BETWEEN 18264 AND 73050)`,
      );
      if (Number(r.rows[0]?.[0] ?? 1) > 0) continue;
    }
    const { failures } = await countConversionFailures(engine, sqlName, column, to, format);
    if (failures === 0) return format;
    if (!best || failures < best.failures) best = { format, failures };
  }
  return best?.format;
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
