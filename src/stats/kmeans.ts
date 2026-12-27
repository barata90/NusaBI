/** Mengelompokkan benda yang mirip (k-means) dengan awal yang tetap, sehingga hasilnya sama setiap kali dibuka. */

export interface Clusters {
  k: number;
  /** Kelompok setiap baris, 0..k-1, urut dari kelompok terbesar. */
  of: number[];
  /** Pusat kelompok dalam satuan simpangan baku dari rata-rata. */
  centers: number[][];
  sizes: number[];
  /** Rata-rata silhouette: 1 sangat terpisah, 0 tidak terpisah. */
  score: number;
}

/** Pembangkit acak kecil dengan benih (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Setiap ukuran dibuat sebanding: dikurangi rata-rata, dibagi simpangan baku. Ukuran tanpa keragaman menjadi nol. */
export function standardise(rows: number[][]): { z: number[][]; mean: number[]; sd: number[] } {
  const m = rows[0]?.length ?? 0;
  const mean = Array.from({ length: m }, (_, j) => rows.reduce((s, r) => s + r[j]!, 0) / rows.length);
  const sd = mean.map((a, j) => Math.sqrt(rows.reduce((s, r) => s + (r[j]! - a) ** 2, 0) / rows.length));
  return { z: rows.map((r) => r.map((v, j) => (sd[j]! > 0 ? (v - mean[j]!) / sd[j]! : 0))), mean, sd };
}

const dist2 = (a: number[], b: number[]) => {
  let s = 0;
  for (let j = 0; j < a.length; j++) s += (a[j]! - b[j]!) ** 2;
  return s;
};

function once(z: number[][], k: number, next: () => number): { of: Int32Array; centers: number[][]; cost: number } {
  // k-means++: pusat awal yang saling berjauhan.
  const centers = [z[Math.floor(next() * z.length)]!.slice()];
  const near = z.map((r) => dist2(r, centers[0]!));
  while (centers.length < k) {
    const sum = near.reduce((a, b) => a + b, 0);
    let pick = next() * sum;
    let i = 0;
    while (i < near.length - 1 && pick > near[i]!) pick -= near[i++]!;
    centers.push(z[i]!.slice());
    for (let r = 0; r < z.length; r++) near[r] = Math.min(near[r]!, dist2(z[r]!, centers.at(-1)!));
  }
  const of = new Int32Array(z.length).fill(-1);
  for (let round = 0; round < 300; round++) {
    let moved = 0;
    for (let r = 0; r < z.length; r++) {
      let [best, at] = [Infinity, 0];
      for (let c = 0; c < k; c++) {
        const d = dist2(z[r]!, centers[c]!);
        if (d < best) [best, at] = [d, c];
      }
      if (of[r] !== at) {
        of[r] = at;
        moved++;
      }
    }
    if (!moved) break;
    const sums = centers.map((c) => c.map(() => 0));
    const n = new Array<number>(k).fill(0);
    for (let r = 0; r < z.length; r++) {
      n[of[r]!]!++;
      const s = sums[of[r]!]!;
      for (let j = 0; j < s.length; j++) s[j]! += z[r]![j]!;
    }
    for (let c = 0; c < k; c++) if (n[c]) centers[c] = sums[c]!.map((s) => s / n[c]!);
  }
  let cost = 0;
  for (let r = 0; r < z.length; r++) cost += dist2(z[r]!, centers[of[r]!]!);
  return { of, centers, cost };
}

/** Seberapa jelas setiap baris berada di kelompoknya dibanding kelompok terdekat berikutnya. */
export function silhouette(z: number[][], of: ArrayLike<number>, k: number, most = 700): number {
  const step = Math.max(1, Math.ceil(z.length / most));
  const n = new Array<number>(k).fill(0);
  for (let r = 0; r < z.length; r++) n[of[r]!]!++;
  let [sum, count] = [0, 0];
  for (let r = 0; r < z.length; r += step) {
    if (n[of[r]!]! < 2) {
      count++;
      continue;
    }
    const d = new Array<number>(k).fill(0);
    for (let q = 0; q < z.length; q++) if (q !== r) d[of[q]!]! += Math.sqrt(dist2(z[r]!, z[q]!));
    const own = d[of[r]!]! / (n[of[r]!]! - 1);
    let other = Infinity;
    for (let c = 0; c < k; c++) if (c !== of[r] && n[c]) other = Math.min(other, d[c]! / n[c]!);
    sum += (other - own) / Math.max(other, own) || 0;
    count++;
  }
  return count ? sum / count : 0;
}

export function cluster(z: number[][], k: number, seed = 7, starts = z.length > 2000 ? 12 : 40): Clusters {
  const next = random(seed + k);
  let best = once(z, k, next);
  for (let i = 1; i < starts; i++) {
    const other = once(z, k, next);
    if (other.cost < best.cost - 1e-9) best = other;
  }
  const n = new Array<number>(k).fill(0);
  for (const c of best.of) n[c]!++;
  const order = n.map((_, c) => c).sort((a, b) => n[b]! - n[a]! || a - b);
  const place = new Map(order.map((c, i) => [c, i]));
  const of = Array.from(best.of, (c) => place.get(c)!);
  return { k, of, centers: order.map((c) => best.centers[c]!), sizes: order.map((c) => n[c]!), score: silhouette(z, of, k) };
}

/** Banyaknya kelompok dipilih dari 2 sampai `most`: yang paling jelas terpisah menurut silhouette. */
export function bestClusters(z: number[][], most = 6, seed = 7): Clusters {
  const limit = Math.min(most, new Set(z.map((r) => r.join('|'))).size - 1, z.length - 1);
  let best: Clusters | null = null;
  for (let k = 2; k <= Math.max(2, limit); k++) {
    const c = cluster(z, k, seed);
    if (!best || c.score > best.score + 1e-9) best = c;
  }
  return best!;
}
