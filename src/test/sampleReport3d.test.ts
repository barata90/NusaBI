import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import { forecastSeries, type ForecastResult } from '../forecast/select';
import { t } from '../i18n';
import type { Scalar } from '../model/filters';
import { filtersForVisual } from '../report/filterContext';
import { parseReportText } from '../report/serialize';
import type { Page } from '../report/types';
import { fieldLabel, type ChartEnv } from '../visuals/chartEnv';
import { tableSpec2c2 } from '../visuals/dataTables2c2';
import { formatKey, formatValue } from '../visuals/format';
import { forecastInput, forecastKey, forecastNotes, forecastView, type ForecastView } from '../visuals/forecastData';
import { VisualQueryBuilder, type VisualQueries } from '../visuals/query';
import { CHART_TOKENS, PALETTES } from '../visuals/theme';
import { createTestDb, type TestDb } from './duckdbNode';
import { loadReportIntoDb, SAMPLES_DIR } from './loadReport';

/**
 * Halaman "Peramalan" laporan contoh (Sub-fase 3D). Deret setiap grafik dibandingkan dengan agregasi
 * SQL langsung atas CSV mentah; metrik validasi silang model naive dihitung ulang dengan implementasi
 * terpisah di file ini; uji balik dan cakupan interval dihitung ulang dari nilai aktual. Ketepatan
 * model ETS sendiri diuji terhadap statsmodels di `forecast/forecast.test.ts`.
 */
const report = parseReportText(readFileSync(join(SAMPLES_DIR, 'contoh-penjualan.nusabi.json'), 'utf8'));
const RAW = 'tbl_penjualan__sumber';
let db: TestDb;
let builder: VisualQueryBuilder;

const env: ChartEnv = {
  t,
  locale: 'id-ID',
  mode: 'light',
  tokens: CHART_TOKENS.light,
  palette: PALETTES.standar.light,
  fieldLabel: (f) => fieldLabel(f, t),
  keyText: (f, v) => formatKey(v, f.dataType, f.datePart, 'id-ID', { blank: t('visual.blank'), quarter: (n) => t('datePart.quarterValue', { n }) }),
  valueText: (f, v) => formatValue(v, f.dataType, 'id-ID', f.format, t('visual.blank')),
};

const page = (): Page => report.report.pages.find((p) => p.id === 'pg_peramalan')!;

interface Run {
  queries: VisualQueries;
  results: Record<string, QueryResult>;
  view: ForecastView;
  result: ForecastResult;
}

function run(id: string): Run {
  const p = page();
  const visual = p.visuals.find((v) => v.id === id)!;
  const queries = builder.build(visual, filtersForVisual(p, visual, null, undefined, { reportFilters: report.report.filters }), undefined, {});
  const results: Record<string, QueryResult> = Object.fromEntries(Object.entries(queries.plans).map(([k, plan]) => [k, db.run(plan.sql)]));
  const input = forecastInput(queries, results);
  if (input?.status !== 'ok') throw new Error(`${id}: ${input?.status}`);
  const result = forecastSeries(input.values, input.settings);
  const view = forecastView(queries, results, { forecast: { key: forecastKey(input), result } })!;
  return { queries, results, view, result };
}

const oracle = (sql: string): Array<[Scalar, number]> => db.run(sql).rows.map((r) => [r[0]!, Number(r[1])]);

/** MASE dan MAE validasi silang model naive, dihitung terpisah dari mesin. */
function naiveCv(train: number[], m: number, h: number, folds: number) {
  const scale = (part: number[]) => {
    const lag = m >= 2 && part.length > m ? m : 1;
    let s = 0;
    for (let i = lag; i < part.length; i++) s += Math.abs(part[i]! - part[i - lag]!);
    return s / (part.length - lag);
  };
  let maseSum = 0;
  let absSum = 0;
  let count = 0;
  for (let c = 1; c <= folds; c++) {
    const end = train.length - c * h;
    const part = train.slice(0, end);
    const test = train.slice(end, end + h);
    const err = test.reduce((s, v) => s + Math.abs(v - part[end - 1]!), 0);
    maseSum += err / test.length / scale(part);
    absSum += err;
    count += test.length;
  }
  return { mase: maseSum / folds, mae: absSum / count };
}

/** Model terpilih = MASE validasi silang terkecil (seri: parameter lebih sedikit). */
function expectChosenIsBest(result: ForecastResult) {
  const scored = result.candidates.filter((c) => c.status === 'ok' && c.cv);
  expect(scored.length).toBeGreaterThan(0);
  const best = Math.min(...scored.map((c) => c.cv!.mase!));
  expect(result.chosen!.cv!.mase).toBe(best);
  for (const c of scored) if (c.cv!.mase === best) expect(result.chosen!.parameterCount).toBeLessThanOrEqual(c.parameterCount);
}

beforeAll(async () => {
  db = await createTestDb();
  const tables = await loadReportIntoDb(db, report);
  builder = new VisualQueryBuilder({ ...report.model, tables });
});

describe('laporan contoh: halaman Peramalan', () => {
  it('penjualan bulanan: deret = SQL, uji balik 3 bulan dan cakupan interval dihitung ulang dari nilai aktual', () => {
    const { view, result, queries, results } = run('fc_bulan');
    const expected = oracle(`SELECT strftime(tanggal, '%Y-%m'), SUM(nilai_penjualan) FROM ${RAW} GROUP BY 1 ORDER BY 1`);
    expect(expected).toHaveLength(24);
    expect(view.input!.keys).toEqual(expected.map((e) => e[0]));
    view.input!.values.forEach((v, i) => expect(v).toBeCloseTo(expected[i]![1], 6));
    expect(view.input!.settings).toEqual({ horizon: 6, season: 12, model: 'auto', scale: 'auto', level: 95, ignoreLast: 3 });
    expect(result.status).toBe('ok');
    expect(result.train).toBe(21);
    // h_cv = min(3 + 6, ⌊21/3⌋) = 7. Kandidat paling menuntut yang masih muat: naive musiman, 12 + 2
    // titik → ⌊(21 − 14)/7⌋ = 1 lipatan untuk semua kandidat.
    expect(result.cvHorizon).toBe(7);
    expect(result.folds).toBe(1);
    // ETS musiman butuh 2 × 12 = 24 titik latih: tidak dinilai.
    const etsSeasonal = result.candidates.filter((c) => ['seasonal', 'hw', 'hwDamped'].includes(c.candidate.family));
    expect(etsSeasonal.map((c) => [c.status, c.minPoints])).toEqual(Array.from({ length: 6 }, () => ['short', 24]));
    const naive = result.candidates.find((c) => c.candidate.family === 'naive')!;
    const ref = naiveCv(view.input!.values.slice(0, 21), 12, 7, 1);
    expect(naive.cv!.mase).toBeCloseTo(ref.mase, 10);
    expect(naive.cv!.mae).toBeCloseTo(ref.mae, 4);
    expectChosenIsBest(result);
    // Uji balik dari larik grafik: tiga bulan terakhir 2024.
    const actual = view.input!.values.slice(21);
    const pred = view.mean.slice(21, 24) as number[];
    const mae = actual.reduce((s, v, i) => s + Math.abs(v - pred[i]!), 0) / 3;
    expect(result.backtest!.count).toBe(3);
    expect(result.backtest!.mae).toBeCloseTo(mae, 4);
    const covered = actual.filter((v, i) => v >= view.lower[21 + i]! && v <= view.upper[21 + i]!).length;
    expect(result.backtest!.covered).toBe(covered);
    expect(view.futureKeys).toEqual(['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06']);
    // Tampilan tabel: 24 bulan data + 6 bulan ramalan; kolom ramalan hanya untuk uji balik dan masa depan.
    const spec = tableSpec2c2(page().visuals.find((v) => v.id === 'fc_bulan')!, queries, results, env, [], { forecast: { key: forecastKey(view.input!), result } })!;
    expect(spec.columns.map((c) => c.label)).toEqual(['tahun_bulan', 'Total Penjualan', 'Ramalan', 'Batas bawah 95%', 'Batas atas 95%']);
    expect(spec.rows).toHaveLength(30);
    expect(spec.rows[20]!.slice(2)).toEqual(['', '', '']);
    expect(spec.rows[21]![2]).toBe(env.valueText(queries.mainMeasures[0]!, view.mean[21]!));
    expect(spec.rows[29]!.slice(0, 2)).toEqual(['2025-06', '']);
    const compare = spec.sections![0]!;
    expect(compare.testId).toBe('forecast-compare');
    expect(compare.rows).toHaveLength(result.candidates.length);
    expect(compare.rows.filter((r) => r[1] === 'Dipakai')).toHaveLength(1);
    const notes = forecastNotes(view, t, 'id-ID', (x) => env.valueText(queries.mainMeasures[0]!, x));
    expect(notes[0]).toMatch(/^Ramalan 6 bulan ke depan: .+\. Dipilih dari 8 model lewat validasi silang 1 lipatan × 7 periode \(MASE [\d,]+\)\./);
    expect(notes).toContain('Sebagian model musiman belum ikut dinilai: paling sedikit butuh 24 titik latih ditambah 7 periode uji.');
    expect(notes.at(-1)).toMatch(/^Uji balik 3 titik terakhir: MAE Rp/);
  });

  it('transaksi per kuartal: kunci "2023 K1", musim 4 otomatis, interval 80%', () => {
    const { view, result } = run('fc_kuartal');
    const expected = oracle(`SELECT year(tanggal) || ' K' || quarter(tanggal), COUNT(*) FROM ${RAW} GROUP BY 1 ORDER BY 1`);
    expect(expected).toHaveLength(8);
    expect(view.input!.keys).toEqual(expected.map((e) => e[0]));
    expect(view.input!.values).toEqual(expected.map((e) => e[1]));
    expect(view.input!.settings).toMatchObject({ season: 4, horizon: 4, level: 80, ignoreLast: 0 });
    expect(view.input!.axis.grain).toBe('quarter');
    expect(view.futureKeys).toEqual(['2025 K1', '2025 K2', '2025 K3', '2025 K4']);
    expect(result.status).toBe('ok');
    // h_cv = min(4, ⌊8/3⌋) = 2. Holt dan naive musiman butuh 6 titik → ⌊(8 − 6)/2⌋ = 1 lipatan;
    // Holt teredam (7) dan ETS musiman (8) tidak muat satu lipatan pun.
    expect([result.cvHorizon, result.folds]).toEqual([2, 1]);
    const statusOf = (f: string, log = false) => result.candidates.find((c) => c.candidate.family === f && c.candidate.log === log)!.status;
    expect([statusOf('holt'), statusOf('snaive'), statusOf('damped'), statusOf('seasonal'), statusOf('hw')]).toEqual(['ok', 'ok', 'cvShort', 'cvShort', 'short']);
    const naive = result.candidates.find((c) => c.candidate.family === 'naive')!;
    const ref = naiveCv(view.input!.values, 4, 2, 1);
    expect(naive.cv!.mase).toBeCloseTo(ref.mase, 10);
    expectChosenIsBest(result);
    // Interval 80% lebih sempit dari interval 95% untuk model dan data yang sama.
    const p95 = forecastSeries(view.input!.values, { ...view.input!.settings, level: 95 }).points;
    result.points.forEach((p, i) => {
      expect(p.mean).toBeCloseTo(p95[i]!.mean, 9);
      expect(p.upper! - p.lower!).toBeLessThan(p95[i]!.upper! - p95[i]!.lower!);
    });
  });

  it('transaksi harian: 731 hari tanpa celah, musim mingguan, 28 tanggal ke depan', () => {
    const { view, result } = run('fc_harian');
    const expected = oracle(`SELECT strftime(tanggal, '%Y-%m-%d'), COUNT(*) FROM ${RAW} GROUP BY 1 ORDER BY 1`);
    expect(view.input!.keys).toEqual(expected.map((e) => e[0]));
    expect(view.input!.values).toEqual(expected.map((e) => e[1]));
    expect(view.input!.settings).toMatchObject({ season: 7, horizon: 28 });
    expect(view.input!.axis.grain).toBe('day');
    expect(view.futureKeys[0]).toBe('2025-01-01');
    expect(view.futureKeys.at(-1)).toBe('2025-01-28');
    expect(result.status).toBe('ok');
    expect(result.folds).toBe(5);
    expect(result.cvHorizon).toBe(28);
    const snaive = result.candidates.find((c) => c.candidate.family === 'snaive')!;
    expect(snaive.status).not.toBe('short');
    expectChosenIsBest(result);
    // Akhir pekan berbobot 1,25: model terpilih tidak lebih buruk dari naive musiman.
    expect(result.chosen!.cv!.mase!).toBeLessThanOrEqual(snaive.cv!.mase!);
  });
});
