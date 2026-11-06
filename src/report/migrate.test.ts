import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { filtersForVisual } from './filterContext';
import { LATEST_REPORT_VERSION, migrateReport } from './migrate';
import { parseReportText, REPORT_FORMAT, type ReportFile } from './serialize';
import { createTestDb, type TestDb } from '../test/duckdbNode';
import { loadReportIntoDb } from '../test/loadReport';
import { VisualQueryBuilder } from '../visuals/query';

/** Laporan contoh Fase 1 (format v1) disimpan apa adanya sebagai fixture kompatibilitas. */
const FASE1 = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase1.nusabi.json'), 'utf8');

let db: TestDb;
beforeAll(async () => {
  db = await createTestDb();
});

describe('migrasi berkas .nusabi.json', () => {
  it('laporan contoh Fase 1 (v1) terbuka sebagai format terbaru tanpa kehilangan isi', () => {
    const v1 = JSON.parse(FASE1) as { version: number; model: { measures: unknown[] }; report: { pages: unknown[] } };
    expect(v1.version).toBe(1);
    const report = parseReportText(FASE1);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(report.model.measures).toEqual(v1.model.measures);
    expect(report.report.pages).toEqual(v1.report.pages);
    expect(report.model.tables.every((t) => !t.steps && !t.rawSqlName)).toBe(true);
  });

  it('semua visual laporan Fase 1 tetap berjalan setelah migrasi, dengan angka yang sama', async () => {
    const report = parseReportText(FASE1);
    const tables = await loadReportIntoDb(db, report);
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    let plans = 0;
    for (const page of report.report.pages) {
      for (const visual of page.visuals) {
        const queries = builder.build(visual, filtersForVisual(page, visual, null, undefined), undefined);
        for (const plan of Object.values(queries.plans)) {
          expect(() => db.run(plan.sql)).not.toThrow();
          plans++;
        }
      }
    }
    expect(plans).toBeGreaterThan(20);
    const card = report.report.pages[0]!.visuals.find((v) => v.id === 'c_total')!;
    const total = db.run(builder.build(card, [], undefined).plans.main!.sql).rows[0]![0];
    expect(total).toBe(db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan').rows[0]![0]);
  });

  it('penggantian tipe v1 menjadi langkah "Ubah tipe" dengan data mentah terpisah', async () => {
    const v1: ReportFile = {
      format: REPORT_FORMAT,
      version: 1,
      app: 'NusaBI 0.1.0',
      savedAt: '2026-01-01T00:00:00Z',
      name: 'v1',
      model: {
        tables: [
          {
            id: 'x',
            name: 'X',
            sqlName: 'tbl_x',
            rowCount: 3,
            columns: [
              { name: 'kode', sqlType: 'BIGINT', dataType: 'integer' },
              { name: 'tgl', sqlType: 'DATE', dataType: 'date' },
            ],
            source: {
              format: 'csv',
              fileName: 'x.csv',
              typeOverrides: { kode: 'integer', tgl: 'date' },
              typeOverrideFormats: { tgl: '%d/%m/%Y' },
            },
          },
        ],
        relationships: [],
        measures: [],
      },
      report: { pages: [], theme: { mode: 'light', paletteId: 'standar' } },
    };
    const migrated = migrateReport(v1) as ReportFile;
    const table = migrated.model.tables[0]!;
    expect(table.source.typeOverrides).toBeUndefined();
    expect(table.rawSqlName).toBe('tbl_x__sumber');
    expect(table.steps).toEqual([
      {
        id: 'migrasi_tipe_x',
        enabled: true,
        kind: 'changeType',
        changes: [
          { column: 'kode', to: 'integer' },
          { column: 'tgl', to: 'date', dateFormat: '%d/%m/%Y' },
        ],
      },
    ]);
    // Data mentah teks (seperti CSV yang diimpor ulang) dikonversi lagi oleh langkah migrasi.
    db.run(`CREATE OR REPLACE TABLE tbl_x__sumber AS SELECT * FROM (VALUES ('10', '05/01/2024'), ('x', '29/02/2024'), (NULL, NULL)) v(kode, tgl)`);
    const { materializeTable } = await import('../engine/transform/materialize');
    const { nodeEngine } = await import('../test/loadReport');
    const out = await materializeTable(nodeEngine(db), table, migrated.model.tables);
    expect(out.patch.columns!.map((c) => c.dataType)).toEqual(['integer', 'date']);
    expect(db.run('SELECT * FROM tbl_x').rows).toEqual([
      [10, '2024-01-05'],
      [null, '2024-02-29'],
      [null, null],
    ]);
    expect(out.patch.stepIssues).toEqual([]);
  });

  it('berkas tanpa versi atau bukan laporan tetap ditolak oleh validasi', () => {
    expect(() => parseReportText('{"format":"nusabi-report"}')).toThrow();
  });
});
