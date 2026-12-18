import type { Scalar } from '../model/filters';

/**
 * Langkah sumbu deret untuk peramalan (Sub-fase 3D): mengenali jarak antartitik yang tetap,
 * menurunkan panjang musim otomatis, dan membentuk kunci periode sesudah titik terakhir dalam format
 * yang sama dengan data.
 *
 * Bentuk kunci yang dikenali:
 * - tanggal ISO (`2024-01-31`, tipe tanggal maupun teks): langkah bulan bila semua titik bertanggal
 *   sama (atau semua akhir bulan) dan selisih bulannya tetap; selain itu langkah hari yang tetap;
 * - tanggal-waktu ISO (`2024-01-31 13:00:00`): langkah detik yang tetap;
 * - teks tahun-bulan (`2024-01`), tahun-kuartal (`2024 K1`, `2024-Q1`, `2024Q1`), dan tahun (`2024`);
 * - angka (mis. bagian tanggal Tahun): selisih tetap.
 * Musim otomatis: harian 7, mingguan 52, per jam 24, bulanan 12, kuartalan 4, lainnya tanpa musim.
 */

type Unit = 'day' | 'month' | 'quarter' | 'second' | 'number';

interface Parsed {
  unit: Unit;
  /** Indeks bilangan dalam satuan `unit` (hari sejak 1970, bulan = tahun×12 + bulan − 1, dst.). */
  index: number;
  /** Membentuk kunci dari indeks dalam format yang sama. */
  format: (index: number) => Scalar;
  /** Tanda format: kunci dengan tanda berbeda tidak dapat dibandingkan. */
  sig: string;
}

export type AxisStatus = 'ok' | 'irregular' | 'gaps' | 'unsupported' | 'blank' | 'duplicate';

export interface AxisStep {
  status: AxisStatus;
  /** Jumlah periode terlewati (status `gaps`). */
  missing: number;
  /** Panjang musim otomatis (1 = tanpa musiman). */
  season: number;
  /** Nama satuan untuk teks: day, week, month, quarter, year, hour, step. */
  grain: 'day' | 'week' | 'month' | 'quarter' | 'year' | 'hour' | 'step';
  /** Kunci periode sesudah titik terakhir. */
  future(count: number): Scalar[];
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const DAY_MS = 86_400_000;

function isoFromDays(days: number): string {
  const d = new Date(days * DAY_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const RE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_DATETIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;
const RE_YM = /^(\d{4})-(\d{2})$/;
const RE_YQ = /^(\d{4})([ -]?)([QK])([1-4])$/;
const RE_Y = /^(\d{4})$/;

function parseKey(v: Scalar): Parsed | null {
  if (typeof v === 'number') return Number.isFinite(v) ? { unit: 'number', index: v, format: (i) => i, sig: 'number' } : null;
  if (typeof v !== 'string') return null;
  let m = RE_DATE.exec(v);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
    return { unit: 'day', index: Math.round(Date.UTC(y, mo - 1, d) / DAY_MS), format: (i) => isoFromDays(i), sig: 'date' };
  }
  m = RE_DATETIME.exec(v);
  if (m) {
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
    return {
      unit: 'second',
      index: ms / 1000,
      format: (i) => {
        const d = new Date(i * 1000);
        return `${isoFromDays(Math.floor(i / 86_400))} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
      },
      sig: `datetime${v[10]}`,
    };
  }
  m = RE_YM.exec(v);
  if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
    return { unit: 'month', index: Number(m[1]) * 12 + Number(m[2]) - 1, format: (i) => `${pad(Math.floor(i / 12), 4)}-${pad((i % 12) + 1)}`, sig: 'ym' };
  }
  m = RE_YQ.exec(v);
  if (m) {
    const sep = m[2]!;
    const letter = m[3]!;
    return { unit: 'quarter', index: Number(m[1]) * 4 + Number(m[4]) - 1, format: (i) => `${pad(Math.floor(i / 4), 4)}${sep}${letter}${(i % 4) + 1}`, sig: `yq${sep}${letter}` };
  }
  m = RE_Y.exec(v);
  if (m) return { unit: 'number', index: Number(m[1]), format: (i) => String(i), sig: 'ytext' };
  return null;
}

const unsupported = (status: AxisStatus, missing = 0): AxisStep => ({ status, missing, season: 1, grain: 'step', future: () => [] });

/** Langkah tetap dari indeks berurutan naik; `gaps` bila semua selisih kelipatan langkah terkecil. */
function regular(index: number[], tolerance = 0): { step: number } | { gaps: number } | null {
  if (index.length < 2) return null;
  const diffs = index.slice(1).map((x, i) => x - index[i]!);
  if (diffs.some((d) => d <= 0)) return null;
  const step = Math.min(...diffs);
  const same = (d: number) => Math.abs(d - step) <= tolerance * Math.max(1, Math.abs(step));
  if (diffs.every(same)) return { step };
  let gaps = 0;
  for (const d of diffs) {
    const k = Math.round(d / step);
    if (Math.abs(d - k * step) > tolerance * Math.max(1, Math.abs(step)) + 1e-9) return null;
    gaps += k - 1;
  }
  return { gaps };
}

/**
 * Langkah sumbu dari kunci berurutan naik (urutan sumbu grafik). Kunci BLANK, duplikat, format
 * campuran, atau tipe lain (boolean, teks bebas) membuat peramalan tidak tersedia.
 */
export function axisStep(keys: Scalar[]): AxisStep {
  if (keys.some((k) => k === null)) return unsupported('blank');
  const parsed = keys.map(parseKey);
  if (parsed.some((p) => p === null) || parsed.length < 2) return unsupported('unsupported');
  const ps = parsed as Parsed[];
  const sig = ps[0]!.sig;
  if (ps.some((p) => p.sig !== sig)) return unsupported('unsupported');
  if (new Set(ps.map((p) => p.index)).size !== ps.length) return unsupported('duplicate');

  const make = (idx: number[], step: number, season: number, grain: AxisStep['grain'], format: (i: number) => Scalar): AxisStep => ({
    status: 'ok',
    missing: 0,
    season,
    grain,
    future: (count) => Array.from({ length: count }, (_, i) => format(idx[idx.length - 1]! + (i + 1) * step)),
  });

  const first = ps[0]!;
  if (first.unit === 'day') {
    // Langkah bulan: tanggal sama setiap titik (≤ 28) atau semua akhir bulan.
    const dates = keys.map((k) => RE_DATE.exec(k as string)!).map((m) => ({ y: Number(m[1]), mo: Number(m[2]), d: Number(m[3]) }));
    const monthIdx = dates.map((d) => d.y * 12 + d.mo - 1);
    const sameDay = dates.every((d) => d.d === dates[0]!.d) && dates[0]!.d <= 28;
    const monthEnd = dates.every((d) => d.d === daysInMonth(d.y, d.mo));
    if (sameDay || monthEnd) {
      const r = regular(monthIdx);
      if (r && 'step' in r) {
        const day = dates[0]!.d;
        const fmt = (i: number) => {
          const y = Math.floor(i / 12);
          const mo = (i % 12) + 1;
          return `${pad(y, 4)}-${pad(mo)}-${pad(monthEnd ? daysInMonth(y, mo) : day)}`;
        };
        const season = r.step === 1 ? 12 : r.step === 3 ? 4 : 1;
        const grain = r.step === 1 ? 'month' : r.step === 3 ? 'quarter' : r.step === 12 ? 'year' : 'step';
        // Tanggal bertipe teks tetap berupa teks yang sama bentuknya.
        return make(monthIdx, r.step, season, grain, fmt);
      }
      if (r && 'gaps' in r) return unsupported('gaps', r.gaps);
    }
    const idx = ps.map((p) => p.index);
    const r = regular(idx);
    if (!r) return unsupported('irregular');
    if ('gaps' in r) return unsupported('gaps', r.gaps);
    const season = r.step === 1 ? 7 : r.step === 7 ? 52 : 1;
    const grain = r.step === 1 ? 'day' : r.step === 7 ? 'week' : 'step';
    return make(idx, r.step, season, grain, first.format);
  }
  const idx = ps.map((p) => p.index);
  const r = regular(idx, first.unit === 'number' ? 1e-9 : 0);
  if (!r) return unsupported('irregular');
  if ('gaps' in r) return unsupported('gaps', r.gaps);
  switch (first.unit) {
    case 'month':
      return make(idx, r.step, r.step === 1 ? 12 : r.step === 3 ? 4 : 1, r.step === 1 ? 'month' : r.step === 3 ? 'quarter' : r.step === 12 ? 'year' : 'step', first.format);
    case 'quarter':
      return make(idx, r.step, r.step === 1 ? 4 : 1, r.step === 1 ? 'quarter' : r.step === 4 ? 'year' : 'step', first.format);
    case 'second':
      return make(idx, r.step, r.step === 3600 ? 24 : r.step === 86_400 ? 7 : 1, r.step === 3600 ? 'hour' : r.step === 86_400 ? 'day' : 'step', first.format);
    case 'number': {
      // Desimal langkah dipertahankan agar 0,1 + 0,2 tidak menjadi 0,30000000000000004.
      const decimals = Math.min(10, Math.max(0, ...keys.map((k) => (String(k).split('.')[1] ?? '').length)));
      const fmt = (i: number) => {
        const v = Number(i.toFixed(decimals));
        return first.sig === 'ytext' ? String(v) : v;
      };
      return make(idx, r.step, 1, first.sig === 'ytext' && r.step === 1 ? 'year' : 'step', fmt);
    }
    default:
      return unsupported('unsupported');
  }
}
