import { describe, expect, it } from 'vitest';
import type { QueryResult } from '../engine/result';
import { translate, type MessageKey } from '../i18n';
import type { Scalar } from '../model/filters';
import { forecastSeries, Z_VALUES } from '../forecast/select';
import type { ForecastOptions } from '../report/types';
import { forecastInput, forecastKey, forecastNotes, forecastView, resolveSettings, type VisualDerived } from './forecastData';
import type { VisualQueries } from './query';
import { axisStep } from '../forecast/axis';

/**
 * Penghubung peramalan grafik (Sub-fase 3D): masukan dari hasil query utama, penyelarasan hasil
 * dengan kategori grafik, dan catatan. Angka harapan dihitung manual (model naive) atau diambil dari
 * mesin yang sudah diuji terhadap statsmodels (`forecast.test.ts`).
 */
const t = (key: MessageKey, params?: Record<string, string | number>) => translate('id', key, params);

function queriesFor(options: ForecastOptions, limit = 100, unavailable?: 'legend'): VisualQueries {
  return { plans: {}, fields: {}, mainKeys: [], mainMeasures: [], drill: { level: 0, path: [] }, hierarchy: [], cfBasis: [], limit, forecast: { options, unavailable } } as unknown as VisualQueries;
}

const resultOf = (keys: Scalar[], values: Scalar[]): Record<string, QueryResult> => ({ main: { columns: ['k', 'v'], rows: keys.map((k, i) => [k, values[i] ?? null]) } });

/** Hasil worker untuk masukan yang sama (dihitung sinkron). */
function derive(queries: VisualQueries, results: Record<string, QueryResult>): VisualDerived {
  const input = forecastInput(queries, results);
  if (!input || input.status !== 'ok') return {};
  return { forecast: { key: forecastKey(input), result: forecastSeries(input.values, input.settings) } };
}

const months = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const idx = from + i;
    return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
  });

describe('masukan peramalan', () => {
  it('alasan dari query (Legenda) diteruskan; hasil terpotong batas kategori ditolak', () => {
    expect(forecastInput(queriesFor({ enabled: true }, 100, 'legend'), {})).toEqual({ status: 'legend' });
    // Query utama mengambil batas + 1 baris.
    const keys = [2020, 2021, 2022, 2023];
    expect(forecastInput(queriesFor({ enabled: true }, 3), resultOf(keys, [1, 2, 3, 4]))).toEqual({ status: 'truncated' });
    expect(forecastInput(queriesFor({ enabled: true }), {})).toBeNull();
  });

  it('nilai BLANK dihitung; teks digit BIGINT diterima sebagai angka', () => {
    expect(forecastInput(queriesFor({ enabled: true }), resultOf([2020, 2021, 2022], [1, null, 3]))).toEqual({ status: 'blankValue', count: 1 });
    const ok = forecastInput(queriesFor({ enabled: true }), resultOf([2020, 2021, 2022], [1, '2', 3]));
    expect(ok?.status).toBe('ok');
    if (ok?.status === 'ok') expect(ok.values).toEqual([1, 2, 3]);
  });

  it('celah periode di sumbu bulanan dilaporkan dengan jumlahnya', () => {
    const keys = ['2024-01', '2024-02', '2024-05', '2024-06'];
    expect(forecastInput(queriesFor({ enabled: true }), resultOf(keys, [1, 2, 3, 4]))).toEqual({ status: 'gaps', missing: 2 });
  });

  it('pengaturan otomatis: musim dari sumbu, horizon satu musim, uji balik dibatasi n − 3', () => {
    const axis = axisStep(months(2022 * 12, 30));
    expect(resolveSettings({ enabled: true }, axis, 30)).toEqual({ horizon: 12, season: 12, model: 'auto', scale: 'auto', level: 95, ignoreLast: 0 });
    // Tanpa musim: horizon 5, tetapi tidak lebih dari panjang deret.
    const years = axisStep([2020, 2021, 2022]);
    expect(resolveSettings({ enabled: true }, years, 3).horizon).toBe(3);
    expect(resolveSettings({ enabled: true, horizon: 7.6, season: 4, ignoreLast: 50, level: 0, model: 'hw', scale: 'log' }, axis, 30)).toEqual({
      horizon: 8,
      season: 4,
      model: 'hw',
      scale: 'log',
      level: 0,
      ignoreLast: 27,
    });
  });
});

describe('penyelarasan dan catatan', () => {
  // Naive dengan uji balik 2 titik: latih [10, 12, 11, 13], σ² = (2² + 1² + 2²)/3 = 3.
  const keys = [2020, 2021, 2022, 2023, 2024, 2025];
  const values = [10, 12, 11, 13, 12, 14];
  const queries = queriesFor({ enabled: true, model: 'naive', horizon: 2, ignoreLast: 2, level: 80 });
  const results = resultOf(keys, values);

  it('menunggu hasil worker; hasil untuk masukan lain tidak dipakai', () => {
    expect(forecastView(queries, results, undefined)!.status).toBe('pending');
    expect(forecastView(queries, results, { forecast: { key: 'lain', result: undefined } })!.status).toBe('pending');
    const input = forecastInput(queries, results);
    if (input?.status !== 'ok') throw new Error('masukan');
    expect(forecastView(queries, results, { forecast: { key: forecastKey(input), error: 'x' } })!.status).toBe('error');
  });

  it('garis ramalan disambung dari titik latih terakhir; batas = 13 ± z₈₀·√(3h)', () => {
    const view = forecastView(queries, results, derive(queries, results))!;
    expect(view.status).toBe('ok');
    expect(view.trainEnd).toBe(3);
    expect(view.futureKeys).toEqual([2026, 2027]);
    expect(view.mean).toEqual([null, null, null, 13, 13, 13, 13, 13]);
    const z = Z_VALUES[80];
    expect(z).toBeCloseTo(1.2815515655446004, 12);
    expect(view.lower.slice(0, 4)).toEqual([null, null, null, 13]);
    [1, 2, 3, 4].forEach((h) => {
      expect(view.lower[3 + h]).toBeCloseTo(13 - z * Math.sqrt(3 * h), 12);
      expect(view.upper[3 + h]).toBeCloseTo(13 + z * Math.sqrt(3 * h), 12);
    });
  });

  it('catatan: model pilihan, validasi silang, tanpa musiman, interval, dan uji balik', () => {
    const view = forecastView(queries, results, derive(queries, results))!;
    // CV: h = max(1, min(4, ⌊4/3⌋)) = 1, lipatan = ⌊(4 − 2)/1⌋ = 2.
    // Lipatan 1: latih [10, 12, 11] → 11, aktual 13; skala (2 + 1)/2 → MASE 2/1,5.
    // Lipatan 2: latih [10, 12] → 12, aktual 11; skala 2 → MASE 0,5. Rata-rata 0,9167.
    const r = view.result!;
    expect(r.folds).toBe(2);
    expect(r.cvHorizon).toBe(1);
    expect(r.chosen!.cv!.mase).toBeCloseTo((2 / 1.5 + 0.5) / 2, 12);
    expect(r.chosen!.cv!.mae).toBeCloseTo(1.5, 12);
    // Uji balik: aktual [12, 14] vs 13 → MAE 1, MAPE (1/12 + 1/14)/2.
    expect(r.backtest!.mae).toBeCloseTo(1, 12);
    expect(r.backtest!.mape).toBeCloseTo(((1 / 12 + 1 / 14) / 2) * 100, 10);
    expect(r.backtest!.covered).toBe(2);
    expect(forecastNotes(view, t, 'id-ID', (v) => String(v))).toEqual([
      'Ramalan 2 periode ke depan: Naive (nilai terakhir). Model dipilih pengguna; validasi silang 2 lipatan × 1 periode (MASE 0,92).',
      'Tanpa musiman.',
      'Pita: interval prediksi 80% (rumus tertutup dengan asumsi galat normal).',
      'Uji balik 2 titik terakhir: MAE 1. MAPE 7,74%. 2 dari 2 nilai aktual berada di dalam interval 80%.',
    ]);
  });

  it('deret bulanan musiman: kunci masa depan, panjang larik, dan pembanding naive musiman', () => {
    const k = months(2021 * 12, 48);
    // Pola musiman tetap + tren + gangguan deterministik kecil.
    const pattern = [5, 3, 8, 12, 15, 9, 4, 2, 6, 10, 14, 7];
    const v = k.map((_, i) => 100 + 0.5 * i + pattern[i % 12]! + ((i * 7) % 5) * 0.3);
    const q = queriesFor({ enabled: true });
    const res = resultOf(k, v);
    const view = forecastView(q, res, derive(q, res))!;
    expect(view.status).toBe('ok');
    expect(view.input!.settings.season).toBe(12);
    expect(view.futureKeys).toEqual(months(2025 * 12, 12));
    expect(view.mean).toHaveLength(60);
    view.result!.points.forEach((p) => expect(view.mean[47 + p.step]).toBe(p.mean));
    const notes = forecastNotes(view, t, 'id-ID', (x) => String(x));
    expect(notes[0]).toMatch(/^Ramalan 12 bulan ke depan: .+\. Dipilih dari \d+ model lewat validasi silang \d lipatan × 12 periode \(MASE [\d,]+\)\./);
    if (view.result!.chosen!.candidate.family !== 'snaive') expect(notes[0]).toContain('Pembanding Naive musiman: MASE');
    expect(notes[1]).toMatch(/Panjang musim 12(\.|; model terpilih tidak memakai komponen musiman\.)/);
  });

  it('alasan tidak tersedia ditulis sebagai satu catatan', () => {
    const gaps = forecastView(queriesFor({ enabled: true }), resultOf(['2024-01', '2024-02', '2024-04'], [1, 2, 3]), undefined)!;
    expect(forecastNotes(gaps, t, 'id-ID', String)).toEqual(['Peramalan tidak tersedia: 1 periode terlewati di sumbu (jarak antartitik harus tetap).']);
    const legend = forecastView(queriesFor({ enabled: true }, 100, 'legend'), {}, undefined)!;
    expect(forecastNotes(legend, t, 'id-ID', String)).toEqual(['Peramalan tidak tersedia bila sumur Legenda terisi.']);
    const short = queriesFor({ enabled: true });
    const shortRes = resultOf([2020, 2021], [1, 2]);
    const sv = forecastView(short, shortRes, derive(short, shortRes))!;
    expect(sv.status).toBe('short');
    expect(forecastNotes(sv, t, 'id-ID', String)[0]).toMatch(/^Peramalan otomatis membutuhkan minimal \d+ titik latih \(ada 2\)\.$/);
  });
});
