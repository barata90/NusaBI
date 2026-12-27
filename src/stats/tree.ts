/**
 * Pohon keputusan untuk hasil ya/tidak, dari data yang sudah dijumlahkan per kombinasi (cara CHAID yang
 * disederhanakan): setiap langkah memilih satu nilai yang paling membedakan, dan berhenti bila bedanya
 * dapat dijelaskan oleh kebetulan.
 */
import { compareShares, type Share } from './compare';

export interface Cell extends Share {
  /** Nilai setiap faktor, urut seperti `factors`. */
  keys: string[];
}

export interface Rule {
  factor: number;
  value: string;
  /** `false`: semua nilai lain dari faktor ini. */
  is: boolean;
}

export interface Leaf extends Share {
  rules: Rule[];
}

const sum = (cells: Cell[]): Share => ({ x: cells.reduce((s, c) => s + c.x, 0), n: cells.reduce((s, c) => s + c.n, 0) });

export function growTree(cells: Cell[], { depth = 3, least = 30, alpha = 0.01 }: { depth?: number; least?: number; alpha?: number } = {}): Leaf[] {
  const all = sum(cells);
  const smallest = Math.max(least, all.n * 0.005);
  const split = (part: Cell[], rules: Rule[], left: number): Leaf[] => {
    const here = { ...sum(part), rules };
    if (left === 0 || here.x === 0 || here.x === here.n) return [here];
    let best: { factor: number; value: string; gain: number; p: number } | null = null;
    let tried = 0;
    for (let f = 0; f < (part[0]?.keys.length ?? 0); f++) {
      const byValue = new Map<string, Share>();
      for (const c of part) {
        const s = byValue.get(c.keys[f]!) ?? { x: 0, n: 0 };
        s.x += c.x;
        s.n += c.n;
        byValue.set(c.keys[f]!, s);
      }
      if (byValue.size < 2) continue;
      for (const [value, a] of byValue) {
        const b = { x: here.x - a.x, n: here.n - a.n };
        if (a.n < smallest || b.n < smallest) continue;
        tried++;
        const { diff, p } = compareShares(b, a);
        // Penurunan keragaman (Gini) akibat pembagian ini.
        const gain = (diff * diff * a.n * b.n) / here.n;
        if (!best || gain > best.gain) best = { factor: f, value, gain, p };
      }
    }
    // Banyak pembagian dicoba, jadi batasnya diperketat (Bonferroni).
    if (!best || best.p * tried > alpha) return [here];
    const { factor, value } = best;
    return [
      ...split(part.filter((c) => c.keys[factor] === value), [...rules, { factor, value, is: true }], left - 1),
      ...split(part.filter((c) => c.keys[factor] !== value), [...rules, { factor, value, is: false }], left - 1),
    ];
  };
  return split(cells, [], depth).sort((a, b) => b.x / b.n - a.x / a.n);
}

/** "bukan A" dan "bukan B" pada faktor yang sama digabung; "adalah A" membuat "bukan B" tidak perlu disebut. */
export function simplify(rules: Rule[]): Array<{ factor: number; is?: string; not?: string[] }> {
  const out = new Map<number, { factor: number; is?: string; not?: string[] }>();
  for (const r of rules) {
    const o = out.get(r.factor) ?? { factor: r.factor };
    if (r.is) {
      o.is = r.value;
      delete o.not;
    } else if (o.is === undefined) o.not = [...(o.not ?? []), r.value];
    out.set(r.factor, o);
  }
  return [...out.values()];
}
