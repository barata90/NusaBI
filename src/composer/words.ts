/**
 * Kata-kata sebuah prompt: dipecah, diseragamkan, dan dibandingkan. Dipakai untuk bahasa Indonesia dan Inggris sekaligus,
 * karena prompt orang sering mencampur keduanya ("sales per bulan, top 10 produk").
 */

export type Lang = 'id' | 'en';

export interface Word {
  /** Tulisan aslinya. */
  raw: string;
  /** Bentuk dasarnya: huruf kecil, tanpa diakritik, imbuhan milik (-nya), kata ulang, dan akhiran jamak. */
  base: string;
  /** Letak di teks aslinya. */
  from: number;
  to: number;
  /** Tanda baca sebelum kata ini: `soft` untuk koma, `hard` untuk titik, titik koma, atau baris baru. */
  gap: '' | 'soft' | 'hard';
  /** Ditulis di dalam tanda kutip. */
  quoted?: boolean;
}

export const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** Kata Inggris berakhiran s yang bukan jamak, dan kata yang bentuk dasarnya tidak dapat dihitung. */
const KEEP = new Set(['gas', 'bus', 'status', 'analysis', 'basis', 'kelas', 'sales', 'kas', 'loss', 'less', 'gross', 'class', 'process', 'business', 'progress', 'this', 'is', 'as', 'vs', 'versus', 'us', 'plus', 'minus', 'series', 'bias', 'atas', 'bebas', 'batas', 'luas', 'ekspres', 'proses', 'akses', 'bonus', 'kasus', 'virus', 'kampus', 'khusus', 'fokus', 'yes', 'was', 'has', 'does', 'its', 'always', 'across', 'towards', 'previous', 'various', 'tanya', 'hanya', 'punya', 'biaya', 'biasanya', 'seluruhnya', 'semuanya', 'lainnya', 'surabaya', 'adress', 'address', 'express', 'access', 'success', 'stress', 'press', 'paris', 'texas', 'logistics', 'statistics', 'economics', 'analytics', 'news', 'kpis', 'dari', 'hari', 'roas', 'pareto', 'sebelumnya', 'sesudahnya', 'berikutnya', 'selanjutnya', 'minus', 'census', 'corpus', 'days', 'pass']);
const IRREGULAR: Record<string, string> = { people: 'person', women: 'woman', men: 'man', children: 'child', kpis: 'kpi', indices: 'index', analyses: 'analysis', days: 'day', countries: 'country', companies: 'company', categories: 'category', cities: 'city', injuries: 'injury', deliveries: 'delivery', policies: 'policy', factories: 'factory', salaries: 'salary', quantities: 'quantity', inventories: 'inventory', lines: 'line', machines: 'machine', causes: 'cause', services: 'service', stores: 'store', prices: 'price', invoices: 'invoice', expenses: 'expense', employees: 'employee', leaves: 'leave', types: 'type', sites: 'site', vehicles: 'vehicle', vessels: 'vessel', routes: 'route', devices: 'device', responses: 'response', warehouses: 'warehouse', purchases: 'purchase', sources: 'source', pages: 'page', outages: 'outage', stages: 'stage', ages: 'age', wages: 'wage', incidents: 'incident' };

export function baseForm(word: string): string {
  let w = plain(word).replace(/['’]s$/, '').replace(/['’`]/g, '');
  // Kata ulang: produk-produk, cabang-cabangnya.
  const twice = /^([a-z]{3,})-\1(\w*)$/.exec(w);
  if (twice) w = twice[1]!;
  if (IRREGULAR[w]) return IRREGULAR[w]!;
  if (KEEP.has(w) || w.length < 4) return w;
  if (/^\d/.test(w)) return w;
  if (w.length > 5 && w.endsWith('nya')) return baseForm(w.slice(0, -3));
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(ss|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}

/** Kata dari sebuah nama kolom atau tabel: `nilaiPenjualan_IDR` menjadi nilai, penjualan, idr. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}%]+/u)
    .filter(Boolean)
    .map(baseForm);
}

export const phraseBase = (phrase: string): string => phrase.split(/\s+/).filter(Boolean).map(baseForm).join(' ');

const TOKEN = /"[^"\n]+"|“[^”\n]+”|'[^'\n]{2,}'(?=[\s,.;:!?)]|$)|\d{4}-\d{2}-\d{2}|\d+(?:[.,]\d+)*%?|[\p{L}][\p{L}\p{N}'’_]*(?:-[\p{L}\p{N}]+)*|[&+/%]|[,;:.!?\n()•]/gu;

export function splitWords(text: string): Word[] {
  const out: Word[] = [];
  let gap: Word['gap'] = '';
  for (const m of text.matchAll(TOKEN)) {
    const raw = m[0];
    const from = m.index;
    const to = from + raw.length;
    if (/^["“']/.test(raw) && raw.length > 2) {
      const inside = raw.slice(1, -1).trim();
      out.push({ raw: inside, base: phraseBase(inside), from, to, gap, quoted: true });
      gap = '';
      continue;
    }
    if (/^[,:()]$/.test(raw)) {
      if (gap !== 'hard') gap = 'soft';
      continue;
    }
    if (/^[;.!?\n•]$/.test(raw)) {
      gap = 'hard';
      continue;
    }
    if (raw === '&' || raw === '+' || raw === '/') {
      out.push({ raw, base: 'and', from, to, gap });
      gap = '';
      continue;
    }
    // Kata majemuk bertanda hubung dipecah, kecuali kata ulang: "month-over-month", "year-on-year".
    const parts = /^([\p{L}]{3,})-\1/iu.test(raw) || !raw.includes('-') || /^\d{4}-/.test(raw) ? [raw] : raw.split('-');
    let at = from;
    for (const p of parts) {
      const base = baseForm(p);
      const before = out[out.length - 1];
      // Kata ulang yang ditulis dengan spasi: "rata rata", "produk produk".
      if (p && !gap && before && !before.quoted && before.base === base && base.length > 2 && !/\d/.test(base)) before.to = at + p.length;
      else if (p) out.push({ raw: p, base, from: at, to: at + p.length, gap });
      at += p.length + 1;
      gap = '';
    }
  }
  return out;
}

/** Jarak ketik antara dua kata (sisip, hapus, ganti, tukar); berhenti bila lebih dari `max`. */
export function typoDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2]! + 1);
      row.push(v);
      least = Math.min(least, v);
    }
    if (least > max) return max + 1;
    before = prev;
    prev = row;
  }
  return prev[b.length]!;
}

/** Salah ketik yang masih dianggap kata yang sama: satu huruf mulai lima huruf, dua huruf mulai sembilan huruf. */
export function isTypo(typed: string, word: string): boolean {
  if (typed === word || word.length < 5 || typed.length < 4 || /\d/.test(typed)) return false;
  const max = word.length >= 9 ? 2 : 1;
  // Huruf pertama jarang salah; tanpa syarat ini "margin" dan "virgin" dianggap sama.
  return typed[0] === word[0] && typoDistance(typed, word, max) <= max;
}

const ID_WORDS = new Set('yang dan atau dengan untuk dari pada ke di per setiap tiap menurut berdasarkan tampilkan buatkan buat lihat bandingkan dibanding dibandingkan terhadap antara bulan tahun minggu hari triwulan kuartal halaman saya aku mau ingin tolong bagaimana mana apa berapa kenapa mengapa siapa teratas terbawah tertinggi terendah terbesar terkecil terlaris hanya saja kecuali tanpa selain terakhir lalu kemudian juga serta jumlah rata total tren ramalan ramalkan prediksi prediksikan hubungkan hubungan peta tabel grafik diagram batang garis lingkaran warna gelap terang semua seluruh ini itu adalah dalam bisa dapat agar supaya jadi menjadi'.split(' '));
const EN_WORDS = new Set('the a an and or with for from of on in by each every per show make build create compare compared against between month year week day quarter page i we want need please how what which why who top bottom highest lowest largest smallest only except without last then also total average trend forecast predict connect join relationship map table chart bar line pie color dark light all this that is are can so across over versus'.split(' '));

/** Bahasa prompt dari kata tugasnya; seri atau tanpa petunjuk mengikuti bahasa antarmuka. */
export function promptLang(words: Word[], fallback: Lang): Lang {
  let id = 0;
  let en = 0;
  for (const w of words) {
    const s = plain(w.raw);
    if (ID_WORDS.has(s)) id++;
    if (EN_WORDS.has(s)) en++;
    if (/^(di|ke|se|ber|ter|me|pe)\p{L}{3,}(kan|an|i)$/u.test(s) || (s.length > 5 && s.endsWith('nya'))) id += 0.5;
  }
  return id === en ? fallback : id > en ? 'id' : 'en';
}
