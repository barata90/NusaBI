import { FONT_FAMILY } from './common';

/**
 * Menata tulisan di ruang yang sempit. Setiap nama dan angka harus terbaca utuh di layar mana pun: nama dibagi menjadi
 * beberapa baris, angka diringkas, dan waktu ditulis pada jarak yang sama, sebelum ada yang dihilangkan.
 */

let pen: CanvasRenderingContext2D | null | undefined;
const known = new Map<string, number>();

/** Lebar tulisan (px): diukur dengan huruf grafiknya, atau diperkirakan dari hurufnya bila tidak ada kanvas (di uji). */
export function textWidth(text: string, size = 12, weight = 400): number {
  if (pen === undefined) pen = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!pen) return [...text].reduce((w, c) => w + (/[ilIjtf.,:;'|()\s]/.test(c) ? 0.31 : /[mwMW%@]/.test(c) ? 0.88 : /[A-Z]/.test(c) ? 0.68 : 0.57), 0) * size;
  const id = `${weight} ${size} ${text}`;
  let width = known.get(id);
  if (width === undefined) {
    pen.font = `${weight} ${size}px ${FONT_FAMILY}`;
    width = pen.measureText(text).width;
    // Selama hurufnya masih dimuat, hasilnya belum disimpan.
    if (document.fonts?.status !== 'loading') {
      if (known.size > 20_000) known.clear();
      known.set(id, width);
    }
  }
  return width;
}

/** Kata terpanjang sebuah nama: selebar ini tempat yang diperlukannya, berapa pun barisnya. */
export const wordWidth = (text: string, size = 12): number => Math.max(0, ...text.split(/\s+/).map((w) => textWidth(w, size)));

function clip(line: string, width: number, size: number, weight: number): string {
  if (textWidth(line, size, weight) <= width) return line;
  let s = line;
  while (s.length > 1 && textWidth(`${s.trimEnd()}…`, size, weight) > width) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

/** Membagi tulisan menjadi paling banyak `lines` baris; hanya yang tetap tidak muat yang diakhiri elipsis. */
export function wrapText(text: string, width: number, size: number, lines: number, weight = 400): string[] {
  let rest = text.trim().split(/\s+/);
  const out: string[] = [];
  while (rest.length && out.length < lines) {
    let used = 1;
    while (used < rest.length && textWidth(rest.slice(0, used + 1).join(' '), size, weight) <= width) used++;
    // Baris terakhir memuat semua sisanya.
    if (out.length === lines - 1) used = rest.length;
    out.push(clip(rest.slice(0, used).join(' '), width, size, weight));
    rest = rest.slice(used);
  }
  return out;
}

/** Titik sumbu waktu yang diberi nama: yang pertama, yang terakhir, dan di antaranya pada jarak yang sama. */
export function axisTicks(n: number, label: number, width: number, most = 8): Set<number> {
  if (n <= 1) return new Set([0]);
  const room = Math.max(2, Math.min(most, n, Math.floor((width + 16) / (label + 16))));
  const spread = (k: number) => new Set(Array.from({ length: k }, (_, i) => Math.round((i * (n - 1)) / (k - 1))));
  for (let k = room; k >= Math.max(2, Math.ceil(room * 0.6)); k--) if ((n - 1) % (k - 1) === 0) return spread(k);
  // Pada deret yang panjang selisih satu titik tidak terlihat; pada yang pendek jaraknya dihitung dari titik terakhir.
  if (n > 40) return spread(room);
  const step = Math.ceil((n - 1) / (room - 1));
  return new Set(Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, i) => n - 1 - i * step));
}

/** Berapa baris yang diperlukan nama-nama legenda bila ditulis berurutan. */
export function legendRows(names: string[], width: number, size = 12): number {
  let [rows, x] = [1, 0];
  for (const name of names) {
    const w = 15 + textWidth(name, size);
    if (x > 0 && x + w > width) [rows, x] = [rows + 1, 0];
    x += w + 10;
  }
  return rows;
}

/** Apakah setiap nama muat di bawah kolomnya, dalam paling banyak tiga baris tanpa memotong kata. */
export function namesFit(names: string[], band: number, size = 12): boolean {
  return names.every((n) => wordWidth(n, size) <= band && wrapText(n, band, size, 3).every((line) => !line.endsWith('…') || n.endsWith('…')));
}

/** Nama bulan dalam bahasa Indonesia dan Inggris, utuh dan singkat: urutannya di dalam setahun dan singkatannya. */
const MONTHS = new Map<string, { at: number; short: string }>();
for (const locale of ['id', 'en']) {
  for (let at = 0; at < 12; at++) {
    const [long, short] = (['long', 'short'] as const).map((month) => new Intl.DateTimeFormat(locale, { month, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, at, 1))));
    for (const name of [long!, short!]) MONTHS.set(name.toLowerCase(), { at, short: short! });
  }
}

/** Singkatan setiap nama bila semuanya nama bulan yang berurutan (boleh melewati akhir tahun); selain itu `null`. */
export function shortMonths(names: string[]): string[] | null {
  const found = names.map((n) => MONTHS.get(n.trim().toLowerCase()));
  if (names.length < 2 || found.some((m) => !m)) return null;
  const turns = found.filter((m, i) => i > 0 && m!.at <= found[i - 1]!.at).length;
  return turns <= 1 ? found.map((m) => m!.short) : null;
}

/** Apakah nilainya terus naik atau terus turun. */
export function inSequence(values: Array<string | number | boolean | null>, compare: (a: string | number, b: string | number) => number = (a, b) => (a < b ? -1 : a > b ? 1 : 0)): boolean {
  const known = values.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number');
  const steps = known.slice(1).map((v, i) => Math.sign(compare(known[i]!, v)));
  return steps.every((s) => s <= 0) || steps.every((s) => s >= 0);
}

const natural = new Intl.Collator('en', { numeric: true });

/** Nama yang membentuk urutan: angka atau tahun yang terus naik atau turun, "Okt 2025, Okt 2026", atau nama bulan. */
export function looksOrdered(names: string[]): boolean {
  if (names.length < 2) return false;
  if (names.every((n) => /^[\d.,/:−-]+$/.test(n))) return inSequence(names, (a, b) => natural.compare(String(a), String(b)));
  const years = names.map((n) => /\b(?:19|20)\d\d$/.exec(n)?.[0]);
  if (years.every((y) => y !== undefined)) return inSequence(years.map(Number));
  return shortMonths(names) !== null;
}
