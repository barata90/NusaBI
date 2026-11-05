import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { csvReadSql } from '../engine/import/csv';
import { quoteIdent } from '../engine/sql';
import { parseReportText } from '../report/serialize';
import { VisualQueryBuilder } from '../visuals/query';
import { filtersForVisual } from '../report/filterContext';
import { createTestDb, type TestDb } from './duckdbNode';

/**
 * Uji ujung ke ujung tanpa browser: laporan contoh dimuat, CSV contoh diimpor dengan opsi
 * yang tercatat, lalu SETIAP visual di setiap halaman dikompilasi dan dijalankan di DuckDB.
 * Angka utama dicocokkan dengan perhitungan langsung dari CSV.
 */
const samples = join(__dirname, '..', '..', 'samples');
const report = parseReportText(readFileSync(join(samples, 'contoh-penjualan.nusabi.json'), 'utf8'));
let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
  for (const table of report.model.tables) {
    const path = table.source.fileName;
    db.db.registerFileText(path, readFileSync(join(samples, path), 'utf8'));
    db.run(`CREATE TABLE ${quoteIdent(table.sqlName)} AS SELECT * FROM ${csvReadSql(path, table.source.csv ?? {}, { sampleAll: true })}`);
  }
});

describe('laporan contoh', () => {
  it('tipe kolom hasil impor sesuai skema yang tercatat di laporan', () => {
    for (const table of report.model.tables) {
      const cols = db.run(`SELECT column_name, column_type FROM (DESCRIBE ${quoteIdent(table.sqlName)})`).rows;
      expect(cols.map((c) => c[0])).toEqual(table.columns.map((c) => c.name));
      expect(cols.map((c) => c[1])).toEqual(table.columns.map((c) => c.sqlType));
    }
  });

  it('semua measure valid', () => {
    const builder = new VisualQueryBuilder(report.model);
    for (const m of report.model.measures) {
      expect(() => builder.compile(builder.resolve({ kind: 'measure', measureId: m.id })), m.name).not.toThrow();
    }
  });

  it('setiap visual di setiap halaman dapat dijalankan', () => {
    const builder = new VisualQueryBuilder(report.model);
    let planCount = 0;
    for (const page of report.report.pages) {
      for (const visual of page.visuals) {
        const queries = builder.build(visual, filtersForVisual(page, visual, null, undefined), undefined);
        for (const [name, plan] of Object.entries(queries.plans)) {
          expect(() => db.run(plan.sql), `${page.name}/${visual.id}/${name}`).not.toThrow();
          planCount++;
        }
      }
    }
    expect(planCount).toBeGreaterThan(20);
  });

  it('angka kartu sama dengan perhitungan langsung dari CSV', () => {
    const builder = new VisualQueryBuilder(report.model);
    const page = report.report.pages[0]!;
    const card = page.visuals.find((v) => v.id === 'c_total')!;
    const q = builder.build(card, [], undefined);
    const fromModel = db.run(q.plans.main!.sql).rows[0]![0];
    const direct = db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan').rows[0]![0];
    expect(fromModel).toBe(direct);
  });

  it('total target per toko memakai relasi Target → Toko, terpisah dari fakta penjualan', () => {
    const builder = new VisualQueryBuilder(report.model);
    const visual = report.report.pages[2]!.visuals.find((v) => v.id === 'col_toko')!;
    const rows = db.run(builder.build(visual, [], undefined).plans.main!.sql).rows;
    const direct = db.run(
      `SELECT t.nama_toko, SUM(x.target_penjualan) FROM tbl_target x JOIN tbl_toko t USING (id_toko) GROUP BY 1`,
    ).rows;
    const byName = new Map(direct.map((r) => [r[0], r[1]]));
    for (const r of rows) expect(r[2]).toBe(byName.get(r[0]));
  });

  it('subtotal matriks dihitung engine, sama dengan agregasi langsung', () => {
    const builder = new VisualQueryBuilder(report.model);
    const visual = report.report.pages[1]!.visuals.find((v) => v.id === 'mx_produk')!;
    const plans = builder.build(visual, [], undefined).plans;
    const level1 = db.run(plans.r1!.sql).rows;
    const direct = db.run(
      `SELECT p.kategori, year(s.tanggal), SUM(s.nilai_penjualan) FROM tbl_penjualan s JOIN tbl_produk p USING (id_produk) GROUP BY 1, 2`,
    ).rows;
    const key = (k: unknown, y: unknown) => `${String(k)}|${String(y)}`;
    const map = new Map(direct.map((r) => [key(r[0], r[1]), r[2]]));
    for (const r of level1) {
      if (r[0] === null) continue;
      expect(r[2]).toBe(map.get(key(r[0], r[1])));
    }
  });

  it('baris yatim (P099) tampil sebagai kategori kosong, bukan hilang', () => {
    const builder = new VisualQueryBuilder(report.model);
    const visual = report.report.pages[0]!.visuals.find((v) => v.id === 'bar_kat')!;
    const rows = db.run(builder.build(visual, [], undefined).plans.main!.sql).rows;
    const blank = rows.find((r) => r[0] === null);
    expect(blank?.[1]).toBe(450000);
  });
});
