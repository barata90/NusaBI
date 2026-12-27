import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import type { ModelSnapshot } from '../model/types';
import { parseReportText } from '../report/serialize';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from '../test/loadReport';
import { dbtProject, dbtTables, modelName } from './dbt';

/**
 * Proyek dbt dari laporan contoh. Proyeknya sendiri dijalankan dengan dbt di luar test ini (lihat DECISIONS butir 98);
 * di sini dijaga isi berkasnya. `DBT_OUT` menuliskan proyeknya ke sebuah folder agar dapat dijalankan.
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p);
let db: TestDb;
let model: ModelSnapshot;
let files: Record<string, string>;

beforeAll(async () => {
  db = await createTestDb();
  model = { ...report.model, tables: await loadReportIntoDb(db, report) };
  files = dbtProject({ name: 'Sales sample', model, tables: await dbtTables(db, model, false), t });
  const out = process.env.DBT_OUT;
  for (const [path, text] of out ? Object.entries(files) : []) {
    mkdirSync(dirname(join(out!, path)), { recursive: true });
    writeFileSync(join(out!, path), text);
  }
}, 60_000);

describe('proyek dbt', () => {
  it('memuat satu model per tabel, urutannya dari rujukan', () => {
    for (const x of model.tables) expect(files[`models/${modelName(x.sqlName)}.sql`], x.name).toBeTruthy();
    const steps = model.tables.filter((x) => x.rawSqlName);
    expect(steps.length).toBeGreaterThan(0);
    for (const x of steps) expect(files[`models/${modelName(x.sqlName)}.sql`]).toContain(`{{ ref('${modelName(x.rawSqlName!)}') }}`);
    // Tidak ada nama tabel fisik NusaBI yang tertinggal di luar CTE bernama sama.
    for (const x of model.tables) expect(files[`models/${modelName(x.sqlName)}.sql`]).not.toContain('"tbl_');
  });

  it('memuat setiap aturan kualitas dengan beratnya', () => {
    const rules = report.model.govern!.rules;
    const checks = files['models/models.yml']!.match(/name: rule_/g)!.length + Object.keys(files).filter((f) => f.startsWith('tests/')).length;
    expect(checks).toBe(rules.length);
    expect(files['models/models.yml']!.match(/severity: error/g)?.length ?? 0).toBe(rules.filter((r) => r.level === 'stop' && r.kind !== 'measure').length);
  });

  it('memuat nilai setiap measure dan jadwal harian', () => {
    expect(files['models/numbers.sql']).toContain("'Total Penjualan' as number");
    expect(files['.github/workflows/daily.yml']).toContain('dbt build');
  });

  it('teks yang mirip templat dbt tetap menjadi teks', async () => {
    const odd = await dbtTables(db, model, true);
    const first = odd[0]!;
    const made = dbtProject({ name: '2026 {{x}}', model: { ...model, tables: [first.table], measures: [], relationships: [], govern: undefined }, tables: [{ table: first.table, raw: null, sql: "SELECT '{{ a }} {% b %}' AS x" }], t });
    expect(made[`models/${modelName(first.table.sqlName)}.sql`]).toBe("SELECT '{{ '{{' }} a }} {{ '{%' }} b %}' AS x\n");
    expect(made['dbt_project.yml']).toContain('name: x\n');
  });
});
