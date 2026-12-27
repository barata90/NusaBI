/**
 * Penjelasan satu titik yang diklik. Seperti Bacaan otomatis, kalimatnya disusun dengan aturan tetap dari angka yang
 * sedang tampil: nilai, bagian dari total, urutan, dan jaraknya dari nilai yang biasa. Tidak ada model bahasa.
 */
import { median } from '../visuals/readingData';

export interface ExplainItem {
  name: string;
  value: number;
}

export interface ExplainInput {
  /** Semua titik sejenis, sesuai urutan sumbu. */
  items: ExplainItem[];
  /** Posisi titik yang diklik di `items`. */
  index: number;
  /** Nilai seluruhnya dari engine; untuk rasio dipakai sebagai pembanding, bukan penyebut. */
  total: number | null;
  ratio: boolean;
  time: boolean;
  /**
   * `change`: titik adalah perubahan di antara jumlah awal dan akhir (Neraca orang), jadi dibandingkan dengan jumlah awal
   * dan menurut besarnya. `single`: titik tidak sejenis dengan tetangganya (Papan status), jadi hanya nilainya yang disebut.
   */
  kind?: 'compare' | 'change' | 'single';
  /** Untuk `change`: titik mana yang merupakan jumlah, bukan perubahan. */
  levels?: boolean[];
}

export type ExplainKey =
  | 'value'
  | 'share'
  | 'whole'
  | 'above'
  | 'below'
  | 'largest'
  | 'smallest'
  | 'rank'
  | 'times'
  | 'under'
  | 'usual'
  | 'more'
  | 'less'
  | 'same'
  | 'pointsUp'
  | 'pointsDown'
  | 'record'
  | 'lowest'
  | 'level'
  | 'added'
  | 'removed'
  | 'ofStart'
  | 'biggest'
  | 'bySize';

export interface ExplainSentence {
  key: ExplainKey;
  names?: Record<string, string>;
  values?: Record<string, number>;
  shares?: Record<string, number>;
  counts?: Record<string, number>;
}

/** Persen poin dengan satu desimal; nilai kecil tidak dibulatkan menjadi nol. */
const points = (a: number, b: number) => Math.round(Math.abs(a - b) * 1000) / 10;

export function explainPoint({ items, index, total, ratio, time, kind = 'compare', levels = [] }: ExplainInput): ExplainSentence[] {
  const me = items[index];
  if (!me || !Number.isFinite(me.value)) return [];
  if (kind === 'change') return explainChange(items, index, levels);
  const out: ExplainSentence[] = [{ key: 'value', names: { name: me.name }, values: { value: me.value } }];
  const others = items.filter((x, i) => i !== index && Number.isFinite(x.value));
  if (others.length === 0 || kind === 'single') return out;
  const n = others.length + 1;
  const rank = others.filter((x) => x.value > me.value).length + 1;
  const usual = median(others.map((x) => x.value));

  if (time) {
    const before = items[index - 1];
    if (before && Number.isFinite(before.value)) {
      if (before.value === me.value) out.push({ key: 'same', names: { before: before.name } });
      else if (ratio) out.push({ key: me.value > before.value ? 'pointsUp' : 'pointsDown', names: { before: before.name }, counts: { points: points(me.value, before.value) } });
      else if (before.value > 0) out.push({ key: me.value > before.value ? 'more' : 'less', names: { before: before.name }, values: { was: before.value }, shares: { change: Math.abs(me.value / before.value - 1) } });
    }
    if (n >= 6 && rank === 1) out.push({ key: 'record', counts: { n } });
    else if (n >= 6 && rank === n) out.push({ key: 'lowest', counts: { n } });
  } else {
    const additive = !ratio && total !== null && total > 0 && items.every((x) => x.value >= 0) && me.value <= total;
    if (additive) out.push({ key: 'share', shares: { share: me.value / total }, values: { total } });
    if (ratio && total !== null && points(me.value, total) > 0) out.push({ key: me.value > total ? 'above' : 'below', values: { total }, counts: { points: points(me.value, total) } });
    else if (ratio && total !== null) out.push({ key: 'whole', values: { total } });
    if (n > 2) out.push(rank === 1 ? { key: 'largest', counts: { n } } : rank === n ? { key: 'smallest', counts: { n } } : { key: 'rank', counts: { rank, n } });
  }
  if (!ratio && usual > 0 && n > 3) {
    const f = me.value / usual;
    if (f >= 2) out.push({ key: 'times', counts: { times: Math.round(f * 10) / 10 }, values: { usual } });
    else if (f <= 0.5) out.push({ key: 'under', shares: { share: f }, values: { usual } });
    else out.push({ key: 'usual', values: { usual } });
  }
  return out;
}

/** Satu alasan perubahan: berapa orang lebih banyak atau lebih sedikit, bagiannya dari jumlah awal, dan urutan besarnya. */
function explainChange(items: ExplainItem[], index: number, levels: boolean[]): ExplainSentence[] {
  const me = items[index]!;
  if (levels[index]) return [{ key: 'level', names: { name: me.name }, values: { value: me.value } }];
  const size = Math.abs(me.value);
  const out: ExplainSentence[] = [{ key: me.value < 0 ? 'removed' : 'added', names: { name: me.name }, values: { value: size } }];
  const start = items[levels.findIndex(Boolean)]?.value ?? 0;
  if (start > 0) out.push({ key: 'ofStart', shares: { share: size / start }, values: { total: start } });
  const changes = items.filter((x, i) => !levels[i] && Number.isFinite(x.value) && x.value !== 0);
  const rank = changes.filter((x) => Math.abs(x.value) > size).length + 1;
  if (changes.length > 2) out.push(rank === 1 ? { key: 'biggest', counts: { n: changes.length } } : { key: 'bySize', counts: { rank, n: changes.length } });
  return out;
}
