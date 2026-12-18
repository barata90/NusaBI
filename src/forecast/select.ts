import { etsForecast, etsVarianceFactors, fitEts, minPoints, parameterCount, type EtsParams, type EtsSpec, type TrendKind } from './ets';

/**
 * Peramalan deret dengan pemilihan model lewat validasi silang *rolling-origin* (Sub-fase 3D).
 *
 * Kandidat: dua pembanding (naive dan naive musiman) dan enam keluarga ETS galat aditif (SES, Holt,
 * Holt teredam, musiman tanpa tren, Holt-Winters aditif, Holt-Winters teredam), masing-masing pada
 * skala asli dan skala log (setara musiman/tren multiplikatif; hanya bila semua nilai > 0).
 *
 * Validasi silang: deret latih dipotong di F titik asal berurutan dari belakang (blok uji selebar
 * h_cv tidak saling tumpang), setiap kandidat diestimasi ulang pada potongan latih dan diramal h_cv
 * langkah, lalu galatnya dihitung pada skala asli. Model otomatis = MASE rata-rata terkecil (seri:
 * parameter lebih sedikit, lalu urutan kandidat). Semua kandidat dinilai pada lipatan yang sama.
 *
 * Interval prediksi: bentuk tertutup kelas 1 (lihat `ets.ts`), naive: σ²·h, naive musiman:
 * σ²·(⌊(h−1)/m⌋ + 1). Pada skala log, batas dihitung di skala log lalu dieksponenkan (ramalan titik
 * menjadi median).
 */

export type ForecastFamily = 'naive' | 'snaive' | 'ses' | 'holt' | 'damped' | 'seasonal' | 'hw' | 'hwDamped';
export type ForecastScale = 'auto' | 'linear' | 'log';
export type IntervalLevel = 0 | 80 | 90 | 95 | 99;

export const FORECAST_FAMILIES: readonly ForecastFamily[] = ['naive', 'snaive', 'ses', 'holt', 'damped', 'seasonal', 'hw', 'hwDamped'];
export const INTERVAL_LEVELS: readonly IntervalLevel[] = [80, 90, 95, 99];
/** Kuantil normal baku Φ⁻¹(½ + level/200). */
export const Z_VALUES: Record<Exclude<IntervalLevel, 0>, number> = {
  80: 1.2815515655446004,
  90: 1.6448536269514722,
  95: 1.959963984540054,
  99: 2.5758293035489004,
};
/** Jumlah lipatan validasi silang maksimal. */
export const MAX_FOLDS = 5;

const ETS_FAMILY: Record<Exclude<ForecastFamily, 'naive' | 'snaive'>, { trend: TrendKind; seasonal: boolean }> = {
  ses: { trend: 'none', seasonal: false },
  holt: { trend: 'additive', seasonal: false },
  damped: { trend: 'damped', seasonal: false },
  seasonal: { trend: 'none', seasonal: true },
  hw: { trend: 'additive', seasonal: true },
  hwDamped: { trend: 'damped', seasonal: true },
};

export const isSeasonalFamily = (f: ForecastFamily) => f === 'snaive' || (f !== 'naive' && ETS_FAMILY[f].seasonal);

export interface Candidate {
  family: ForecastFamily;
  log: boolean;
}

export interface ForecastSettings {
  /** Periode sesudah titik data terakhir. */
  horizon: number;
  /** Panjang musim; 1 = tanpa musiman. */
  season: number;
  model: ForecastFamily | 'auto';
  scale: ForecastScale;
  level: IntervalLevel;
  /** Titik terakhir yang tidak dipakai melatih model (uji balik). */
  ignoreLast: number;
}

export interface Accuracy {
  mae: number;
  rmse: number;
  /** Persen; null bila ada nilai aktual 0. */
  mape: number | null;
  /** Null bila skala MASE nol (deret latih konstan). */
  mase: number | null;
  /** Jumlah galat yang dihitung. */
  count: number;
}

/**
 * Status kandidat: `ok` (dinilai), `short` (data latih kurang dari minimal model), `nonPositive`
 * (skala log butuh semua nilai > 0), `noSeason` (model musiman tanpa panjang musim), `cvShort` (dapat
 * diestimasi, tetapi data terlalu pendek untuk validasi silang bersama kandidat lain), `failed`
 * (ramalan tidak terhingga).
 */
export type CandidateStatus = 'ok' | 'short' | 'nonPositive' | 'noSeason' | 'cvShort' | 'failed';

export interface CandidateResult {
  candidate: Candidate;
  status: CandidateStatus;
  /** Parameter hasil estimasi pada seluruh data latih (ETS saja). */
  params: EtsParams | null;
  parameterCount: number;
  minPoints: number;
  cv: Accuracy | null;
}

export interface ForecastPoint {
  /** Langkah dari titik latih terakhir (1 = titik sesudahnya). */
  step: number;
  mean: number;
  lower: number | null;
  upper: number | null;
}

export type ForecastStatus = 'ok' | 'short' | 'noModel';

export interface ForecastResult {
  status: ForecastStatus;
  settings: ForecastSettings;
  /** Jumlah titik latih (n − ignoreLast). */
  train: number;
  folds: number;
  cvHorizon: number;
  candidates: CandidateResult[];
  chosen: CandidateResult | null;
  /** Ramalan untuk ignoreLast + horizon langkah. */
  points: ForecastPoint[];
  /** Akurasi ramalan terhadap titik yang diabaikan, dan jumlah titik di dalam interval. */
  backtest: (Accuracy & { covered: number | null }) | null;
  /** Titik minimal agar pemilihan otomatis dapat berjalan. */
  minAuto: number;
}

interface Fitted {
  params: EtsParams | null;
  /** Ramalan dan faktor varians pada skala model. */
  forecast(h: number): { mean: number[]; variance: number[] };
}

const etsSpec = (family: ForecastFamily, m: number): EtsSpec | null =>
  family === 'naive' || family === 'snaive' ? null : { ...ETS_FAMILY[family], m: ETS_FAMILY[family].seasonal ? m : 1 };

export function candidateMinPoints(family: ForecastFamily, m: number): number {
  if (family === 'naive') return 2;
  if (family === 'snaive') return m + 2;
  return minPoints(etsSpec(family, m)!);
}

export function candidateParameterCount(family: ForecastFamily, m: number): number {
  if (family === 'naive' || family === 'snaive') return 0;
  return parameterCount(etsSpec(family, m)!);
}

function fit(y: number[], family: ForecastFamily, m: number, start?: EtsParams | null): Fitted {
  if (family === 'naive' || family === 'snaive') {
    const lag = family === 'naive' ? 1 : m;
    let s = 0;
    let c = 0;
    for (let t = lag; t < y.length; t++) {
      s += (y[t]! - y[t - lag]!) ** 2;
      c++;
    }
    const sigma2 = c ? s / c : 0;
    return {
      params: null,
      forecast: (h) => {
        const mean: number[] = [];
        const variance: number[] = [];
        for (let k = 1; k <= h; k++) {
          if (family === 'naive') {
            mean.push(y[y.length - 1]!);
            variance.push(sigma2 * k);
          } else {
            mean.push(y[y.length - m + ((k - 1) % m)]!);
            variance.push(sigma2 * (Math.floor((k - 1) / m) + 1));
          }
        }
        return { mean, variance };
      },
    };
  }
  const spec = etsSpec(family, m)!;
  const f = fitEts(y, spec, start ?? undefined);
  return {
    params: f.params,
    forecast: (h) => ({ mean: etsForecast(f.state, spec, f.params, h), variance: etsVarianceFactors(spec, f.params, h).map((v) => v * f.sigma2) }),
  };
}

/** Ramalan titik dan batas pada skala asli. */
function project(fitted: Fitted, h: number, log: boolean, z: number | null): ForecastPoint[] {
  const { mean, variance } = fitted.forecast(h);
  return mean.map((mu, i) => {
    const sd = Math.sqrt(Math.max(0, variance[i]!));
    const back = (v: number) => (log ? Math.exp(v) : v);
    return { step: i + 1, mean: back(mu), lower: z === null ? null : back(mu - z * sd), upper: z === null ? null : back(mu + z * sd) };
  });
}

/** Skala MASE: MAE naive musiman (lag m) di data latih, atau naive lag 1 bila tanpa musiman/terlalu pendek. */
export function maseScale(train: number[], m: number): number {
  const lag = m >= 2 && train.length > m ? m : 1;
  let s = 0;
  let c = 0;
  for (let t = lag; t < train.length; t++) {
    s += Math.abs(train[t]! - train[t - lag]!);
    c++;
  }
  return c ? s / c : 0;
}

/** Akurasi dari pasangan aktual–ramalan; MASE = MAE / skala. */
export function accuracy(actual: number[], predicted: number[], scale: number): Accuracy {
  let ae = 0;
  let se = 0;
  let ape = 0;
  let zero = false;
  for (let i = 0; i < actual.length; i++) {
    const e = actual[i]! - predicted[i]!;
    ae += Math.abs(e);
    se += e * e;
    if (actual[i] === 0) zero = true;
    else ape += Math.abs(e / actual[i]!);
  }
  const n = actual.length;
  const mae = ae / n;
  return { mae, rmse: Math.sqrt(se / n), mape: zero ? null : (100 * ape) / n, mase: scale > 0 ? mae / scale : null, count: n };
}

const allFinite = (pts: ForecastPoint[]) => pts.every((p) => Number.isFinite(p.mean) && (p.lower === null || Number.isFinite(p.lower)) && (p.upper === null || Number.isFinite(p.upper)));

/** Daftar kandidat menurut pengaturan (urutan dari yang paling sederhana). */
export function candidateList(settings: ForecastSettings): Candidate[] {
  const families = settings.model === 'auto' ? FORECAST_FAMILIES : [settings.model];
  const out: Candidate[] = [];
  for (const family of families) {
    const base = family === 'naive' || family === 'snaive';
    if (settings.scale !== 'log' || base) out.push({ family, log: false });
    if (settings.scale !== 'linear' && !base) out.push({ family, log: true });
  }
  return out;
}

/** Peramalan lengkap: kandidat, validasi silang, model terpilih, ramalan, dan uji balik. */
export function forecastSeries(y: number[], settings: ForecastSettings): ForecastResult {
  const m = settings.season >= 2 ? Math.round(settings.season) : 1;
  const nTrain = y.length - settings.ignoreLast;
  const train = y.slice(0, Math.max(0, nTrain));
  const steps = settings.ignoreLast + settings.horizon;
  const positive = train.every((v) => v > 0);
  const z = settings.level ? Z_VALUES[settings.level] : null;
  const cvHorizon = Math.max(1, Math.min(steps, Math.floor(nTrain / 3)));

  const results: CandidateResult[] = candidateList(settings).map((candidate) => {
    const seasonal = isSeasonalFamily(candidate.family);
    const minP = candidateMinPoints(candidate.family, m);
    const status: CandidateStatus = seasonal && m < 2 ? 'noSeason' : candidate.log && !positive ? 'nonPositive' : nTrain < minP ? 'short' : 'ok';
    return { candidate, status, params: null, parameterCount: candidateParameterCount(candidate.family, m), minPoints: minP, cv: null };
  });
  const minAuto = candidateMinPoints('naive', m) + cvHorizon;

  // Lipatan bersama: semua kandidat dinilai pada lipatan yang sama. Kandidat yang datanya tidak cukup
  // untuk satu lipatan pun tidak ikut (cvShort), sehingga satu model yang menuntut banyak titik tidak
  // menghapus validasi silang model lain; jumlah lipatan mengikuti kandidat tersisa yang paling menuntut.
  const foldsFor = (minP: number) => Math.min(MAX_FOLDS, Math.floor((nTrain - minP) / cvHorizon));
  const usable = results.filter((r) => r.status === 'ok');
  const cvSet = usable.filter((r) => foldsFor(r.minPoints) >= 1);
  const folds = cvSet.length ? foldsFor(Math.max(...cvSet.map((r) => r.minPoints))) : 0;

  const fullFits = new Map<CandidateResult, Fitted>();
  for (const r of usable) {
    const full = fit(train.map((v) => (r.candidate.log ? Math.log(v) : v)), r.candidate.family, m);
    fullFits.set(r, full);
    r.params = full.params;
    if (!cvSet.includes(r) || folds === 0) {
      r.status = 'cvShort';
      continue;
    }
    const actual: number[] = [];
    const predicted: number[] = [];
    let maseSum = 0;
    let maseCount = 0;
    let failed = false;
    for (let c = 1; c <= folds; c++) {
      const end = nTrain - c * cvHorizon;
      const part = train.slice(0, end);
      const test = train.slice(end, end + cvHorizon);
      // Estimasi ulang dimulai dari parameter data latih penuh (deterministik, lebih cepat dari kisi).
      const pts = project(fit(part.map((v) => (r.candidate.log ? Math.log(v) : v)), r.candidate.family, m, r.params), cvHorizon, r.candidate.log, null);
      if (!allFinite(pts)) {
        failed = true;
        break;
      }
      const pred = pts.map((p) => p.mean);
      actual.push(...test);
      predicted.push(...pred);
      const fold = accuracy(test, pred, maseScale(part, m));
      if (fold.mase !== null) {
        maseSum += fold.mase;
        maseCount++;
      }
    }
    if (failed) {
      r.status = 'failed';
      continue;
    }
    const acc = accuracy(actual, predicted, 1);
    r.cv = { ...acc, mase: maseCount === folds ? maseSum / folds : null };
  }

  // Pemilihan: kandidat ber-CV dengan MASE (atau MAE bila ada MASE kosong) terkecil.
  const scored = results.filter((r) => r.status === 'ok' && r.cv);
  const useMase = scored.every((r) => r.cv!.mase !== null);
  const score = (r: CandidateResult) => (useMase ? r.cv!.mase! : r.cv!.mae);
  let chosen: CandidateResult | null = null;
  for (const r of scored) {
    if (!chosen) chosen = r;
    else {
      const a = score(r);
      const b = score(chosen);
      const tie = Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
      if ((!tie && a < b) || (tie && r.parameterCount < chosen.parameterCount)) chosen = r;
    }
  }
  // Model pilihan pengguna tanpa validasi silang: dipakai bila dapat diestimasi (skala asli lebih dulu).
  if (!chosen && settings.model !== 'auto') chosen = results.find((r) => r.status === 'cvShort') ?? null;

  const base: Omit<ForecastResult, 'status'> = { settings, train: nTrain, folds, cvHorizon, candidates: results, chosen, points: [], backtest: null, minAuto };
  if (!chosen) {
    const blocked = results.every((r) => r.status === 'nonPositive' || r.status === 'noSeason' || r.status === 'failed');
    return { ...base, status: blocked ? 'noModel' : 'short' };
  }
  const points = project(fullFits.get(chosen)!, steps, chosen.candidate.log, z);
  if (!allFinite(points)) {
    chosen.status = 'failed';
    return { ...base, chosen: null, status: 'noModel' };
  }
  let backtest: ForecastResult['backtest'] = null;
  if (settings.ignoreLast > 0) {
    const actual = y.slice(nTrain);
    const pred = points.slice(0, actual.length);
    const acc = accuracy(
      actual,
      pred.map((p) => p.mean),
      maseScale(train, m),
    );
    const covered = z === null ? null : actual.filter((a, i) => a >= pred[i]!.lower! && a <= pred[i]!.upper!).length;
    backtest = { ...acc, covered };
  }
  return { ...base, status: 'ok', points, backtest };
}
