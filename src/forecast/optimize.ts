/**
 * Minimisasi Nelder–Mead (Lagarias dkk., 1998) tanpa batas, deterministik. Parameter berbatas
 * dipetakan ke ruang tak berbatas oleh pemanggil (lihat `bounded` di `ets.ts`), sehingga simpleks
 * tidak pernah keluar dari daerah yang sah.
 */

export interface NelderMeadOptions {
  /** Jumlah evaluasi fungsi maksimal per putaran. */
  maxEvals: number;
  /** Ukuran langkah simpleks awal di setiap dimensi. */
  step: number;
  /** Toleransi relatif selisih nilai fungsi terbesar dan terkecil di simpleks. */
  tolerance: number;
}

export interface NelderMeadResult {
  x: number[];
  value: number;
  evals: number;
}

const DEFAULTS: NelderMeadOptions = { maxEvals: 600, step: 1, tolerance: 1e-12 };

function run(f: (x: number[]) => number, x0: number[], o: NelderMeadOptions): NelderMeadResult {
  const n = x0.length;
  let evals = 0;
  const value = (x: number[]) => {
    evals++;
    const v = f(x);
    return Number.isFinite(v) ? v : Number.POSITIVE_INFINITY;
  };
  if (n === 0) return { x: [], value: value([]), evals };
  // Simpleks awal: x0 dan x0 + langkah di setiap sumbu.
  const pts: number[][] = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const p = x0.slice();
    p[i] = p[i]! + o.step;
    pts.push(p);
  }
  const vals = pts.map(value);
  const order = () => {
    const idx = pts.map((_, i) => i).sort((a, b) => vals[a]! - vals[b]! || a - b);
    const p2 = idx.map((i) => pts[i]!);
    const v2 = idx.map((i) => vals[i]!);
    for (let i = 0; i <= n; i++) {
      pts[i] = p2[i]!;
      vals[i] = v2[i]!;
    }
  };
  const combine = (a: number[], b: number[], t: number) => a.map((ai, i) => ai + t * (b[i]! - ai));
  while (evals < o.maxEvals) {
    order();
    const best = vals[0]!;
    const worst = vals[n]!;
    if (Math.abs(worst - best) <= o.tolerance * (Math.abs(best) + 1e-300)) break;
    // Titik berat semua titik kecuali yang terburuk.
    const c = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) c[j] = c[j]! + pts[i]![j]! / n;
    const xr = combine(c, pts[n]!, -1);
    const fr = value(xr);
    if (fr < vals[0]!) {
      const xe = combine(c, pts[n]!, -2);
      const fe = value(xe);
      if (fe < fr) {
        pts[n] = xe;
        vals[n] = fe;
      } else {
        pts[n] = xr;
        vals[n] = fr;
      }
      continue;
    }
    if (fr < vals[n - 1]!) {
      pts[n] = xr;
      vals[n] = fr;
      continue;
    }
    // Kontraksi luar (bila titik pantul lebih baik dari yang terburuk) atau dalam.
    const outside = fr < vals[n]!;
    const xc = outside ? combine(c, xr, 0.5) : combine(c, pts[n]!, 0.5);
    const fc = value(xc);
    if (fc < (outside ? fr : vals[n]!)) {
      pts[n] = xc;
      vals[n] = fc;
      continue;
    }
    // Penyusutan ke titik terbaik.
    for (let i = 1; i <= n; i++) {
      pts[i] = combine(pts[0]!, pts[i]!, 0.5);
      vals[i] = value(pts[i]!);
    }
  }
  order();
  return { x: pts[0]!, value: vals[0]!, evals };
}

/** Nelder–Mead dengan satu kali mulai ulang dari titik terbaik (menghindari simpleks yang kempis). */
export function nelderMead(f: (x: number[]) => number, x0: number[], options: Partial<NelderMeadOptions> = {}): NelderMeadResult {
  const o = { ...DEFAULTS, ...options };
  const first = run(f, x0, o);
  const second = run(f, first.x, { ...o, step: o.step / 2 });
  const best = second.value <= first.value ? second : first;
  return { x: best.x, value: best.value, evals: first.evals + second.evals };
}
