import { csvOf, starterById } from '../composer/starters';
import type { Lang } from '../composer/words';
import { csvReadSql } from '../engine/import/csv';
import { tableColumns } from '../engine/import/importer';
import { quoteIdent } from '../engine/sql';
import type { ModelSnapshot, TableMeta } from '../model/types';
import { createTestDb, type TestDb } from './duckdbNode';

/** Memuat data contoh ke DuckDB versi Node seperti impor CSV di aplikasi. */
export async function loadStarter(id: string, lang: Lang): Promise<{ db: TestDb; model: ModelSnapshot }> {
  const db = await createTestDb();
  const tables: TableMeta[] = [];
  for (const [i, t] of starterById(id)!.build(lang).entries()) {
    const file = `${id}-${lang}-${i}.csv`;
    const sqlName = `t_${i}`;
    db.db.registerFileText(file, csvOf(t));
    db.run(`CREATE TABLE ${quoteIdent(sqlName)} AS SELECT * FROM ${csvReadSql(file, {}, { sampleAll: true })}`);
    const columns = await tableColumns(db, sqlName);
    tables.push({ id: `t${i}`, name: t.name, sqlName, columns, rowCount: t.rows.length, source: { format: 'csv', fileName: file } });
  }
  return { db, model: { tables, relationships: [], measures: [] } };
}
