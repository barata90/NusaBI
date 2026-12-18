import { describe, expect, it } from 'vitest';
import acuan from '../test/fixtures/forecast-statsmodels.json';
import { axisStep } from './axis';
import { centeredMovingAverage, etsFilter, etsForecast, etsInit, etsVarianceFactors, fitEts, fitWithParams, minPoints, parameterCount, type EtsSpec, type TrendKind } from './ets';
import { nelderMead } from './optimize';
import { accuracy, candidateList, forecastSeries, maseScale, Z_VALUES, type ForecastSettings } from './select';

/**
 * Mesin peramalan dibandingkan dengan statsmodels (fixture dari scripts/forecast/acuan_statsmodels.py)
 * dan dengan angka yang dihitung manual (di komentar).
 */

const FAMILY: Record<string, { trend: TrendKind; seasonal: boolean }> = {
  ses: { trend: 'none', seasonal: false },
  holt: { trend: 'additive', seasonal: false },
  damped: { trend: 'damped', seasonal: false },
  seasonal: { trend: 'none', seasonal: true },
  hw: { trend: 'additive', seasonal: true },
  hwDamped: { trend: 'damped', seasonal: true },
};

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1, Math.abs(b));

describe('ETS dibandingkan dengan statsmodels', () => {
  for (const c of acuan.cases) {
    const ser = acuan.series.find((s) => s.id === c.series)!;
    const spec: EtsSpec = { ...FAMILY[c.family]!, m: c.m };
    it(`${c.series} / ${c.family}: keadaan awal, rekursi, ramalan, interval, dan optimasi`, () => {
      const init = etsInit(ser.y, spec);
      expect(rel(init.level, c.init.level)).toBeLessThan(1e-9);
      expect(rel(init.trend, c.init.trend)).toBeLessThan(1e-9);
      init.season.forEach((s, i) => expect(rel(s, c.init.season[i]!)).toBeLessThan(1e-9));
      const params = { alpha: c.params.alpha, beta: c.params.beta, gamma: c.params.gamma, phi: c.params.phi };
      const res = etsFilter(ser.y, spec, params, init);
      res.fitted.forEach((f, i) => expect(rel(f, c.fitted[i]!)).toBeLessThan(1e-9));
      expect(rel(res.sse, c.sse)).toBeLessThan(1e-9);
      // Ramalan dibandingkan dengan ETSModel. ExponentialSmoothing statsmodels memakai indeks musiman
      // yang belum diperbarui titik terakhir pada langkah h = m, 2m, … sehingga hanya langkah lain
      // yang dibandingkan dengannya.
      const fc = etsForecast(res, spec, params, c.forecast.length);
      fc.forEach((f, i) => {
        expect(rel(f, c.etsForecast[i]!)).toBeLessThan(1e-9);
        if (!spec.seasonal || (i + 1) % spec.m !== 0) expect(rel(f, c.forecast[i]!)).toBeLessThan(1e-9);
      });
      const vf = etsVarianceFactors(spec, params, c.varianceFactors.length);
      vf.forEach((v, i) => expect(rel(v, c.varianceFactors[i]!)).toBeLessThan(1e-8));
      // Optimasi NusaBI (daerah parameter sama atau lebih luas) mencapai SSE yang sama atau lebih kecil.
      const fit = fitEts(ser.y, spec);
      expect(fit.state.sse).toBeLessThanOrEqual(c.optimizedSse * (1 + 1e-6));
    });
  }
});

describe('ETS: angka manual', () => {
  it('SES α = 0,5 atas [10, 12, 11, 13] dengan level awal rata-rata 11,5', () => {
    const spec: EtsSpec = { trend: 'none', seasonal: false, m: 1 };
    const init = etsInit([10, 12, 11, 13], spec);
    expect(init.level).toBe(11.5);
    const r = etsFilter([10, 12, 11, 13], spec, { alpha: 0.5, beta: 0, gamma: 0, phi: 1 }, init);
    // ŷ: 11,5 → e −1,5 → l 10,75 → e 1,25 → l 11,375 → e −0,375 → l 11,1875 → e 1,8125 → l 12,09375
    expect(r.fitted).toEqual([11.5, 10.75, 11.375, 11.1875]);
    expect(r.sse).toBeCloseTo(1.5 ** 2 + 1.25 ** 2 + 0.375 ** 2 + 1.8125 ** 2, 12);
    expect(r.level).toBe(12.09375);
    expect(etsForecast(r, spec, { alpha: 0.5, beta: 0, gamma: 0, phi: 1 }, 2)).toEqual([12.09375, 12.09375]);
    // Faktor varians SES: 1, 1 + α², 1 + 2α².
    expect(etsVarianceFactors(spec, { alpha: 0.5, beta: 0, gamma: 0, phi: 1 }, 3)).toEqual([1, 1.25, 1.5]);
  });

  it('Holt: level dan tren awal dari regresi sepuluh titik pertama', () => {
    // y = 3 + 2t persis (t = 1 … 12): level awal 3, tren 2; dengan α, β* apa pun galatnya nol, ramalan t = 13 … 15.
    const y = Array.from({ length: 12 }, (_, i) => 3 + 2 * (i + 1));
    const spec: EtsSpec = { trend: 'additive', seasonal: false, m: 1 };
    const init = etsInit(y, spec);
    expect(init.level).toBeCloseTo(3, 12);
    expect(init.trend).toBeCloseTo(2, 12);
    const fit = fitWithParams(y, spec, { alpha: 0.3, beta: 0.1, gamma: 0, phi: 1 });
    expect(fit.state.sse).toBeLessThan(1e-20);
    expect(etsForecast(fit.state, spec, fit.params, 3).map((v) => Math.round(v * 1e9) / 1e9)).toEqual([29, 31, 33]);
    // Holt: c_j = α(1 + β* j) → v_2 = 1 + (0,3 × 1,1)², v_3 = v_2 + (0,3 × 1,2)².
    const v = etsVarianceFactors(spec, fit.params, 3);
    expect(v[1]).toBeCloseTo(1 + 0.33 ** 2, 12);
    expect(v[2]).toBeCloseTo(1 + 0.33 ** 2 + 0.36 ** 2, 12);
  });

  it('rata-rata bergerak terpusat 2×4 dan 3', () => {
    // m = 4: (0,5·1 + 2 + 3 + 4 + 0,5·5) / 4 = 3 di indeks 2.
    expect(centeredMovingAverage([1, 2, 3, 4, 5, 6], 4)).toEqual([null, null, 3, 4, null, null]);
    expect(centeredMovingAverage([1, 2, 6], 3)).toEqual([null, 3, null]);
  });

  it('jumlah parameter dan titik minimal', () => {
    expect(parameterCount({ trend: 'none', seasonal: false, m: 1 })).toBe(2);
    expect(parameterCount({ trend: 'damped', seasonal: true, m: 12 })).toBe(4 + 2 + 11);
    expect(minPoints({ trend: 'none', seasonal: false, m: 1 })).toBe(4);
    expect(minPoints({ trend: 'additive', seasonal: true, m: 12 })).toBe(24);
    // m = 4: 2m = 8, tetapi derajat bebas butuh 3 + 2 + 3 + 2 = 10.
    expect(minPoints({ trend: 'additive', seasonal: true, m: 4 })).toBe(10);
  });

  it('Nelder–Mead menemukan minimum fungsi Rosenbrock', () => {
    const res = nelderMead((x) => (1 - x[0]!) ** 2 + 100 * (x[1]! - x[0]! ** 2) ** 2, [-1.2, 1], { maxEvals: 4000, step: 0.5 });
    expect(res.x[0]).toBeCloseTo(1, 4);
    expect(res.x[1]).toBeCloseTo(1, 4);
  });
});

const settings = (over: Partial<ForecastSettings> = {}): ForecastSettings => ({ horizon: 4, season: 1, model: 'auto', scale: 'linear', level: 95, ignoreLast: 0, ...over });

describe('pemilihan model dan ramalan', () => {
  it('akurasi dan skala MASE', () => {
    // Galat 1, −2, 3 terhadap aktual 10, 20, 30: MAE 2, RMSE √(14/3), MAPE (10 + 10 + 10)/3 %.
    const a = accuracy([10, 20, 30], [9, 22, 27], 4);
    expect(a.mae).toBe(2);
    expect(a.rmse).toBeCloseTo(Math.sqrt(14 / 3), 12);
    expect(a.mape).toBeCloseTo(10, 12);
    expect(a.mase).toBe(0.5);
    expect(accuracy([0, 1], [1, 1], 1).mape).toBeNull();
    expect(accuracy([1, 1], [1, 2], 0).mase).toBeNull();
    // Skala musiman lag 2 atas [1, 3, 2, 6]: |2 − 1| dan |6 − 3| → 2; tanpa musiman: (2 + 1 + 4)/3.
    expect(maseScale([1, 3, 2, 6], 2)).toBe(2);
    expect(maseScale([1, 3, 2, 6], 1)).toBeCloseTo(7 / 3, 12);
  });

  it('naive dan naive musiman: ramalan dan interval manual', () => {
    const y = [10, 12, 11, 15];
    // Naive: ramalan 15; σ² = (4 + 1 + 16)/3 = 7; batas 95% langkah 2 = 15 ± z·√14.
    const r = forecastSeries(y, settings({ model: 'naive', horizon: 2 }));
    expect(r.chosen?.candidate.family).toBe('naive');
    expect(r.points.map((p) => p.mean)).toEqual([15, 15]);
    expect(r.points[1]!.upper).toBeCloseTo(15 + Z_VALUES[95] * Math.sqrt(14), 10);
    // Naive musiman m = 2 atas [1, 5, 2, 6, 3, 7]: ramalan 3, 7, 3; σ² = 1; varians langkah 3 = 2σ².
    const s = forecastSeries([1, 5, 2, 6, 3, 7], settings({ model: 'snaive', season: 2, horizon: 3 }));
    expect(s.points.map((p) => p.mean)).toEqual([3, 7, 3]);
    expect(s.points[2]!.lower).toBeCloseTo(3 - Z_VALUES[95] * Math.sqrt(2), 10);
  });

  it('deret musiman tanpa gangguan: naive musiman (0 parameter) menang saat seri', () => {
    const pattern = [5, 9, 7, 3];
    const y = Array.from({ length: 40 }, (_, i) => 100 + pattern[i % 4]!);
    const r = forecastSeries(y, settings({ season: 4, horizon: 4 }));
    expect(r.status).toBe('ok');
    expect(r.folds).toBe(5);
    expect(r.chosen?.candidate).toEqual({ family: 'snaive', log: false });
    expect(r.chosen?.cv?.mae).toBe(0);
    expect(r.points.map((p) => p.mean)).toEqual([105, 109, 107, 103]);
  });

  it('kandidat musiman tanpa panjang musim dan skala log dengan nilai ≤ 0', () => {
    const y = Array.from({ length: 30 }, (_, i) => i - 3);
    const r = forecastSeries(y, settings({ scale: 'auto' }));
    expect(r.candidates.find((c) => c.candidate.family === 'hw' && !c.candidate.log)?.status).toBe('noSeason');
    expect(r.candidates.find((c) => c.candidate.family === 'ses' && c.candidate.log)?.status).toBe('nonPositive');
    // Garis lurus: Holt atau Holt teredam tanpa galat dipilih; ramalan melanjutkan garis.
    expect(r.chosen?.candidate.family).toBe('holt');
    expect(r.points[0]!.mean).toBeCloseTo(27, 6);
  });

  it('kandidat musiman tanpa lipatan validasi silang ditandai cvShort, model pilihan tetap dapat dipakai', () => {
    // 24 bulan, horizon 6: musiman butuh 24 titik latih + satu lipatan → tidak ikut.
    const y = Array.from({ length: 24 }, (_, i) => 50 + (i % 12) + i * 0.5);
    const auto = forecastSeries(y, settings({ season: 12, horizon: 6 }));
    expect(auto.candidates.find((c) => c.candidate.family === 'hw')?.status).toBe('cvShort');
    expect(auto.chosen && !['seasonal', 'hw', 'hwDamped', 'snaive'].includes(auto.chosen.candidate.family)).toBe(true);
    const fixed = forecastSeries(y, settings({ season: 12, horizon: 6, model: 'hw' }));
    expect(fixed.status).toBe('ok');
    expect(fixed.chosen?.status).toBe('cvShort');
    expect(fixed.chosen?.cv).toBeNull();
  });

  it('data terlalu pendek', () => {
    expect(forecastSeries([1, 2], settings()).status).toBe('short');
    expect(forecastSeries([1, 2, 3], settings({ model: 'snaive', season: 4 })).status).toBe('short');
    expect(forecastSeries([1, -2, 3, 4, 5, 6], settings({ model: 'ses', scale: 'log' })).status).toBe('noModel');
  });

  it('uji balik: titik yang diabaikan diramal, diukur, dan dihitung cakupannya', () => {
    const y = Array.from({ length: 40 }, (_, i) => 10 + 2 * i);
    y[39] = 100; // aktual terakhir jauh dari garis (ramalan 88)
    const r = forecastSeries(y, settings({ model: 'holt', ignoreLast: 3, horizon: 2 }));
    expect(r.train).toBe(37);
    expect(r.points).toHaveLength(5);
    expect(r.points.slice(0, 3).map((p) => Math.round(p.mean * 1e6) / 1e6)).toEqual([84, 86, 88]);
    expect(r.backtest?.count).toBe(3);
    // Galat 0, 0, 12 → MAE 4; skala MASE dari 37 titik latih (selisih 2) → MASE 2.
    expect(r.backtest?.mae).toBeCloseTo(4, 6);
    expect(r.backtest?.mase).toBeCloseTo(2, 6);
    expect(r.backtest?.covered).toBe(2);
  });

  it('skala log: batas dieksponenkan dan ramalan titik berupa median', () => {
    const y = Array.from({ length: 30 }, (_, i) => 100 * 1.05 ** i * (1 + 0.01 * Math.sin(i)));
    const r = forecastSeries(y, settings({ model: 'holt', scale: 'log', horizon: 3 }));
    expect(r.chosen?.candidate.log).toBe(true);
    for (const p of r.points) {
      // Simetris di skala log: mean² = lower × upper.
      expect(rel(p.mean * p.mean, p.lower! * p.upper!)).toBeLessThan(1e-9);
    }
  });

  it('daftar kandidat mengikuti pilihan model dan skala', () => {
    expect(candidateList(settings({ scale: 'auto' })).length).toBe(2 + 6 * 2);
    expect(candidateList(settings({ model: 'hw', scale: 'auto' }))).toEqual([
      { family: 'hw', log: false },
      { family: 'hw', log: true },
    ]);
    expect(candidateList(settings({ model: 'naive', scale: 'log' }))).toEqual([{ family: 'naive', log: false }]);
  });
});

describe('langkah sumbu', () => {
  it('tanggal bulanan, akhir bulan, harian, dan mingguan', () => {
    const monthly = axisStep(['2024-10-01', '2024-11-01', '2024-12-01']);
    expect(monthly).toMatchObject({ status: 'ok', season: 12, grain: 'month' });
    expect(monthly.future(2)).toEqual(['2025-01-01', '2025-02-01']);
    expect(axisStep(['2024-01-31', '2024-02-29', '2024-03-31']).future(2)).toEqual(['2024-04-30', '2024-05-31']);
    const daily = axisStep(['2024-02-27', '2024-02-28', '2024-02-29']);
    expect(daily).toMatchObject({ season: 7, grain: 'day' });
    expect(daily.future(2)).toEqual(['2024-03-01', '2024-03-02']);
    expect(axisStep(['2024-01-01', '2024-01-08', '2024-01-15']).future(1)).toEqual(['2024-01-22']);
    expect(axisStep(['2024-01-01', '2024-01-08']).season).toBe(52);
    // Kuartal sebagai tanggal awal kuartal.
    expect(axisStep(['2024-01-01', '2024-04-01', '2024-07-01'])).toMatchObject({ season: 4, grain: 'quarter' });
  });

  it('teks tahun-bulan, tahun-kuartal, tahun, angka, dan tanggal-waktu per jam', () => {
    expect(axisStep(['2024-11', '2024-12']).future(2)).toEqual(['2025-01', '2025-02']);
    expect(axisStep(['2024 K3', '2024 K4']).future(2)).toEqual(['2025 K1', '2025 K2']);
    expect(axisStep(['2024-Q4']).status).toBe('unsupported');
    expect(axisStep(['2024Q3', '2024Q4']).future(1)).toEqual(['2025Q1']);
    expect(axisStep(['2022', '2023']).future(1)).toEqual(['2024']);
    expect(axisStep([2022, 2023, 2024])).toMatchObject({ season: 1 });
    expect(axisStep([2022, 2023, 2024]).future(2)).toEqual([2025, 2026]);
    expect(axisStep([0.1, 0.2, 0.3]).future(1)).toEqual([0.4]);
    const hourly = axisStep(['2024-01-01 22:00:00', '2024-01-01 23:00:00']);
    expect(hourly).toMatchObject({ season: 24, grain: 'hour' });
    expect(hourly.future(2)).toEqual(['2024-01-02 00:00:00', '2024-01-02 01:00:00']);
  });

  it('celah, jarak tidak tetap, BLANK, duplikat, dan teks bebas', () => {
    expect(axisStep(['2024-01', '2024-02', '2024-05'])).toMatchObject({ status: 'gaps', missing: 2 });
    expect(axisStep(['2024-01-01', '2024-01-02', '2024-01-05'])).toMatchObject({ status: 'gaps', missing: 2 });
    expect(axisStep([1, 2, 4.5]).status).toBe('irregular');
    expect(axisStep(['2024-01', null]).status).toBe('blank');
    expect(axisStep(['2024-01', '2024-01']).status).toBe('duplicate');
    expect(axisStep(['Jan', 'Feb']).status).toBe('unsupported');
    expect(axisStep(['2024-01', '2024-01-01']).status).toBe('unsupported');
    expect(axisStep([true, false]).status).toBe('unsupported');
  });
});
