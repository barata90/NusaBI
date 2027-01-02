import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { applyBookmarkState } from './bookmarks';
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
/** Laporan contoh Sub-fase 2C-1 (format v4), disimpan apa adanya sebelum format v5. */
const FASE2C1 = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2c1.nusabi.json'), 'utf8');
/** Laporan contoh Sub-fase 2C-2 (format v5), disimpan apa adanya sebelum format v6. */
const FASE2C2 = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2c2.nusabi.json'), 'utf8');
/** Laporan contoh Sub-fase 2D-1 (format v6), disimpan apa adanya sebelum format v7. */
const FASE2D1 = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2d1.nusabi.json'), 'utf8');
/** Laporan contoh Sub-fase 2D-2 (format v7), disimpan apa adanya sebelum format v8. */
const FASE2D2 = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2d2.nusabi.json'), 'utf8');
/**
 * Laporan contoh yang disimpan ulang oleh aplikasi Sub-fase 2E (format v8), sebelum format v9. Isinya
 * sama dengan laporan contoh v7 karena laporan contoh tidak memakai bagian opsional v8.
 */
const FASE2E = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase2e.nusabi.json'), 'utf8');
/** Laporan contoh Sub-fase 3A (format v9), disimpan apa adanya sebelum format v10. */
const FASE3A = readFileSync(join(__dirname, '..', 'test', 'fixtures', 'laporan-fase3a.nusabi.json'), 'utf8');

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
    expect(report.report).toEqual({ ...v2.report, bookmarks: [], geo: [] });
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

  it('laporan Sub-fase 2B (v3) terbuka sebagai format terbaru: model dan halaman identik, angka sama dengan agregasi langsung', async () => {
    const v3 = JSON.parse(FASE2B) as ReportFile;
    expect(v3.version).toBe(3);
    const report = parseReportText(FASE2B);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(report.model).toEqual(v3.model);
    expect(report.report).toEqual({ ...v3.report, bookmarks: [], geo: [] });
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

  it('laporan Sub-fase 2C-1 (v4) terbuka sebagai format terbaru: isi identik, SQL dan angka setiap visual sama', async () => {
    const v4 = JSON.parse(FASE2C1) as ReportFile;
    expect(v4.version).toBe(4);
    const report = parseReportText(FASE2C1);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(report.model).toEqual(v4.model);
    expect(report.report).toEqual({ ...v4.report, geo: [] });
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    // Pembanding: berkas v4 yang sama tanpa migrasi (struktur v4 tetap sah sebagai v5).
    const builderNew = new VisualQueryBuilder({ ...report.model, tables });
    const builderOld = new VisualQueryBuilder({ ...v4.model, tables });
    let compared = 0;
    report.report.pages.forEach((page, pi) => {
      page.visuals.forEach((visual, vi) => {
        if (visual.type === 'button') return;
        const oldPage = v4.report.pages[pi]!;
        const a = builderNew.build(visual, filtersForVisual(page, visual, null, undefined), undefined);
        const b = builderOld.build(oldPage.visuals[vi]!, filtersForVisual(oldPage, oldPage.visuals[vi]!, null, undefined), undefined);
        expect(Object.keys(a.plans), visual.id).toEqual(Object.keys(b.plans));
        for (const [name, plan] of Object.entries(a.plans)) {
          expect(plan.sql, `${visual.id}.${name}`).toBe(b.plans[name]!.sql);
          expect(db.run(plan.sql).rows).toEqual(db.run(b.plans[name]!.sql).rows);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThan(60);
    const card = report.report.pages[0]!.visuals.find((v) => v.id === 'c_total')!;
    expect(db.run(builderNew.build(card, [], undefined).plans.main!.sql).rows[0]![0]).toBe(db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan').rows[0]![0]);
  });

  it('bagian baru v5 divalidasi: visual baru, opsi, dan GeoJSON', () => {
    const v5 = parseReportText(FASE2C1);
    const page = v5.report.pages[0]!;
    const square = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]];
    v5.report.geo = [
      {
        id: 'geo1',
        name: 'Wilayah',
        fileName: 'wilayah.geojson',
        bytes: 100,
        featureCount: 1,
        properties: ['nama'],
        data: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { nama: 'Jawa' }, geometry: { type: 'Polygon', coordinates: square } }] },
      },
      // Tanpa isi: GeoJSON melebihi batas simpan, diimpor ulang saat dibuka.
      { id: 'geo2', name: 'Besar', fileName: 'besar.geojson', bytes: 9_000_000, featureCount: 300, properties: ['kode'] },
    ];
    page.visuals.push(
      { id: 'peta', type: 'map', layout: { x: 0, y: 40, w: 8, h: 8 }, fields: { location: [{ kind: 'column', tableId: 'toko', column: 'pulau' }] }, options: { colorScale: 'diverging', map: { geoId: 'geo1', property: 'nama' } } },
      { id: 'wf', type: 'waterfall', layout: { x: 8, y: 40, w: 8, h: 8 }, fields: {}, options: { showTotal: false, subtotals: true } },
      { id: 'gg', type: 'gauge', layout: { x: 16, y: 40, w: 8, h: 8 }, fields: {}, options: { gaugeMin: 0, gaugeMax: 10 } },
      { id: 'fn', type: 'funnel', layout: { x: 0, y: 48, w: 8, h: 8 }, fields: {}, options: { funnelPercent: 'previous' } },
    );
    expect(() => parseReportText(JSON.stringify(v5))).not.toThrow();
    const reason = (mutate: (r: ReportFile) => void) => {
      const copy = structuredClone(v5);
      mutate(copy);
      try {
        parseReportText(JSON.stringify(copy));
      } catch (e) {
        return String((e as Error).message);
      }
      return '';
    };
    const vis = (r: ReportFile, id: string) => r.report.pages[0]!.visuals.find((v) => v.id === id)!;
    expect(reason((r) => (vis(r, 'peta').options.colorScale = 'rainbow' as 'blue'))).toMatch(/options\.colorScale/);
    expect(reason((r) => (vis(r, 'peta').options.map = { property: 'nama' } as never))).toMatch(/options\.map\.geoId/);
    expect(reason((r) => (vis(r, 'gg').options.gaugeMax = 'sepuluh' as never))).toMatch(/options\.gaugeMax/);
    expect(reason((r) => (vis(r, 'fn').options.funnelPercent = 'last' as never))).toMatch(/options\.funnelPercent/);
    expect(reason((r) => (r.report.geo![0]!.data = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }] } as never))).toMatch(/geo\[0\]\.data/);
    expect(reason((r) => (r.report.geo![1]!.id = 'geo1'))).toMatch(/geo\[1\]\.id/);
    expect(reason((r) => (r.report.geo![1]!.bytes = 'besar' as never))).toMatch(/geo\[1\]\.bytes/);
  });

  it('laporan Sub-fase 2C-2 (v5) terbuka sebagai v6: isi identik, SQL dan angka setiap visual sama', async () => {
    const v5 = JSON.parse(FASE2C2) as ReportFile;
    expect(v5.version).toBe(5);
    const report = parseReportText(FASE2C2);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    // Tidak ada bagian v6 yang ditambahkan: tanpa kartu filter, grup sinkronisasi, atau field tersembunyi.
    expect(report.model).toEqual(v5.model);
    expect(report.report).toEqual(v5.report);
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    const builderNew = new VisualQueryBuilder({ ...report.model, tables });
    const builderOld = new VisualQueryBuilder({ ...v5.model, tables });
    let compared = 0;
    report.report.pages.forEach((page, pi) => {
      page.visuals.forEach((visual, vi) => {
        if (visual.type === 'button') return;
        const oldPage = v5.report.pages[pi]!;
        // Konteks filter v6 (dengan kartu laporan kosong) sama dengan konteks v5.
        const a = builderNew.build(visual, filtersForVisual(page, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
        const b = builderOld.build(oldPage.visuals[vi]!, filtersForVisual(oldPage, oldPage.visuals[vi]!, null, undefined), undefined);
        expect(Object.keys(a.plans), visual.id).toEqual(Object.keys(b.plans));
        for (const [name, plan] of Object.entries(a.plans)) {
          expect(plan.sql, `${visual.id}.${name}`).toBe(b.plans[name]!.sql);
          expect(db.run(plan.sql).rows).toEqual(db.run(b.plans[name]!.sql).rows);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThanOrEqual(70);
    // Bookmark lama (tanpa filter) tetap diterapkan tanpa masalah dan tanpa mengubah filter.
    for (const b of report.report.bookmarks ?? []) {
      expect(b.filters).toBeUndefined();
      const applied = applyBookmarkState(b, { pages: report.report.pages, activePageId: report.report.pages[0]!.id, crossFilters: {}, drill: {}, filters: [] }, tables);
      expect(applied.issues).toEqual([]);
      expect(applied.filters).toEqual([]);
    }
  });

  it('bagian baru v6 divalidasi: kartu filter, filter bookmark, sinkronisasi, Lainnya, field tersembunyi', () => {
    const v6 = parseReportText(FASE2C2);
    const page = v6.report.pages[0]!;
    const card = (id: string, filter: object) => ({ id, field: { tableId: 'produk', column: 'kategori' }, filter }) as never;
    v6.report.filters = [card('r1', { kind: 'basic', mode: 'exclude', values: ['Fashion', null] })];
    page.filters = [
      card('p1', { kind: 'advanced', join: 'or', conditions: [{ op: 'contains', value: 'elek' }, { op: 'blank' }] }),
      { id: 'p2', field: { tableId: 'kalender', column: 'tanggal' }, filter: { kind: 'relativeDate', period: 'last', n: 6, unit: 'month', includeToday: true, anchor: '2024-12-31' }, locked: true, hidden: true },
      { id: 'p3', field: { tableId: 'penjualan', column: 'jumlah' }, filter: { kind: 'range', min: 2, max: 5, minExclusive: true } },
    ];
    page.visuals[0]!.filters = [card('v1', { kind: 'topN', direction: 'top', n: 3, by: { kind: 'measure', measureId: 'm_total' } })];
    page.visuals[0]!.options.syncGroup = 'Tahun';
    page.visuals.find((v) => v.type === 'pie')!.options.others = { mode: 'percent', percent: 5 };
    v6.model.tables[0]!.hidden = true;
    v6.model.tables[0]!.hiddenColumns = ['id_produk'];
    v6.model.measures[0]!.hidden = true;
    v6.report.bookmarks![0]!.filters = JSON.parse(JSON.stringify({ report: v6.report.filters, pages: { [page.id]: page.filters }, visuals: {} }));
    expect(() => parseReportText(JSON.stringify(v6))).not.toThrow();
    const reason = (mutate: (r: ReportFile) => void) => {
      const copy = structuredClone(v6);
      mutate(copy);
      try {
        parseReportText(JSON.stringify(copy));
      } catch (e) {
        return String((e as Error).message);
      }
      return '';
    };
    // Top N hanya di tingkat visual.
    expect(reason((r) => (r.report.pages[0]!.filters![0]!.filter = { kind: 'topN', direction: 'top', n: 3, by: null }))).toMatch(/pages\[0\]\.filters\[0\]\.filter\.kind/);
    expect(reason((r) => (r.report.filters![0]!.filter = { kind: 'basic', mode: 'semua', values: [] } as never))).toMatch(/report\.filters\[0\]\.filter\.mode/);
    expect(reason((r) => ((r.report.pages[0]!.filters![1]!.filter as { anchor: string }).anchor = '31/12/2024'))).toMatch(/filters\[1\]\.filter\.anchor/);
    expect(reason((r) => (r.report.pages[0]!.filters![0]!.filter = { kind: 'advanced', join: 'xor', conditions: [] } as never))).toMatch(/filter\.join/);
    expect(reason((r) => (r.report.pages[0]!.filters![2]!.id = 'p1'))).toMatch(/filters\[2\]\.id/);
    expect(reason((r) => (r.report.pages[0]!.visuals[0]!.options.others = { mode: 'semua' } as never))).toMatch(/options\.others\.mode/);
    expect(reason((r) => (r.model.tables[0]!.hiddenColumns = [1] as never))).toMatch(/hiddenColumns\[0\]/);
    expect(reason((r) => (r.model.measures[0]!.hidden = 'ya' as never))).toMatch(/measures\[0\]\.hidden/);
    expect(reason((r) => (r.report.bookmarks![0]!.filters!.pages = [] as never))).toMatch(/bookmarks\[0\]\.filters\.pages/);
  });

  it('laporan Sub-fase 2D-1 (v6) terbuka sebagai format terbaru: isi identik, SQL dan angka setiap visual sama', async () => {
    const v6 = JSON.parse(FASE2D1) as ReportFile;
    expect(v6.version).toBe(6);
    const report = parseReportText(FASE2D1);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    // Tidak ada bagian v7 yang ditambahkan: tanpa kolom pengurut atau format kondisional grafik.
    expect(report.model).toEqual(v6.model);
    expect(report.report).toEqual(v6.report);
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    expect(tables.some((t) => t.sortBy)).toBe(false);
    const builderNew = new VisualQueryBuilder({ ...report.model, tables });
    const builderOld = new VisualQueryBuilder({ ...v6.model, tables });
    let compared = 0;
    report.report.pages.forEach((page, pi) => {
      page.visuals.forEach((visual, vi) => {
        if (visual.type === 'button') return;
        const oldPage = v6.report.pages[pi]!;
        const a = builderNew.build(visual, filtersForVisual(page, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
        const b = builderOld.build(oldPage.visuals[vi]!, filtersForVisual(oldPage, oldPage.visuals[vi]!, null, undefined, { reportFilters: v6.report.filters }), undefined);
        expect(Object.keys(a.plans), visual.id).toEqual(Object.keys(b.plans));
        for (const [name, plan] of Object.entries(a.plans)) {
          expect(plan.sql, `${visual.id}.${name}`).toBe(b.plans[name]!.sql);
          expect(db.run(plan.sql).rows).toEqual(db.run(b.plans[name]!.sql).rows);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThanOrEqual(75);
  });

  it('bagian baru v7 divalidasi: kolom pengurut', () => {
    const v7 = parseReportText(FASE2D1);
    v7.model.tables[0]!.sortBy = { nama: 'kode' };
    expect(() => parseReportText(JSON.stringify(v7))).not.toThrow();
    v7.model.tables[0]!.sortBy = { nama: 3 } as never;
    expect(() => parseReportText(JSON.stringify(v7))).toThrow(/tables\[0\]\.sortBy\.nama/);
    v7.model.tables[0]!.sortBy = ['x'] as never;
    expect(() => parseReportText(JSON.stringify(v7))).toThrow(/tables\[0\]\.sortBy/);
  });

  it('laporan Sub-fase 2D-2 (v7) terbuka sebagai format terbaru: isi identik, langkah Ubah tipe lama tanpa tafsir angka, SQL dan angka sama', async () => {
    const v7 = JSON.parse(FASE2D2) as ReportFile;
    expect(v7.version).toBe(7);
    const report = parseReportText(FASE2D2);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(report.model).toEqual(v7.model);
    expect(report.report).toEqual(v7.report);
    // Tidak ada langkah Ubah tipe yang mendapat tafsir angka baru, dan opsi impor CSV tidak bertambah.
    const changes = report.model.tables.flatMap((t) => (t.steps ?? []).flatMap((s) => (s.kind === 'changeType' ? s.changes : [])));
    expect(changes.every((c) => c.number === undefined)).toBe(true);
    expect(report.model.tables.map((t) => t.source.csv)).toEqual(v7.model.tables.map((t) => t.source.csv));
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    const builderNew = new VisualQueryBuilder({ ...report.model, tables });
    const builderOld = new VisualQueryBuilder({ ...v7.model, tables });
    let compared = 0;
    report.report.pages.forEach((page, pi) => {
      page.visuals.forEach((visual, vi) => {
        if (visual.type === 'button') return;
        const oldPage = v7.report.pages[pi]!;
        const a = builderNew.build(visual, filtersForVisual(page, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
        const b = builderOld.build(oldPage.visuals[vi]!, filtersForVisual(oldPage, oldPage.visuals[vi]!, null, undefined, { reportFilters: v7.report.filters }), undefined);
        expect(Object.keys(a.plans), visual.id).toEqual(Object.keys(b.plans));
        for (const [name, plan] of Object.entries(a.plans)) {
          expect(plan.sql, `${visual.id}.${name}`).toBe(b.plans[name]!.sql);
          expect(db.run(plan.sql).rows).toEqual(db.run(b.plans[name]!.sql).rows);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThanOrEqual(85);
  });

  it('laporan Sub-fase 2E (v8) terbuka sebagai format terbaru: isi identik, tanpa visual Insight atau anomali, SQL dan angka sama', async () => {
    const v8 = JSON.parse(FASE2E) as ReportFile;
    expect(v8.version).toBe(8);
    const report = parseReportText(FASE2E);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(report.model).toEqual(v8.model);
    expect(report.report).toEqual(v8.report);
    const visuals = report.report.pages.flatMap((p) => p.visuals);
    expect(visuals.some((v) => v.type === 'insight' || v.options.anomaly || v.options.insight)).toBe(false);
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    const builderNew = new VisualQueryBuilder({ ...report.model, tables });
    const builderOld = new VisualQueryBuilder({ ...v8.model, tables });
    let compared = 0;
    report.report.pages.forEach((page, pi) => {
      page.visuals.forEach((visual, vi) => {
        if (visual.type === 'button') return;
        const oldPage = v8.report.pages[pi]!;
        const a = builderNew.build(visual, filtersForVisual(page, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
        const b = builderOld.build(oldPage.visuals[vi]!, filtersForVisual(oldPage, oldPage.visuals[vi]!, null, undefined, { reportFilters: v8.report.filters }), undefined);
        expect(Object.keys(a.plans), visual.id).toEqual(Object.keys(b.plans));
        for (const [name, plan] of Object.entries(a.plans)) {
          expect(plan.sql, `${visual.id}.${name}`).toBe(b.plans[name]!.sql);
          expect(db.run(plan.sql).rows).toEqual(db.run(b.plans[name]!.sql).rows);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThanOrEqual(85);
  });

  it('bagian baru v9 divalidasi: visual Insight, opsi insight, dan deteksi anomali', () => {
    const base = parseReportText(FASE2E);
    const page = base.report.pages[0]!;
    page.visuals.push({
      id: 'ins',
      type: 'insight',
      layout: { x: 0, y: 40, w: 10, h: 12 },
      fields: { values: [{ kind: 'measure', measureId: 'm_total' }], axis: [{ kind: 'column', tableId: 'kalender', column: 'tanggal' }] },
      options: { insight: { grain: 'quarter', threshold: 3, window: 7 } },
    });
    const line = page.visuals.find((v) => v.type === 'line')!;
    line.options.anomaly = { enabled: true, threshold: 2.5 };
    expect(() => parseReportText(JSON.stringify(base))).not.toThrow();
    const reason = (mutate: (r: ReportFile) => void) => {
      const copy = structuredClone(base);
      mutate(copy);
      try {
        parseReportText(JSON.stringify(copy));
        return '';
      } catch (e) {
        return String(e);
      }
    };
    const find = (r: ReportFile, id: string) => r.report.pages[0]!.visuals.find((v) => v.id === id)!;
    expect(reason((r) => (find(r, 'ins').options.insight = { grain: 'minggu' } as never))).toMatch(/options\.insight\.grain/);
    expect(reason((r) => (find(r, 'ins').options.insight = { threshold: 'tinggi' } as never))).toMatch(/options\.insight\.threshold/);
    expect(reason((r) => (find(r, line.id).options.anomaly = { threshold: 3 } as never))).toMatch(/options\.anomaly\.enabled/);
    expect(reason((r) => (find(r, line.id).options.anomaly = { enabled: true, window: '5' } as never))).toMatch(/options\.anomaly\.window/);
  });

  it('laporan Sub-fase 3A (v9) terbuka sebagai versi terbaru: isi identik, tanpa peramalan, SQL dan angka sama', async () => {
    const v9 = JSON.parse(FASE3A) as ReportFile;
    expect(v9.version).toBe(9);
    const report = parseReportText(FASE3A);
    expect(report.version).toBe(LATEST_REPORT_VERSION);
    expect(LATEST_REPORT_VERSION).toBe(18);
    expect(report.model).toEqual(v9.model);
    expect(report.report).toEqual(v9.report);
    const visuals = report.report.pages.flatMap((p) => p.visuals);
    expect(visuals.some((v) => v.options.forecast)).toBe(false);
    const tables = await loadReportIntoDb(db, report);
    expect(tables.flatMap((t) => t.stepIssues ?? [])).toEqual([]);
    const builderNew = new VisualQueryBuilder({ ...report.model, tables });
    const builderOld = new VisualQueryBuilder({ ...v9.model, tables });
    let compared = 0;
    report.report.pages.forEach((page, pi) => {
      page.visuals.forEach((visual, vi) => {
        if (visual.type === 'button') return;
        const oldPage = v9.report.pages[pi]!;
        const a = builderNew.build(visual, filtersForVisual(page, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
        const b = builderOld.build(oldPage.visuals[vi]!, filtersForVisual(oldPage, oldPage.visuals[vi]!, null, undefined, { reportFilters: v9.report.filters }), undefined);
        expect(Object.keys(a.plans), visual.id).toEqual(Object.keys(b.plans));
        expect(a.forecast, visual.id).toBeUndefined();
        for (const [name, plan] of Object.entries(a.plans)) {
          expect(plan.sql, `${visual.id}.${name}`).toBe(b.plans[name]!.sql);
          expect(db.run(plan.sql).rows).toEqual(db.run(b.plans[name]!.sql).rows);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThanOrEqual(90);
  });

  it('bagian baru v10 divalidasi: opsi peramalan', () => {
    const base = parseReportText(FASE3A);
    const line = base.report.pages.flatMap((p) => p.visuals).find((v) => v.type === 'line')!;
    line.options.forecast = { enabled: true, horizon: 6, season: 12, model: 'hwDamped', scale: 'log', level: 80, ignoreLast: 3 };
    expect(() => parseReportText(JSON.stringify(base))).not.toThrow();
    const reason = (forecast: unknown) => {
      const copy = structuredClone(base);
      copy.report.pages.flatMap((p) => p.visuals).find((v) => v.id === line.id)!.options.forecast = forecast as never;
      try {
        parseReportText(JSON.stringify(copy));
        return '';
      } catch (e) {
        return String(e);
      }
    };
    expect(reason({ horizon: 3 })).toMatch(/options\.forecast\.enabled/);
    expect(reason({ enabled: true, horizon: '3' })).toMatch(/options\.forecast\.horizon/);
    expect(reason({ enabled: true, model: 'arima' })).toMatch(/options\.forecast\.model/);
    expect(reason({ enabled: true, scale: 'sqrt' })).toMatch(/options\.forecast\.scale/);
    expect(reason({ enabled: true, level: 85 })).toMatch(/options\.forecast\.level/);
    expect(reason({ enabled: true, ignoreLast: null })).toMatch(/options\.forecast\.ignoreLast/);
    expect(reason({ enabled: false, level: 0, model: 'auto', scale: 'auto' })).toBe('');
  });

  it('berkas salinan portofolio (v11) terbuka: kalender, garis acuan, dan urutan awal tabel ikut pindah', () => {
    const v11 = JSON.parse(FASE3A) as { version: number; report: { pages: Array<{ visuals: Array<Record<string, unknown>> }> } };
    v11.version = 11;
    const box = { x: 0, y: 0, w: 6, h: 6 };
    const date = { kind: 'column', tableId: 'x', column: 'd' };
    v11.report.pages[0]!.visuals.push(
      { id: 'kal', type: 'calendar', layout: box, fields: { axis: [date], values: [] }, options: {} },
      { id: 'grs', type: 'line', layout: box, fields: { axis: [date], values: [] }, options: { reference: { value: 100, label: 'Dasar' }, axisMin: 90, compare: 'change' } },
      { id: 'tbl', type: 'table', layout: box, fields: { values: [] }, options: { sortBy: { kind: 'measure', index: 0, dir: 'desc' } } },
    );
    const open = (version: number) => parseReportText(JSON.stringify({ ...v11, version })).report.pages[0]!.visuals;
    const [cal, line, table] = open(11).slice(-3);
    expect(cal!.fields).toEqual({ when: [date], values: [] });
    expect(line!.options).toEqual({ guides: [{ kind: 'fixed', value: 100, label: 'Dasar' }], near: true, compare: 'against' });
    expect(table!.options).toEqual({ tableSort: { kind: 'measure', index: 0, dir: 'desc' } });
    // Hanya berkas versi 11 yang diterjemahkan: di versi lain arti "change" tidak dikenal, dan berkasnya ditolak.
    expect(() => open(18)).toThrow(/options\.compare/);
  });

  it('bagian baru v18 divalidasi: sorotan, pembanding, pita, garis samaan, dan urutan awal tabel', () => {
    const base = parseReportText(FASE3A);
    const line = base.report.pages.flatMap((p) => p.visuals).find((v) => v.type === 'line')!;
    const reason = (patch: Record<string, unknown>) => {
      const copy = structuredClone(base);
      const v = copy.report.pages.flatMap((p) => p.visuals).find((x) => x.id === line.id)!;
      v.options = { ...v.options, ...patch };
      try {
        parseReportText(JSON.stringify(copy));
        return '';
      } catch (e) {
        return String(e);
      }
    };
    expect(reason({ highlight: ['Jakarta', 3], compare: 'against', compareLabel: 'on 2025', band: true, diagonal: false, tableSort: { kind: 'key', index: 0, dir: 'asc' } })).toBe('');
    expect(reason({ highlight: 'Jakarta' })).toMatch(/options\.highlight/);
    expect(reason({ highlight: [true] })).toMatch(/options\.highlight\[0\]/);
    expect(reason({ compare: 'change' })).toMatch(/options\.compare/);
    expect(reason({ band: 'ya' })).toMatch(/options\.band/);
    expect(reason({ tableSort: { kind: 'measure', index: -1, dir: 'asc' } })).toMatch(/tableSort\.index/);
    expect(reason({ tableSort: { kind: 'measure', index: 0, dir: 'naik' } })).toMatch(/tableSort\.dir/);
  });

  it('berkas tanpa versi atau bukan laporan tetap ditolak oleh validasi', () => {
    expect(() => parseReportText('{"format":"nusabi-report"}')).toThrow();
  });
});
