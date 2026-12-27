import { openAsBlob } from 'node:fs';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { BIGINT, BOOLEAN, DATE, DOUBLE, DuckDBDataChunk, DuckDBDateValue, DuckDBTimestampValue, DuckDBTimeValue, TIME, TIMESTAMP, VARCHAR, type DuckDBType, type DuckDBValue } from '@duckdb/node-api';
import { DataType, tableFromIPC, TimeUnit, type Table, type Vector } from 'apache-arrow';
import { detectFormat, importCsv, importParsed, previewCsv, type ImportEngine } from '../../src/engine/import/importer';
import { parseExcel, parseJson, parseParquet } from '../../src/engine/import/sources';
import { quoteIdent, quoteString } from '../../src/engine/sql';
import { IMPORT_RULES, type DataSource } from '../../src/model/types';
import type { NativeDb } from './native';

/**
 * Berkas di komputer server dibaca dengan aturan impor yang sama seperti di browser (pemisah desimal, judul di atas tabel,
 * baris total, tanggal), karena kodenya memang kode yang sama. Yang berbeda hanya cara berkas sampai ke mesin.
 */

const CHUNK = 2048;
const MICROS: Record<TimeUnit, (v: bigint) => bigint> = {
  [TimeUnit.SECOND]: (v) => v * 1_000_000n,
  [TimeUnit.MILLISECOND]: (v) => v * 1000n,
  [TimeUnit.MICROSECOND]: (v) => v,
  [TimeUnit.NANOSECOND]: (v) => v / 1000n,
};

/** Tipe DuckDB dan cara membaca satu nilai dari sebuah kolom Arrow. */
function arrowColumn(vector: Vector): { type: DuckDBType; read(i: number): DuckDBValue } {
  const t = vector.type as DataType;
  const get = (i: number) => vector.get(i) as unknown;
  if (DataType.isInt(t)) return { type: BIGINT, read: (i) => (get(i) === null ? null : BigInt(get(i) as number | bigint)) };
  if (DataType.isFloat(t)) return { type: DOUBLE, read: (i) => get(i) as number | null };
  if (DataType.isDecimal(t)) return { type: DOUBLE, read: (i) => (get(i) === null ? null : Number(String(get(i))) / 10 ** t.scale) };
  if (DataType.isBool(t)) return { type: BOOLEAN, read: (i) => get(i) as boolean | null };
  if (DataType.isDate(t)) return { type: DATE, read: (i) => (get(i) === null ? null : new DuckDBDateValue(Math.floor(Number(get(i)) / 86_400_000))) };
  if (DataType.isTimestamp(t) || (DataType.isTime(t) && t.bitWidth === 64)) {
    // Nilai 64-bit dibaca langsung dari larik aslinya, karena `get` membulatkannya ke milidetik.
    const starts: number[] = [];
    let total = 0;
    for (const d of vector.data) {
      starts.push(total);
      total += d.length;
    }
    const raw = (i: number) => {
      const k = starts.findLastIndex((s) => s <= i);
      return (vector.data[k]!.values as unknown as BigInt64Array)[i - starts[k]!]!;
    };
    const stamp = DataType.isTimestamp(t);
    return { type: stamp ? TIMESTAMP : TIME, read: (i) => (get(i) === null ? null : stamp ? new DuckDBTimestampValue(MICROS[t.unit](raw(i))) : new DuckDBTimeValue(MICROS[t.unit](raw(i)))) };
  }
  return { type: VARCHAR, read: (i) => (get(i) === null || get(i) === undefined ? null : typeof get(i) === 'object' ? JSON.stringify(get(i)) : String(get(i))) };
}

/** Tabel Arrow (hasil baca Excel, JSON, atau data yang tertanam di laporan) menjadi tabel DuckDB. */
export async function loadArrow(db: NativeDb, name: string, table: Table, create = true): Promise<void> {
  const columns = table.schema.fields.map((f, i) => ({ name: f.name, ...arrowColumn(table.getChildAt(i)!) }));
  if (create) await db.exec(`CREATE OR REPLACE TABLE ${quoteIdent(name)} (${columns.map((c) => `${quoteIdent(c.name)} ${c.type.toString()}`).join(', ')})`);
  const appender = await db.connection.createAppender(name);
  try {
    for (let from = 0; from < table.numRows; from += CHUNK) {
      const n = Math.min(CHUNK, table.numRows - from);
      const chunk = DuckDBDataChunk.create(columns.map((c) => c.type), n);
      columns.forEach((c, i) => chunk.setColumnValues(i, Array.from({ length: n }, (_, r) => c.read(from + r))));
      appender.appendDataChunk(chunk);
    }
  } finally {
    appender.closeSync();
  }
}

export const loadIpc = (db: NativeDb, name: string, ipc: Uint8Array) => loadArrow(db, name, tableFromIPC(ipc));

const paths = new WeakMap<Blob, string>();

/** Berkas di disk sebagai `File`; isinya tidak disalin ke memori. */
export async function fileAt(path: string): Promise<File> {
  const file = new File([await openAsBlob(path)], basename(path));
  paths.set(file, resolve(path));
  return file;
}

/** Mesin impor untuk satu pemuatan; berkas sementaranya dihapus sesudah selesai. */
async function withImportEngine<T>(db: NativeDb, run: (engine: ImportEngine) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'nusabi-impor-'));
  await db.exec(`SET file_search_path = ${quoteString(dir)}`);
  try {
    return await run({
      query: db.query,
      exec: db.exec,
      registerFile: async (name, file) => {
        const path = paths.get(file);
        if (path) await symlink(path, join(dir, name));
        else await writeFile(join(dir, name), new Uint8Array(await file.arrayBuffer()));
      },
      registerText: (name, text) => writeFile(join(dir, name), text),
      dropFile: (name) => rm(join(dir, name), { force: true }),
      insertArrow: (table, name, create) => loadArrow(db, name, table, create),
    });
  } finally {
    await db.exec(`RESET file_search_path`);
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Memuat sebuah berkas ke tabel `name`. Tanpa `source`, cara bacanya dideteksi seperti di dialog impor; dengan `source`,
 * dipakai cara baca yang tercatat di laporan.
 */
export async function loadFile(db: NativeDb, name: string, file: File, source?: Pick<DataSource, 'csv' | 'excel' | 'importRules'>): Promise<void> {
  const format = detectFormat(file.name);
  const rules = source ? (source.importRules ?? 1) : IMPORT_RULES;
  await withImportEngine(db, async (engine) => {
    if (format === 'csv') {
      const csv = source?.csv ?? (await previewCsv(engine, file, {}, rules)).csvDetected ?? {};
      await importCsv(engine, file, name, csv, rules);
    } else if (format === 'excel') {
      const first = await parseExcel(file, source?.excel?.sheet, source?.excel?.header ?? true, rules, source?.excel ?? {});
      const total = !source && first.layout?.totalRow;
      await importParsed(engine, total ? await parseExcel(file, undefined, true, rules, { headerRow: first.layout!.headerRow, skipTotalRow: total.skipped }) : first, name);
    } else if (format === 'json') await importParsed(engine, await parseJson(file, rules), name);
    else await importParsed(engine, await parseParquet(file), name);
  });
}
