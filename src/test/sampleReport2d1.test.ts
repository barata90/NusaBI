import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { ColumnFilter, Scalar } from '../model/filters';
import { applyBookmarkState } from '../report/bookmarks';
import { filtersForVisual } from '../report/filterContext';
import { topNRequests } from '../report/filterPane';
import { parseReportText } from '../report/serialize';
import { setSyncedSelection, syncMembers } from '../report/sync';
import type { Page, VisualConfig } from '../report/types';
import { pieView, treemapView } from '../visuals/models2c2';
import { VisualQueryBuilder } from '../visuals/query';
import { topNFilter, topNSql } from '../visuals/topN';
import type { TableMeta } from '../model/types';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Halaman "Filter & Interaksi" laporan contoh (Sub-fase 2D-1): filter halaman (tahun berjalan per
 * 31 Des 2024 dan pembersihan kode P099), Top N tingkat visual, slicer yang disinkronkan, pai dan
 * treemap dengan "Lainnya", dan bookmark yang menyimpan filter. Semua angka dibandingkan dengan
 * agregasi SQL langsung atas tabel hasil.
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
const TODAY = '2026-11-07';
let db: TestDb;
let builder: VisualQueryBuilder;
let tables: TableMeta[];

/** Konteks halaman: tahun 2024 dan bukan P099 (filter halaman), ditambah kondisi tambahan. */
const scope = (extra = '') => `FROM tbl_penjualan s JOIN tbl_produk p USING (id_produk) WHERE year(s.tanggal) = 2024 AND s.id_produk <> 'P099' ${extra}`;

function run(page: Page, id: string) {
  const visual = page.visuals.find((v) => v.id === id)!;
  const base = filtersForVisual(page, visual, null, undefined, { reportFilters: report.report.filters, today: TODAY });
  const topN: ColumnFilter[] = topNRequests(visual).map((r) => topNFilter(r, db.run(topNSql(builder, r, base)).rows));
  const queries = builder.build(visual, [...base, ...topN], undefined);
  let results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, p]) => [k, db.run(p.sql)]));
  const more = queries.followUp?.(results) ?? {};
  results = { ...results, ...Object.fromEntries(Object.entries(more).map(([k, p]) => [k, db.run(p.sql)])) };
  return { visual, queries, results };
}

const filterPage = () => report.report.pages.find((p) => p.id === 'pg_filter')!;
const value = (r: QueryResult | undefined) => r?.rows[0]?.[0] ?? null;

beforeAll(async () => {
  db = await createTestDb();
  tables = await loadReportIntoDb(db, report);
  builder = new VisualQueryBuilder({ ...report.model, tables });
});

describe('laporan contoh: halaman Filter & Interaksi', () => {
  it('filter halaman: tahun berjalan per 31 Des 2024 dan tanpa kode P099 (tersembunyi, terkunci)', () => {
    const page = filterPage();
    expect(page.filters!.map((c) => [c.id, !!c.hidden, !!c.locked])).toEqual([
      ['pf_tahun', false, false],
      ['pf_p099', true, true],
    ]);
    expect(value(run(page, 'c_flt_total').results.main)).toBe(value(db.run(`SELECT SUM(s.nilai_penjualan) ${scope()}`)));
    expect(value(run(page, 'c_flt_trx').results.main)).toBe(value(db.run(`SELECT COUNT(*) ${scope()}`)));
    // Filter laporan contoh (pulau) belum dipilih, sehingga halaman lain tidak berubah.
    expect(report.report.filters!.map((c) => c.id)).toEqual(['rf_pulau']);
    const ringkasan = report.report.pages.find((p) => p.id === 'pg_ringkasan')!;
    const card = ringkasan.visuals.find((v) => v.id === 'c_total')!;
    expect(value(db.run(builder.build(card, filtersForVisual(ringkasan, card, null, undefined, { reportFilters: report.report.filters }), undefined).plans.main!.sql))).toBe(
      value(db.run('SELECT SUM(nilai_penjualan) FROM tbl_penjualan')),
    );
  });

  it('Top 5 produk tingkat visual dihitung dalam konteks halaman, nilai yang sama ikut', () => {
    const { results } = run(filterPage(), 'tb_flt_top');
    const direct = db.run(
      `SELECT nama_produk, total FROM (SELECT p.nama_produk, SUM(s.nilai_penjualan) AS total, rank() OVER (ORDER BY SUM(s.nilai_penjualan) DESC) AS r ${scope()} GROUP BY 1) WHERE r <= 5 ORDER BY 1`,
    ).rows;
    expect(direct.length).toBeGreaterThanOrEqual(5);
    expect([...results.main!.rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(direct);
    // Baris total tabel = total produk yang lolos Top N.
    expect(value(results.total)).toBe(direct.reduce((s, r) => s + Number(r[1]), 0));
  });

  it('pai subkategori: 5 terbesar + "Lainnya" dari engine; jumlah irisan = total halaman', () => {
    const { visual, queries, results } = run(filterPage(), 'pie_flt_sub');
    const v = pieView(visual, queries, results);
    const direct = db.run(`SELECT p.subkategori, SUM(s.nilai_penjualan) AS t ${scope()} GROUP BY 1 ORDER BY t DESC, 1`).rows;
    expect(v.rows.map((r) => [r[0], r[1]])).toEqual(direct.slice(0, 5));
    const rest = direct.slice(5);
    expect(v.others).toEqual({ value: rest.reduce((s, r) => s + Number(r[1]), 0), count: rest.length, atLeast: false });
    expect(v.rows.reduce((s, r) => s + Number(r[1]), 0) + v.others!.value!).toBe(value(db.run(`SELECT SUM(s.nilai_penjualan) ${scope()}`)));
  });

  it('treemap produk: produk di bawah 4% total digabung menjadi "Lainnya"', () => {
    const { queries, results } = run(filterPage(), 'tm_flt_produk');
    const v = treemapView(queries, results);
    const total = Number(value(db.run(`SELECT SUM(s.nilai_penjualan) ${scope()}`)));
    const direct = db.run(`SELECT p.nama_produk, SUM(s.nilai_penjualan) AS t ${scope()} GROUP BY 1 ORDER BY t DESC, 1`).rows;
    const big = direct.filter((r) => Number(r[1]) / total >= 0.04);
    const small = direct.filter((r) => Number(r[1]) / total < 0.04);
    expect(small.length).toBeGreaterThan(0);
    expect(new Set(v.model.nodes.map((n) => n.key))).toEqual(new Set(big.map((r) => r[0])));
    expect(v.others).toEqual({ value: small.reduce((s, r) => s + Number(r[1]), 0), count: small.length, atLeast: false });
  });

  it('slicer kategori disinkronkan dengan slicer Ringkasan; pilihan berlaku di kedua halaman', () => {
    const pages = report.report.pages;
    const flt = filterPage().visuals.find((v) => v.id === 's_flt_kat')!;
    expect(syncMembers(pages, flt).map((m) => m.visual.id).sort()).toEqual(['s_flt_kat', 's_kat']);
    const synced = setSyncedSelection(pages, 's_flt_kat', { kind: 'in', values: ['Elektronik'] });
    const ringkasan = synced.find((p) => p.id === 'pg_ringkasan')!;
    const card = ringkasan.visuals.find((v) => v.id === 'c_total')!;
    expect(value(db.run(builder.build(card, filtersForVisual(ringkasan, card, null, undefined), undefined).plans.main!.sql))).toBe(
      value(db.run(`SELECT SUM(s.nilai_penjualan) FROM tbl_penjualan s JOIN tbl_produk p USING (id_produk) WHERE p.kategori = 'Elektronik'`)),
    );
    const page = synced.find((p) => p.id === 'pg_filter')!;
    expect(value(run(page, 'c_flt_total').results.main)).toBe(value(db.run(`SELECT SUM(s.nilai_penjualan) ${scope("AND p.kategori = 'Elektronik'")}`)));
  });

  it('bookmark "Top 3 produk" menyimpan filter: Top 5 diganti Top 3, bookmark lama tidak mengubah filter', () => {
    const b = report.report.bookmarks!.find((x) => x.id === 'bm_flt_top3')!;
    const state = { pages: report.report.pages, activePageId: 'pg_ringkasan', crossFilters: {}, drill: {}, filters: report.report.filters };
    const applied = applyBookmarkState(b, state, tables);
    expect(applied.issues).toEqual([]);
    expect(applied.activePageId).toBe('pg_filter');
    const page = applied.pages.find((p) => p.id === 'pg_filter')!;
    const { results } = run(page, 'tb_flt_top');
    const direct = db.run(
      `SELECT nama_produk, total FROM (SELECT p.nama_produk, SUM(s.nilai_penjualan) AS total, rank() OVER (ORDER BY SUM(s.nilai_penjualan) DESC) AS r ${scope()} GROUP BY 1) WHERE r <= 3 ORDER BY 1`,
    ).rows;
    expect([...results.main!.rows].sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual(direct);
    // Bookmark Sub-fase 2C-1 tanpa filter: kartu filter tetap seperti semula.
    const old = report.report.bookmarks!.find((x) => x.id === 'bm_elek_2024')!;
    const back = applyBookmarkState(old, { ...state, pages: applied.pages, filters: applied.filters }, tables);
    expect(back.pages.find((p) => p.id === 'pg_filter')!.visuals.find((v) => v.id === 'tb_flt_top')!.filters![0]!.filter).toMatchObject({ kind: 'topN', n: 3 });
    // Pilihan kategori ikut seragam di kedua slicer yang disinkronkan.
    const sel = (pages: Page[], id: string) => pages.flatMap((p) => p.visuals).find((v: VisualConfig) => v.id === id)!.selection;
    expect(sel(back.pages, 's_flt_kat')).toEqual({ kind: 'in', values: ['Elektronik'] as Scalar[] });
    expect(sel(back.pages, 's_kat')).toEqual({ kind: 'in', values: ['Elektronik'] as Scalar[] });
  });

  it('kolom kunci dan measure bantu disembunyikan dari panel field tetapi tetap dipakai', () => {
    const penjualan = report.model.tables.find((t) => t.id === 'penjualan')!;
    expect(penjualan.hiddenColumns).toEqual(['id_transaksi', 'id_produk', 'id_toko']);
    expect(report.model.measures.find((m) => m.id === 'm_target_atas')!.hidden).toBe(true);
    // Gauge tetap memakai measure tersembunyi sebagai maksimum; filter halaman memakai kolom tersembunyi.
    const lanjutan = report.report.pages.find((p) => p.id === 'pg_lanjutan')!;
    const gauge = lanjutan.visuals.find((v) => v.id === 'g_capaian')!;
    const row = db.run(builder.build(gauge, [], undefined).plans.main!.sql).rows[0]!;
    expect(row[1]).toBe(Number(value(db.run('SELECT SUM(target_penjualan) FROM tbl_target'))) * 1.25);
  });
});
