import type { Scalar } from '../model/filters';
import type { VisualType } from '../report/types';
import type { Catalog, DimensionCandidate, MeasureCandidate } from './catalog';
import { baseForm, isTypo, phraseBase, plain, promptLang, splitWords, typoDistance, type Lang, type Word } from './words';

/**
 * Membaca prompt menjadi permintaan yang jelas: angka apa, dibagi menurut apa, per satuan waktu apa, digambar seperti apa,
 * disaring apa, di halaman mana. Kalimatnya dipotong di koma, titik, dan kata sambung; potongan yang tidak menyebut angkanya
 * memakai angka dari potongan sebelumnya ("penjualan per kota, tren bulanan, 10 produk teratas").
 */

export type Grain = 'year' | 'quarter' | 'month' | 'week' | 'day' | 'weekday';

export type Aim =
  | 'trend'
  | 'share'
  | 'forecast'
  | 'anomaly'
  | 'why'
  | 'relation'
  | 'groups'
  | 'cohort'
  | 'funnel'
  | 'pareto'
  | 'spread'
  | 'detail'
  | 'whatIf'
  | 'insight'
  | 'growth'
  | 'cumulative'
  | 'compare'
  | 'total'
  | 'basket';

export type AskAgg = 'average' | 'median' | 'highest' | 'lowest' | 'count';

export interface ValueFilter {
  dimension: string;
  values: Scalar[];
  mode: 'include' | 'exclude';
}

export type TimeFilter =
  | { kind: 'years'; from: number; to: number }
  | { kind: 'last'; n: number; unit: 'day' | 'week' | 'month' | 'quarter' | 'year' }
  | { kind: 'months'; months: number[]; year?: number };

export interface Ask {
  measures: string[];
  by: string[];
  grain?: Grain;
  shape?: VisualType;
  /** `n` 0 berarti semuanya, diurutkan. */
  top?: { n: number; dir: 'top' | 'bottom' };
  aims: Aim[];
  stack?: 'stacked' | 'percent' | 'clustered';
  /** Bagian satu nilai dari keseluruhannya: "porsi penjualan daring". */
  part?: ValueFilter;
  /** Hal yang diminta tetapi tidak ada di datanya. */
  missing?: string[];
  agg?: AskAgg;
  versus?: 'lastYear' | 'lastPeriod' | 'target' | 'years';
  /** Periode yang diramalkan. */
  horizon?: number;
  filters: ValueFilter[];
  time?: TimeFilter;
  /** Nilai sasaran yang disebut langsung: "di atas 90%". */
  goal?: number;
  page: number;
  /** Penyebut rasio yang diminta: "pendapatan per pelayaran". */
  per?: string;
  /** "Untuk setiap toko": satu grafik kecil per anggota. */
  each?: boolean;
  /** Potongan prompt asalnya. */
  text: string;
  /** Angkanya diambil dari potongan sebelumnya. */
  inherited?: boolean;
}

export interface LinkWish {
  tables: [string, string];
  /** Kata-kata nama kolom yang disebut. */
  via: string[];
}

export interface Reading {
  lang: Lang;
  text: string;
  asks: Ask[];
  /** Saringan untuk seluruh laporan. */
  filters: ValueFilter[];
  time?: TimeFilter;
  slicers: string[];
  links: LinkWish[];
  title?: string;
  pageNames: Array<string | undefined>;
  pages?: number;
  /** Hanya yang diminta; NusaBI tidak menambahkan grafik lain. */
  only: boolean;
  dark?: boolean;
  palette?: 'laut' | 'senja' | 'hutan' | 'cetak' | 'doha' | 'standar';
  audience?: 'executive' | 'detail' | 'wall';
  /** Kata yang tidak dimengerti. */
  unknown: string[];
  /** Kata yang dianggap salah ketik. */
  corrected: Array<{ from: string; to: string }>;
  /** Kelompok yang menjadi pokok laporannya: "analisis pelanggan". */
  topic?: string;
  /** Angka yang menjadi pokok laporannya: "dashboard produksi". */
  topicMeasure?: string;
  /** Prompt menyebut sedikitnya satu angka atau kelompok dari datanya. */
  grounded: boolean;
}

type Op =
  | 'by' | 'top' | 'bottom' | 'grain' | 'aim' | 'shape' | 'versus' | 'average' | 'median' | 'highest' | 'lowest' | 'count' | 'total'
  | 'rank' | 'stack' | 'only' | 'except' | 'slicer' | 'title' | 'page' | 'pages' | 'link' | 'dark' | 'light' | 'palette' | 'audience' | 'dashboard'
  | 'last' | 'next' | 'this' | 'since' | 'until' | 'unit' | 'via' | 'and' | 'skip' | 'ordinal' | 'number' | 'month' | 'with' | 'goal' | 'chart' | 'year';

interface OpDef {
  op: Op;
  arg?: string | number;
}

const OPS = new Map<string, OpDef>();
const op = (phrases: string, o: Op, arg?: string | number) => {
  for (const p of phrases.split(',')) OPS.set(phraseBase(p.trim()), { op: o, ...(arg !== undefined ? { arg } : {}) });
};

op('by, per, each, every, for each, for every, across, grouped by, group by, broken down by, broken down per, breakdown by, split by, split per, menurut, berdasarkan, tiap, setiap, masing masing, untuk setiap, untuk tiap, di setiap, di tiap, dikelompokkan menurut, dikelompokkan berdasarkan, dipecah menurut, dipecah per, dirinci menurut, dirinci per, antar, sliced by', 'by');
op('best, strongest, terbaik, terkuat, top performing', 'top', 'best');
op('worst, weakest, terburuk, terlemah, underperforming, paling buruk', 'bottom', 'worst');
op('stacked, bertumpuk, ditumpuk, tumpuk', 'stack', 'stacked');
op('percent stacked, 100 stacked, stacked percent, bertumpuk persen, 100 persen', 'stack', 'percent');
op('side by side, grouped, clustered, berdampingan, bersebelahan', 'stack', 'clustered');
op('top, highest, largest, biggest, most, best selling, bestselling, leading, teratas, terbesar, terbanyak, terlaris, tertinggi, paling laris, paling laku, paling tinggi, paling banyak, paling besar, slowest, longest, paling lambat, paling lama, terlama', 'top');
op('ranking, rank, ranked, ranking of, sorted, peringkat, urutan, urutkan, diurutkan', 'rank');
op('bottom, lowest, smallest, least, terbawah, terendah, terkecil, tersedikit, paling rendah, paling sedikit, paling kecil, slow moving', 'bottom');
op('yearly, annual, annually, per year, by year, each year, every year, tahunan, per tahun, tiap tahun, setiap tahun, menurut tahun', 'grain', 'year');
op('quarterly, per quarter, by quarter, each quarter, kuartalan, triwulanan, per kuartal, per triwulan, tiap kuartal, tiap triwulan, setiap kuartal, setiap triwulan', 'grain', 'quarter');
op('monthly, per month, by month, each month, every month, month by month, bulanan, per bulan, tiap bulan, setiap bulan, menurut bulan, bulan ke bulan', 'grain', 'month');
op('weekly, per week, by week, each week, every week, mingguan, per minggu, tiap minggu, setiap minggu, per pekan, tiap pekan', 'grain', 'week');
op('daily, per day, by day, each day, every day, day by day, harian, per hari, tiap hari, setiap hari', 'grain', 'day');
op('weekday, by weekday, per weekday, day of week, day of the week, by day of the week, hari dalam minggu, hari dalam sepekan, per hari dalam seminggu, nama hari, hari apa', 'grain', 'weekday');
op('trend, over time, over the years, evolution, development, movement, history, tren, perkembangan, dari waktu ke waktu, pergerakan, riwayat, seiring waktu', 'aim', 'trend');
op('forecast, forecasting, predict, prediction, projection, project forward, outlook, ramalan, ramalkan, prediksi, prediksikan, proyeksi, proyeksikan, perkiraan, perkirakan, peramalan', 'aim', 'forecast');
op('anomaly, anomalies, outlier, unusual, unusual day, unusual month, spike, abnormal, stand out, anomali, janggal, tidak wajar, tidak biasa, lonjakan, pencilan, keanehan, menyimpang', 'aim', 'anomaly');
op('share, share of total, percentage of total, percent of total, composition, proportion, contribution, mix, breakdown, makeup, komposisi, proporsi, kontribusi, porsi, bauran, persentase, pembagian, bagian dari total', 'aim', 'share');
op('growth, growth rate, increase, year over year growth, pertumbuhan, kenaikan, laju pertumbuhan, pertumbuhan tahunan, peningkatan, penurunan, decline', 'aim', 'growth');
op('cumulative, running total, year to date, ytd, accumulated, kumulatif, akumulasi, sejak awal tahun, total berjalan', 'aim', 'cumulative');
op('why, driver, drives, drive, what drives, factor, influence, influencer, key influencer, explain, explained by, mengapa, kenapa, faktor, pendorong, penentu, yang mempengaruhi, yang memengaruhi, mempengaruhi, memengaruhi, pengaruh, jelaskan, menjelaskan, yang menjelaskan, menyertai, penyebab utama', 'aim', 'why');
op('bought together, buy together, often bought together, market basket, basket analysis, dibeli bersama, dibeli bersamaan, sering dibeli bersama, keranjang belanja', 'aim', 'basket');
op('correlation, correlate, correlated, relationship, relation, relationship between, relation between, related to each other, go with, goes with, korelasi, hubungan, hubungan antara, kaitan, berkaitan, kaitan antara, keterkaitan', 'aim', 'relation');
op('cluster, clustering, segmentation, similar, group similar, look alike, kelompokkan, segmentasi, klaster, pengelompokan, mirip, yang mirip, serupa', 'aim', 'groups');
op('cohort, retention, returning customer, repeat customer, kohor, retensi, pelanggan kembali', 'aim', 'cohort');
op('funnel, corong, tahapan', 'aim', 'funnel');
op('pareto, 80 20, eighty twenty', 'aim', 'pareto');
op('distribution, histogram, spread, distribusi, sebaran, persebaran', 'aim', 'spread');
op('detail, details, detailed table, list, raw data, rincian, daftar, data mentah, selengkapnya', 'aim', 'detail');
op('what if, scenario, simulate, simulation, sensitivity, bagaimana jika, bagaimana kalau, skenario, simulasi, simulasikan, kepekaan, andai', 'aim', 'whatIf');
op('insight, key finding, finding, highlight, takeaway, notable, temuan, wawasan, sorotan, kesimpulan', 'aim', 'insight');
op('more often than, less often than, lebih sering daripada, lebih sering dibanding, lebih jarang daripada, compare, comparison, versus, vs, against, compared, compared with, compared to, bandingkan, perbandingan, membandingkan, dibanding, dibandingkan, banding, lawan', 'aim', 'compare');
op('last year, previous year, prior year, year over year, year on year, yoy, same period last year, vs last year, tahun lalu, tahun sebelumnya, periode yang sama tahun lalu, tahun ke tahun', 'versus', 'lastYear');
op('last month, previous month, prior month, month over month, month on month, mom, previous period, prior period, bulan lalu, bulan sebelumnya, periode sebelumnya, periode lalu', 'versus', 'lastPeriod');
op('average, avg, mean, rata-rata, rerata', 'average');
op('median, nilai tengah', 'median');
op('maximum, max, maksimum, peak, puncak', 'highest');
op('minimum, min', 'lowest');
op('number of, count of, count, how many, jumlah, banyaknya, berapa banyak, cacah, hitung', 'count');
op('total, sum, sum of, totals, overall, keseluruhan, seluruh', 'total');
op('only, just, nothing else, hanya, cuma, saja, cukup, khusus, khususnya', 'only');
op('except, excluding, exclude, without, other than, not including, kecuali, tanpa, selain, tidak termasuk, di luar', 'except');
op('filter, filter by, filterable by, filtered by, can be filtered by, let me filter, slicer, slicer for, dropdown, selector, saring, bisa disaring, bisa difilter, dapat difilter, dapat disaring, saring menurut, filter menurut, pilihan, penyaring', 'slicer');
op('titled, called, named, title, berjudul, judul, bernama, dengan judul, beri judul', 'title');
op('page, tab, sheet, halaman, lembar', 'page');
op('connect, join, link, relate, match, hubungkan, gabungkan, relasikan, sambungkan, kaitkan, cocokkan, padankan', 'link');
op('dark, dark mode, dark theme, black background, gelap, mode gelap, tema gelap, latar gelap', 'dark');
op('light mode, light theme, white background, terang, mode terang, tema terang, latar putih', 'light');
op('blue, ocean, navy, biru, laut', 'palette', 'laut');
op('warm, sunset, orange, hangat, jingga, oranye, senja', 'palette', 'senja');
op('green, forest, nature, hijau, hutan', 'palette', 'hutan');
op('maroon, red, burgundy, merah, marun', 'palette', 'doha');
op('print, black and white, grayscale, greyscale, cetak, hitam putih', 'palette', 'cetak');
op('executive, board, leadership, ceo, director, management, c level, direksi, pimpinan, eksekutif, manajemen, direktur', 'audience', 'executive');
op('analyst, deep dive, in depth, comprehensive, complete, full, analis, mendalam, lengkap, menyeluruh', 'audience', 'detail');
op('tv, wall, big screen, wallboard, layar besar, televisi', 'audience', 'wall');
op('dashboard, report, overview, summary, scorecard, dasbor, laporan, ringkasan, ikhtisar, gambaran, performance, kinerja, monitoring, pemantauan, analysis, analisis, analisa', 'dashboard');
op('last, past, latest, recent, terakhir, belakangan, terbaru', 'last');
op('next, upcoming, coming, following, ke depan, kedepan, mendatang, berikutnya, selanjutnya, yang akan datang', 'next');
op('this, current, ini, sekarang, berjalan', 'this');
op('since, from, starting, mulai, sejak, dari', 'since');
op('until, till, up to, through, to, sampai, hingga, s d', 'until');
op('day, hari', 'unit', 'day');
op('week, minggu, pekan', 'unit', 'week');
op('month, bulan', 'unit', 'month');
op('quarter, kuartal, triwulan', 'unit', 'quarter');
op('year, tahun', 'unit', 'year');
op('on, via, using, through column, lewat, melalui, memakai, menggunakan, pakai, kolom, column, kode, key, field', 'via');
op('and, dan, serta, plus, also, juga, then, lalu, kemudian, along with, beserta, as well as, sekaligus, ditambah, or, atau, next to, lengkap dengan', 'and');
op('with, dengan, including, termasuk', 'with');
op('goal of, target of, above, over, at least, more than, greater than, below, under, less than, minimal, di atas, di bawah, lebih dari, kurang dari, paling sedikit sebesar, sebesar', 'goal');

const SHAPES: Array<[string, VisualType]> = [
  ['column chart, columns chart, vertical bar, vertical bar chart, column graph, diagram kolom, grafik kolom', 'column'],
  ['bar chart, bar graph, bar, horizontal bar, horizontal bar chart, diagram batang, grafik batang, batang', 'bar'],
  ['line chart, line graph, line plot, grafik garis, diagram garis, garis', 'line'],
  ['area chart, area graph, stacked area, grafik area, diagram area', 'area'],
  ['pie, pie chart, donut, doughnut, donut chart, doughnut chart, ring chart, diagram lingkaran, grafik lingkaran, lingkaran, donat, diagram donat, diagram pai, grafik pai', 'pie'],
  ['scatter, scatter plot, scatter chart, scatterplot, bubble, bubble chart, diagram pencar, diagram sebar, grafik sebar, diagram gelembung, gelembung', 'scatter'],
  ['table, data table, tabel', 'table'],
  ['matrix, pivot, pivot table, crosstab, cross tab, cross table, cross tabulation, matriks, tabel pivot, tabulasi silang, tabel silang', 'matrix'],
  ['waterfall, waterfall chart, bridge, bridge chart, diagram air terjun, air terjun', 'waterfall'],
  ['funnel chart, diagram corong, grafik corong', 'funnel'],
  ['gauge, gauge chart, speedometer, speedometer chart, meteran, spidometer', 'gauge'],
  ['treemap, tree map, treemap chart, peta pohon', 'treemap'],
  ['heatmap, heat map, heatmap chart, peta panas', 'heatmap'],
  ['map, choropleth, geographic map, on a map, peta, peta wilayah, peta sebaran, di peta', 'map'],
  ['calendar, calendar heatmap, calendar view, calendar chart, kalender, kalender harian', 'calendar'],
  ['small multiples, small multiple, trellis, facets, grafik kecil, grafik kecil kecil, multipel kecil', 'multiples'],
  ['kpi, kpis, kpi card, kpi cards, card, cards, scorecards, big number, big numbers, headline number, headline numbers, kartu, kartu kpi, kartu angka, angka utama, indikator utama, key metrics, key metric, metrik utama', 'kpi'],
  ['decomposition tree, drill tree, step by step breakdown, uraikan, diagram uraian, pohon uraian', 'breakdown'],
  ['sankey, flow, flow chart, diagram alir, alur', 'flow'],
  ['gantt, gantt chart, timeline chart, linimasa', 'timeline'],
  ['significance test, statistical test, test the difference, uji beda, uji statistik, uji signifikansi', 'compare'],
];
for (const [p, s] of SHAPES) op(p, 'shape', s);
op('chart, graph, plot, visual, visualization, visualisation, grafik, diagram, visualisasi', 'chart');

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9, sepuluh: 10, 'dua belas': 12, 'lima belas': 15, 'dua puluh': 20, sebuah: 1 };
for (const [w, n] of Object.entries(NUMBER_WORDS)) op(w, 'number', n);
const ORDINALS: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, pertama: 1, kedua: 2, ketiga: 3, keempat: 4 };
for (const [w, n] of Object.entries(ORDINALS)) op(w, 'ordinal', n);
const MONTHS: Record<string, number> = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, januari: 1, februari: 2, maret: 3, mei: 5, juni: 6, juli: 7, agustus: 8, oktober: 10, desember: 12 };
for (const [w, n] of Object.entries(MONTHS)) op(w, 'month', n);

/** Kata tugas dan kata kerja umum yang tidak perlu dilaporkan sebagai tidak dimengerti. */
const QUIET = new Set(
  'the a an of for in at is are be was were do does did can could would should will i we you me my our your us it its they them their please show display give create make build generate draw design produce present visualize visualise see view look want need like help let get have has had some any all more most very good beautiful attractive nice clean modern simple professional interactive easy clear high quality stunning great new quick fast what which who whom whose when where how there here that these those so as if but not no yes also into out up down about between among within during while than such each other another same different using use based data dataset information figure number value values metric metrics indicator indicators result results section part area side left right main key important top level wise across whole entire tolong mohon silakan buat buatkan tampilkan tunjukkan perlihatkan sajikan gambarkan susun rancang saya aku kami kita anda kamu mau ingin butuh perlu bisa dapat agar supaya untuk pada di ke adalah ialah itu ini tersebut ada nya sangat lebih paling yang apa apakah mana siapa kapan dimana bagaimana berapa dan atau juga semua setiap suatu sebuah beberapa baik bagus menarik indah cantik rapi sederhana jelas mudah cepat modern profesional interaktif data angka nilai nilainya metrik indikator hasil bagian utama penting antara dalam luar atas bawah kiri kanan saat ketika sehingga jadi menjadi seperti sesuai terhadap mengenai tentang secara kalau jika lagi masih akan sudah telah company business perusahaan bisnis usaha team tim miss reach meet hit mencapai tercapai tidak find search spot detect temukan cari carikan deteksi go take long too terlalu lama high low well poorly going doing perform performing happen happening berjalan kondisi situasi keadaan per capita nya dashboards charts grafiknya men drop fall fell fallen rise rose rising falling going down turun naik menurun meningkat tinggi rendah warna color colour colored coloured tema theme mode style gaya often sering used dipakai digunakan lebih sedikit fewer less more hurt happened first bring brings brought come comes papan board screen fleet armada'.split(' ').map(baseForm),
);

interface Item {
  kind: 'op' | 'measure' | 'dimension' | 'value' | 'year' | 'number' | 'quote' | 'table' | 'gap' | 'unknown';
  op?: Op;
  arg?: string | number;
  measure?: MeasureCandidate;
  dimension?: DimensionCandidate;
  /** Measure yang menghitung hal ini ("jumlah pelanggan"). */
  counting?: string;
  value?: { dimension: string; value: Scalar };
  tableId?: string;
  number?: number;
  percent?: boolean;
  text: string;
  from: number;
  to: number;
  gap?: 'soft' | 'hard' | 'and';
}

interface Entry {
  words: string[];
  item: Omit<Item, 'text' | 'from' | 'to'>;
  weight: number;
}

/** Daftar frasa dari datanya: angka, kelompok, isi kelompok, dan nama tabel. */
function dataPhrases(catalog: Catalog): Map<string, Entry[]> {
  const index = new Map<string, Entry[]>();
  const put = (words: string[], item: Entry['item'], weight: number) => {
    if (!words.length || words.every((w) => !w)) return;
    const first = words[0]!;
    const list = index.get(first) ?? [];
    list.push({ words, item, weight });
    index.set(first, list);
  };
  const counted = new Map<string, string>();
  for (const m of catalog.measures.values()) if (m.counts && !counted.has(m.counts)) counted.set(m.counts, m.key);
  for (const m of catalog.measures.values()) {
    if (m.key.startsWith('rows:') || m.key.startsWith('count:')) continue;
    for (const p of m.phrases) put(p, { kind: 'measure', measure: m }, 300 + m.weight);
    for (const p of m.loose ?? []) put(p, { kind: 'measure', measure: m }, 20 + m.weight / 10);
  }
  for (const d of catalog.dimensions) {
    for (const p of d.phrases) put(p, { kind: 'dimension', dimension: d, counting: d.concept ? counted.get(d.concept) : undefined }, 200 + d.weight);
  }
  // Hal yang dapat dihitung tetapi tidak punya kolom nama: nomor faktur, nomor klaim.
  for (const m of catalog.measures.values()) {
    if (m.counts && !catalog.dimensions.some((d) => d.concept === m.counts)) for (const p of m.phrases) put(p, { kind: 'measure', measure: m }, 150 + m.weight);
    else if (m.key.startsWith('rows:') && !m.counts) for (const p of m.phrases) put(p, { kind: 'measure', measure: m }, 60);
  }
  for (const d of catalog.dimensions) {
    if (!['category', 'name', 'flag'].includes(d.column.role)) continue;
    for (const v of d.column.values) {
      const text = String(v.value).trim();
      if (text.length < 2 || /^(other|others|lainnya|yes|no|ya|tidak|true|false|all|semua|total|none|unknown)$/i.test(text) || /^\d+$/.test(text)) continue;
      put(splitWords(text).map((w) => w.base), { kind: 'value', value: { dimension: d.key, value: v.value } }, 100 + d.weight / 10);
    }
  }
  for (const t of catalog.profile.tables) put(t.words, { kind: 'table', tableId: t.id }, 50);
  return index;
}

const OP_INDEX = new Map<string, Array<{ words: string[]; def: OpDef }>>();
for (const [phrase, def] of OPS) {
  const words = phrase.split(' ');
  const list = OP_INDEX.get(words[0]!) ?? [];
  list.push({ words, def });
  OP_INDEX.set(words[0]!, list);
}

const matches = (words: Word[], at: number, phrase: string[]): boolean => {
  if (at + phrase.length > words.length) return false;
  for (let i = 0; i < phrase.length; i++) {
    const w = words[at + i]!;
    if (w.base !== phrase[i] || w.quoted || (i > 0 && w.gap)) return false;
  }
  return true;
};

/** Kata-kata perintah di sebuah kalimat (bentuk grafik, tema, urutan), tanpa melihat datanya. */
export function operatorsIn(words: Word[]): Array<{ op: string; arg?: string | number; at: number; n: number }> {
  const out: Array<{ op: string; arg?: string | number; at: number; n: number }> = [];
  for (let i = 0; i < words.length; i++) {
    const hit = (OP_INDEX.get(words[i]!.base) ?? []).filter((x) => matches(words, i, x.words)).sort((a, b) => b.words.length - a.words.length)[0];
    if (!hit || words[i]!.quoted) continue;
    out.push({ op: hit.def.op, ...(hit.def.arg !== undefined ? { arg: hit.def.arg } : {}), at: i, n: hit.words.length });
    i += hit.words.length - 1;
  }
  return out;
}

/** Operator yang kalah bila datanya sendiri memakai kata itu ("line" adalah lini produksi, "area" adalah wilayah). */
const YIELDS: ReadonlySet<Op> = new Set(['shape', 'aim', 'audience', 'via', 'rank', 'palette', 'dashboard', 'page', 'total', 'link', 'slicer', 'chart', 'title', 'goal']);

/** "setahun", "sebulan": satu satuan waktu dalam satu kata. */
const ONE_UNIT: Record<string, string> = { setahun: 'tahun', sebulan: 'bulan', seminggu: 'minggu', sepekan: 'pekan', sehari: 'hari' };

function toItems(typed: Word[], catalog: Catalog, corrected: Reading['corrected']): Item[] {
  const words = typed.flatMap((w) => (ONE_UNIT[w.base] ? [{ ...w, base: 'satu' }, { ...w, base: ONE_UNIT[w.base]!, gap: '' as const }] : [w]));
  const data = dataPhrases(catalog);
  const items: Item[] = [];
  const known = new Set<string>([...data.values()].flat().flatMap((e) => e.words).concat([...OP_INDEX.values()].flat().flatMap((o) => o.words)));
  const vocabulary = [...known].filter((w) => w.length >= 5);
  const push = (from: number, n: number, item: Entry['item'], raw: Word[]) => {
    items.push({ ...item, text: raw.slice(from, from + n).map((w) => w.raw).join(' '), from: raw[from]!.from, to: raw[from + n - 1]!.to });
  };
  let i = 0;
  // Salah ketik dibetulkan lebih dulu, sehingga frasa beberapa kata tetap dikenali ("prodct categry").
  const source = words.map((w) => {
    if (w.quoted || w.base.length < 4 || /\d/.test(w.base) || known.has(w.base) || QUIET.has(w.base)) return { ...w };
    const near = vocabulary.filter((v) => isTypo(w.base, v)).sort((a, b) => typoDistance(w.base, a, 2) - typoDistance(w.base, b, 2) || Math.abs(a.length - w.base.length) - Math.abs(b.length - w.base.length) || a.localeCompare(b));
    if (!near.length) return { ...w };
    corrected.push({ from: w.raw, to: near[0]! });
    return { ...w, base: near[0]! };
  });
  while (i < source.length) {
    const w = source[i]!;
    if (w.gap) items.push({ kind: 'gap', gap: w.gap, text: '', from: w.from, to: w.from });
    if (w.quoted) {
      push(i, 1, { kind: 'quote' }, source);
      i++;
      continue;
    }
    const opHit = (OP_INDEX.get(w.base) ?? []).filter((x) => matches(source, i, x.words)).sort((a, b) => b.words.length - a.words.length)[0];
    const dataHits = (data.get(w.base) ?? []).filter((x) => matches(source, i, x.words)).sort((a, b) => b.words.length - a.words.length || b.weight - a.weight);
    const hit = dataHits[0];
    const opWins = opHit && (!hit || opHit.words.length > hit.words.length || (opHit.words.length === hit.words.length && !(YIELDS.has(opHit.def.op) && hit.item.kind !== 'table' && hit.item.kind !== 'value')));
    if (opWins) {
      push(i, opHit.words.length, { kind: 'op', op: opHit.def.op, arg: opHit.def.arg }, source);
      i += opHit.words.length;
      continue;
    }
    if (hit) {
      push(i, hit.words.length, hit.item, source);
      i += hit.words.length;
      continue;
    }
    const numeric = /^(\d+(?:[.,]\d+)*)(%?)$/.exec(w.base);
    if (numeric) {
      const text = numeric[1]!;
      const n = Number(/^\d{1,3}([.,]\d{3})+$/.test(text) ? text.replace(/[.,]/g, '') : text.replace(',', '.'));
      if (/^(19|20)\d{2}$/.test(text) && !numeric[2]) push(i, 1, { kind: 'year', number: n }, source);
      else push(i, 1, { kind: 'number', number: n, percent: !!numeric[2] }, source);
      i++;
      continue;
    }
    if (!QUIET.has(w.base)) push(i, 1, { kind: 'unknown' }, source);
    i++;
  }
  return items;
}

const NATURAL_COUNTS = new Set(['order', 'customer', 'claim', 'incident', 'failure', 'respondent', 'employee', 'policy', 'voyage']);

/** Permintaan yang berdiri sendiri; sesudah koma, kata ini memulai grafik baru. */
const OWN_CHART: ReadonlySet<Aim> = new Set(['cohort', 'why', 'insight', 'groups', 'pareto', 'funnel', 'whatIf', 'detail', 'relation', 'spread']);

interface Draft extends Ask {
  /** Kelompok yang hanya menyebut topiknya ("kinerja kampanye"), bukan pembagian grafiknya. */
  topic?: string;
  /** Didahului kalimat bertitik dua: isinya menyusul. */
  opens?: boolean;
  span?: [number, number];
  /** Satuan waktu yang disebut tanpa kata per ("hari dengan belanja tidak biasa"). */
  unit?: Grain;
  /** Kalimat tanya pembuka; jawabannya ada di permintaan sesudahnya. */
  question?: boolean;
  /** Angka yang hanya menyebut topiknya ("dashboard produksi: …"). */
  topicMeasure?: string;
  /** "Terbaik" atau "terburuk": arahnya bergantung pada angkanya. */
  quality?: 'best' | 'worst';
  unknown?: string[];
  /** Saringannya disebut dengan kata "untuk", "di", "hanya"; berlaku juga untuk grafik lain. */
  scoped?: boolean;
}

type Last = '' | 'measure' | 'dimension' | 'grain' | 'shape' | 'aim' | 'top' | 'value' | 'time' | 'versus';

/** Membaca prompt terhadap data yang terbuka. Tidak mengubah apa pun. */
export function readPrompt(text: string, catalog: Catalog, fallbackLang: Lang): Reading {
  const words = splitWords(text);
  const lang = promptLang(words, fallbackLang);
  const corrected: Reading['corrected'] = [];
  const items = toItems(words, catalog, corrected);
  const out: Reading = { lang, text, asks: [], filters: [], slicers: [], links: [], pageNames: [], only: false, unknown: [], corrected, grounded: false };

  let page = 0;
  let sep: '' | 'and' | 'soft' = '';
  let grouping = false;
  let counting = false;
  let except = false;
  let last = '' as Last;
  const fresh = (): Draft => ({ measures: [], by: [], aims: [], filters: [], page, text: '' });
  let draft = fresh();
  const drafts: Draft[] = [];
  const loose: Draft[] = [];
  const empty = (x: Draft) => !x.measures.length && !x.by.length && !x.grain && !x.shape && !x.top && !x.aims.length && !x.versus;
  const hasBody = (x: Draft) => x.by.length > 0 || !!x.grain || !!x.top || !!x.shape || x.aims.some((a) => a !== 'compare' && a !== 'total');
  const start = () => {
    if (!empty(draft)) drafts.push(draft);
    else if (draft.filters.length || draft.time || draft.unknown) loose.push(draft);
    draft = fresh();
    sep = '';
    grouping = false;
    last = '';
  };
  const mark = (it: Item, as?: Last) => {
    draft.span = draft.span ? [Math.min(draft.span[0], it.from), Math.max(draft.span[1], it.to)] : [it.from, it.to];
    if (as) last = as;
    sep = '';
  };
  /** Isi potongan kalimat mulai dari `i` sampai tanda baca atau kata sambung berikutnya. */
  const clause = (i: number): Item[] => {
    const end = items.findIndex((x, k) => k > i && (x.kind === 'gap' || x.op === 'and'));
    return items.slice(i + 1, end < 0 ? items.length : end);
  };
  const shapes = (x: Item) => x.kind === 'dimension' || x.op === 'by' || x.op === 'grain' || x.op === 'shape' || x.op === 'top' || x.op === 'rank' || (x.op === 'aim' && x.arg !== 'compare');
  const aggOf: Partial<Record<Op, AskAgg>> = { average: 'average', median: 'median', highest: 'highest', lowest: 'lowest' };
  const openPage = (n: number) => {
    page = Math.min(5, Math.max(0, n - 1));
    start();
    draft.page = page;
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const next = items[i + 1];
    const prev = items[i - 1];
    switch (it.kind) {
      case 'gap':
        counting = false;
        if (it.gap === 'hard') {
          if (text.slice(prev?.to ?? 0, it.from).includes('?')) draft.question = true;
          start();
          except = false;
        } else {
          sep = 'soft';
          // Titik dua membuka daftar; yang sebelumnya hanya kepalanya.
          if (text.slice(prev?.to ?? 0, it.from).includes(':')) {
            draft.opens = true;
            // Kata asing di kepala kalimat hanya menamai laporannya ("Fleet dashboard: …").
            draft.unknown = undefined;
            if (draft.topicMeasure && draft.measures.length === 1 && !draft.by.length) {
              const { page: p } = draft;
              out.topicMeasure = draft.topicMeasure;
              draft = { ...fresh(), page: p };
              last = '';
              sep = '';
            }
          }
          // Daftar kelompok boleh berlanjut sesudah koma ("per kota, kategori"), tetapi bukan permintaan baru ("insiden per penyebab").
          const more = items[i + 2];
          if (next?.kind !== 'dimension' || (next.counting && NATURAL_COUNTS.has(next.dimension!.concept ?? '')) || more?.op === 'by' || more?.op === 'grain' || more?.op === 'top' || more?.op === 'bottom') grouping = false;
        }
        continue;
      case 'unknown':
        (draft.unknown ??= []).push(it.text);
        // Kelompok atau gambar yang menunjuk ke sesuatu yang tidak ada di datanya.
        if (grouping || (prev?.op === 'shape' && sep === '')) (draft.missing ??= []).push(it.text);
        grouping = false;
        continue;
      case 'quote': {
        if (prev?.op === 'title' || (prev?.op === 'dashboard' && !out.title) || i === 0) {
          out.title = it.text;
          continue;
        }
        const found = catalog.dimensions.flatMap((d) => d.column.values.filter((v) => plain(String(v.value)) === plain(it.text)).map((v) => ({ dimension: d.key, value: v.value })))[0];
        if (found) {
          addValue(draft.filters, found, except);
          mark(it, 'value');
        } else (draft.unknown ??= []).push(it.text);
        continue;
      }
      case 'year': {
        const from = it.number!;
        const after = items[i + 2];
        const second = next?.kind === 'year' ? next : (next?.op === 'until' || next?.op === 'and' || next?.arg === 'compare' || next?.kind === 'gap') && after?.kind === 'year' ? after : null;
        if (second) {
          const to = second.number!;
          draft.time = { kind: 'years', from: Math.min(from, to), to: Math.max(from, to) };
          if (next?.arg === 'compare' || (next?.op === 'and' && draft.aims.includes('compare'))) draft.versus = 'years';
          i += second === next ? 1 : 2;
        } else if (prev?.op === 'since') draft.time = { kind: 'years', from, to: 2100 };
        else if (prev?.op === 'until') draft.time = { kind: 'years', from: 1900, to: from };
        else if (draft.time?.kind === 'months' && draft.time.year === undefined) draft.time.year = from;
        else draft.time = { kind: 'years', from, to: from };
        mark(it, 'time');
        continue;
      }
      case 'number':
        i += readNumber(it, i);
        continue;
      case 'table': {
        const d = catalog.dimensions.find((x) => x.tableId === it.tableId);
        if (d && grouping) {
          draft.by.push(d.key);
          mark(it, 'dimension');
        }
        continue;
      }
      case 'value': {
        // "klaim ditolak per rumah sakit" sesudah koma: nilainya milik permintaan yang baru.
        if (sep === 'soft' && hasBody(draft) && clause(i).some((x) => x.kind === 'measure' || (x.kind === 'dimension' && x.counting))) start();
        addValue(draft.filters, it.value!, except);
        if (except || /(^|\s)(only|just|for|in|at|within|from|hanya|khusus|khususnya|untuk|di|pada|dalam|dari|cuma)\s+(the\s+)?$/i.test(text.slice(0, it.from))) draft.scoped = true;
        // "bandingkan Jakarta dan Bandung": kelompoknya adalah kolom tempat kedua nilai itu berada.
        const same = draft.filters.find((f) => f.dimension === it.value!.dimension && f.mode === 'include');
        if (same && same.values.length > 1 && draft.aims.includes('compare') && !draft.by.includes(same.dimension)) draft.by.push(same.dimension);
        mark(it, 'value');
        continue;
      }
      case 'dimension': {
        const d = it.dimension!;
        // "insiden bulanan", "pesanan per kanal", "penyebab insiden", "penjualan, pesanan, pelanggan": yang diminta banyaknya.
        const natural = NATURAL_COUNTS.has(d.concept ?? '') && !draft.top && next?.op !== 'top' && next?.op !== 'bottom';
        const listed = !!sep && last === 'measure';
        const before = next?.op === 'by' || next?.op === 'grain' || next?.op === 'and' || next?.op === 'aim' || next?.op === 'versus' || next?.op === 'shape' || next?.kind === 'gap' || next?.kind === 'value' || !next;
        const alone = (empty(draft) || (!!sep && !draft.measures.length)) && before;
        const timed = draft.aims.includes('relation') || (!draft.measures.length && (!!draft.grain || ['calendar', 'line', 'area', 'kpi', 'gauge'].includes(draft.shape ?? '')));
        const after = !sep && last === 'dimension' && !draft.measures.length && d.key !== draft.by[draft.by.length - 1];
        const follow = next?.kind === 'value' ? items[i + 2] : next;
        const heads = (!!sep || !draft.measures.length) && (follow?.op === 'grain' || (follow?.op === 'by' && /^(by|per|menurut|berdasarkan)/i.test(follow.text)));
        if (it.counting && !grouping && (counting || (natural && (listed || alone || timed || after || heads)))) {
          if (sep && !empty(draft) && !(listed && !(sep === 'soft' && hasBody(draft) && clause(i).some(shapes))) && !(alone && empty(draft))) start();
          draft.measures.push(it.counting);
          counting = false;
          mark(it, 'measure');
          continue;
        }
        counting = false;
        // "pendapatan per pelayaran": satu batang per pelayaran tidak terbaca, jadi yang dimaksud rasionya.
        if (grouping && prev?.op === 'by' && /^per$/i.test(prev.text) && it.counting && d.column.distinct > 500 && !draft.top && draft.measures.length === 1 && !draft.by.length) {
          draft.per = it.counting;
          grouping = false;
          mark(it, 'measure');
          continue;
        }
        if (next && (next.op === 'top' || next.op === 'bottom') && !draft.top) {
          // "toko teratas", "produk terlaris"
          if (sep && !empty(draft)) start();
          draft.top = { n: 10, dir: next.op };
          if (next.arg) draft.quality = next.arg as 'best' | 'worst';
          draft.by.push(d.key);
          mark(next, 'dimension');
          i++;
          grouping = false;
          continue;
        }
        if (!grouping && sep && hasBody(draft)) start();
        if ((next?.op === 'dashboard' || prev?.op === 'dashboard') && !grouping && empty(draft)) draft.topic = d.key;
        if (!draft.by.includes(d.key)) draft.by.push(d.key);
        mark(it, 'dimension');
        continue;
      }
      case 'measure': {
        const m = it.measure!;
        if (grouping && prev?.op === 'by' && /^per$/i.test(prev.text) && draft.measures.length === 1 && draft.measures[0] !== m.key) {
          // "pendapatan per pelayaran": keduanya angka, jadi yang diminta adalah rasionya.
          draft.per = m.key;
          mark(it, 'measure');
          grouping = false;
          continue;
        }
        if (sep && !(grouping && prev?.op === 'by')) {
          const list = last === 'measure' && !(sep === 'soft' && hasBody(draft) && clause(i).some(shapes));
          // Uraian sebab, kohor, dan kelompok hanya memakai satu angka; angka berikutnya memulai grafik lain.
          const full = draft.measures.length > 0 && draft.aims.some((a) => OWN_CHART.has(a) && a !== 'relation' && a !== 'funnel' && a !== 'groups');
          if ((!list && (hasBody(draft) || draft.versus)) || full) start();
        }
        if (empty(draft) && (next?.op === 'dashboard' || prev?.op === 'dashboard')) draft.topicMeasure = m.key;
        if (!draft.measures.includes(m.key)) draft.measures.push(m.key);
        counting = false;
        grouping = false;
        mark(it, 'measure');
        continue;
      }
      default:
        i = readOp(it, i);
    }
  }
  start();

  /** Membaca sebuah angka beserta satuannya; mengembalikan banyaknya butir sesudahnya yang ikut terbaca. */
  function readNumber(it: Item, i: number): number {
    const n = it.number ?? Number(it.arg);
    const next = items[i + 1];
    const prev = items[i - 1];
    const after = items[i + 2];
    if (next?.op === 'unit') {
      // "12 bulan terakhir", "6 bulan ke depan"
      const unit = next.arg as 'day' | 'week' | 'month' | 'quarter' | 'year';
      if (prev?.op === 'next' || after?.op === 'next' || (draft.aims.includes('forecast') && prev?.op !== 'last' && after?.op !== 'last')) {
        draft.horizon = n * (unit === 'year' ? 12 : unit === 'quarter' ? 3 : 1);
        if (!draft.aims.includes('forecast')) draft.aims.push('forecast');
        mark(after?.op === 'next' ? after : next);
        return after?.op === 'next' ? 2 : 1;
      }
      if (prev?.op === 'last' || after?.op === 'last' || prev?.op === 'since') {
        draft.time = { kind: 'last', n, unit };
        mark(after?.op === 'last' ? after : next, 'time');
        return after?.op === 'last' ? 2 : 1;
      }
    }
    if (next?.op === 'page') {
      out.pages = Math.min(6, Math.max(1, n));
      return 1;
    }
    if (prev?.op === 'page') {
      openPage(n);
      return 0;
    }
    if (prev?.op === 'top' || prev?.op === 'bottom') {
      draft.top = { n: Math.min(50, n), dir: prev.op };
      mark(it, 'top');
      return 0;
    }
    // "10 produk teratas", "5 toko dengan penjualan terendah"
    const rank = next?.kind === 'dimension' ? items.slice(i + 2, i + 5).find((x) => x.op === 'top' || x.op === 'bottom') : next?.op === 'top' || next?.op === 'bottom' ? next : undefined;
    if (rank) {
      if (sep && !empty(draft)) start();
      draft.top = { n: Math.min(50, n), dir: rank.op as 'top' | 'bottom' };
      if (rank.arg) draft.quality = rank.arg as 'best' | 'worst';
      mark(it, 'top');
      return 0;
    }
    if (prev?.op === 'goal' || it.percent) {
      draft.goal = it.percent ? n / 100 : n;
      mark(it);
      return 0;
    }
    if (next?.op === 'chart' && n === 1) out.only = true;
    return 0;
  }

  function readOp(it: Item, at: number): number {
    let i = at;
    const next = items[i + 1];
    const prev = items[i - 1];
    switch (it.op!) {
      case 'and':
        if (sep !== 'soft') sep = 'and';
        counting = false;
        if (next?.kind !== 'dimension' && next?.op !== 'unit') grouping = false;
        return i;
      case 'with':
        // "penjualan per toko dengan garis tren": yang menyusul adalah gambar lain.
        if (next && (next.op === 'shape' || (next.op === 'aim' && OWN_CHART.has(next.arg as Aim)) || ((next.op === 'top' || next.op === 'rank') && !next.arg)) && !empty(draft)) sep = 'and';
        return i;
      case 'number':
        return i + readNumber(it, i);
      case 'stack':
        draft.stack = it.arg as 'stacked';
        return i;
      case 'by':
        if (draft.by.length || draft.grain) {
          if (sep) start();
        }
        grouping = true;
        if (/^(for each|for every|untuk setiap|untuk tiap)$/i.test(it.text)) draft.each = true;
        return i;
      case 'top':
      case 'bottom': {
        const n = next?.kind === 'number' || next?.op === 'number';
        if (n || next?.kind === 'dimension' || next?.kind === 'measure' || draft.by.length) {
          // "toko teratas" sudah ditangani di kelompoknya; di sini "top 10", "best products", "ranked highest".
          if (sep && !empty(draft)) start();
          if (!n && !draft.top) draft.top = { n: 10, dir: it.op as 'top' | 'bottom' };
          if (it.arg) draft.quality = it.arg as 'best' | 'worst';
          mark(it, 'top');
        }
        return i;
      }
      case 'rank':
        if (sep && !empty(draft)) start();
        draft.top ??= { n: 0, dir: 'top' };
        mark(it, 'top');
        return i;
      case 'grain':
        if ((sep && !empty(draft) && last !== 'dimension') || (sep && hasBody(draft)) || draft.grain) start();
        draft.grain = it.arg as Grain;
        // "per hari dalam sepekan dan kelompok umur": kata per-nya berlaku juga untuk kelompok sesudahnya.
        grouping = /^(by|per|menurut|each|every|tiap|setiap)\b/i.test(it.text) && next?.op === 'and' && items[i + 2]?.kind === 'dimension';
        mark(it, 'grain');
        return i;
      case 'unit': {
        const unit = it.arg as 'day' | 'week' | 'month' | 'quarter' | 'year';
        if (grouping) {
          if (draft.grain) start();
          draft.grain = unit;
          mark(it, 'grain');
          if (next?.op !== 'and') grouping = false;
        } else if (next?.op === 'this' || prev?.op === 'this' || next?.op === 'last' || prev?.op === 'last') {
          // "Tahun ini" adalah tahun terakhir di datanya, sehingga dapat dibandingkan dengan tahun sebelumnya.
          const latest = Math.max(...[...catalog.times.values()].map((t) => Number(t.max.slice(0, 4))));
          draft.time = unit === 'year' && Number.isFinite(latest) ? { kind: 'years', from: latest, to: latest } : { kind: 'last', n: 1, unit };
          mark(it, 'time');
        } else draft.unit ??= unit;
        return i;
      }
      case 'aim': {
        const aim = it.arg as Aim;
        if (aim === 'relation' && (next?.kind === 'table' || clause(i).some((x) => x.kind === 'table'))) return readLink(i);
        if (aim === 'compare') {
          const against = next?.op === 'versus' || next?.op === 'last' || (next?.kind === 'measure' && next.measure!.key === 'target') || next?.kind === 'year' || prev?.kind === 'year';
          if (sep && !empty(draft) && !against) start();
          if (next?.kind === 'measure' && next.measure!.key === 'target') draft.versus = 'target';
          if (!draft.aims.includes('compare')) draft.aims.push('compare');
          mark(it, 'aim');
          return i;
        }
        if (sep && !empty(draft) && (OWN_CHART.has(aim) || hasBody(draft) || draft.measures.length > 0)) start();
        else if (OWN_CHART.has(aim) && draft.aims.some((a) => OWN_CHART.has(a) && a !== aim)) start();
        if (!draft.aims.includes(aim)) draft.aims.push(aim);
        mark(it, 'aim');
        return i;
      }
      case 'shape': {
        const shape = it.arg as VisualType;
        const leads = clause(i).some((x) => x.kind === 'measure' || x.kind === 'dimension' || x.kind === 'unknown');
        if (!empty(draft) && (draft.shape ? draft.shape !== shape : sep && (leads || !hasBody(draft)))) start();
        draft.shape = shape;
        mark(it, 'shape');
        return i;
      }
      case 'versus':
        draft.versus = it.arg as 'lastYear' | 'lastPeriod';
        mark(it, 'versus');
        return i;
      case 'average':
      case 'median':
      case 'highest':
      case 'lowest':
        if (next?.kind === 'measure') {
          if (sep && hasBody(draft)) start();
          draft.agg = aggOf[it.op!];
        }
        return i;
      case 'count':
        counting = true;
        return i;
      case 'total':
        if (next?.kind !== 'measure' && !draft.aims.includes('total')) draft.aims.push('total');
        return i;
      case 'only': {
        const target = items.slice(i + 1).find((x) => x.kind !== 'gap' && x.op !== 'number' && x.op !== 'with');
        const narrows = target?.kind === 'value' || target?.kind === 'year' || prev?.kind === 'value' || prev?.kind === 'year' || (prev?.kind === 'dimension' && !next);
        if (!narrows) out.only = true;
        return i;
      }
      case 'except':
        except = true;
        return i;
      case 'slicer': {
        // Daftar kelompok sesudah kata saring menjadi tombol saringan.
        let j = i + 1;
        let end = i;
        while (j < items.length) {
          const x = items[j]!;
          if (x.kind === 'dimension') {
            if (!out.slicers.includes(x.dimension!.key)) out.slicers.push(x.dimension!.key);
            end = j;
          } else if (x.op === 'unit' || x.op === 'grain') {
            if (!out.slicers.includes('time')) out.slicers.push('time');
            end = j;
          } else if (!(x.op === 'and' || x.op === 'by' || x.op === 'with' || (x.kind === 'gap' && x.gap === 'soft'))) break;
          j++;
        }
        return end;
      }
      case 'title': {
        if (next?.kind === 'quote') return i;
        let j = i + 1;
        while (j < items.length && items[j]!.kind !== 'gap') j++;
        if (j > i + 1) {
          out.title = text.slice(items[i + 1]!.from, items[j - 1]!.to).trim();
          i = j - 1;
        }
        return i;
      }
      case 'page':
        if (next?.op === 'ordinal' || next?.kind === 'number' || next?.op === 'number') {
          openPage(Number(next.arg ?? next.number));
          return i + 1;
        }
        if (prev?.op === 'ordinal') openPage(Number(prev.arg));
        return i;
      case 'link':
        return readLink(i);
      case 'dark':
      case 'light':
        out.dark = it.op === 'dark';
        return i;
      case 'palette':
        out.palette = it.arg as Reading['palette'];
        return i;
      case 'audience':
        out.audience = it.arg as Reading['audience'];
        return i;
      case 'next':
        if (next?.op === 'unit') {
          draft.horizon = next.arg === 'year' ? 12 : next.arg === 'quarter' ? 3 : 1;
          if (!draft.aims.includes('forecast')) draft.aims.push('forecast');
          return i + 1;
        }
        return i;
      case 'month': {
        if (['may', 'march'].includes(it.text.toLowerCase()) && next?.kind !== 'year' && prev?.op !== 'unit') return i;
        const n = Number(it.arg);
        if (draft.time?.kind === 'months') draft.time.months.push(n);
        else draft.time = { kind: 'months', months: [n] };
        mark(it, 'time');
        return i;
      }
      case 'goal':
        if (next?.kind === 'number') {
          draft.goal = next.percent ? next.number! / 100 : next.number!;
          return i + 1;
        }
        return i;
      default:
        return i;
    }
  }

  /**
   * "hubungkan penjualan dengan produk lewat kode produk dan toko lewat id toko": tabel pertama dihubungkan ke setiap tabel
   * sesudahnya. Berhenti di tanda baca atau kata "lalu" bila yang menyusul bukan tabel lagi.
   */
  function readLink(i: number): number {
    const tableOf = (x: Item | undefined): string | undefined => x && (x.tableId ?? (x.kind === 'dimension' ? x.dimension!.tableId : x.kind === 'measure' ? x.measure!.tableId : undefined));
    let first: string | undefined;
    let wish: LinkWish | undefined;
    let naming = false;
    let j = i + 1;
    for (; j < items.length; j++) {
      const x = items[j]!;
      const sequel = items[j + 1];
      if (x.kind === 'gap' && (x.gap === 'hard' || !tableOf(sequel) || sequel?.kind === 'measure')) break;
      if (x.op === 'and' && (/^(lalu|then|kemudian)$/i.test(x.text) || !tableOf(sequel))) break;
      if (x.kind === 'gap' || x.op === 'and') {
        naming = false;
        continue;
      }
      if (x.op === 'via' || x.op === 'by') {
        naming = true;
        continue;
      }
      if (naming) {
        wish?.via.push(...phraseBase(x.text).split(' '));
        continue;
      }
      const id = tableOf(x);
      if (!id || id === first || id === wish?.tables[1]) continue;
      if (!first) first = id;
      else {
        wish = { tables: [first, id], via: [] };
        out.links.push(wish);
      }
    }
    draft = { ...fresh(), page: draft.page };
    last = '';
    return wish ? j - 1 : i;
  }

  settle(out, drafts, loose, catalog);
  return out;
}

/** Merapikan permintaan: angka yang tersirat, saringan yang berlaku untuk semuanya, dan kepala kalimat. */
function settle(out: Reading, drafts: Draft[], loose: Draft[], catalog: Catalog): void {
  // Satu saringan yang hanya disebut sekali berlaku untuk seluruh laporan, kecuali ditulis di satu grafik di antara yang lain.
  for (const x of loose) {
    out.filters.push(...x.filters);
    out.time ??= x.time;
  }
  const timed = drafts.filter((x) => x.time && x.versus !== 'years');
  if (timed.length === 1 && !out.time) {
    out.time = timed[0]!.time;
    timed[0]!.time = undefined;
  }
  for (const x of drafts) {
    // "porsi penjualan daring": nilainya menjadi pembilang, bukan saringan.
    const f = x.filters[0];
    if (x.aims.includes('share') && f && f.mode === 'include' && !x.by.length) {
      x.part = f;
      x.filters = x.filters.slice(1);
    }
    // Menyebut semua nilainya sama dengan tidak menyaring ("bandingkan laki-laki dan perempuan").
    x.filters = x.filters.filter((g) => g.mode === 'exclude' || g.values.length < (catalog.dimensions.find((d) => d.key === g.dimension)?.column.values.length ?? 1e9));
  }
  const filtered = drafts.filter((x) => x.filters.length);
  if (filtered.length === 1 && (drafts.length === 1 || (filtered[0]!.scoped && (filtered[0] === drafts[0] || filtered[0] === drafts[drafts.length - 1])))) {
    out.filters.push(...filtered[0]!.filters);
    filtered[0]!.filters = [];
  }

  for (const x of drafts) {
    if (x.unit && !x.grain && x.aims.includes('anomaly')) x.grain = x.unit;
    // Hanya target yang disebut: yang dicari adalah capaiannya.
    if (x.measures.length === 1 && x.measures[0] === 'target' && catalog.measures.has('kpi:achievement')) {
      x.measures = ['kpi:achievement', ...catalog.measures.get('kpi:achievement')!.uses];
      x.versus = 'target';
    }
  }

  // Angka yang tidak disebut diambil dari permintaan sebelumnya; di awal prompt, dari yang sesudahnya.
  let list = drafts.filter((x) => !(x.topic && drafts.length > 1 && !x.measures.length && x.by.length === 1));
  // Kalimat tanya yang hanya menyebut satu hal dijawab oleh permintaan sesudahnya.
  if (list.length > 1) list = list.filter((x, i) => !(x.question && x.measures.length <= 1 && x.aims.some((a) => a === 'why' || a === 'relation') && list.slice(i + 1).some((y) => y.aims.includes('why'))));
  // "Apa yang menyertai kerusakan?": satu angka saja, jadi yang dicari faktornya.
  for (const x of list) if (x.aims.includes('relation') && x.measures.length === 1 && !x.by.length) x.aims = [...new Set(x.aims.map((a): Aim => (a === 'relation' ? 'why' : a)))];
  if (list.length > 1) list = list.filter((x, i) => !(x.question && i < list.length - 1 && (!x.measures.length ? !x.by.length || x.aims.length > 0 : !hasShape(x) && x.measures.length <= 2)));
  // "Satu grafik batang: 5 toko teratas": bentuknya milik permintaan sesudahnya.
  list = list.filter((x, i) => {
    const y = list[i + 1];
    if (!x.opens || !x.shape || x.measures.length || x.by.length || x.grain || !y || y.shape) return true;
    y.shape = x.shape;
    return false;
  });
  // Dua nilai dari kelompok yang sama tanpa permintaan lain: bandingkan keduanya.
  if (!list.length) {
    const pair = out.filters.find((f) => f.mode === 'include' && f.values.length > 1);
    if (pair) {
      const all = catalog.dimensions.find((d) => d.key === pair.dimension)?.column.values.length ?? 0;
      list.push({ measures: [], by: [pair.dimension], aims: ['compare'], filters: [], page: 0, text: '' });
      if (pair.values.length >= all) out.filters = out.filters.filter((f) => f !== pair);
    }
  }
  const topic = drafts.find((x) => x.topic)?.topic;
  if (topic) out.topic = topic;
  let carried: string[] = [];
  const spent = new Set<Draft>();
  list.forEach((x, i) => {
    const own = x.measures.filter((k) => k !== 'target');
    if (own.length) {
      carried = own;
      return;
    }
    const later = list.slice(i + 1).find((y) => y.measures.some((k) => k !== 'target'));
    const source = carried.length ? carried : later?.measures;
    if (!source) return;
    if (!carried.length && later && x.opens && !later.by.length && !later.grain && !later.shape && !later.top && !later.aims.length) spent.add(later);
    x.measures = [...source, ...x.measures.filter((k) => k === 'target' && !source.includes('target'))];
    x.inherited = true;
  });
  list = list.filter((x) => !spent.has(x));

  for (const x of list) {
    const good = catalog.measures.get(x.measures[0] ?? '')?.good;
    if (x.quality && x.top) x.top.dir = (x.quality === 'best') === (good !== 'down') ? 'top' : 'bottom';
  }
  for (const x of [...drafts, ...loose]) out.unknown.push(...(x.unknown ?? []));

  out.asks = list.map(({ topic: _t, opens: _o, span, unit: _u, question: _q, topicMeasure: _m, quality: _g, unknown: _n, scoped: _s, ...x }) => ({ ...x, text: span ? out.text.slice(span[0], span[1]).trim() : '' }));
  out.grounded = out.asks.some((x) => x.measures.length || x.by.length) || out.filters.length > 0;
  out.unknown = [...new Set(out.unknown)];
}

const hasShape = (x: Draft) => x.by.length > 0 || !!x.grain || !!x.shape || !!x.top || x.aims.length > 0;

function addValue(filters: ValueFilter[], v: { dimension: string; value: Scalar }, except: boolean): void {
  const mode = except ? 'exclude' : 'include';
  const same = filters.find((f) => f.dimension === v.dimension && f.mode === mode);
  if (!same) filters.push({ dimension: v.dimension, values: [v.value], mode });
  else if (!same.values.includes(v.value)) same.values.push(v.value);
}
