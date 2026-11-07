import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import { filtersForVisual } from '../report/filterContext';
import { parseReportText } from '../report/serialize';
import type { Page } from '../report/types';
import { VisualQueryBuilder } from '../visuals/query';
import type { TableMeta } from '../model/types';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Halaman "Fungsi Lanjutan" laporan contoh (Sub-fase 2D-2): sort by column (nama bulan menurut
 * nomor bulan), USERELATIONSHIP (tanggal lunas), VAR, context transition, ENDOFMONTH, NEXTMONTH, dan
 * CALCULATETABLE, dengan filter halaman tahun 2024. Semua angka dibandingkan dengan agregasi SQL
 * langsung atas data mentah CSV (bukan tabel hasil transformasi).
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
let db: TestDb;
let builder: VisualQueryBuilder;
let tables: TableMeta[];

const page = (): Page => report.report.pages.find((p) => p.id === 'pg_fungsi')!;
const lunas = (alias = '') => `(${alias}tanggal + CASE ${alias}metode_bayar WHEN 'QRIS' THEN 1 WHEN 'Kartu' THEN 2 WHEN 'Transfer' THEN 3 ELSE 0 END)`;
const LUNAS = lunas();
const RAW = 'tbl_penjualan__sumber';

function run(id: string): Record<string, QueryResult> {
  const p = page();
  const visual = p.visuals.find((v) => v.id === id)!;
  const queries = builder.build(visual, filtersForVisual(p, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
  return Object.fromEntries(Object.entries(queries.plans).map(([k, plan]) => [k, db.run(plan.sql)]));
}

const one = (sql: string): Scalar => db.run(sql).rows[0]![0]!;

beforeAll(async () => {
  db = await createTestDb();
  tables = await loadReportIntoDb(db, report);
  builder = new VisualQueryBuilder({ ...report.model, tables });
});

describe('laporan contoh: halaman Fungsi Lanjutan', () => {
  it('model: kolom kalkulasi tanggal lunas, relasi nonaktif, dan nama bulan diurutkan menurut nomor bulan', () => {
    const pj = tables.find((t) => t.id === 'penjualan')!;
    expect(pj.stepIssues ?? []).toEqual([]);
    expect(pj.columns.map((c) => c.name)).toContain('tanggal_lunas');
    expect(one(`SELECT COUNT(*) FROM tbl_penjualan p JOIN ${RAW} r USING (id_transaksi) WHERE p.tanggal_lunas IS DISTINCT FROM ${lunas('r.')}`)).toBe(0);
    expect(report.model.relationships.find((r) => r.id === 'r_pj_kal_lunas')!.active).toBe(false);
    expect(tables.find((t) => t.id === 'kalender')!.sortBy).toEqual({ nama_bulan: 'bulan' });
  });

  it('kartu: rata-rata bulanan (context transition), bulan di atas rata-rata (VAR), tanggal lunas, CALCULATETABLE', () => {
    const monthly = db.run(`SELECT month(tanggal), SUM(nilai_penjualan) FROM ${RAW} WHERE year(tanggal) = 2024 GROUP BY 1`).rows.map((r) => r[1] as number);
    const avg = monthly.reduce((a, b) => a + b, 0) / monthly.length;
    expect(run('c_fl_rata').main!.rows[0]![0] as number).toBeCloseTo(avg, 6);
    expect(run('c_fl_atas').main!.rows[0]![0]).toBe(monthly.filter((v) => v > avg).length);
    // USERELATIONSHIP: penjualan yang dananya diterima pada 2024 (termasuk transaksi akhir Desember 2023).
    expect(run('c_fl_lunas').main!.rows[0]![0]).toBe(one(`SELECT SUM(nilai_penjualan) FROM ${RAW} WHERE year(${LUNAS}) = 2024`));
    expect(run('c_fl_besar').main!.rows[0]![0]).toBe(
      one(`SELECT COUNT(*) FROM ${RAW} s JOIN tbl_produk p USING (id_produk) WHERE year(s.tanggal) = 2024 AND p.kategori = 'Elektronik' AND s.jumlah >= 2`),
    );
  });

  it('grafik kolom: bulan urut Januari … Desember, tanggal transaksi dan tanggal lunas per bulan', () => {
    const rows = run('col_fl_bulan').main!.rows;
    const months = db.run(`SELECT nama_bulan FROM tbl_kalender WHERE tahun = 2024 GROUP BY nama_bulan, bulan ORDER BY bulan`).rows.map((r) => r[0]);
    expect(rows.map((r) => r[0])).toEqual(months);
    expect(months[0]).toBe('Januari');
    const byTx = Object.fromEntries(db.run(`SELECT k.nama_bulan, SUM(s.nilai_penjualan) FROM ${RAW} s JOIN tbl_kalender k ON k.tanggal = s.tanggal WHERE k.tahun = 2024 GROUP BY 1`).rows.map((r) => [r[0], r[1]]));
    const byPaid = Object.fromEntries(db.run(`SELECT k.nama_bulan, SUM(s.nilai_penjualan) FROM ${RAW} s JOIN tbl_kalender k ON k.tanggal = ${lunas('s.')} WHERE k.tahun = 2024 GROUP BY 1`).rows.map((r) => [r[0], r[1]]));
    for (const r of rows) {
      expect(r[1], String(r[0])).toBe(byTx[r[0] as string]);
      expect(r[2], String(r[0])).toBe(byPaid[r[0] as string]);
    }
    // Pembayaran transfer Januari diterima sebagian di Februari: kedua seri berbeda.
    expect(rows[0]![1]).not.toBe(rows[0]![2]);
  });

  it('format kondisional grafik: bulan kuat/lemah menurut posisi dalam rentang penjualan bulanan', async () => {
    const { chartCf } = await import('../visuals/chartCf');
    const p = page();
    const visual = p.visuals.find((v) => v.id === 'col_fl_bulan')!;
    const queries = builder.build(visual, filtersForVisual(p, visual, null, undefined, { reportFilters: report.report.filters }), undefined);
    const results = Object.fromEntries(Object.entries(queries.plans).map(([k, plan]) => [k, db.run(plan.sql)]));
    const cf = chartCf(visual, queries, results, 'light')!;
    const values = results.main!.rows.map((r) => r[1] as number);
    const mid = Math.min(...values) + 0.5 * (Math.max(...values) - Math.min(...values));
    for (const r of results.main!.rows) {
      expect(cf.style(r, 0)!.mark!.icon, String(r[0])).toBe((r[1] as number) >= mid ? 'circle' : 'triangle');
      // Seri tanggal lunas tidak diformat.
      expect(cf.style(r, 1)).toBeNull();
    }
    expect(results.main!.rows.filter((r) => cf.style(r, 0)!.mark!.icon === 'circle').length).toBeGreaterThan(0);
  });

  it('tabel: porsi dalam tahun (VAR), hari terakhir bulan (ENDOFMONTH), bulan berikutnya (NEXTMONTH), total', () => {
    const res = run('tb_fl_bulan');
    const rows = res.main!.rows;
    const year = one(`SELECT SUM(nilai_penjualan) FROM ${RAW} WHERE year(tanggal) = 2024`) as number;
    const monthSum = (m: number, y = 2024) => one(`SELECT SUM(nilai_penjualan) FROM ${RAW} WHERE year(tanggal) = ${y} AND month(tanggal) = ${m}`);
    const lastDay = (m: number) => one(`SELECT SUM(nilai_penjualan) FROM ${RAW} WHERE tanggal = last_day(make_date(2024, ${m}, 1))`);
    expect(rows).toHaveLength(12);
    rows.forEach((r, i) => {
      const m = i + 1;
      expect(r[1], `bulan ${m}`).toBe(monthSum(m));
      expect(r[2] as number, `bulan ${m}`).toBeCloseTo((monthSum(m) as number) / year, 12);
      expect(r[3], `bulan ${m}`).toBe(lastDay(m));
      // Desember: Januari 2025 di luar tabel tanggal → BLANK.
      expect(r[4], `bulan ${m}`).toBe(m === 12 ? null : monthSum(m + 1));
    });
    const totalRow = res.total!.rows[0]!;
    expect(totalRow[0]).toBe(year);
    expect(totalRow[1]).toBe(1);
    expect(totalRow[2]).toBe(lastDay(12));
    expect(totalRow[3]).toBeNull();
  });
});
