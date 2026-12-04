import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tableToIPC, type Table } from 'apache-arrow';
import { defaultTableName, importCsv, previewCsv, tableColumns, tableRowCount, type ImportEngine } from '../engine/import/importer';
import { makeSqlTableName } from '../engine/sql';
import { physicalNames } from '../engine/transform/materialize';
import { IMPORT_RULES, type TableMeta } from '../model/types';
import type { TestDb } from './duckdbNode';

export const ROOT = join(__dirname, '..', '..');

/** Engine impor untuk DuckDB Node (berkas didaftarkan sebagai teks). */
export function importEngine(db: TestDb): ImportEngine {
  return {
    query: db.query,
    exec: async (sql) => {
      db.run(sql);
    },
    registerFile: async (name, file) => db.db.registerFileText(name, await file.text()),
    registerText: async (name, text) => db.db.registerFileText(name, text),
    dropFile: async () => undefined,
    insertArrow: async (table: Table, name, create) => {
      const conn = db.conn as unknown as { insertArrowFromIPCStream(b: Uint8Array, o: object): void };
      conn.insertArrowFromIPCStream(tableToIPC(table, 'stream'), { name, create });
    },
  };
}

/**
 * Mengimpor CSV seperti dialog impor aplikasi (pratinjau dengan aturan terbaru, lalu impor dengan opsi yang
 * terdeteksi) dan mengembalikan metadata tabel model seperti yang dibuat aplikasi.
 */
export async function importCsvLikeApp(db: TestDb, path: string, tables: TableMeta[], id = path): Promise<TableMeta> {
  const engine = importEngine(db);
  const fileName = path.split('/').pop()!;
  const file = new File([readFileSync(join(ROOT, path))], fileName, { type: 'text/csv' });
  const preview = await previewCsv(engine, file, {}, IMPORT_RULES);
  const name = defaultTableName(fileName);
  const sqlName = makeSqlTableName(name, physicalNames(tables));
  await importCsv(engine, file, sqlName, { ...preview.csvDetected }, IMPORT_RULES);
  return {
    id,
    name,
    sqlName,
    columns: await tableColumns(engine, sqlName),
    rowCount: await tableRowCount(engine, sqlName),
    source: { format: 'csv', fileName, csv: { ...preview.csvDetected } },
  };
}
