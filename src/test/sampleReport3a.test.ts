import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import { buildInsightView, type InsightCard } from '../insights/cards';
import { ANOMALY_PLAN } from '../insights/queries';
import { readSeriesStats, type SeriesStats } from '../insights/stats';
import type { Scalar } from '../model/filters';
import type { TableMeta } from '../model/types';
import { filtersForVisual } from '../report/filterContext';
import { parseReportText } from '../report/serialize';
import type { Page } from '../report/types';
import { anomalyView } from '../visuals/anomalyData';
import { VisualQueryBuilder, type RuntimeOptions, type VisualQueries } from '../visuals/query';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';
import { closeTo, referenceCategories, referenceSeries } from './robustReference';

/**
 * Halaman "Insight" laporan contoh (Sub-fase 3A). Setiap angka dibandingkan dengan agregasi SQL
 * langsung atas data mentah CSV (penjualan, produk, dan toko.csv yang dibaca terpisah), dan setiap
 * statistik dengan implementasi acuan JavaScript (`robustReference.ts`).
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
let db: TestDb;
let builder: VisualQueryBuilder;
let tables: TableMeta[];

const RAW = 'tbl_penjualan__sumber';
/** Penjualan mentah dengan atribut produk dan toko (LEFT JOIN: kode yatim P099 → BLANK). */
const FACT = `(SELECT s.*, p.kategori, p.nama_produk, t.pulau FROM ${RAW} s LEFT JOIN read_csv('produk.csv') p USING (id_produk) LEFT JOIN read_csv('toko.csv') t USING (id_toko))`;

const page = (): Page => report.report.pages.find((p) => p.id === 'pg_insight')!;

function run(id: string, opts: { runtime?: RuntimeOptions; page?: Page } = {}): { queries: VisualQueries; results: Record<string, QueryResult> } {
  const p = opts.page ?? page();
  const visual = p.visuals.find((v) => v.id === id)!;
  const queries = builder.build(visual, filtersForVisual(p, visual, null, undefined, { reportFilters: report.report.filters }), undefined, opts.runtime ?? {});
  const results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, plan]) => [k, db.run(plan.sql)]));
  for (const [k, plan] of Object.entries(queries.followUp?.(results) ?? {})) results[k] = db.run(plan.sql);
  return { queries, results };
}

/** Deret oracle: (kunci, nilai) urut naik. */
function oracle(sql: string): Array<{ keys: Scalar[]; value: number }> {
  return db.run(sql).rows.map((r) => ({ keys: r.slice(0, -1), value: r[r.length - 1] as number }));
}

/** Statistik deret sama dengan oracle (nilai) dan acuan (harapan, rentang, skor-z, anomali, perubahan). */
function expectSeries(stats: SeriesStats, expected: Array<{ keys: Scalar[]; value: number }>, threshold: number, window: number) {
  expect(stats.points.map((p) => p.keys)).toEqual(expected.map((e) => e.keys));
  stats.points.forEach((p, i) => expect(closeTo(p.value, expected[i]!.value), `nilai ${JSON.stringify(p.keys)}`).toBe(true));
  const ref = referenceSeries(
    expected.map((e) => e.value),
    { threshold, window },
  );
  stats.points.forEach((p, i) => {
    const r = ref[i]!;
    const label = JSON.stringify(p.keys);
    expect(closeTo(p.expected, r.expected), `harapan ${label}`).toBe(true);
    expect(closeTo(p.lower, r.lower), `batas bawah ${label}`).toBe(true);
    expect(closeTo(p.upper, r.upper), `batas atas ${label}`).toBe(true);
    expect(closeTo(p.z, r.z), `skor-z ${label}`).toBe(true);
    expect(p.anomaly, `anomali ${label}`).toBe(r.anomaly);
    expect(p.bigChange, `perubahan besar ${label}`).toBe(r.big);
  });
}

const card = <K extends InsightCard['kind']>(cards: InsightCard[], kind: K) => cards.filter((c): c is Extract<InsightCard, { kind: K }> => c.kind === kind);

beforeAll(async () => {
  db = await createTestDb();
  tables = await loadReportIntoDb(db, report);
  for (const f of ['produk.csv', 'toko.csv']) db.db.registerFileText(f, readFileSync(join(SAMPLES_DIR, f), 'utf8'));
  builder = new VisualQueryBuilder({ ...report.model, tables });
});

const MONTHLY = `SELECT year(tanggal), month(tanggal), SUM(nilai_penjualan) FROM ${RAW} GROUP BY 1, 2 ORDER BY 1, 2`;

describe('laporan contoh: halaman Insight', () => {
  it('Insight Total Penjualan: deret bulanan, total, statistik, dan kartu anomali sama dengan oracle', () => {
    const { queries, results } = run('ins_total');
    const info = queries.insight!;
    expect(info.time!.grain).toBe('month');
    expect(info.dims.map((d) => d.name)).toEqual(['kategori', 'pulau', 'metode_bayar', 'nama_produk']);
    const view = buildInsightView(info, results);
    const expected = oracle(MONTHLY);
    expect(expected).toHaveLength(24);
    expectSeries(view.series!, expected, 3.5, 5);
    expect(view.total).toBe(db.run(`SELECT SUM(nilai_penjualan) FROM ${RAW}`).rows[0]![0]);
    // Kartu anomali: tepat titik yang ditandai acuan, urut menurut |skor-z|.
    const ref = referenceSeries(
      expected.map((e) => e.value),
      { threshold: 3.5, window: 5 },
    );
    const flagged = expected.map((e, i) => ({ keys: e.keys, z: ref[i]!.z, a: ref[i]!.anomaly })).filter((x) => x.a !== null);
    flagged.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    expect(card(view.cards, 'anomaly').map((c) => c.point.keys)).toEqual(flagged.slice(0, 3).map((f) => f.keys));
    // Desember 2023 (musim akhir tahun) jauh di atas median bergerak.
    expect(card(view.cards, 'anomaly')[0]!.point.keys).toEqual([2023, 12]);
    const latest = card(view.cards, 'latest')[0]!;
    expect(latest.to.keys).toEqual([2024, 12]);
    expect(latest.from!.keys).toEqual([2024, 11]);
    expect(latest.lastYear).toEqual({ keys: [2023, 12], value: expected[11]!.value });
  });

  it('penyumbang perubahan Nov → Des 2024 per dimensi sama dengan selisih per nilai dari CSV', () => {
    const { queries, results } = run('ins_total');
    const view = buildInsightView(queries.insight!, results);
    const drivers = card(view.cards, 'drivers')[0]!;
    expect(drivers.pending).toBe(false);
    const total = (db.run(`SELECT SUM(CASE WHEN month(tanggal) = 12 THEN nilai_penjualan ELSE -nilai_penjualan END) FROM ${RAW} WHERE year(tanggal) = 2024 AND month(tanggal) IN (11, 12)`).rows[0]![0] as number);
    expect(closeTo(drivers.total, total)).toBe(true);
    const columns = ['kategori', 'pulau', 'metode_bayar', 'nama_produk'];
    const deltas = (column: string) =>
      new Map(
        db
          .run(`SELECT ${column}, SUM(CASE WHEN month(tanggal) = 12 THEN nilai_penjualan ELSE -nilai_penjualan END) FROM ${FACT} WHERE year(tanggal) = 2024 AND month(tanggal) IN (11, 12) GROUP BY 1`)
          .rows.map((r) => [r[0] ?? null, r[1] as number]),
      );
    // Tiga dimensi teratas menurut porsi terbesar satu nilai; semua aditif.
    const ranked = columns
      .map((c, i) => ({ i, top: Math.max(...[...deltas(c).values()].map((d) => d / total)) }))
      .sort((a, b) => b.top - a.top)
      .slice(0, 3);
    expect(drivers.dims.map((d) => d.dim)).toEqual(ranked.map((r) => r.i));
    for (const d of drivers.dims) {
      const oracleDeltas = deltas(columns[d.dim]!);
      expect(d.additive).toBe(true);
      expect(closeTo(d.sumDelta, total)).toBe(true);
      expect(closeTo(d.topShare, ranked.find((r) => r.i === d.dim)!.top)).toBe(true);
      const top = [...oracleDeltas.entries()].filter(([, v]) => v * total > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
      expect(d.rows.map((r) => r.key)).toEqual(top.map(([k]) => k));
      d.rows.forEach((r, j) => {
        expect(closeTo(r.delta, top[j]![1])).toBe(true);
        expect(closeTo(r.share, top[j]![1] / total)).toBe(true);
      });
    }
  });

  it('"Jelaskan" Desember 2023: pasangan Nov → Des 2023 dan selisih per kategori dari CSV', () => {
    const { queries, results } = run('ins_total', { runtime: { insightFocus: [2023, 12] } });
    const view = buildInsightView(queries.insight!, results);
    expect(view.pair).toMatchObject({ from: { keys: [2023, 11] }, to: { keys: [2023, 12] }, focused: true });
    const drivers = card(view.cards, 'drivers')[0]!;
    const kategori = drivers.dims.find((d) => d.dim === 0)!;
    const rows = db
      .run(`SELECT kategori, SUM(CASE WHEN month(tanggal) = 12 THEN nilai_penjualan ELSE -nilai_penjualan END) AS d FROM ${FACT} WHERE year(tanggal) = 2023 AND month(tanggal) IN (11, 12) GROUP BY 1 HAVING d > 0 ORDER BY d DESC LIMIT 3`)
      .rows;
    expect(kategori.rows.map((r) => [r.key, r.delta])).toEqual(rows.map((r) => [r[0], r[1]]));
  });

  it('pencilan dimensi: nilai, skor-z, dan tanda sama dengan acuan; metode bayar (4 nilai) tidak dinilai', () => {
    const { queries, results } = run('ins_total');
    const view = buildInsightView(queries.insight!, results);
    const columns = ['kategori', 'pulau', 'metode_bayar', 'nama_produk'];
    columns.forEach((column, i) => {
      const values = db.run(`SELECT ${column}, SUM(nilai_penjualan) FROM ${FACT} GROUP BY 1`).rows.map((r) => ({ key: r[0] ?? null, value: r[1] as number }));
      const ref = referenceCategories(
        values.map((v) => v.value),
        { threshold: 3.5, window: 5 },
      );
      const flagged = values.map((v, j) => ({ ...v, ...ref[j]! })).filter((v) => v.outlier !== null);
      flagged.sort((a, b) => Math.abs(b.z) - Math.abs(a.z) || b.value - a.value);
      const c = card(view.cards, 'outlier').find((x) => x.dim === i);
      if (values.length < 5) {
        expect(c).toBeUndefined();
        expect(view.notes).toContainEqual({ kind: 'fewCategories', dim: i, n: values.length, min: 5 });
        return;
      }
      expect(c?.count ?? 0, column).toBe(flagged.length);
      if (!c) return;
      expect(c.values.map((v) => v.keys[0])).toEqual(flagged.slice(0, 3).map((f) => f.key));
      c.values.forEach((v, j) => {
        expect(closeTo(v.value, flagged[j]!.value)).toBe(true);
        expect(closeTo(v.z, flagged[j]!.z)).toBe(true);
      });
    });
    expect(card(view.cards, 'outlier').map((c) => c.dim)).toContain(3);
  });

  it('slicer pulau = Jawa: deret dan penyumbang dihitung ulang hanya untuk toko di Jawa', () => {
    const p = structuredClone(page());
    p.visuals.find((v) => v.id === 's_ins_pulau')!.selection = { kind: 'in', values: ['Jawa'] };
    const { queries, results } = run('ins_total', { page: p });
    const view = buildInsightView(queries.insight!, results);
    const expected = oracle(`SELECT year(tanggal), month(tanggal), SUM(nilai_penjualan) FROM ${FACT} WHERE pulau = 'Jawa' GROUP BY 1, 2 ORDER BY 1, 2`);
    expectSeries(view.series!, expected, 3.5, 5);
    const pulau = card(view.cards, 'drivers')[0]!.dims.find((d) => d.dim === 1)!;
    expect(pulau.rows.map((r) => r.key)).toEqual(['Jawa']);
    expect(pulau.topShare).toBeCloseTo(1, 12);
  });

  it('Insight Rata-rata per Transaksi per kuartal: deret pendek dicatat; selisih per kategori tidak aditif dan dilaporkan', () => {
    const { queries, results } = run('ins_rata');
    const view = buildInsightView(queries.insight!, results);
    const expected = oracle(`SELECT year(tanggal), quarter(tanggal), SUM(nilai_penjualan) / COUNT(*) FROM ${RAW} GROUP BY 1, 2 ORDER BY 1, 2`);
    expectSeries(view.series!, expected, 3.5, 5);
    expect(view.notes).toContainEqual({ kind: 'shortSeries', n: 8, min: 10 });
    expect(card(view.cards, 'anomaly')).toEqual([]);
    const drivers = card(view.cards, 'drivers')[0]!;
    expect(drivers.pair).toMatchObject({ from: { keys: [2024, 3] }, to: { keys: [2024, 4] } });
    const kategori = drivers.dims[0]!;
    const avg = (q: number) => `SUM(CASE WHEN quarter(tanggal) = ${q} THEN nilai_penjualan END) / COUNT(CASE WHEN quarter(tanggal) = ${q} THEN 1 END)`;
    const oracleDeltas = db.run(`SELECT kategori, COALESCE(${avg(4)}, 0) - COALESCE(${avg(3)}, 0) FROM ${FACT} WHERE year(tanggal) = 2024 AND quarter(tanggal) IN (3, 4) GROUP BY 1`).rows;
    const sum = oracleDeltas.reduce((s, r) => s + (r[1] as number), 0);
    expect(closeTo(kategori.sumDelta, sum)).toBe(true);
    expect(kategori.additive).toBe(false);
    expect(closeTo(drivers.total, expected[7]!.value - expected[6]!.value)).toBe(true);
  });

  it('grafik garis bulanan: deteksi anomali sama dengan oracle; Desember 2023 di atas rentang', () => {
    const { queries, results } = run('line_ins_bulan');
    const stats = readSeriesStats(results[ANOMALY_PLAN]!, 1);
    const expected = oracle(`SELECT strftime(tanggal, '%Y-%m'), SUM(nilai_penjualan) FROM ${RAW} GROUP BY 1 ORDER BY 1`);
    expectSeries(stats, expected, 3.5, 5);
    const view = anomalyView(queries, results)!;
    expect(view.status).toBe('ok');
    expect(view.byCategory.map((p) => p!.keys[0])).toEqual(expected.map((e) => e.keys[0]));
    expect(view.byCategory.filter((p) => p!.anomaly !== null).map((p) => [p!.keys[0], p!.anomaly])).toEqual([['2023-12', 1]]);
    expect(view.hidden).toBe(0);
  });

  it('grafik garis harian (jendela 7): 731 hari, skala MeanAD karena MAD = 0, anomali sama dengan oracle', () => {
    const { queries, results } = run('line_ins_harian');
    expect(queries.anomaly!.options).toEqual({ threshold: 3.5, window: 7 });
    const stats = readSeriesStats(results[ANOMALY_PLAN]!, 1);
    const expected = oracle(`SELECT tanggal, COUNT(*) FROM ${RAW} GROUP BY 1 ORDER BY 1`);
    expect(expected).toHaveLength(731);
    expectSeries(stats, expected, 3.5, 7);
    expect(stats.residual.kind).toBe('meanad');
    const view = anomalyView(queries, results)!;
    expect(view.status).toBe('ok');
    expect(view.anomalies).toBe(stats.points.filter((p) => p.anomaly !== null).length);
    expect(view.anomalies).toBeGreaterThan(0);
  });
});
