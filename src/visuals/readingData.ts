/**
 * Bacaan otomatis: kalimat yang ditulis dari hasil query saat ini dengan aturan tetap. Tidak ada model bahasa dan tidak
 * ada ramalan, sehingga kalimatnya tidak dapat menyebut angka yang tidak ada di grafik, dan data yang sama selalu
 * menghasilkan kalimat yang sama.
 */

export interface ReadingItem {
  name: string;
  value: number;
}

export interface ReadingOptions {
  /** Nilai seluruh pilihan dari engine; untuk measure rasio bukan jumlah nilainya. */
  total: number | null;
  /** Measure rasio (persen, rata-rata): bagian dari total tidak bermakna. */
  ratio: boolean;
  /** Sumbu waktu: item sudah terurut, dan yang terakhir dibandingkan dengan sebelumnya. */
  time: boolean;
  /** Satu baris dapat masuk ke beberapa item: jumlahnya tidak bermakna. */
  overlap?: boolean;
}

export type ReadingKey = 'none' | 'single' | 'top' | 'pair' | 'few' | 'even' | 'peak' | 'high' | 'range' | 'total' | 'next' | 'other' | 'nextOne' | 'eighty' | 'later' | 'latePoints' | 'same';

export interface ReadingSentence {
  key: ReadingKey;
  names?: Record<string, string>;
  values?: Record<string, number>;
  shares?: Record<string, number>;
  counts?: Record<string, number>;
  /** Arah perubahan titik terakhir. */
  up?: boolean;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length === 0 ? 0 : s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Selisih dua persentase dalam poin; yang kecil memakai satu desimal. */
const points = (d: number) => {
  const v = Math.abs(d) * 100;
  return v < 10 ? Math.round(v * 10) / 10 : Math.round(v);
};

/** Banyaknya item terbesar yang bersama-sama mencapai `goal` dari total. */
export function fewest(values: number[], goal: number): { k: number; share: number } {
  const s = [...values].sort((a, b) => b - a);
  const total = s.reduce((a, b) => a + b, 0);
  let [k, sum] = [0, 0];
  while (k < s.length && sum < goal * total - 1e-9) sum += s[k++]!;
  return { k, share: total ? sum / total : 0 };
}

/** Kalimat pertama adalah kesimpulan; sisanya alasan, paling banyak tiga. */
export function readItems(items: ReadingItem[], { total, ratio, time, overlap }: ReadingOptions): ReadingSentence[] {
  const kept = items.filter((i) => Number.isFinite(i.value) && (ratio || time || i.value !== 0));
  const n = kept.length;
  if (n === 0) return [{ key: 'none' }];
  if (n === 1) return [{ key: 'single', names: { name: kept[0]!.name }, values: { value: kept[0]!.value } }];
  const ranked = [...kept].sort((a, b) => b.value - a.value);
  const [first, second, third] = ranked;
  const last = kept[n - 1]!;
  const before = kept[n - 2]!;
  const out: ReadingSentence[] = [];

  const compare = (): ReadingSentence => {
    if (last.value === before.value) return { key: 'same', names: { name: last.name, before: before.name }, values: { value: last.value } };
    if (ratio) return { key: 'latePoints', names: { name: last.name, before: before.name }, values: { value: last.value }, counts: { points: points(last.value - before.value) }, up: last.value > before.value };
    if (before.value <= 0) return { key: 'high', names: { name: first!.name }, values: { value: first!.value } };
    return { key: 'later', names: { name: last.name, before: before.name }, values: { value: last.value }, shares: { change: Math.abs(last.value / before.value - 1) }, up: last.value > before.value };
  };

  if (ratio) {
    const low = ranked[n - 1]!;
    out.push({ key: 'range', names: { lowName: low.name, highName: first!.name }, values: { low: low.value, high: first!.value } });
    if (time) out.push(compare());
    return out;
  }

  const added = kept.reduce((a, i) => a + i.value, 0);
  const sum = total ?? added;
  // Bila jumlah itemnya melebihi angka keseluruhan (rata-rata, orang yang dihitung di dua kelompok), item bukan bagian dari angka itu.
  const additive = sum > 0 && added <= sum * 1.001 && kept.every((i) => i.value >= 0);
  if (time) {
    const usual = median(kept.filter((i) => i !== first).map((i) => i.value));
    out.push(usual > 0 && first!.value >= 3 * usual ? { key: 'peak', names: { name: first!.name }, values: { value: first!.value, usual } } : { key: 'high', names: { name: first!.name }, values: { value: first!.value } });
    if (additive) out.push({ key: 'total', values: { total: sum }, counts: { n } });
    const c = compare();
    if (c.key !== 'high') out.push(c);
    return out;
  }
  if (!additive || overlap) {
    out.push({ key: 'high', names: { name: first!.name }, values: { value: first!.value } });
    if (n > 2) out.push({ key: 'next', names: { a: second!.name, b: third!.name }, values: { av: second!.value, bv: third!.value } });
    return out;
  }
  const share = (v: number) => v / sum;
  const most = fewest(kept.map((i) => i.value), 0.8);
  let said: ReadingKey = 'top';
  if (share(first!.value) >= 0.35) out.push({ key: 'top', names: { name: first!.name }, shares: { share: share(first!.value) } });
  else if (n > 2 && share(first!.value + second!.value) >= 0.5) {
    said = 'pair';
    out.push({ key: 'pair', names: { name: first!.name, next: second!.name }, shares: { share: share(first!.value + second!.value) } });
  } else if (n >= 5 && most.k / n <= 0.4) {
    said = 'few';
    out.push({ key: 'few', shares: { share: most.share }, counts: { k: most.k, n } });
  } else {
    said = 'even';
    out.push({ key: 'even', shares: { share: share(first!.value) } });
  }
  out.push({ key: 'total', values: { total: sum }, counts: { n } });
  if (said === 'top' && n > 2) out.push({ key: 'next', names: { a: second!.name, b: third!.name }, values: { av: second!.value, bv: third!.value } });
  else if (said === 'top') out.push({ key: 'other', names: { a: second!.name }, values: { av: second!.value } });
  else if (said === 'few' || said === 'even') out.push({ key: 'nextOne', names: { a: first!.name }, values: { av: first!.value } });
  if ((said === 'top' || said === 'pair') && n >= 6 && most.k > 2 && most.k < n / 2) out.push({ key: 'eighty', shares: { share: most.share }, counts: { k: most.k } });
  return out;
}
