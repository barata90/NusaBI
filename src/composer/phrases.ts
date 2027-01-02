import type { Text2 } from '../templates/types';
import type { Grain } from './read';
import type { Lang } from './words';

/** Kalimat yang ditulis perancang dashboard: judul, petunjuk membaca, dan catatan, dalam bahasa promptnya. */

/** Huruf awal kecil di tengah kalimat, kecuali singkatan (OEE, TRIR, ROAS) dan nama diri. */
export function low(name: string): string {
  const first = name.split(/\s/)[0] ?? '';
  return /^[A-Z0-9][A-Z0-9]/.test(first) || /^[A-Z]$/.test(first) ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

/** "the loss ratio", "the average delay", tetapi "sales" dan "OEE" tanpa kata sandang. */
export function the(name: string): string {
  const s = low(name);
  return s !== name && /\b(rate|ratio|margin|average|price|share|score)\b/i.test(name) ? `the ${s}` : s;
}

export const up = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function listed(items: string[], lang: Lang): string {
  if (items.length < 2) return items[0] ?? '';
  const and = lang === 'id' ? 'dan' : 'and';
  return items.length === 2 ? `${items[0]} ${and} ${items[1]}` : `${items.slice(0, -1).join(', ')}${lang === 'id' ? ',' : ','} ${and} ${items[items.length - 1]}`;
}

const EACH: Record<Grain, Text2> = {
  year: { en: 'each year', id: 'setiap tahun' },
  quarter: { en: 'each quarter', id: 'setiap kuartal' },
  month: { en: 'each month', id: 'setiap bulan' },
  week: { en: 'each week', id: 'setiap minggu' },
  day: { en: 'each day', id: 'setiap hari' },
  weekday: { en: 'by day of the week', id: 'menurut hari' },
};

const BY: Record<Grain, Text2> = {
  year: { en: 'year', id: 'tahun' },
  quarter: { en: 'quarter', id: 'kuartal' },
  month: { en: 'month', id: 'bulan' },
  week: { en: 'week', id: 'minggu' },
  day: { en: 'day', id: 'hari' },
  weekday: { en: 'day of the week', id: 'hari' },
};

export interface Names {
  measure: string;
  /** `rate` untuk rasio dan rata-rata, `count` untuk banyaknya sesuatu. */
  kind: 'rate' | 'count' | 'sum';
  by: string;
  many: string;
  second: string;
}

type Key =
  | 'trend' | 'trendBy' | 'by' | 'top' | 'bottom' | 'share' | 'cross' | 'growth' | 'growthTrend' | 'cumulative' | 'anomaly' | 'forecast' | 'change' | 'steps' | 'drivers' | 'relation' | 'spread'
  | 'detail' | 'calendar' | 'cohort' | 'funnel' | 'groups' | 'target' | 'targetTrend' | 'map' | 'years' | 'multiples' | 'pareto' | 'scenario' | 'sensitivity' | 'compare' | 'reading' | 'versus';

const TITLES: Record<Key, (n: Names & { n: number; grain: Grain }, lang: Lang) => string> = {
  trend: (n, l) => `${n.measure} ${EACH[n.grain][l]}`,
  trendBy: (n, l) => (l === 'id' ? `${n.measure} ${EACH[n.grain].id} per ${low(n.by)}` : `${n.measure} ${EACH[n.grain].en}, by ${low(n.by)}`),
  by: (n, l) => `${n.measure} ${l === 'id' ? 'per' : 'by'} ${low(n.by)}`,
  top: (n, l) => (l === 'id' ? `${n.n} ${low(n.by)} dengan ${low(n.measure)} ${n.kind === 'count' ? 'terbanyak' : 'tertinggi'}` : `The ${n.n} ${n.many} with the ${n.kind === 'rate' ? 'highest' : 'most'} ${low(n.measure)}`),
  bottom: (n, l) => (l === 'id' ? `${n.n} ${low(n.by)} dengan ${low(n.measure)} ${n.kind === 'count' ? 'paling sedikit' : 'terendah'}` : `The ${n.n} ${n.many} with the lowest ${low(n.measure)}`),
  share: (n, l) => (l === 'id' ? `Porsi ${low(n.measure)} per ${low(n.by)}` : `Share of ${low(n.measure)} by ${low(n.by)}`),
  cross: (n, l) => (l === 'id' ? `${n.measure} per ${low(n.by)} dan ${low(n.second)}` : `${n.measure} by ${low(n.by)} and ${low(n.second)}`),
  growth: (n, l) => (l === 'id' ? `Pertumbuhan ${low(n.measure)} per ${low(n.by)}` : `Growth of ${low(n.measure)} by ${low(n.by)}`),
  growthTrend: (n, l) => (l === 'id' ? `Pertumbuhan ${low(n.measure)} ${EACH[n.grain].id}` : `Growth of ${low(n.measure)} ${EACH[n.grain].en}`),
  cumulative: (n, l) => (l === 'id' ? `${n.measure} sejak Januari` : `${n.measure} since January`),
  anomaly: (n, l) => (l === 'id' ? `${up(BY[n.grain].id)} yang menonjol: ${low(n.measure)}` : `${up(BY[n.grain].en)}s that stand out: ${low(n.measure)}`),
  forecast: (n, l) => (l === 'id' ? `${n.measure} dan ramalan ${n.n} bulan berikutnya` : `${n.measure}, and the next ${n.n} months`),
  change: (n, l) => (l === 'id' ? `Apa yang mengubah ${low(n.measure)}` : `What changed ${the(n.measure)}`),
  steps: (n, l) => (l === 'id' ? `Mengurai ${low(n.measure)}` : `Breaking down ${the(n.measure)}`),
  drivers: (n, l) => (l === 'id' ? `Yang membedakan ${low(n.measure)}` : `What makes a difference to ${the(n.measure)}`),
  relation: (n, l) => (l === 'id' ? `${n.measure} dan ${low(n.second)}` : `${n.measure} and ${low(n.second)}`),
  spread: (n, l) => (l === 'id' ? `Sebaran ${low(n.measure)}` : `Distribution of ${low(n.measure)}`),
  detail: (n, l) => (l === 'id' ? `Rincian per ${low(n.by)}` : `${up(n.many)} in detail`),
  calendar: (n, l) => (l === 'id' ? `${n.measure} hari demi hari` : `${n.measure}, day by day`),
  cohort: (_, l) => (l === 'id' ? 'Siapa yang kembali' : 'Who comes back'),
  funnel: (n, l) => (l === 'id' ? `Dari ${low(n.measure)} ke ${low(n.second)}` : `From ${low(n.measure)} to ${low(n.second)}`),
  groups: (n, l) => (l === 'id' ? `${n.by} yang mirip` : `${up(n.many)} that behave alike`),
  target: (n, l) => (l === 'id' ? `${n.measure} dan targetnya per ${low(n.by)}` : `${n.measure} against target by ${low(n.by)}`),
  targetTrend: (n, l) => (l === 'id' ? `${n.measure} dan targetnya ${EACH[n.grain].id}` : `${n.measure} against target ${EACH[n.grain].en}`),
  map: (n, l) => (l === 'id' ? `${n.measure} di peta` : `${n.measure} on the map`),
  years: (n, l) => (l === 'id' ? `${n.measure} setiap bulan, dibandingkan antartahun` : `${n.measure} each month, year against year`),
  multiples: (n, l) => (l === 'id' ? `${n.measure} setiap ${low(n.by)}` : `${n.measure} of every ${low(n.by)}`),
  pareto: (n, l) => (l === 'id' ? `${n.measure} per ${low(n.by)}, dari yang terbesar` : `${n.measure} by ${low(n.by)}, largest first`),
  scenario: (n, l) => (l === 'id' ? `${n.measure} dalam skenario` : `${n.measure} in this scenario`),
  sensitivity: (n, l) => (l === 'id' ? `Apa yang paling menggeser ${low(n.measure)}` : `What moves ${the(n.measure)} the most`),
  compare: (n, l) => (l === 'id' ? `Apakah ${low(n.measure)} benar berbeda antar-${low(n.by)}?` : `Does ${low(n.measure)} really differ by ${low(n.by)}?`),
  reading: (n, l) => (l === 'id' ? `${n.measure} per ${low(n.by)}, dalam kata-kata` : `${n.measure} by ${low(n.by)}, in words`),
  versus: (n, l) => (l === 'id' ? `${n.measure} dan ${low(n.second)} per ${low(n.by)}` : `${n.measure} and ${low(n.second)} by ${low(n.by)}`),
};

export type TitleKey = Key;
export const titleOf = (key: Key, n: Partial<Names & { n: number; grain: Grain }>, lang: Lang): string => up(TITLES[key]({ measure: '', kind: 'sum', by: '', many: '', second: '', n: 0, grain: 'month', ...n }, lang));

export const HINTS = {
  before: { en: 'The grey line is the year before.', id: 'Garis abu-abu adalah tahun sebelumnya.' },
  darker: { en: 'Darker means more.', id: 'Makin gelap, makin besar.' },
  growth: { en: 'Change on the year before.', id: 'Perubahan terhadap tahun sebelumnya.' },
  anomaly: { en: 'A triangle marks a value outside the range that the points around it suggest.', id: 'Segitiga menandai nilai di luar rentang yang wajar menurut titik-titik di sekitarnya.' },
  forecast: { en: 'The dashed line is the forecast. The band should hold the real value 95 times out of 100.', id: 'Garis putus-putus adalah ramalannya. Pitanya semestinya memuat nilai sebenarnya 95 dari 100 kali.' },
  steps: { en: 'Click a bar to open the next step.', id: 'Klik sebuah batang untuk membuka langkah berikutnya.' },
  dot: { en: 'Each dot is one {by}. The line shows the general direction.', id: 'Setiap titik adalah satu {by}. Garisnya menunjukkan arah umumnya.' },
  cohort: { en: 'Each row is the group that started in that month. The columns show how many are still active after 1, 2, 3 months.', id: 'Setiap baris adalah kelompok yang mulai di bulan itu. Kolomnya menunjukkan berapa yang masih aktif setelah 1, 2, 3 bulan.' },
  target: { en: 'The dashed line is the target.', id: 'Garis putus-putus adalah targetnya.' },
  whole: { en: 'All the data, not only the chosen year.', id: 'Seluruh datanya, bukan hanya tahun yang dipilih.' },
  sliders: { en: 'Move a slider: every number with “scenario” in its name follows.', id: 'Geser penggesernya: setiap angka bernama “skenario” ikut berubah.' },
  ends: { en: 'Each step as a share of the first.', id: 'Setiap tahap sebagai bagian dari tahap pertama.' },
} satisfies Record<string, Text2>;
