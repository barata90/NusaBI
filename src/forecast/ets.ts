import { nelderMead } from './optimize';

/**
 * Model pemulusan eksponensial (*exponential smoothing*, ETS) dengan galat aditif, dalam notasi
 * Hyndman dkk. (2008): tren tidak ada, aditif, atau teredam (*damped*), dan musiman tidak ada atau
 * aditif dengan panjang musim `m`. Musiman multiplikatif didekati dengan memodelkan log nilai
 * (lihat `select.ts`), sehingga semua model di sini memakai rumus aditif yang interval prediksinya
 * berbentuk tertutup (kelas 1 Hyndman dkk., 2008, Tabel 6.1).
 *
 * Bentuk inovasi (setara dengan bentuk komponen Holt-Winters yang dipakai statsmodels):
 *   ŷ_t   = l_{t-1} + φ b_{t-1} + s_{t-m}          e_t = y_t − ŷ_t
 *   l_t   = l_{t-1} + φ b_{t-1} + α e_t
 *   b_t   = φ b_{t-1} + α β* e_t
 *   s_t   = s_{t-m} + γ e_t
 *   ŷ_{n+h|n} = l_n + φ_h b_n + s_{n+h−m(k+1)},  φ_h = φ + … + φ^h,  k = ⌊(h−1)/m⌋
 * Untuk tren aditif φ = 1 (φ_h = h); tanpa tren b = 0; tanpa musiman s = 0.
 *
 * Keadaan awal (DECISIONS.md butir 79) mengikuti heuristik Hyndman dkk. (2008, bagian 2.6.1):
 * indeks musiman dari rata-rata bergerak terpusat (2×m bila m genap) atas paling banyak lima siklus
 * pertama, lalu level dan tren dari regresi linear sepuluh nilai pertama (tren hasil rata-rata
 * bergerak bila musiman, data asli bila tidak). Waktu regresi adalah waktu sebenarnya (1 = titik
 * pertama), sehingga level awal menaksir level sebelum titik pertama. Parameter pemulusan dipilih
 * dengan meminimalkan jumlah kuadrat galat satu langkah (SSE) dengan Nelder–Mead.
 */

export type TrendKind = 'none' | 'additive' | 'damped';

export interface EtsSpec {
  trend: TrendKind;
  seasonal: boolean;
  /** Panjang musim (≥ 2 bila `seasonal`; diabaikan bila tidak). */
  m: number;
}

export interface EtsParams {
  alpha: number;
  /** β* (bentuk komponen); 0 bila tanpa tren. */
  beta: number;
  gamma: number;
  /** Faktor redaman; 1 bila tren aditif atau tanpa tren. */
  phi: number;
}

export interface EtsInit {
  level: number;
  trend: number;
  /** Indeks musiman awal s_{1−m} … s_0 (kosong bila tanpa musiman). */
  season: number[];
}

export interface EtsFilterResult {
  sse: number;
  /** Nilai dugaan satu langkah ŷ_t per titik. */
  fitted: number[];
  level: number;
  trend: number;
  /** m indeks musiman terakhir s_{n−m+1} … s_n. */
  season: number[];
}

/**
 * Batas parameter: 0 ≤ α ≤ 1, 0 ≤ β* ≤ 1, 0 ≤ γ ≤ 1 − α (daerah "usual" Hyndman dkk. beserta
 * batasnya, seperti statsmodels); φ dalam [0,8; 0,98] (Hyndman dan Athanasopoulos, fpp3).
 */
export const PARAM_MIN = 0;
export const PARAM_MAX = 1;
export const PHI_MIN = 0.8;
export const PHI_MAX = 0.98;
/** Jumlah titik regresi level dan tren awal. */
const INIT_POINTS = 10;
/** Jumlah siklus maksimal untuk indeks musiman awal. */
const INIT_CYCLES = 5;

const m0 = (spec: EtsSpec) => (spec.seasonal ? spec.m : 0);

/** Jumlah parameter pemulusan yang diestimasi. */
export function smoothingCount(spec: EtsSpec): number {
  return 1 + (spec.trend !== 'none' ? 1 : 0) + (spec.seasonal ? 1 : 0) + (spec.trend === 'damped' ? 1 : 0);
}

/** Jumlah parameter model untuk derajat bebas σ²: pemulusan + keadaan awal (level, tren, m − 1 musiman). */
export function parameterCount(spec: EtsSpec): number {
  return smoothingCount(spec) + 1 + (spec.trend !== 'none' ? 1 : 0) + (spec.seasonal ? spec.m - 1 : 0);
}

/** Jumlah titik minimal agar model dapat diestimasi: dua siklus penuh bila musiman, dan derajat bebas ≥ 2. */
export function minPoints(spec: EtsSpec): number {
  return Math.max(spec.seasonal ? 2 * spec.m : 0, parameterCount(spec) + 2);
}

/** Regresi linear y = a + b·t (kuadrat terkecil). */
function linearFit(ts: number[], ys: number[]): { a: number; b: number } {
  const n = ts.length;
  const mt = ts.reduce((s, x) => s + x, 0) / n;
  const my = ys.reduce((s, x) => s + x, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (ts[i]! - mt) * (ys[i]! - my);
    sxx += (ts[i]! - mt) ** 2;
  }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { a: my - b * mt, b };
}

/**
 * Rata-rata bergerak terpusat selebar m (m ganjil) atau 2×m (m genap); `null` di ujung yang
 * jendelanya tidak lengkap.
 */
export function centeredMovingAverage(x: number[], m: number): Array<number | null> {
  const out: Array<number | null> = x.map(() => null);
  if (m % 2 === 1) {
    const h = (m - 1) / 2;
    for (let i = h; i + h < x.length; i++) {
      let s = 0;
      for (let j = i - h; j <= i + h; j++) s += x[j]!;
      out[i] = s / m;
    }
  } else {
    const h = m / 2;
    for (let i = h; i + h < x.length; i++) {
      let s = 0.5 * x[i - h]! + 0.5 * x[i + h]!;
      for (let j = i - h + 1; j <= i + h - 1; j++) s += x[j]!;
      out[i] = s / m;
    }
  }
  return out;
}

/** Keadaan awal heuristik (lihat komentar modul). Syarat: y.length ≥ minPoints(spec). */
export function etsInit(y: number[], spec: EtsSpec): EtsInit {
  let ts: number[];
  let base: number[];
  let season: number[] = [];
  if (spec.seasonal) {
    const m = spec.m;
    const cycles = Math.min(INIT_CYCLES, Math.floor(y.length / m));
    const x = y.slice(0, cycles * m);
    const ma = centeredMovingAverage(x, m);
    const sums = new Array<number>(m).fill(0);
    const counts = new Array<number>(m).fill(0);
    ma.forEach((t, i) => {
      if (t === null) return;
      sums[i % m] = sums[i % m]! + (x[i]! - t);
      counts[i % m] = counts[i % m]! + 1;
    });
    season = sums.map((s, p) => (counts[p] ? s / counts[p]! : 0));
    const mean = season.reduce((s, v) => s + v, 0) / m;
    season = season.map((v) => v - mean);
    ts = [];
    base = [];
    ma.forEach((t, i) => {
      if (t !== null && ts.length < INIT_POINTS) {
        ts.push(i + 1);
        base.push(t);
      }
    });
  } else {
    const k = Math.min(INIT_POINTS, y.length);
    ts = Array.from({ length: k }, (_, i) => i + 1);
    base = y.slice(0, k);
  }
  if (spec.trend === 'none') {
    return { level: base.reduce((s, v) => s + v, 0) / base.length, trend: 0, season };
  }
  const { a, b } = linearFit(ts, base);
  return { level: a, trend: b, season };
}

/** Penyaringan (rekursi) ETS atas seluruh deret dengan parameter dan keadaan awal tertentu. */
export function etsFilter(y: number[], spec: EtsSpec, p: EtsParams, init: EtsInit): EtsFilterResult {
  const m = m0(spec);
  const hasTrend = spec.trend !== 'none';
  const phi = spec.trend === 'damped' ? p.phi : 1;
  const ab = p.alpha * (hasTrend ? p.beta : 0);
  const g = spec.seasonal ? p.gamma : 0;
  let l = init.level;
  let b = hasTrend ? init.trend : 0;
  // s[t] adalah indeks musiman untuk titik t (s_{t−m}); s[t + m] diperbarui sesudah titik t.
  const s = new Float64Array(y.length + m);
  for (let i = 0; i < m; i++) s[i] = init.season[i] ?? 0;
  const fitted = new Array<number>(y.length);
  let sse = 0;
  for (let t = 0; t < y.length; t++) {
    const lb = l + phi * b;
    const yhat = lb + (m ? s[t]! : 0);
    const e = y[t]! - yhat;
    fitted[t] = yhat;
    sse += e * e;
    l = lb + p.alpha * e;
    b = phi * b + ab * e;
    if (m) s[t + m] = s[t]! + g * e;
  }
  return { sse, fitted, level: l, trend: b, season: m ? Array.from(s.subarray(y.length, y.length + m)) : [] };
}

/** φ_h: jumlah koefisien tren pada langkah h (h untuk tren aditif, Σφ^i untuk teredam, 0 tanpa tren). */
export function trendMultiplier(spec: EtsSpec, phi: number, h: number): number {
  if (spec.trend === 'none') return 0;
  if (spec.trend === 'additive') return h;
  let acc = 0;
  let pw = 1;
  for (let i = 1; i <= h; i++) {
    pw *= phi;
    acc += pw;
  }
  return acc;
}

/** Ramalan titik h = 1 … horizon dari keadaan akhir. */
export function etsForecast(state: EtsFilterResult, spec: EtsSpec, p: EtsParams, horizon: number): number[] {
  const m = m0(spec);
  const phi = spec.trend === 'damped' ? p.phi : 1;
  const out: number[] = [];
  for (let h = 1; h <= horizon; h++) {
    const s = m ? state.season[(h - 1) % m]! : 0;
    out.push(state.level + trendMultiplier(spec, phi, h) * state.trend + s);
  }
  return out;
}

/**
 * Faktor varians ramalan relatif terhadap σ² untuk h = 1 … horizon (Hyndman dkk., 2008, Tabel 6.1,
 * kelas 1): v_h = 1 + Σ_{j=1}^{h−1} c_j², c_j = α(1 + β* φ_j) + γ·[j mod m = 0].
 */
export function etsVarianceFactors(spec: EtsSpec, p: EtsParams, horizon: number): number[] {
  const m = m0(spec);
  const phi = spec.trend === 'damped' ? p.phi : 1;
  const beta = spec.trend !== 'none' ? p.beta : 0;
  const out: number[] = [];
  let acc = 1;
  for (let h = 1; h <= horizon; h++) {
    out.push(acc);
    const j = h;
    const c = p.alpha * (1 + beta * trendMultiplier(spec, phi, j)) + (m && j % m === 0 ? p.gamma : 0);
    acc += c * c;
  }
  return out;
}

/** SSE saja (tanpa alokasi larik nilai dugaan), untuk fungsi tujuan optimasi. */
export function etsSse(y: Float64Array, spec: EtsSpec, p: EtsParams, init: EtsInit, s: Float64Array): number {
  const m = m0(spec);
  const hasTrend = spec.trend !== 'none';
  const phi = spec.trend === 'damped' ? p.phi : 1;
  const alpha = p.alpha;
  const ab = alpha * (hasTrend ? p.beta : 0);
  const g = spec.seasonal ? p.gamma : 0;
  let l = init.level;
  let b = hasTrend ? init.trend : 0;
  let sse = 0;
  const n = y.length;
  if (m) {
    for (let i = 0; i < m; i++) s[i] = init.season[i] ?? 0;
    for (let t = 0; t < n; t++) {
      const lb = l + phi * b;
      const e = y[t]! - lb - s[t]!;
      sse += e * e;
      l = lb + alpha * e;
      b = phi * b + ab * e;
      s[t + m] = s[t]! + g * e;
    }
  } else {
    for (let t = 0; t < n; t++) {
      const lb = l + phi * b;
      const e = y[t]! - lb;
      sse += e * e;
      l = lb + alpha * e;
      b = phi * b + ab * e;
    }
  }
  return sse;
}

/** Pemetaan logistik ℝ → (lo, hi) dan kebalikannya. */
function toBounded(x: number, lo: number, hi: number): number {
  return lo + (hi - lo) / (1 + Math.exp(-x));
}
function fromBounded(v: number, lo: number, hi: number): number {
  const u = (v - lo) / (hi - lo);
  const c = Math.min(1 - 1e-9, Math.max(1e-9, u));
  return Math.log(c / (1 - c));
}

/** Parameter dari vektor tak berbatas: [α, β*?, γ'?, φ?] dengan γ = γ'·(1 − α). */
function decode(spec: EtsSpec, x: number[]): EtsParams {
  let i = 0;
  const alpha = toBounded(x[i++]!, PARAM_MIN, PARAM_MAX);
  const beta = spec.trend !== 'none' ? toBounded(x[i++]!, PARAM_MIN, PARAM_MAX) : 0;
  const gamma = spec.seasonal ? toBounded(x[i++]!, PARAM_MIN, PARAM_MAX) * (1 - alpha) : 0;
  const phi = spec.trend === 'damped' ? toBounded(x[i]!, PHI_MIN, PHI_MAX) : 1;
  return { alpha, beta, gamma, phi };
}

function encode(spec: EtsSpec, p: EtsParams): number[] {
  const x = [fromBounded(p.alpha, PARAM_MIN, PARAM_MAX)];
  if (spec.trend !== 'none') x.push(fromBounded(p.beta, PARAM_MIN, PARAM_MAX));
  if (spec.seasonal) x.push(fromBounded(p.alpha >= 1 ? 0 : p.gamma / (1 - p.alpha), PARAM_MIN, PARAM_MAX));
  if (spec.trend === 'damped') x.push(fromBounded(p.phi, PHI_MIN, PHI_MAX));
  return x;
}

/** Titik awal kisi kecil yang deterministik sebelum Nelder–Mead. */
function startGrid(spec: EtsSpec): EtsParams[] {
  const out: EtsParams[] = [];
  for (const alpha of [0.05, 0.2, 0.4, 0.6, 0.8, 0.95]) {
    for (const beta of spec.trend !== 'none' ? [0.02, 0.2, 0.7] : [0]) {
      for (const gr of spec.seasonal ? [0.02, 0.2, 0.5] : [0]) {
        for (const phi of spec.trend === 'damped' ? [0.82, 0.9, 0.97] : [1]) {
          out.push({ alpha, beta, gamma: gr * (1 - alpha), phi });
        }
      }
    }
  }
  return out;
}

/** Jumlah titik awal terbaik dari kisi yang dioptimasi dengan Nelder–Mead. */
const STARTS = 3;

export interface EtsFit {
  spec: EtsSpec;
  params: EtsParams;
  init: EtsInit;
  state: EtsFilterResult;
  /** σ² = SSE / (n − jumlah parameter). */
  sigma2: number;
  n: number;
}

/**
 * Estimasi parameter pemulusan (minimum SSE) dengan keadaan awal heuristik. Tanpa `start`: kisi
 * kasar lalu Nelder–Mead dari beberapa titik awal terbaik (menghindari minimum lokal). Dengan
 * `start` (estimasi ulang pada potongan validasi silang): Nelder–Mead dari titik itu saja.
 */
export function fitEts(y: number[], spec: EtsSpec, start?: EtsParams): EtsFit {
  const init = etsInit(y, spec);
  const ys = Float64Array.from(y);
  const buf = new Float64Array(y.length + m0(spec));
  const sse = (x: number[]) => etsSse(ys, spec, decode(spec, x), init, buf);
  const starts = start
    ? [{ p: start, v: etsSse(ys, spec, start, init, buf) }]
    : startGrid(spec)
        .map((p, i) => ({ p, i, v: etsSse(ys, spec, p, init, buf) }))
        .sort((a, b) => a.v - b.v || a.i - b.i)
        .slice(0, STARTS);
  let best = { params: starts[0]!.p, value: starts[0]!.v };
  for (const g of starts) {
    const res = nelderMead(sse, encode(spec, g.p), { maxEvals: 250 * smoothingCount(spec) });
    if (res.value < best.value) best = { params: decode(spec, res.x), value: res.value };
  }
  return fitWithParams(y, spec, best.params, init);
}

/** Model dengan parameter tertentu (tanpa optimasi). */
export function fitWithParams(y: number[], spec: EtsSpec, params: EtsParams, init = etsInit(y, spec)): EtsFit {
  const state = etsFilter(y, spec, params, init);
  const dof = Math.max(1, y.length - parameterCount(spec));
  return { spec, params, init, state, sigma2: state.sse / dof, n: y.length };
}
