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
/** Laporan contoh Sub-fase 2A (format v2), disimpan apa adanya sebelum format v3. */
const FASE2A = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2a.nusabi.json'), 'utf8');
/** Laporan contoh Sub-fase 2B (format v3), disimpan apa adanya sebelum format v4. */
const FASE2B = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2b.nusabi.json'), 'utf8');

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

  it('laporan Sub-fase 2A (v2) terbuka sebagai format terbaru tanpa perubahan isi dan angka', async () => {
    const v2 = JSON.parse(FASE2A) as ReportFile;
    expect(v2.version).toBe(2);
    const report = parseReportText(FASE2A);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(report.model).toEqual(v2.model);
    expect(report.report).toEqual({ ...v2.report, bookmarks: [] });
    expect(report.model.tables.some((t) => t.dateTable)).toBe(false);
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    for (const page of report.report.pages) {
      for (const visual of page.visuals) {
        const queries = builder.build(visual, filtersForVisual(page, visual, null, undefined), undefined);
        for (const plan of Object.values(queries.plans)) expect(() => db.run(plan.sql)).not.toThrow();
      }
    }
    const card = report.report.pages[0]!.visuals.find((v) => v.id === 'c_total')!;
    expect(db.run(builder.build(card, [], undefined).plans.main!.sql).rows[0]![0]).toBe(
      db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan').rows[0]![0],
    );
  });

  it('bagian baru v3 divalidasi: tabel tanggal, penanda tabel tanggal, langkah promoteHeaders', () => {
    const v2 = JSON.parse(FASE2A) as ReportFile;
    const v3 = structuredClone({ ...v2, version: 3 }) as ReportFile;
    v3.model.tables.push({
      id: 'kal2',
      name: 'Kalender Otomatis',
      sqlName: 'tbl_kal2',
      rowCount: 0,
      columns: [],
      source: { format: 'calendar', fileName: '', calendar: { tableId: 'penjualan', column: 'tanggal', fullYears: true, locale: 'id' } },
      dateTable: { column: 'Tanggal' },
      steps: [{ id: 'p1', enabled: true, kind: 'promoteHeaders', detectTypes: true }],
    });
    expect(() => parseReportText(JSON.stringify(v3))).not.toThrow();
    const bad = structuredClone(v3);
    bad.model.tables[bad.model.tables.length - 1]!.source.calendar = { tableId: 'penjualan', column: 'tanggal', fullYears: true, locale: 'fr' as 'id' };
    expect(() => parseReportText(JSON.stringify(bad))).toThrow(/locale/);
    expect(() => parseReportText(JSON.stringify({ ...v3, version: LATEST_REPORT_VERSION + 1 }))).toThrow();
  });

  it('laporan Sub-fase 2B (v3) terbuka sebagai v4: model dan halaman identik, angka sama dengan agregasi langsung', async () => {
    const v3 = JSON.parse(FASE2B) as ReportFile;
    expect(v3.version).toBe(3);
    const report = parseReportText(FASE2B);
    expect(report.version).toBe(4);
    expect(report.model).toEqual(v3.model);
    expect(report.report).toEqual({ ...v3.report, bookmarks: [] });
    // Tanpa format kondisional, visual tidak membawa query tambahan.
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    let plans = 0;
    for (const page of report.report.pages) {
      for (const visual of page.visuals) {
        const queries = builder.build(visual, filtersForVisual(page, visual, null, undefined), undefined);
        expect(queries.cfBasis).toEqual([]);
        expect(Object.keys(queries.plans).some((k) => k.startsWith('cf:'))).toBe(false);
        for (const plan of Object.values(queries.plans)) {
          expect(() => db.run(plan.sql)).not.toThrow();
          plans++;
        }
      }
    }
    expect(plans).toBeGreaterThan(40);
    const value = (pageId: string, visualId: string) => {
      const visual = report.report.pages.find((p) => p.id === pageId)!.visuals.find((v) => v.id === visualId)!;
      return db.run(builder.build(visual, [], undefined).plans.main!.sql).rows[0]![0];
    };
    expect(value('pg_ringkasan', 'c_total')).toBe(db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan').rows[0]![0]);
    expect(value('pg_ringkasan', 'c_trx')).toBe(db.run('SELECT COUNT(*) FROM tbl_penjualan').rows[0]![0]);
    expect(value('pg_ti', 'c_ytd')).toBe(db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan WHERE year(tanggal) = 2024').rows[0]![0]);
  });

  it('bagian baru v4 divalidasi: format kondisional, tombol, dan bookmark', () => {
    const v4 = parseReportText(FASE2B);
    const page = v4.report.pages[0]!;
    const card = page.visuals.find((v) => v.id === 'c_total')!;
    card.conditionalFormats = [
      { id: 'cf1', target: { kind: 'measure', measureId: 'm_total' }, kind: 'rules', apply: 'background', rules: [{ op: 'gt', value: 0, color: 'blue', icon: 'circle' }] },
      { id: 'cf2', target: { kind: 'measure', measureId: 'm_total' }, kind: 'gradient', gradient: { min: { kind: 'number', value: 0 }, max: { kind: 'auto' }, colors: ['neutral', 'blue'], blank: 'none' } },
    ];
    page.visuals.push({
      id: 'btn',
      type: 'button',
      layout: { x: 0, y: 30, w: 4, h: 3 },
      fields: {},
      options: { button: { label: 'Produk', icon: 'arrowRight', style: 'primary', action: { kind: 'page', pageId: 'pg_produk' } } },
    });
    v4.report.bookmarks = [{ id: 'bm1', name: 'Awal', pageId: 'pg_ringkasan', slicers: {}, crossFilters: {}, drill: {} }];
    expect(() => parseReportText(JSON.stringify(v4))).not.toThrow();
    const reason = (mutate: (r: ReportFile) => void) => {
      const copy = structuredClone(v4);
      mutate(copy);
      try {
        parseReportText(JSON.stringify(copy));
      } catch (e) {
        return String((e as Error).message);
      }
      return '';
    };
    expect(reason((r) => (r.report.pages[0]!.visuals.find((v) => v.id === 'c_total')!.conditionalFormats![0]!.rules![0]!.color = 'pink' as 'blue'))).toMatch(/conditionalFormats\[0\]\.rules\[0\]\.color/);
    expect(reason((r) => (r.report.pages[0]!.visuals.find((v) => v.id === 'c_total')!.conditionalFormats![1]!.gradient!.colors = ['blue']))).toMatch(/gradient\.colors/);
    expect(reason((r) => (r.report.pages[0]!.visuals.find((v) => v.id === 'btn')!.options.button!.action = { kind: 'page' } as never))).toMatch(/action\.pageId/);
    expect(reason((r) => (r.report.bookmarks![0]!.name = 5 as never))).toMatch(/bookmarks\[0\]\.name/);
  });

  it('berkas tanpa versi atau bukan laporan tetap ditolak oleh validasi', () => {
    expect(() => parseReportText('{"format":"nusabi-report"}')).toThrow();
  });
});
