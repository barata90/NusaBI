import { plain } from './words';

/** Urutan yang sudah dikenal orang. Nilai sebuah kolom yang seluruhnya ada di satu baris diurutkan menurut baris itu. */
const ORDERS: string[][] = [
  ['early morning|dini hari', 'morning|pagi|day|siang hari', 'noon|midday', 'afternoon|siang|late', 'evening|sore|petang', 'night|malam'],
  ['very low|sangat rendah', 'low|rendah|minor|ringan', 'medium|moderate|sedang|menengah', 'high|tinggi|major|berat|serious|serius', 'very high|critical|severe|sangat tinggi|kritis|parah|fatal'],
  ['xs|extra small', 's|small|kecil', 'm|medium|sedang', 'l|large|besar', 'xl|extra large|sangat besar', 'xxl'],
  ['monday|senin|mon|sen', 'tuesday|selasa|tue|sel', 'wednesday|rabu|wed|rab', 'thursday|kamis|thu|kam', 'friday|jumat|fri|jum', 'saturday|sabtu|sat|sab', 'sunday|minggu|sun|min'],
  ['january|januari|jan', 'february|februari|feb', 'march|maret|mar', 'april|apr', 'may|mei', 'june|juni|jun', 'july|juli|jul', 'august|agustus|aug|agu', 'september|sep', 'october|oktober|oct|okt', 'november|nov', 'december|desember|dec|des'],
  ['strongly disagree|sangat tidak setuju', 'disagree|tidak setuju', 'neutral|netral|neither', 'agree|setuju', 'strongly agree|sangat setuju'],
  ['very dissatisfied|sangat tidak puas', 'dissatisfied|tidak puas', 'neutral|netral', 'satisfied|puas', 'very satisfied|sangat puas'],
  ['never|tidak pernah', 'rarely|jarang', 'sometimes|kadang-kadang|kadang', 'often|sering', 'always|selalu'],
  ['near miss|nyaris celaka', 'first aid|pertolongan pertama|p3k', 'medical treatment|perawatan medis', 'restricted work|kerja terbatas', 'lost time|hilang waktu|hari hilang', 'fatality|fatal|kematian'],
  ['no schooling|tidak sekolah', 'primary|elementary|sd', 'junior high|lower secondary|smp', 'secondary|high school|senior high|sma|smk', 'diploma|associate|d3|vocational', 'bachelor|bachelors|undergraduate|s1|degree', 'master|masters|s2|postgraduate', 'doctorate|phd|s3'],
  ['bronze|perunggu', 'silver|perak', 'gold|emas', 'platinum', 'diamond|berlian'],
  ['planned|to do|backlog|rencana|direncanakan', 'open|dibuka|new|baru', 'in progress|ongoing|berjalan|dikerjakan', 'review|in review|ditinjau', 'done|closed|completed|selesai|ditutup'],
];

/** Urutan alami nilai-nilai ini, atau null bila tidak dikenal. */
export function naturalOrder(values: string[]): string[] | null {
  if (values.length < 3) return null;
  for (const order of ORDERS) {
    const at = values.map((v) => order.findIndex((names) => names.split('|').includes(plain(v))));
    if (at.some((i) => i < 0) || new Set(at).size < at.length) continue;
    return [...values].sort((a, b) => at[values.indexOf(a)]! - at[values.indexOf(b)]!);
  }
  return null;
}

/** Rumus kolom pengurutnya: `SWITCH([shift], "Morning", 1, …)`. */
export const orderExpression = (column: string, values: string[]): string => `SWITCH([${column.replace(/]/g, ']]')}], ${values.map((v, i) => `"${v.replace(/"/g, '""')}", ${i + 1}`).join(', ')}, ${values.length + 1})`;
