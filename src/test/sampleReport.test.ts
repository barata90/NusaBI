import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { csvReadSql } from '../engine/import/csv';
import { quoteIdent } from '../engine/sql';
import type { TableMeta } from '../model/types';
import { parseReportText } from '../report/serialize';
import { VisualQueryBuilder } from '../visuals/query';
import { filtersForVisual } from '../report/filterContext';
import { checkBookmark } from '../report/bookmarks';
import type { QueryResult } from '../engine/result';
import { singleValueCf, tableCf, matrixCf } from '../visuals/cfData';
import { buildMatrixData } from '../visuals/matrixData';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Uji ujung ke ujung tanpa browser: laporan contoh dimuat seperti di aplikasi (data mentah
 * dari CSV, lalu langkah transformasi diterapkan), kemudian SETIAP visual di setiap halaman
 * dikompilasi dan dijalankan di DuckDB. Angka utama dicocokkan dengan perhitungan langsung
 * dari CSV, dan tabel hasil transformasi dicocokkan baris demi baris dengan versi bersihnya.
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
let db: TestDb;
let tables: TableMeta[];

const describeTable = (name: string) => db.run(`SELECT column_name, column_type FROM (DESCRIBE ${quoteIdent(name)})`).rows;

beforeAll(async () => {
  db = await createTestDb();
  tables = await loadReportIntoDb(db, report);
  // Versi bersih sebagai pembanding (dibaca langsung dari CSV acuan).
  for (const name of ['toko', 'target']) {
    db.db.registerFileText(`${name}.csv`, readFileSync(join(SAMPLES_DIR, `${name}.csv`), 'utf8'));
    db.run(`CREATE TABLE acuan_${name} AS SELECT * FROM ${csvReadSql(`${name}.csv`, { delimiter: ',', header: true }, { sampleAll: true })}`);
  }
});

describe('laporan contoh', () => {
  it('semua langkah transformasi berhasil, tanpa masalah tercatat', () => {
    for (const t of tables) expect(t.stepIssues ?? [], t.name).toEqual([]);
  });

  it('tipe kolom data mentah sesuai skema rawColumns yang tercatat', () => {
    for (const table of report.model.tables) {
      if (!table.rawSqlName) continue;
      const cols = describeTable(table.rawSqlName);
      expect(cols.map((c) => c[0]), table.name).toEqual(table.rawColumns!.map((c) => c.name));
      expect(cols.map((c) => c[1]), table.name).toEqual(table.rawColumns!.map((c) => c.sqlType));
    }
  });

  it('tipe kolom tabel hasil sesuai skema yang tercatat di laporan', () => {
    for (const table of report.model.tables) {
      const cols = describeTable(table.sqlName);
      expect(cols.map((c) => c[0]), table.name).toEqual(table.columns.map((c) => c.name));
      expect(cols.map((c) => c[1]), table.name).toEqual(table.columns.map((c) => c.sqlType));
    }
  });

  it('Toko hasil pembersihan toko_mentah.csv identik dengan toko.csv (isi dan urutan)', () => {
    const got = db.run('SELECT * FROM tbl_toko').rows;
    const want = db.run('SELECT * FROM acuan_toko').rows;
    expect(got).toEqual(want);
    expect(got).toHaveLength(12);
  });

  it('Target hasil unpivot target_bulanan.csv identik dengan target.csv (isi dan urutan)', () => {
    const got = db.run('SELECT * FROM tbl_target').rows;
    const want = db.run('SELECT * FROM acuan_target').rows;
    expect(got).toEqual(want);
    expect(got).toHaveLength(24 * 12);
  });

  it('kolom terhitung periode_kuartal dan tahun_bulan di tabel tanggal', () => {
    expect(db.run(`SELECT COUNT(DISTINCT tahun_bulan), MIN(tahun_bulan), MAX(tahun_bulan) FROM tbl_kalender`).rows).toEqual([[24, '2023-01', '2024-12']]);
    const rows = db.run(`SELECT DISTINCT periode_kuartal FROM tbl_kalender ORDER BY 1`).rows.map((r) => r[0]);
    expect(rows).toEqual(['2023 K1', '2023 K2', '2023 K3', '2023 K4', '2024 K1', '2024 K2', '2024 K3', '2024 K4']);
    expect(db.run('SELECT COUNT(*) FROM tbl_kalender').rows[0]![0]).toBe(731);
  });

  it('tabel turunan Ringkasan Produk: total sama dengan Penjualan, produk yatim tidak hilang', () => {
    const [sumRing, sumTrx, n] = db.run('SELECT SUM(total_penjualan), SUM(jumlah_transaksi), COUNT(*) FROM tbl_ringkasan').rows[0]!;
    const [sumPj, trx, distinctProduk] = db.run('SELECT SUM(nilai_penjualan), COUNT(*), COUNT(DISTINCT id_produk) FROM tbl_penjualan').rows[0]!;
    expect(Number(sumRing)).toBe(Number(sumPj));
    expect(Number(sumTrx)).toBe(Number(trx));
    expect(n).toBe(distinctProduk);
    // Merge left: P099 tidak ada di Produk, barisnya tetap ada dengan nama BLANK.
    expect(db.run(`SELECT nama_produk, total_penjualan FROM tbl_ringkasan WHERE id_produk = 'P099'`).rows).toEqual([[null, 450000]]);
    // Urut menurun berdasarkan total.
    const totals = db.run('SELECT total_penjualan FROM tbl_ringkasan').rows.map((r) => Number(r[0]));
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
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
    expect(planCount).toBeGreaterThan(25);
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

  it('Kalender ditandai sebagai tabel tanggal dan lolos pemeriksaan (unik, tanpa BLANK, kontinu)', async () => {
    const kalender = tables.find((t) => t.id === 'kalender')!;
    expect(kalender.dateTable).toEqual({ column: 'tanggal' });
    const { checkDateTable } = await import('../engine/transform/calendar');
    expect(await checkDateTable(db, kalender, 'tanggal')).toMatchObject({ ok: true, rows: 731, partialYears: false });
  });

  it('halaman Time Intelligence: YTD, tahun lalu, dan YoY per bulan sama dengan agregasi langsung', () => {
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    const page = report.report.pages.find((p) => p.id === 'pg_ti')!;
    const matrix = page.visuals.find((v) => v.id === 'mx_yoy')!;
    const rows = db.run(builder.build(matrix, [], undefined).plans.r2!.sql).rows;
    const monthly = new Map(
      db.run(`SELECT year(tanggal), month(tanggal), SUM(nilai_penjualan) FROM tbl_penjualan GROUP BY 1, 2`).rows.map((r) => [`${r[0]}-${r[1]}`, Number(r[2])]),
    );
    const ytd = (y: number, m: number) => Array.from({ length: m }, (_, i) => monthly.get(`${y}-${i + 1}`) ?? 0).reduce((a, b) => a + b, 0);
    expect(rows).toHaveLength(24);
    for (const [y, m, total, ly, yoy, ytdValue] of rows as Array<[number, number, number, number | null, number | null, number]>) {
      expect(total).toBe(monthly.get(`${y}-${m}`));
      expect(ytdValue).toBe(ytd(y, m));
      if (y === 2023) {
        expect(ly).toBeNull();
        expect(yoy).toBeNull();
      } else {
        expect(ly).toBe(monthly.get(`2023-${m}`));
        expect(yoy).toBeCloseTo((total - ly!) / ly!, 12);
      }
    }
    // Subtotal per tahun dan total dihitung engine: YTD = total setahun / tahun terakhir.
    const perYear = db.run(builder.build(matrix, [], undefined).plans.r1!.sql).rows;
    expect(perYear.map((r) => [r[0], r[4]])).toEqual([
      [2023, ytd(2023, 12)],
      [2024, ytd(2024, 12)],
    ]);
    const grand = db.run(builder.build(matrix, [], undefined).plans.g!.sql).rows[0]!;
    // Total: semua tanggal terlihat → tahun lalu = 2023 (2022 tidak ada di Kalender), YTD = 2024.
    expect(grand[0]).toBe(ytd(2023, 12) + ytd(2024, 12));
    expect(grand[1]).toBe(ytd(2023, 12));
    expect(grand[3]).toBe(ytd(2024, 12));
  });

  it('kartu YTD dan YTD tahun lalu mengikuti slicer tahun', () => {
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    const page = report.report.pages.find((p) => p.id === 'pg_ti')!;
    const filters = [{ target: { tableId: 'kalender', column: 'tahun' }, predicate: { kind: 'in' as const, values: [2024] } }];
    const value = (id: string) => db.run(builder.build(page.visuals.find((v) => v.id === id)!, filters, undefined).plans.main!.sql).rows[0]![0];
    const sumYear = (y: number) => Number(db.run(`SELECT SUM(nilai_penjualan) FROM tbl_penjualan WHERE year(tanggal) = ${y}`).rows[0]![0]);
    expect(value('c_ytd')).toBe(sumYear(2024));
    expect(value('c_ly')).toBe(sumYear(2023));
    // Kartu pertumbuhan memakai YTD vs YTD tahun lalu agar bermakna juga tanpa filter tahun.
    expect(value('c_yoy')).toBeCloseTo((sumYear(2024) - sumYear(2023)) / sumYear(2023), 12);
    expect(db.run(builder.build(page.visuals.find((v) => v.id === 'c_yoy')!, [], undefined).plans.main!.sql).rows[0]![0]).toBeCloseTo(
      (sumYear(2024) - sumYear(2023)) / sumYear(2023),
      12,
    );
    expect(value('c_bulan')).toBe('Beberapa bulan');
  });

  it('baris yatim (P099) tampil sebagai kategori kosong, bukan hilang', () => {
    const builder = new VisualQueryBuilder(report.model);
    const visual = report.report.pages[0]!.visuals.find((v) => v.id === 'bar_kat')!;
    const rows = db.run(builder.build(visual, [], undefined).plans.main!.sql).rows;
    const blank = rows.find((r) => r[0] === null);
    expect(blank?.[1]).toBe(450000);
  });

  it('halaman Format & Navigasi: semua format kondisional terikat, ikon capaian sesuai hitungan manual', () => {
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    const page = report.report.pages.find((p) => p.id === 'pg_format')!;
    const run = (id: string) => {
      const visual = page.visuals.find((v) => v.id === id)!;
      const queries = builder.build(visual, [], undefined);
      const results: Record<string, QueryResult> = {};
      for (const [name, plan] of Object.entries(queries.plans)) results[name] = db.run(plan.sql);
      return { visual, queries, results };
    };
    const tb = run('tb_fmt_toko');
    const cf = tableCf(tb.visual, tb.queries, tb.results, 'light', 5000)!;
    expect(cf.runtime.issues).toEqual([]);
    // Capaian = penjualan / target per toko, dihitung langsung dari tabel hasil.
    const manual = new Map(
      db
        .run(
          `SELECT t.nama_toko, s.total / g.target FROM tbl_toko t
           JOIN (SELECT id_toko, SUM(nilai_penjualan) AS total FROM tbl_penjualan GROUP BY 1) s USING (id_toko)
           JOIN (SELECT id_toko, SUM(target_penjualan) AS target FROM tbl_target GROUP BY 1) g USING (id_toko)`,
        )
        .rows.map((r) => [r[0], Number(r[1])]),
    );
    const expected = (ratio: number) => (ratio >= 1 ? 'check' : ratio >= 0.98 ? 'warning' : 'cross');
    const counts: Record<string, number> = {};
    tb.results.main!.rows.forEach((row, i) => {
      const icon = cf.cell(i, 3)!.style!.marks[0]!.icon;
      expect(icon, String(row[0])).toBe(expected(manual.get(row[0])!));
      counts[icon] = (counts[icon] ?? 0) + 1;
    });
    expect(counts).toEqual({ check: 3, warning: 6, cross: 3 });
    // Baris total ikut diberi ikon (cakupan total diaktifkan): 6,098 M / 6,175 M = 98,75% → peringatan.
    expect(cf.total(3)!.style!.marks[0]!.icon).toBe('warning');
    // Aturan teks pada kolom pulau: hanya toko di Jawa.
    const jawa = tb.results.main!.rows.filter((_, i) => cf.cell(i, 1)?.style).map((r) => r[1]);
    expect(new Set(jawa)).toEqual(new Set(['Jawa']));
    expect(jawa).toHaveLength(5);

    const mx = run('mx_fmt');
    const data = buildMatrixData(mx.results, 2, 1, 20000);
    const mcf = matrixCf(mx.visual, mx.queries, mx.results, data, 'light')!;
    expect(mcf.runtime.issues).toEqual([]);
    expect(mcf.cell({ level: 1, prefix: ['Elektronik'], combo: [2024], grand: false }, 0)!.style?.background).toBeTruthy();
    expect(mcf.cell({ level: 0, prefix: [], combo: [2024], grand: true }, 0)!.style).toBeNull();

    for (const id of ['c_fmt_capaian', 'k_fmt_total']) {
      const r = run(id);
      expect(singleValueCf(r.visual, r.queries, r.results, 'light')!.runtime.issues, id).toEqual([]);
    }
    const kpi = run('k_fmt_total');
    expect(singleValueCf(kpi.visual, kpi.queries, kpi.results, 'light')!.cell!.style!.marks[0]!.icon).toBe('diamond');
  });

  it('bookmark dan tombol contoh merujuk elemen yang ada', () => {
    const state = { pages: report.report.pages, activePageId: 'pg_format', crossFilters: {}, drill: {} };
    const bookmarks = report.report.bookmarks ?? [];
    expect(bookmarks.map((b) => b.name)).toEqual(['Elektronik 2024', 'Tren kuartal 2024', 'Format tanpa filter', 'Top 3 produk']);
    for (const b of bookmarks) expect(checkBookmark(b, state, tables), b.name).toEqual([]);
    const pageIds = new Set(report.report.pages.map((p) => p.id));
    const bookmarkIds = new Set(bookmarks.map((b) => b.id));
    const buttons = report.report.pages.flatMap((p) => p.visuals).filter((v) => v.type === 'button');
    expect(buttons.length).toBeGreaterThanOrEqual(4);
    for (const btn of buttons) {
      const action = btn.options.button!.action;
      if (action.kind === 'page') expect(pageIds.has(action.pageId)).toBe(true);
      if (action.kind === 'bookmark') expect(bookmarkIds.has(action.bookmarkId)).toBe(true);
    }
  });

  it('bookmark Elektronik 2024 memberi angka sama dengan agregasi langsung', () => {
    const builder = new VisualQueryBuilder({ ...report.model, tables });
    const b = report.report.bookmarks!.find((x) => x.id === 'bm_elek_2024')!;
    const page = report.report.pages.find((p) => p.id === b.pageId)!;
    const pages = report.report.pages.map((p) => ({ ...p, visuals: p.visuals.map((v) => (b.slicers[v.id] ? { ...v, selection: b.slicers[v.id]!.selection } : v)) }));
    const applied = pages.find((p) => p.id === page.id)!;
    const card = applied.visuals.find((v) => v.id === 'c_total')!;
    const value = db.run(builder.build(card, filtersForVisual(applied, card, null, undefined), undefined).plans.main!.sql).rows[0]![0];
    const direct = db.run(
      `SELECT SUM(s.nilai_penjualan) FROM tbl_penjualan s JOIN tbl_produk p USING (id_produk) WHERE year(s.tanggal) = 2024 AND p.kategori = 'Elektronik'`,
    ).rows[0]![0];
    expect(value).toBe(direct);
  });
});
