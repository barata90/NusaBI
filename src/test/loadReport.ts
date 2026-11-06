import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { csvReadSql } from '../engine/import/csv';
import { quoteIdent } from '../engine/sql';
import { materializeAll, rawTableName, type MaterializeEngine } from '../engine/transform/materialize';
import { isGeneratedTable, type TableMeta } from '../model/types';
import type { ReportFile } from '../report/serialize';
import type { TestDb } from './duckdbNode';

export const SAMPLES_DIR = join(__dirname, '..', '..', 'samples');

export function nodeEngine(db: TestDb): MaterializeEngine {
  return {
    query: db.query,
    exec: async (sql) => {
      db.run(sql);
    },
  };
}

/**
 * Memuat laporan seperti aplikasi: data mentah tiap tabel non-turunan dibaca dari CSV di
 * `dir` dengan opsi impor yang tercatat, lalu semua tabel dimaterialisasi berurutan.
 * Mengembalikan metadata tabel terbaru (kolom, jumlah baris, masalah langkah).
 */
export async function loadReportIntoDb(db: TestDb, report: ReportFile, dir = SAMPLES_DIR): Promise<TableMeta[]> {
  let tables = structuredClone(report.model.tables);
  for (const table of tables) {
    if (isGeneratedTable(table)) continue;
    const path = table.source.fileName;
    db.db.registerFileText(path, readFileSync(join(dir, path), 'utf8'));
    db.run(
      `CREATE OR REPLACE TABLE ${quoteIdent(rawTableName(table))} AS SELECT * FROM ${csvReadSql(path, table.source.csv ?? {}, { sampleAll: true })}`,
    );
  }
  await materializeAll(
    nodeEngine(db),
    () => tables,
    (id, patch) => {
      tables = tables.map((t) => (t.id === id ? { ...t, ...patch } : t));
    },
  );
  return tables;
}
