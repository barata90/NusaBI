import { columnRefText, measureRefText } from '../engine/measure/compiler';
import type { FormatSpec, Measure } from '../model/types';
import type { Text2 } from '../templates/types';
import { DIMENSION_BY_ID, MEASURE_BY_ID, type MeasureFormat } from './concepts';
import { reachable, type ColumnProfile, type DataProfile, type TableProfile } from './profile';
import { nameWords, phraseBase, plain, type Lang } from './words';

/**
 * Semua angka dan kelompok yang dapat dibuat dari data yang terbuka: jumlah dan rata-rata kolomnya, hitungan pelanggan atau
 * pesanan, lalu rasio yang lazim di bidangnya (margin, ROAS, TRIR, rasio klaim) bila semua bahannya ada.
 */

export interface MeasureCandidate {
  key: string;
  name: Text2;
  /** Frasa yang menunjuk ke angka ini di prompt, dalam bentuk dasar. */
  phrases: string[][];
  /** Frasa yang hanya dipakai bila tidak ada angka lain yang lebih cocok. */
  loose?: string[][];
  tableId: string;
  /** Angka lain yang dipakai di rumusnya. */
  uses: string[];
  expression(name: (key: string) => string): string;
  format: FormatSpec;
  good?: 'up' | 'down';
  /** Bagian-bagiannya berjumlah keseluruhannya. */
  additive: boolean;
  /** Kepentingan saat prompt tidak menyebut angkanya. */
  weight: number;
  /** Kolom sumbernya, untuk agregat lain dari kolom yang sama (rata-rata, median, tertinggi). */
  column?: ColumnProfile;
  /** Menghitung satu hal (pelanggan, pesanan), dipakai untuk "penjualan per pelanggan". */
  counts?: string;
  note?: Text2;
}

export interface DimensionCandidate {
  key: string;
  tableId: string;
  column: ColumnProfile;
  concept?: string;
  name: Text2;
  plural: Text2;
  phrases: string[][];
  weight: number;
}

export interface TimeColumn {
  tableId: string;
  column: string;
  min: string;
  max: string;
  days: number;
  /** Jarak antarbaris yang lazim: 'month' bila tanggalnya selalu tanggal satu. */
  step: 'day' | 'week' | 'month' | 'quarter' | 'year';
}

export interface Catalog {
  profile: DataProfile;
  currency?: string;
  measures: Map<string, MeasureCandidate>;
  dimensions: DimensionCandidate[];
  /** Tanggal kejadian setiap tabel kejadian. */
  times: Map<string, TimeColumn>;
  /** Tabel kejadian, yang terpenting lebih dulu. */
  facts: TableProfile[];
}

/** Rasio dan indikator yang lazim; `a|b` berarti salah satunya cukup, yang pertama tersedia dipakai. */
interface Kpi {
  id: string;
  name: Text2;
  words: string;
  needs: string[];
  /** `$0`, `$1` … diganti rujukan measure sesuai urutan `needs`. */
  dax: string;
  format: MeasureFormat;
  good?: 'up' | 'down';
  weight: number;
  note?: Text2;
}

const KPIS: Kpi[] = [
  { id: 'margin', name: { en: 'Profit margin', id: 'Margin laba' }, words: 'margin, profit margin, gross margin, marjin, margin laba, margin keuntungan', needs: ['profit', 'revenue'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 74, note: { en: 'Profit as a share of sales.', id: 'Laba sebagai bagian dari penjualan.' } },
  { id: 'averageOrder', name: { en: 'Average order', id: 'Rata-rata per pesanan' }, words: 'average order value, aov, average order, average basket, basket value, average transaction, average ticket, average invoice, rata-rata pesanan, rata-rata transaksi, nilai rata-rata pesanan, rata-rata belanja, nilai keranjang', needs: ['revenue', 'count:order'], dax: 'DIVIDE($0, $1)', format: 'money', good: 'up', weight: 70 },
  { id: 'basketSize', name: { en: 'Units per order', id: 'Unit per pesanan' }, words: 'unit per transaction, unit per order, upt, basket size, item per order, unit per pesanan, barang per transaksi, isi keranjang', needs: ['quantity', 'count:order'], dax: 'DIVIDE($0, $1)', format: 'decimal', good: 'up', weight: 52 },
  { id: 'averagePrice', name: { en: 'Average price per unit', id: 'Harga rata-rata per unit' }, words: 'average selling price, asp, average price per unit, harga rata-rata, harga jual rata-rata', needs: ['revenue', 'quantity'], dax: 'DIVIDE($0, $1)', format: 'money', weight: 40 },
  { id: 'perCustomer', name: { en: 'Sales per customer', id: 'Penjualan per pelanggan' }, words: 'sales per customer, revenue per customer, arpu, average revenue per user, spend per customer, penjualan per pelanggan, belanja per pelanggan', needs: ['revenue', 'count:customer'], dax: 'DIVIDE($0, $1)', format: 'money', good: 'up', weight: 50 },
  { id: 'discountRate', name: { en: 'Discount rate', id: 'Tingkat diskon' }, words: 'discount rate, discount percentage, tingkat diskon, persentase diskon', needs: ['discount', 'revenue'], dax: 'DIVIDE($0, $1 + $0)', format: 'percent', weight: 38 },
  { id: 'achievement', name: { en: 'Target reached', id: 'Capaian target' }, words: 'achievement, target achievement, attainment, target reached, budget use, absorption, realisasi anggaran, capaian, capaian target, pencapaian, pencapaian target, serapan, serapan anggaran, realization rate, versus target, against target, terhadap target', needs: ['revenue|expense|output|cost', 'target'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 76, note: { en: 'Actual as a share of the target.', id: 'Realisasi sebagai bagian dari target.' } },
  { id: 'targetGap', name: { en: 'Gap to target', id: 'Selisih ke target' }, words: 'gap to target, gap, variance, budget variance, difference to target, shortfall, selisih, selisih target, selisih ke target, selisih anggaran, varians, kekurangan', needs: ['revenue|expense|output|cost', 'target'], dax: '$0 - $1', format: 'money', weight: 36 },
  { id: 'roas', name: { en: 'Return on ad spend', id: 'Hasil per belanja iklan (ROAS)' }, words: 'roas, return on ad spend, return on advertising spend, roi, return on investment, hasil iklan', needs: ['revenue', 'spend'], dax: 'DIVIDE($0, $1)', format: 'decimal', good: 'up', weight: 90, note: { en: 'Sales for every unit of ad spend.', id: 'Penjualan untuk setiap satuan belanja iklan.' } },
  { id: 'ctr', name: { en: 'Click-through rate', id: 'Rasio klik (CTR)' }, words: 'ctr, click through rate, click rate, rasio klik, tingkat klik', needs: ['clicks', 'impressions'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 66 },
  { id: 'cvr', name: { en: 'Conversion rate', id: 'Tingkat konversi' }, words: 'conversion rate, cvr, cr, tingkat konversi, rasio konversi', needs: ['conversions|count:order', 'clicks|visits'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 72 },
  { id: 'cpa', name: { en: 'Cost per conversion', id: 'Biaya per konversi' }, words: 'cpa, cost per acquisition, cost per conversion, cost per action, cpl, cost per lead, biaya per konversi, biaya per akuisisi', needs: ['spend', 'conversions'], dax: 'DIVIDE($0, $1)', format: 'money', good: 'down', weight: 68 },
  { id: 'cpc', name: { en: 'Cost per click', id: 'Biaya per klik' }, words: 'cpc, cost per click, biaya per klik', needs: ['spend', 'clicks'], dax: 'DIVIDE($0, $1)', format: 'money', good: 'down', weight: 44 },
  { id: 'cpm', name: { en: 'Cost per thousand impressions', id: 'Biaya per seribu tayangan' }, words: 'cpm, cost per mille, cost per thousand, biaya per seribu tayangan', needs: ['spend', 'impressions'], dax: 'DIVIDE($0, $1) * 1000', format: 'money', good: 'down', weight: 36 },
  { id: 'trir', name: { en: 'TRIR', id: 'TRIR' }, words: 'trir, total recordable incident rate, recordable rate, recordable incident rate, incident rate, tingkat insiden, angka kecelakaan', needs: ['yes:recordable|rows:incident', 'hoursWorked'], dax: 'DIVIDE($0 * 200000, $1)', format: 'decimal', good: 'down', weight: 95, note: { en: 'Recordable incidents per 200,000 hours worked (the OSHA base: 100 full-time people for a year).', id: 'Insiden tercatat per 200.000 jam kerja (dasar OSHA: 100 pekerja penuh waktu selama setahun).' } },
  { id: 'ltifr', name: { en: 'LTIFR', id: 'LTIFR' }, words: 'ltifr, lti, lost time injury frequency rate, lost time rate, lost time injury rate, tingkat cedera hilang waktu', needs: ['yes:lost time', 'hoursWorked'], dax: 'DIVIDE($0 * 1000000, $1)', format: 'decimal', good: 'down', weight: 92, note: { en: 'Lost-time injuries per million hours worked.', id: 'Cedera yang membuat hari kerja hilang per sejuta jam kerja.' } },
  { id: 'severityRate', name: { en: 'Lost days per 200,000 hours', id: 'Hari hilang per 200.000 jam' }, words: 'severity rate, lost day rate, tingkat keparahan kecelakaan', needs: ['lostDays', 'hoursWorked'], dax: 'DIVIDE($0 * 200000, $1)', format: 'decimal', good: 'down', weight: 60 },
  { id: 'lossRatio', name: { en: 'Loss ratio', id: 'Rasio klaim' }, words: 'loss ratio, claim ratio, medical loss ratio, mlr, rasio klaim, rasio kerugian', needs: ['claimPaid', 'premium'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'down', weight: 94, note: { en: 'Claims paid as a share of the premium.', id: 'Klaim dibayar sebagai bagian dari premi.' } },
  { id: 'averageClaim', name: { en: 'Average claim', id: 'Rata-rata klaim' }, words: 'average claim, claim severity, average claim size, rata-rata klaim, nilai rata-rata klaim', needs: ['claimPaid', 'rows:claim|count:claim'], dax: 'DIVIDE($0, $1)', format: 'money', good: 'down', weight: 70 },
  { id: 'defectRate', name: { en: 'Defect rate', id: 'Tingkat cacat' }, words: 'defect rate, reject rate, scrap rate, ppm, tingkat cacat, rasio cacat, persentase cacat, rasio afkir', needs: ['defects', 'output'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'down', weight: 86 },
  { id: 'availability', name: { en: 'Availability', id: 'Ketersediaan' }, words: 'availability, machine availability, ketersediaan, ketersediaan mesin', needs: ['downtime', 'plannedTime'], dax: '1 - DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 64 },
  { id: 'performance', name: { en: 'Performance', id: 'Kinerja mesin' }, words: 'machine performance, speed efficiency, kinerja mesin', needs: ['output', 'idealOutput'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 50 },
  { id: 'quality', name: { en: 'Quality', id: 'Mutu' }, words: 'quality rate, first pass yield, yield, fpy, mutu, tingkat mutu', needs: ['defects', 'output'], dax: '1 - DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 50 },
  { id: 'oee', name: { en: 'OEE', id: 'OEE' }, words: 'oee, overall equipment effectiveness, efektivitas mesin, efektivitas peralatan', needs: ['kpi:availability', 'kpi:performance', 'kpi:quality'], dax: '$0 * $1 * $2', format: 'percent', good: 'up', weight: 96, note: { en: 'Availability × performance × quality.', id: 'Ketersediaan × kinerja × mutu.' } },
  { id: 'utilisation', name: { en: 'Capacity used', id: 'Kapasitas terpakai' }, words: 'utilisation, utilization, capacity utilisation, capacity used, load factor, occupancy, utilisasi, keterisian, tingkat keterisian, kapasitas terpakai, okupansi', needs: ['cargo|output', 'capacity'], dax: 'DIVIDE($0, $1)', format: 'percent', good: 'up', weight: 88 },
  { id: 'fuelPerCargo', name: { en: 'Fuel per unit of cargo', id: 'Bahan bakar per muatan' }, words: 'fuel per teu, fuel efficiency, fuel intensity, efisiensi bahan bakar', needs: ['fuel', 'cargo'], dax: 'DIVIDE($0, $1)', format: 'decimal', good: 'down', weight: 48 },
  { id: 'stockDays', name: { en: 'Stock cover, days', id: 'Ketahanan stok, hari' }, words: 'stock cover, day of supply, days of stock, days of supply, inventory cover, ketahanan stok, hari persediaan', needs: ['stock', 'quantity'], dax: 'DIVIDE($0, $1) * 365', format: 'number', weight: 40 },
  { id: 'mtbf', name: { en: 'Hours between failures', id: 'Jam antar kerusakan' }, words: 'mtbf, hour between failure, time between failure, mean time between failure, jam antar kerusakan, waktu antar kerusakan', needs: ['runHours', 'rows:failure|count:failure'], dax: 'DIVIDE($0, $1)', format: 'number', good: 'up', weight: 90 },
];

const split = (words: string): string[][] => words.split(',').map((w) => phraseBase(w).split(' '));

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Satuan di ujung nama kolom, ditulis seperti biasa dibaca: `cargo_teu` → "Cargo (TEU)". */
const UNITS: Record<string, string> = { 'mm s': 'mm/s', 'm s': 'm/s', 'km h': 'km/h', teu: 'TEU', kg: 'kg', km: 'km', kwh: 'kWh', mwh: 'MWh', kw: 'kW', mw: 'MW', m2: 'm²', m3: 'm³', c: '°C', celsius: '°C', bar: 'bar', psi: 'psi', rpm: 'rpm', ppm: 'ppm', usd: 'USD', idr: 'IDR', pct: '%', menit: 'menit', jam: 'jam', ton: 'ton', tonnes: 'tonnes', bbl: 'barrels', boe: 'boe' };

/** Nama kolom menjadi kata biasa: `watt_hours` → "Watt hours", `vibration_mm_s` → "Vibration (mm/s)". */
export function humanName(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z0-9]{2,5}$/.test(w) ? w : w.toLowerCase()));
  let unit = '';
  for (const n of [2, 1]) {
    const tail = words.slice(-n).join(' ').toLowerCase();
    if (words.length > n && UNITS[tail] && words[words.length - n - 1]!.toLowerCase() !== 'per') {
      unit = ` (${UNITS[tail]})`;
      words.length -= n;
      break;
    }
  }
  return cap(words.join(' ').replace(/\b(on|lost) time(?= \w)/g, '$1-time').replace(/\bnear miss(?= \w)/g, 'near-miss')) + unit;
}

/** Kata yang hanya menyebut "sebuah angka"; tanpa kata ini, nama kolomnya menyebut halnya. */
const VAGUE = new Set(['amount', 'value', 'total', 'sum', 'net', 'nilai', 'jumlah', 'nominal', 'usd', 'idr', 'rp', 'rupiah']);
/** Nama kolom yang lebih jelas bila diganti nama artinya. */
const BETTER_NAMED = new Set(['spend', 'quantity', 'qty', 'unit', 'pcs', 'kuantitas', 'belanja', 'trx', 'recommend', 'premi', 'premium', 'cost', 'biaya']);

/** Bahasa nama kolomnya: dari arti kolom yang namanya persis sama dengan nama Indonesia atau Inggrisnya. */
export function dataLanguage(profile: DataProfile): Lang {
  let id = 0;
  let en = 0;
  for (const t of profile.tables) {
    for (const c of t.columns) {
      const name = (c.measure ?? c.dimension)?.name;
      if (name) {
        const own = c.words.join(' ');
        if (own.includes(phraseBase(name.id))) id++;
        if (own.includes(phraseBase(name.en))) en++;
      }
      if (c.words.some((w) => ['tanggal', 'tahun', 'bulan', 'nama', 'kode', 'jumlah', 'nilai', 'jenis', 'harga', 'hari', 'jam'].includes(w))) id++;
      if (c.words.some((w) => ['date', 'year', 'month', 'name', 'code', 'quantity', 'amount', 'type', 'price', 'day', 'hour', 'number'].includes(w))) en++;
    }
  }
  return id > en ? 'id' : 'en';
}

const UNCOUNTED = new Set(['staff', 'equipment', 'information', 'gender', 'status', 'age group', 'on time']);

export function pluralEn(name: string): string {
  const s = name.toLowerCase();
  if (UNCOUNTED.has(s)) return s;
  if (/[^aeiou]y$/.test(s)) return `${s.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(s)) return `${s}es`;
  if (s.endsWith('person')) return `${s.slice(0, -6)}people`;
  return `${s}s`;
}

const GENERIC = new Set(['total', 'amount', 'value', 'number', 'average', 'hours', 'hour', 'minute', 'minutes', 'seconds', 'second', 'jumlah', 'nilai', 'rata', 'menit', 'detik', 'score', 'rating', 'percent', 'months', 'month', 'bulan', 'report', 'laporan', 'finish']);
const ORDINARY_DATE = /\b(birth|born|lahir|updated|created|modified|due|jatuh|tempo|expired|expiry|kedaluwarsa|opened|buka|hire|hired|masuk|joined|signup|registered|daftar)\b/i;

export function buildCatalog(profile: DataProfile, options: { lang: Lang; currency?: string; existing?: Measure[] }): Catalog {
  const facts = profile.tables.filter((t) => t.kind === 'fact').sort((a, b) => b.weight - a.weight || b.rows - a.rows);
  // Data berupa satu tabel keterangan saja tetap dapat dihitung barisnya.
  const sources = facts.length ? facts : profile.tables.filter((t) => t.kind !== 'dates');
  const measures = new Map<string, MeasureCandidate>();
  const dimensions: DimensionCandidate[] = [];
  const times = new Map<string, TimeColumn>();
  const currency =
    options.currency ??
    options.existing?.find((m) => m.format.kind === 'currency')?.format.currency ??
    profile.tables.flatMap((t) => t.columns).find((c) => c.currency)?.currency ??
    (options.lang === 'id' ? 'IDR' : undefined);
  const from = dataLanguage(profile);
  /** Nama di bahasa datanya memakai kata kolomnya sendiri; di bahasa lain memakai nama artinya. */
  const named = (own: string, concept: Text2 | undefined, label: string): Text2 => {
    if (!concept) return { en: label, id: label };
    if (!own || BETTER_NAMED.has(own)) return concept;
    return from === 'en' ? { en: label, id: concept.id } : { en: concept.en, id: label };
  };
  const measureName = (c: ColumnProfile, concept: Text2 | undefined): Text2 => {
    const own = c.words.filter((w) => !VAGUE.has(w));
    const kept = c.name.split(/[\s_]+|(?<=[a-z0-9])(?=[A-Z])/).filter((w) => own.includes(plain(w)) || own.some((x) => plain(w).startsWith(x)));
    // "rating_service" dibaca sebagai "Service rating".
    if (from === 'en' && kept.length > 1 && /^(rating|score)$/i.test(kept[0]!)) kept.push(kept.shift()!);
    return named(own.join(' '), concept, humanName(kept.length ? kept.join('_') : c.name));
  };
  const format = (f: MeasureFormat, c?: ColumnProfile): FormatSpec => {
    if (f === 'percent') return { kind: 'percent', decimals: 1 };
    if (f === 'decimal') return { kind: 'number', decimals: 2 };
    if (f === 'money' && (c?.currency ?? currency)) return { kind: 'currency', currency: c?.currency ?? currency!, compact: true };
    return f === 'money' ? { kind: 'number', compact: true } : { kind: 'number', compact: true };
  };
  const add = (m: Omit<MeasureCandidate, 'uses' | 'additive'> & Partial<Pick<MeasureCandidate, 'uses' | 'additive'>>) => {
    // Arti yang sama di kolom atau tabel lain: kuncinya dibedakan, dan namanya ditambah nama tabelnya bila kembar.
    let key = m.key;
    let weight = m.weight;
    if (measures.has(key)) {
      const same = measures.get(key)!;
      key = same.tableId === m.tableId && m.column ? `${m.key}:${m.column.name}` : `${m.key}@${m.tableId}`;
      if (measures.has(key)) return;
      weight = same.tableId === m.tableId ? weight - 12 : weight / 2;
    }
    const taken = (name: string, lang: Lang) => [...measures.values()].some((x) => x.name[lang].toLowerCase() === name.toLowerCase());
    const table = profile.tables.find((t) => t.id === m.tableId)?.name ?? '';
    const name = { en: taken(m.name.en, 'en') ? `${m.name.en} (${table})` : m.name.en, id: taken(m.name.id, 'id') ? `${m.name.id} (${table})` : m.name.id };
    measures.set(key, { uses: [], additive: false, ...m, key, name, weight });
  };
  const ref = (c: ColumnProfile) => columnRefText(c.table, c.name);
  const yes = (c: ColumnProfile) => (typeof c.yes === 'string' ? `"${c.yes.replace(/"/g, '""')}"` : c.yes === true ? 'TRUE' : String(c.yes));

  for (const own of options.existing ?? []) {
    if (own.hidden || own.parameter) continue;
    add({ key: `own:${own.id}`, name: { en: own.name, id: own.name }, phrases: [nameWords(own.name)], tableId: own.tableId, expression: () => own.expression, format: own.format, additive: /^\s*(SUM|SUMX|COUNTROWS|COUNT)\b/i.test(own.expression), weight: 60 });
  }

  for (const t of sources) {
    const date = t.columns
      .filter((c) => c.role === 'date' && c.min !== null)
      .sort((a, b) => Number(ORDINARY_DATE.test(humanName(a.name))) - Number(ORDINARY_DATE.test(humanName(b.name))) || a.nulls - b.nulls)[0];
    if (date) {
      const [min, max] = [String(date.min).slice(0, 10), String(date.max).slice(0, 10)];
      const days = Math.round((Date.parse(max) - Date.parse(min)) / 86_400_000) + 1;
      const every = date.distinct > 2 ? days / date.distinct : 1;
      times.set(t.id, { tableId: t.id, column: date.name, min, max, days, step: every >= 300 ? 'year' : every >= 80 ? 'quarter' : every >= 25 ? 'month' : every >= 6.5 && every <= 8 ? 'week' : 'day' });
    }
    for (const c of t.columns) {
      const phrases = [c.words];
      // Satu kata khas dari nama kolom yang artinya tidak dikenal: "training" untuk training_hours.
      const partial = c.measure ? [] : c.words.filter((w) => w.length >= 5 && !GENERIC.has(w)).map((w) => [w]);
      if (c.role === 'sum') {
        const k = c.measure;
        add({
          key: k?.id ?? `col:${t.id}:${c.name}`,
          name: measureName(c, k && t.columns.filter((x) => x.measure === k && x.role === 'sum').length === 1 ? k.name : undefined),
          phrases: k ? [...phrases, ...split(k.words.join(','))] : phrases,
          ...(k?.loose ? { loose: split(k.loose.join(',')) } : partial.length ? { loose: partial } : {}),
          tableId: t.id,
          expression: () => `SUM(${ref(c)})`,
          format: format(k?.format ?? 'number', c),
          good: k?.good,
          additive: true,
          weight: k ? k.rank - (k.id === 'target' ? 60 : 0) + (k.id === 'revenue' ? 45 : 0) + (k.id === 'quantity' ? 8 : 0) : 30,
          column: c,
        });
      } else if (c.role === 'average') {
        const k = c.measure;
        const name = measureName(c, k?.name);
        add({
          key: k?.id ?? `col:${t.id}:${c.name}`,
          name: /^(average|avg|rata|mean)/i.test(name.en) ? name : { en: `Average ${name.en.toLowerCase()}`, id: `Rata-rata ${name.id.toLowerCase()}` },
          phrases: k ? [...phrases, ...split(k.words.join(','))] : phrases,
          ...(partial.length ? { loose: partial } : {}),
          tableId: t.id,
          expression: () => `AVERAGE(${ref(c)})`,
          format: c.words.some((w) => ['percent', 'pct', 'percentage', 'rate', 'persen', 'persentase'].includes(w)) && (c.max as number) <= 1 ? format('percent') : format(k?.format ?? 'decimal', c),
          good: k?.good,
          weight: k ? k.rank - 10 : 24,
          column: c,
        });
      } else if (c.role === 'flag') {
        const own = c.words.filter((w) => !['is', 'has', 'was', 'flag', 'apakah', 'sudah'].includes(w));
        const plainName = humanName(c.name.replace(/^(is|has|was|flag|apakah|sudah)[_ ]/i, ''));
        add({
          key: `yes:${own.join(' ')}`,
          name: { en: plainName, id: plainName },
          phrases: [own],
          tableId: t.id,
          expression: () => `CALCULATE(COUNTROWS(${tableRef(t.name)}), ${ref(c)} = ${yes(c)})`,
          format: { kind: 'number', decimals: 0 },
          additive: true,
          weight: 34,
          column: c,
        });
        add({
          key: `share:${own.join(' ')}`,
          name: { en: humanName(`${plainName} rate`), id: `Porsi ${plainName.toLowerCase()}` },
          phrases: [[...own, 'rate'], ['share', ...own], ['share', 'of', ...own], ['porsi', ...own], ['persentase', ...own], ['tingkat', ...own], [...own, 'share']],
          tableId: t.id,
          uses: [`yes:${own.join(' ')}`],
          expression: (name) => `DIVIDE(${measureRefText(name(`yes:${own.join(' ')}`))}, COUNTROWS(${tableRef(t.name)}))`,
          format: { kind: 'percent', decimals: 1 },
          good: /late|telat|terlambat|fail|gagal|churn|leave|keluar|lost|hilang|reject|cacat|defect|fraud|cancel|batal/i.test(c.name) ? 'down' : /on.?time|tepat|pass|lulus|success|approved|sukses/i.test(c.name) ? 'up' : undefined,
          weight: 58,
          column: c,
        });
      }
    }
    // Yang dihitung: setiap kunci (pelanggan, pesanan, mesin), dan barisnya bila satu baris adalah satu kejadian.
    for (const c of t.columns) {
      if (!c.dimension?.counted || (c.role !== 'key' && !(c.role === 'name' && !t.columns.some((x) => x.role === 'key' && x.dimension === c.dimension)))) continue;
      const k = c.dimension;
      const perRow = c.unique;
      add({
        key: perRow ? `rows:${k.id}` : `count:${k.id}`,
        name: k.counted!,
        phrases: split(k.words.join(',')),
        tableId: t.id,
        expression: () => (perRow ? `COUNTROWS(${tableRef(t.name)})` : `DISTINCTCOUNTNOBLANK(${ref(c)})`),
        format: { kind: 'number', decimals: 0 },
        good: ['customer', 'order'].includes(k.id) ? 'up' : ['incident', 'failure'].includes(k.id) ? 'down' : undefined,
        additive: perRow,
        weight: perRow ? 62 : k.id === 'customer' ? 56 : k.id === 'order' ? 60 : 12,
        counts: k.id,
      });
      if (perRow && !measures.has(`count:${k.id}`)) measures.set(`count:${k.id}`, { ...measures.get(`rows:${k.id}`)!, key: `count:${k.id}`, weight: 0 });
    }
    if (![...measures.values()].some((m) => m.tableId === t.id && m.key.startsWith('rows:'))) {
      const label = humanName(t.name);
      // "Stops" sudah menyebut yang dihitung; "Sales" tidak, karena itu nama angkanya sendiri.
      const same = [...measures.values()].some((m) => plain(m.name.en) === plain(label) || plain(m.name.id) === plain(label));
      add({ key: `rows:${t.id}`, name: same ? { en: `${label} rows`, id: `Baris ${label.toLowerCase()}` } : { en: label, id: `Jumlah ${label.toLowerCase()}` }, phrases: [['row'], ['baris'], ['record'], ['entri'], t.words], tableId: t.id, expression: () => `COUNTROWS(${tableRef(t.name)})`, format: { kind: 'number', decimals: 0 }, additive: true, weight: 6 });
    }
    deriveMoney(profile, t, measures, add, format);
  }

  const resolveNeed = (need: string): string | undefined =>
    need.split('|').map((k) => (k.startsWith('yes:') ? [...measures.keys()].find((x) => x.startsWith('yes:') && k.slice(4).split(' ').every((w) => x.slice(4).split(' ').includes(w))) : measures.has(k) ? k : undefined)).find(Boolean);
  for (const k of KPIS) {
    const keys = k.needs.map(resolveNeed);
    if (keys.some((x) => !x)) continue;
    const uses = keys as string[];
    add({
      key: `kpi:${k.id}`,
      name: k.name,
      phrases: split(k.words),
      tableId: measures.get(uses[0]!)!.tableId,
      uses,
      expression: (name) => k.dax.replace(/\$(\d)/g, (_, i: string) => measureRefText(name(uses[Number(i)]!))),
      format: format(k.format),
      good: k.id === 'achievement' && ['expense', 'cost'].includes(uses[0]!) ? undefined : k.good,
      weight: k.weight,
      note: k.note,
    });
  }

  // Penyebut (jam kerja, menit terencana) jarang menarik sebagai angka utama; rasionya yang dibaca.
  for (const key of ['plannedTime', 'idealOutput', 'capacity', 'hoursWorked', 'runHours']) {
    const m = measures.get(key);
    if (m && [...measures.values()].some((x) => x.key.startsWith('kpi:') && x.uses.includes(key))) m.weight = Math.min(m.weight, 14);
  }

  for (const t of profile.tables) {
    if (t.kind === 'dates') continue;
    for (const c of t.columns) {
      if (!['category', 'name', 'flag', 'year', 'period', 'key'].includes(c.role)) continue;
      const k = c.dimension;
      const label = humanName(c.name.replace(/^(nama|name)[_ ]/i, '').replace(/[_ ](name|nama)$/i, ''));
      // Nama konsepnya dipakai bila kolom itu satu-satunya yang berarti demikian di tabelnya (toko: nama toko, bukan kode toko).
      const words = c.words.filter((w) => !['nama', 'name', 'id', 'kode', 'code', 'no'].includes(w));
      // "jenis mesin" dan "kelas ukuran" menyebut sifat, bukan halnya; kata "mesin" saja tidak menunjuk ke kolom ini.
      const trait = words.length > 1 && words.some((w) => TRAITS.has(w));
      const twins = t.columns.filter((x) => x !== c && x.dimension === k && ['category', 'name'].includes(x.role) && !isTrait(x));
      const own = named(words.join(' '), k && !twins.length ? k.name : undefined, humanName(c.name.replace(/^(nama|name|id|kode)[_ ]/i, '').replace(/[_ ](name|nama|id|kode|code)$/i, '')) || label);
      const keyOnly = c.role === 'key';
      if (keyOnly && (c.distinct > 5000 || twins.length || [...profile.tables].some((o) => o.id !== t.id && o.columns.some((x) => x.dimension === k && k && ['category', 'name'].includes(x.role) && !isTrait(x) && x.distinct >= c.distinct / 2)))) continue;
      dimensions.push({
        key: `${t.id}|${c.name}`,
        tableId: t.id,
        column: c,
        concept: k?.id,
        name: own,
        plural: { en: pluralEn(own.en), id: own.id.toLowerCase() },
        phrases: [c.words.filter((w) => w !== 'nama' && w !== 'name'), words, ...(k ? split(k.words.join(',')).filter((p) => !trait || p.some((w) => TRAITS.has(w))) : [])].filter((p) => p.length),
        weight: (k?.weight ?? (c.role === 'category' ? 60 : 40)) - (keyOnly ? 40 : 0) - (c.distinct < 2 ? 200 : 0) + (t.kind === 'lookup' ? 2 : 0) - (c.role === 'flag' ? 30 : 0) - (c.role === 'year' || c.role === 'period' ? 50 : 0) - (c.nulls > c.rows / 2 ? 30 : 0),
      });
    }
  }
  dimensions.sort((a, b) => b.weight - a.weight);
  return { profile, currency, measures, dimensions, times, facts: sources };
}

/** Kata yang menjadikan sebuah kolom sifat dari halnya: jenis mesin, status klaim. */
const TRAITS = new Set(['type', 'kind', 'class', 'group', 'category', 'status', 'mode', 'size', 'level', 'stage', 'part', 'jenis', 'tipe', 'kelas', 'kelompok', 'kategori', 'golongan', 'tingkat', 'bagian', 'tahap', 'ukuran', 'segment', 'segmen']);
const isTrait = (c: ColumnProfile): boolean => c.words.length > 1 && c.words.some((w) => TRAITS.has(w));

const tableRef = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/** Penjualan dari jumlah × harga, biaya dari jumlah × harga pokok, dan laba dari keduanya, bila kolomnya tidak ada. */
function deriveMoney(
  profile: DataProfile,
  t: TableProfile,
  measures: Map<string, MeasureCandidate>,
  add: (m: Omit<MeasureCandidate, 'uses' | 'additive'> & Partial<Pick<MeasureCandidate, 'uses' | 'additive'>>) => void,
  format: (f: MeasureFormat, c?: ColumnProfile) => FormatSpec,
): void {
  const reach = reachable(profile.relationships, t.id);
  const near = (concept: string): { text: string; column: ColumnProfile } | undefined => {
    const here = t.columns.find((c) => c.measure?.id === concept);
    if (here) return { text: columnRefText(t.name, here.name), column: here };
    for (const o of profile.tables) {
      if (o.id === t.id || !reach.has(o.id)) continue;
      const c = o.columns.find((x) => x.measure?.id === concept);
      if (c) return { text: `RELATED(${columnRefText(o.name, c.name)})`, column: c };
    }
    return undefined;
  };
  const qty = t.columns.find((c) => c.measure?.id === 'quantity' && c.role === 'sum');
  if (!qty) return;
  const q = columnRefText(t.name, qty.name);
  const product = (key: string, concept: string, weight: number) => {
    const unit = near(concept);
    if (!unit || measures.has(key)) return;
    const c = MEASURE_BY_ID.get(key)!;
    add({ key, name: c.name, phrases: split(c.words.join(',')), tableId: t.id, expression: () => `SUMX(${tableRef(t.name)}, ${q} * ${unit.text})`, format: format('money', unit.column), good: c.good, additive: true, weight });
  };
  product('revenue', 'price', 95);
  product('cost', 'unitCost', 50);
  if (!measures.has('profit') && measures.has('revenue') && measures.has('cost') && measures.get('cost')!.tableId === t.id) {
    const c = MEASURE_BY_ID.get('profit')!;
    add({ key: 'profit', name: c.name, phrases: split(c.words.join(',')), tableId: t.id, uses: ['revenue', 'cost'], expression: (name) => `${measureRefText(name('revenue'))} - ${measureRefText(name('cost'))}`, format: format('money'), good: 'up', additive: true, weight: 72 });
  }
}

/** Kelompok yang dapat membagi angka dari sebuah tabel kejadian, yang terpenting lebih dulu. */
export function dimensionsFor(catalog: Catalog, factId: string): DimensionCandidate[] {
  const reach = reachable(catalog.profile.relationships, factId);
  return catalog.dimensions.filter((d) => reach.has(d.tableId) && d.column.distinct >= 2);
}

export const conceptName = (id: string): Text2 | undefined => DIMENSION_BY_ID.get(id)?.name ?? MEASURE_BY_ID.get(id)?.name;
