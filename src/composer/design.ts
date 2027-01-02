import { columnRefText, measureRefText } from '../engine/measure/compiler';
import type { FormatSpec, Measure, ModelSnapshot, Relationship } from '../model/types';
import { uniqueMeasureName } from '../model/quickMeasures';
import type { ConditionalFormat, FieldRef, FilterCard, GridLayout, Page, VisualConfig, VisualOptions, VisualType, WellId } from '../report/types';
import type { Text2 } from '../templates/types';
import { dimensionsFor, type Catalog, type DimensionCandidate, type MeasureCandidate } from './catalog';
import { arrange, evenRow, roomFor, type Room } from './layout';
import { HINTS, listed, low, the, titleOf, up, type TitleKey } from './phrases';
import { reachable } from './profile';
import type { Ask, Grain, Reading, ValueFilter } from './read';
import type { Lang } from './words';

/**
 * Merancang halaman dari permintaan yang sudah jelas: memilih gambar yang cocok untuk setiap pertanyaan, membuat measure yang
 * belum ada, menambah bagian yang membuat dashboardnya utuh (angka utama, tren, urutan, rincian), lalu menatanya.
 */

export interface DateColumns {
  tableId: string;
  table: string;
  date: string;
  year?: string;
  quarter?: string;
  month?: string;
  monthName?: string;
  monthStart?: string;
  weekStart?: string;
  yearQuarter?: string;
  dayName?: string;
  /** Tanggal pertama dan terakhir datanya. */
  start: string;
  end: string;
}

export interface Note {
  kind: 'measure' | 'link' | 'time' | 'typo' | 'unknown' | 'skipped' | 'added' | 'table' | 'hint';
  text: string;
}

export interface DesignInput {
  reading: Reading;
  catalog: Catalog;
  model: ModelSnapshot;
  /** Hubungan yang berlaku, termasuk yang baru. */
  relationships: Relationship[];
  dates?: DateColumns;
  newId(prefix: string): string;
  /** Tabel tahapan untuk corong dari beberapa angka (lihat compose.ts). */
  stages?: { tableId: string; table: string; name: string; order: string; keys: string[] };
  /** Angka yang dibagi menjadi empat kelompok sama banyak, dipakai sebagai faktor: tabel kejadian → kolom-kolomnya. */
  levels?: Map<string, string[]>;
  /** Kolom sebaran yang dibuat untuk angka yang nilainya terlalu beragam. */
  bins?: Map<string, { tableId: string; column: string }>;
  /** Kelompok yang nilainya punya urutan alami (pagi, siang, malam). */
  ordered?: ReadonlySet<string>;
  /** Peta bawaan untuk kolom ini. */
  geo?: { dimension: string; geoId: string; property: string };
  /** Grafik tambahan untuk halaman yang terbuka: tanpa kepala dan tombol sendiri, memakai tombol tahun halamannya bila ada. */
  addTo?: { yearSlicer?: string };
}

export interface Design {
  pages: Page[];
  /** Saringan seluruh laporan. */
  filters: FilterCard[];
  measures: Measure[];
  notes: Note[];
  /** Kotak teks pembuka di halaman pertama, untuk diisi temuan. */
  headingId?: string;
  /** Angka utama dan kelompok utamanya, dipakai mencari temuan. */
  main?: { key: string; measure: Measure; dimensions: DimensionCandidate[] };
  year?: number;
}

interface Block {
  type: VisualType;
  title: string;
  subtitle?: string;
  fields: Partial<Record<WellId, FieldRef[]>>;
  options?: VisualOptions;
  filters?: FilterCard[];
  formats?: ConditionalFormat[];
  room: Room;
  page: number;
  asked: boolean;
  /** Ciri isinya, supaya tambahan tidak mengulang yang sudah ada. */
  sign: string;
  /** Menampilkan seluruh rentang data walaupun satu tahun sedang dipilih. */
  allYears?: boolean;
  /** Nama measure di kartu angka. */
  name?: string;
}

/** Satuan waktu dari yang terhalus. */
const STEPS: Grain[] = ['day', 'week', 'month', 'quarter', 'year'];
const KPI_ROW = 4;
const HEAD = 4;
const PERCENT: FormatSpec = { kind: 'percent', decimals: 1 };

export function design(input: DesignInput): Design {
  return new Designer(input).run();
}

class Designer {
  private readonly lang: Lang;
  private readonly book = new Map<string, Measure>();
  private readonly made: Measure[] = [];
  private readonly notes: Note[] = [];
  private readonly blocks: Block[] = [];
  private readonly cards: string[] = [];
  private readonly hasYears: boolean;
  private readonly yearly: boolean;

  constructor(private readonly input: DesignInput) {
    this.lang = input.reading.lang;
    const d = input.dates;
    const years = d ? Number(d.end.slice(0, 4)) - Number(d.start.slice(0, 4)) + 1 : 0;
    const days = d ? (Date.parse(d.end) - Date.parse(d.start)) / 86_400_000 : 0;
    /** Ada tahun sebelumnya untuk dibandingkan. */
    this.hasYears = years >= 2 && days > 380;
    const time = input.reading.time;
    this.yearly = this.hasYears && (!input.addTo || !!input.addTo.yearSlicer) && (!time || time.kind === 'months' || (time.kind === 'years' && time.from === time.to));
  }

  private say = (t: Text2) => t[this.lang];

  // ---------------------------------------------------------------------------
  // Measure

  private add(key: string, name: string, expression: string, format: FormatSpec, tableId: string, description?: string): Measure {
    const known = this.book.get(key);
    if (known) return known;
    const all = [...this.input.model.measures, ...this.made];
    const same = all.find((m) => m.expression.replace(/\s+/g, '') === expression.replace(/\s+/g, ''));
    const measure = same ?? { id: this.input.newId('msr'), name: uniqueMeasureName(name, all), tableId, expression, format, ...(description ? { description } : {}) };
    this.book.set(key, measure);
    if (!same) this.made.push(measure);
    return measure;
  }

  private candidate(key: string): MeasureCandidate {
    return this.input.catalog.measures.get(key)!;
  }

  private measure(key: string): Measure {
    const known = this.book.get(key);
    if (known) return known;
    if (key.startsWith('own:')) {
      const own = this.input.model.measures.find((m) => m.id === key.slice(4))!;
      this.book.set(key, own);
      return own;
    }
    const c = this.candidate(key);
    return this.add(key, this.say(c.name), c.expression((k) => this.measure(k).name), c.format, c.tableId, c.note && this.say(c.note));
  }

  private get date(): string {
    return columnRefText(this.input.dates!.table, this.input.dates!.date);
  }

  private of(key: string): string {
    return measureRefText(this.measure(key).name);
  }

  private lastYear(key: string): Measure {
    const m = this.measure(key);
    return this.add(`ly:${key}`, this.lang === 'id' ? `${m.name}, tahun sebelumnya` : `${m.name}, year before`, `CALCULATE(${measureRefText(m.name)}, SAMEPERIODLASTYEAR(${this.date}))`, m.format, m.tableId);
  }

  private growth(key: string): Measure {
    const m = this.measure(key);
    const before = measureRefText(this.lastYear(key).name);
    const own = measureRefText(m.name);
    return this.add(`gr:${key}`, this.lang === 'id' ? `Pertumbuhan ${low(m.name)}` : `${m.name} growth`, `IF(ISBLANK(${own}), BLANK(), DIVIDE(${own} - ${before}, ${before}))`, PERCENT, m.tableId);
  }

  private sinceJanuary(key: string): Measure {
    const m = this.measure(key);
    return this.add(`ytd:${key}`, this.lang === 'id' ? `${m.name} sejak Januari` : `${m.name} since January`, `TOTALYTD(${measureRefText(m.name)}, ${this.date})`, m.format, m.tableId);
  }

  /** Porsi satu nilai: "porsi penjualan daring". */
  private part(key: string, f: ValueFilter): Measure {
    const d = this.dimension(f.dimension)!;
    const m = this.measure(key);
    const ref = columnRefText(this.tableName(d.tableId), d.column.name);
    const list = f.values.map((v) => (typeof v === 'string' ? `"${v.replace(/"/g, '""')}"` : String(v)));
    const what = f.values.map(String).join(', ');
    return this.add(`part:${key}:${what}`, this.lang === 'id' ? `Porsi ${what} dari ${low(m.name)}` : `${what} share of ${low(m.name)}`, `DIVIDE(CALCULATE(${measureRefText(m.name)}, ${ref} IN {${list.join(', ')}}), ${measureRefText(m.name)})`, PERCENT, m.tableId);
  }

  private per(key: string, by: string): Measure {
    const a = this.measure(key);
    const b = this.measure(by);
    const one = this.lang === 'id' ? low(b.name) : low(b.name).replace(/ies$/, 'y').replace(/s$/, '');
    return this.add(`per:${key}:${by}`, this.lang === 'id' ? `${a.name} per ${one}` : `${a.name} per ${one}`, `DIVIDE(${measureRefText(a.name)}, ${measureRefText(b.name)})`, a.format.kind === 'percent' ? { kind: 'number', decimals: 2 } : { ...a.format }, a.tableId);
  }

  /** Agregat lain dari kolom yang sama: rata-rata, median, tertinggi, terendah per baris. */
  private other(key: string, agg: NonNullable<Ask['agg']>): Measure {
    const c = this.candidate(key);
    if (!c.column || agg === 'count' || (agg === 'average' && c.column.role === 'average')) return this.measure(key);
    const ref = columnRefText(c.column.table, c.column.name);
    const word = { average: { en: 'Average', id: 'Rata-rata' }, median: { en: 'Median', id: 'Median' }, highest: { en: 'Highest', id: 'Tertinggi:' }, lowest: { en: 'Lowest', id: 'Terendah:' } }[agg];
    const fn = { average: 'AVERAGE', median: 'MEDIAN', highest: 'MAX', lowest: 'MIN' }[agg];
    const plainName = this.say(c.name).replace(/^(Average|Rata-rata) /, '');
    return this.add(`${agg}:${key}`, `${word[this.lang]} ${low(plainName)}`, `${fn}(${ref})`, c.format, c.tableId);
  }

  private ref = (m: Measure): FieldRef => ({ kind: 'measure', measureId: m.id });

  // ---------------------------------------------------------------------------
  // Kelompok dan waktu

  private dimension(key: string): DimensionCandidate | undefined {
    return this.input.catalog.dimensions.find((d) => d.key === key);
  }

  private tableName(id: string): string {
    return this.input.model.tables.find((t) => t.id === id)!.name;
  }

  private by = (d: DimensionCandidate): FieldRef => ({ kind: 'column', tableId: d.tableId, column: d.column.name });

  /** Banyaknya anggota sebuah kelompok sesudah saringan. */
  private size(d: DimensionCandidate, ask?: Ask): number {
    const f = [...this.input.reading.filters, ...(ask?.filters ?? [])].find((x) => x.dimension === d.key);
    return !f ? d.column.distinct : f.mode === 'include' ? f.values.length : Math.max(1, d.column.distinct - f.values.length);
  }

  /** Kolom waktu untuk sumbu. `season` mengulang Januari sampai Desember, sehingga tahun-tahunnya dapat ditumpuk. */
  private time(grain: Grain, season = false): FieldRef {
    const d = this.input.dates!;
    const col = (column: string | undefined, part: 'year' | 'quarter' | 'month' | 'day'): FieldRef => (column ? { kind: 'column', tableId: d.tableId, column } : { kind: 'column', tableId: d.tableId, column: d.date, datePart: part });
    switch (grain) {
      case 'year':
        return col(d.year, 'year');
      case 'quarter':
        return season ? col(d.quarter, 'quarter') : col(d.yearQuarter, 'quarter');
      case 'month':
        return season ? col(d.monthName ?? d.month, 'month') : col(d.monthStart, 'month');
      case 'week':
        return col(d.weekStart ?? d.date, 'day');
      case 'weekday':
        return col(d.dayName, 'day');
      default:
        return { kind: 'column', tableId: d.tableId, column: d.date };
    }
  }

  /** Apakah sebuah angka dapat dibagi menurut waktu. */
  private timed(key: string): boolean {
    const d = this.input.dates;
    return !!d && [...this.facts(key)].every((f) => reachable(this.input.relationships, f).has(d.tableId));
  }

  private facts(key: string): Set<string> {
    return factsOf(this.input.catalog, key);
  }

  /** Satuan waktu terhalus yang dimiliki semua tabel di rumus sebuah angka: premi bulanan tidak dapat dibaca per hari. */
  private finest(key: string): number {
    return Math.max(...[...this.facts(key)].map((f) => STEPS.indexOf(this.input.catalog.times.get(f)?.step ?? 'day')), 0);
  }

  private fitGrain(key: string, grain: Grain): Grain {
    const least = this.finest(key);
    if (grain === 'weekday') return least > 0 ? 'month' : grain;
    return STEPS[Math.max(least, STEPS.indexOf(grain))]!;
  }

  /** Satuan waktu yang memberi cukup titik tanpa berdesakan. */
  private grainFor(): Grain {
    const d = this.input.dates!;
    const t = this.input.reading.time;
    const days = t?.kind === 'last' ? t.n * { day: 1, week: 7, month: 30, quarter: 91, year: 365 }[t.unit] : (Date.parse(d.end) - Date.parse(d.start)) / 86_400_000;
    return days <= 75 ? 'day' : days <= 200 ? 'week' : days <= 365 * 8 ? 'month' : 'year';
  }

  // ---------------------------------------------------------------------------
  // Blok

  private push(b: Omit<Block, 'page' | 'asked'> & Partial<Pick<Block, 'page' | 'asked'>>, ask?: Ask): void {
    const page = ask?.page ?? 0;
    // Dua permintaan yang berarti sama cukup digambar sekali.
    const same = this.blocks.find((x) => x.page === page && x.type === b.type && JSON.stringify(x.fields) === JSON.stringify(b.fields) && !ask?.filters.length && (x.filters?.length ?? 0) <= (b.filters?.length ?? 0));
    if (same) return;
    // Saringan satu grafik disebut di judulnya: "Claims by hospital (Denied)".
    const only = (ask?.filters ?? []).map((f) => (f.mode === 'include' ? f.values.map(String).join(', ') : this.lang === 'id' ? `tanpa ${f.values.map(String).join(', ')}` : `without ${f.values.map(String).join(', ')}`));
    this.blocks.push({ page, asked: !!ask, ...b, title: only.length ? `${b.title} (${only.join('; ')})` : b.title, filters: [...(b.filters ?? []), ...(ask ? this.filtersOf(ask) : [])] });
  }

  private filtersOf(ask: Ask): FilterCard[] {
    const out: FilterCard[] = ask.filters.map((f) => this.card(f)).filter((x): x is FilterCard => !!x);
    const d = this.input.dates;
    if (ask.time?.kind === 'years' && d) {
      const years = Array.from({ length: ask.time.to - ask.time.from + 1 }, (_, i) => ask.time!.kind === 'years' ? ask.time!.from + i : 0).slice(0, 40);
      out.push({ id: this.input.newId('flt'), field: { tableId: d.tableId, column: d.year ?? d.date, ...(d.year ? {} : { datePart: 'year' as const }) }, filter: { kind: 'basic', mode: 'include', values: years } });
    }
    return out;
  }

  private card(f: ValueFilter): FilterCard | undefined {
    const d = this.dimension(f.dimension);
    return d && { id: this.input.newId('flt'), field: { tableId: d.tableId, column: d.column.name }, filter: { kind: 'basic', mode: f.mode, values: f.values } };
  }

  private top(d: DimensionCandidate, m: Measure, n: number, dir: 'top' | 'bottom'): FilterCard {
    return { id: this.input.newId('flt'), field: { tableId: d.tableId, column: d.column.name }, filter: { kind: 'topN', direction: dir, n, by: this.ref(m) } };
  }

  private title(key: TitleKey, x: { m?: Measure; by?: DimensionCandidate; second?: string; n?: number; grain?: Grain; c?: MeasureCandidate }): string {
    const kind = x.c && !x.c.additive && !x.c.counts ? 'rate' : x.c && x.m?.format.kind === 'number' && (x.c.counts || x.c.key.startsWith('rows:') || x.c.key.startsWith('yes:')) ? 'count' : 'sum';
    return titleOf(key, { measure: x.m?.name ?? '', kind, by: x.by ? this.say(x.by.name) : '', many: x.by ? x.by.plural.en : '', second: x.second ?? '', n: x.n, grain: x.grain }, this.lang);
  }

  /** Warna batang menurut batas: yang belum mencapai sasaran ditandai. */
  private belowGoal(m: Measure, goal: number, good: 'up' | 'down' | undefined): ConditionalFormat[] {
    return [
      {
        id: this.input.newId('cf'),
        target: this.ref(m),
        kind: 'rules',
        apply: 'background',
        thresholds: 'number',
        rules: [{ op: good === 'down' ? 'gt' : 'lt', value: goal, color: 'orange', icon: good === 'down' ? 'up' : 'down', label: this.lang === 'id' ? (good === 'down' ? 'Di atas batas' : 'Di bawah target') : good === 'down' ? 'Above the limit' : 'Below target' }],
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Permintaan menjadi gambar

  /** Angka yang dipakai sebuah permintaan. */
  private measuresOf(ask: Ask): Array<{ key: string; m: Measure; c: MeasureCandidate }> {
    const keys = ask.measures.length ? ask.measures : this.mainKey() ? [this.mainKey()!] : [];
    return keys.map((key, i) => {
      const c = this.candidate(key);
      if (i === 0 && ask.part) return { key, c: { ...c, additive: false, good: undefined }, m: this.part(key, ask.part) };
      if (i === 0 && ask.per) return { key, c: { ...c, additive: false }, m: this.per(key, ask.per) };
      if (i === 0 && ask.agg) return { key, c: { ...c, additive: false }, m: this.other(key, ask.agg) };
      return { key, c, m: this.measure(key) };
    });
  }

  private mainKeyCache: string | undefined;
  private mainKey(): string | undefined {
    if (this.mainKeyCache) return this.mainKeyCache;
    const { reading, catalog } = this.input;
    const asked = reading.asks.flatMap((a) => a.measures).find((k) => k !== 'target');
    const best = [...catalog.measures.values()].filter((m) => m.key !== 'target').sort((a, b) => b.weight + (b.additive ? 15 : 0) - a.weight - (a.additive ? 15 : 0))[0]?.key;
    return (this.mainKeyCache = asked ?? reading.topicMeasure ?? best);
  }

  private skip(text: Text2): void {
    this.notes.push({ kind: 'skipped', text: this.say(text) });
  }

  private draw(ask: Ask): void {
    if (ask.missing?.length && !ask.by.length) {
      this.skip({ en: `There is no column for “${ask.missing.join(' ')}” in this data, so that chart is left out.`, id: `Tidak ada kolom untuk “${ask.missing.join(' ')}” di data ini, jadi grafiknya tidak dibuat.` });
      return;
    }
    const list = this.measuresOf(ask);
    const first = list[0];
    if (!first) return;
    const dims = ask.by.map((k) => this.dimension(k)).filter((d): d is DimensionCandidate => !!d && this.reaches(first.key, d));
    for (const k of ask.by) {
      const d = this.dimension(k);
      if (d && !dims.includes(d)) this.skip({ en: `${first.m.name} cannot be split by ${low(d.name.en)}: nothing connects the two tables.`, id: `${first.m.name} tidak dapat dibagi per ${low(d.name.id)}: tidak ada yang menghubungkan kedua tabelnya.` });
    }
    if (ask.by.length && !dims.length && !ask.grain && !ask.aims.length) return;
    const has = (a: Ask['aims'][number]) => ask.aims.includes(a);
    const onlyNumber = !dims.length && !ask.grain && !ask.top && !ask.aims.some((a) => a !== 'compare' && a !== 'total' && a !== 'growth');

    if (ask.shape === 'kpi' || ask.shape === 'card' || (!ask.shape && onlyNumber)) {
      for (const x of list) this.kpi(x.key, x.m, ask.page);
      if (ask.shape !== 'kpi' && ask.shape !== 'card' && ask.inherited) this.draw({ ...ask, aims: ['trend'], inherited: false });
      return;
    }
    if (ask.shape === 'gauge') return this.gauge(ask, first);
    if (has('whatIf')) return this.whatIf(ask, first);
    if (has('funnel') || ask.shape === 'funnel') return this.funnel(ask, list, dims);
    if (has('cohort')) return this.cohort(ask, first);
    if (has('groups')) return this.groups(ask, list, dims);
    if (has('why')) return this.why(ask, first);
    if (ask.shape === 'breakdown') return this.steps(ask, first);
    if (ask.shape === 'compare') return this.differs(ask, first, dims);
    if (has('insight')) return this.change(ask, first);
    if (has('relation') || ask.shape === 'scatter') return this.relation(ask, list, dims);
    if (has('spread')) return this.spread(ask, first, dims);
    if (ask.shape === 'calendar') return this.calendar(ask, first);
    if (has('forecast')) return this.forecast(ask, first);
    if (has('anomaly')) return this.anomaly(ask, first);
    if (ask.shape === 'map') return this.map(ask, first, dims);
    if (ask.versus === 'years') return this.years(ask, first);
    if (ask.shape === 'table' || has('detail')) return this.table(ask, list, dims);
    if (ask.shape === 'matrix' || dims.length > 2) return this.matrix(ask, list, dims);
    if (ask.shape === 'multiples' || (ask.each && dims.length === 1)) return this.multiples(ask, first, dims);
    if (has('basket')) {
      this.skip({ en: 'To see what is bought together, open Analyze and choose “Bought together”.', id: 'Untuk melihat apa yang dibeli bersamaan, buka menu Analisis lalu pilih “Dibeli bersamaan”.' });
      if (dims.length) this.bars({ ...ask, aims: [] }, first, dims[0]!);
      return;
    }
    if (ask.grain || has('trend') || has('cumulative') || (ask.shape && ['line', 'area'].includes(ask.shape) && !dims.length)) return this.trend(ask, list, dims);
    if (!dims.length) {
      // Bentuk tanpa kelompok ("diagram batang penjualan"): dibagi menurut kelompok terpenting.
      const d = this.mainDimensions(first.key)[0];
      if (d) this.draw({ ...ask, by: [d.key] });
      else this.kpi(first.key, first.m, ask.page);
      return;
    }
    if (ask.versus === 'target' || (list.length > 1 && list.some((x) => x.key === 'target'))) return this.target(ask, list, dims[0]!);
    if (dims.length === 2) return this.cross(ask, first, dims[0]!, dims[1]!);
    return this.bars(ask, first, dims[0]!, list.slice(1));
  }

  private reaches(key: string, d: DimensionCandidate): boolean {
    return [...this.facts(key)].every((f) => reachable(this.input.relationships, f).has(d.tableId));
  }

  /** Kelompok yang dapat membagi sebuah angka, yang terpenting lebih dulu. */
  private mainDimensions(key: string): DimensionCandidate[] {
    const constant = new Set(this.input.reading.filters.filter((f) => f.mode === 'include' && f.values.length === 1).map((f) => f.dimension));
    const fact = this.candidate(key).tableId;
    const seen = new Set<string>();
    return dimensionsFor(this.input.catalog, fact)
      .filter((d) => this.reaches(key, d) && !constant.has(d.key) && !(d.column.unique && d.tableId === fact) && d.column.role !== 'flag' && d.column.role !== 'year' && d.column.role !== 'period' && d.column.role !== 'key')
      .filter((d) => {
        // Kelompok yang sama di dua tabel cukup disebut sekali.
        const name = d.name.en.toLowerCase();
        return seen.has(name) ? false : (seen.add(name), true);
      });
  }

  private kpi(key: string, m: Measure, page: number): void {
    const sign = `kpi:${m.id}`;
    if (this.cards.includes(`${page}|${sign}`) || this.cards.filter((c) => c.startsWith(`${page}|`)).length >= 6) return;
    this.cards.push(`${page}|${sign}`);
    const c = this.candidate(key);
    const timed = this.timed(key);
    const compare = timed && this.hasYears && !['part', 'per'].some((x) => [...this.book].some(([k, v]) => v === m && k.startsWith(`${x}:`)));
    const before = compare ? this.lastYear(key) : null;
    const own = this.measure(key) === m;
    this.blocks.push({
      type: 'kpi',
      // Kartunya sudah menulis nama measure.
      title: '',
      name: m.name,
      fields: { values: [this.ref(m)], ...(before && own ? { target: [this.ref(before)] } : {}), ...(timed ? { trend: [this.time(this.fitGrain(key, this.yearly ? 'month' : this.grainFor()))] } : {}) },
      options: before && own ? { compare: 'growth', compareLabel: this.lang === 'id' ? 'dari tahun lalu' : 'on last year', ...(c.good ? { good: c.good } : {}) } : {},
      room: roomFor('kpi'),
      page,
      asked: true,
      sign,
    });
  }

  private trend(ask: Ask, list: ReturnType<Designer['measuresOf']>, dims: DimensionCandidate[]): void {
    const first = list[0]!;
    if (!this.timed(first.key)) return this.skip({ en: `${first.m.name} has no date, so its trend cannot be drawn.`, id: `${first.m.name} tidak punya tanggal, jadi trennya tidak dapat digambar.` });
    const grain = this.fitGrain(first.key, ask.grain ?? this.grainFor());
    if (ask.versus === 'target' || list.some((x) => x.key === 'target')) {
      const target = this.measure('target');
      const main = list.find((x) => x.key !== 'target' && !x.key.startsWith('kpi:')) ?? list.find((x) => x.key !== 'target');
      if (main && this.timed('target')) {
        return this.push({ type: 'line', title: this.title('targetTrend', { m: main.m, grain }), fields: { axis: [this.time(grain, this.yearly && grain === 'month')], values: [this.ref(main.m), this.ref(target)] }, options: { sort: 'axisAsc', endLabels: true, highlight: [main.m.name] }, room: roomFor('line'), sign: `target:${grain}` }, ask);
      }
    }
    if (dims.length) {
      const d = dims[0]!;
      const n = this.size(d, ask);
      if (ask.shape === 'heatmap' || grain === 'weekday') {
        return this.push({ type: 'heatmap', title: this.title('cross', { m: first.m, by: d, second: this.lang === 'id' ? (grain === 'weekday' ? 'hari' : 'bulan') : grain === 'weekday' ? 'day of the week' : grain }), subtitle: this.say(HINTS.darker), fields: { rows: [this.by(d)], columns: [this.time(grain, grain === 'month' && this.yearly)], values: [this.ref(first.m)] }, options: { colorScale: 'palette', dataLabels: n * 12 <= 200 }, room: { ...roomFor('heatmap', n), ideal: 16 }, sign: `heat:${d.key}:${grain}` }, ask);
      }
      if (n > 7 || ask.shape === 'multiples') return this.multiples({ ...ask, grain }, first, [d]);
      const stacked = ask.shape === 'area' || ask.shape === 'column' || ask.stack;
      return this.push({ type: ask.shape === 'area' ? 'area' : ask.shape === 'column' || ask.shape === 'bar' ? 'column' : 'line', title: this.title('trendBy', { m: first.m, by: d, grain }), fields: { axis: [this.time(grain, this.yearly && grain === 'month')], legend: [this.by(d)], values: [this.ref(first.m)] }, options: { sort: 'axisAsc', ...(stacked ? { stacking: ask.stack ?? (first.c.additive ? 'stacked' : 'clustered') } : { endLabels: true, ...(first.c.additive ? {} : { near: true }) }), showLegend: true, maxCategories: 500 }, room: roomFor('line'), sign: `trend:${d.key}` }, ask);
    }
    if (ask.aims.includes('cumulative')) {
      const m = this.sinceJanuary(first.key);
      const before = this.hasYears ? this.add(`lyytd:${first.key}`, this.lang === 'id' ? `${m.name}, tahun sebelumnya` : `${m.name}, year before`, `CALCULATE(${measureRefText(m.name)}, SAMEPERIODLASTYEAR(${this.date}))`, m.format, m.tableId) : null;
      return this.push({ type: 'line', title: this.title('cumulative', { m: first.m }), ...(before ? { subtitle: this.say(HINTS.before) } : {}), fields: { axis: [this.time('month', this.yearly)], values: [this.ref(m), ...(before && this.yearly ? [this.ref(before)] : [])] }, options: { sort: 'axisAsc', endLabels: true, ...(before ? { highlight: [m.name] } : {}) }, room: roomFor('line'), sign: `ytd:${first.key}` }, ask);
    }
    if (ask.aims.includes('growth') && this.hasYears) {
      const g = this.growth(first.key);
      return this.push({ type: 'column', title: this.title('growthTrend', { m: first.m, grain }), subtitle: this.say(HINTS.growth), fields: { axis: [this.time(grain, this.yearly && grain === 'month')], values: [this.ref(g)] }, options: { sort: 'axisAsc', dataLabels: true }, room: roomFor('column', 12), sign: `growth:${grain}` }, ask);
    }
    // Angka yang satuannya sama digambar bersama; yang lain mendapat grafiknya sendiri.
    const shown = ask.inherited ? list.slice(0, 1) : list;
    const kinds = new Map<string, typeof list>();
    for (const x of shown) {
      const k = `${x.m.format.kind}:${x.m.format.kind === 'currency' ? '' : x.c.additive}`;
      kinds.set(k, [...(kinds.get(k) ?? []), x]);
    }
    for (const group of [...kinds.values()].slice(0, 4)) {
      const lead = group[0]!;
      const alone = group.length === 1;
      const before = alone && this.yearly && (grain === 'month' || grain === 'quarter') && !ask.part && !ask.per && !ask.agg ? this.lastYear(lead.key) : null;
      const season = this.yearly && (grain === 'month' || grain === 'quarter');
      const type: VisualType = ask.shape === 'area' ? 'area' : ask.shape === 'column' || ask.shape === 'bar' || grain === 'year' || grain === 'weekday' ? 'column' : 'line';
      this.push(
        {
          type,
          title: alone ? this.title('trend', { m: lead.m, grain }) : up(`${listed(group.map((x, i) => (i ? low(x.m.name) : x.m.name)), this.lang)} ${titleOf('trend', { measure: '', grain }, this.lang).trim().toLowerCase()}`),
          ...(before && type === 'line' ? { subtitle: this.say(HINTS.before) } : {}),
          fields: { axis: [this.time(grain, season)], values: [...group.map((x) => this.ref(x.m)), ...(before ? [this.ref(before)] : [])] },
          options: { sort: 'axisAsc', maxCategories: 1200, ...(type === 'line' ? { endLabels: group.length > 1 || !!before, ...(lead.c.additive ? {} : { near: true }) } : {}), ...(before ? { highlight: [lead.m.name] } : {}), ...(type === 'column' && grain !== 'weekday' ? { dataLabels: true } : {}) },
          room: type === 'line' ? roomFor('line') : roomFor('column', grain === 'weekday' ? 7 : 12),
          sign: `trend:${lead.key}`,
          allYears: grain === 'year',
        },
        ask,
      );
    }
  }

  private bars(ask: Ask, x: ReturnType<Designer['measuresOf']>[number], d: DimensionCandidate, more: ReturnType<Designer['measuresOf']> = []): void {
    const n = this.size(d, ask);
    const grow = ask.aims.includes('growth') && this.timed(x.key) && this.hasYears;
    const m = grow ? this.growth(x.key) : x.m;
    const limit = ask.top?.n ? ask.top.n : n > 15 ? 10 : 0;
    const dir = ask.top?.dir ?? 'top';
    const cut = limit > 0 && limit < n;
    const wantsShare = ask.aims.includes('share') || ask.shape === 'pie';
    if ((ask.shape === 'pie' || (wantsShare && !ask.shape)) && x.c.additive && n <= 7 && !cut) {
      return this.push({ type: 'pie', title: this.title('share', { m: x.m, by: d }), fields: { category: [this.by(d)], values: [this.ref(x.m)] }, options: { donut: true, showLegend: n > 3, dataLabels: true, sort: 'valueDesc' }, room: roomFor('pie'), sign: `dim:${d.key}` }, ask);
    }
    if (ask.shape === 'treemap') {
      return this.push({ type: 'treemap', title: this.title('by', { m: x.m, by: d }), fields: { category: [this.by(d)], values: [this.ref(x.m)] }, options: { dataLabels: true, maxCategories: 60 }, room: roomFor('treemap'), sign: `dim:${d.key}` }, ask);
    }
    if (ask.shape === 'waterfall') {
      return this.push({ type: 'waterfall', title: this.title('by', { m: x.m, by: d }), fields: { category: [this.by(d)], values: [this.ref(x.m)] }, options: { sort: 'valueDesc', dataLabels: true, showTotal: true }, room: roomFor('waterfall'), sign: `dim:${d.key}` }, ask);
    }
    if (ask.shape === 'heatmap' && this.timed(x.key)) return this.trend({ ...ask, grain: 'month' }, [x], [d]);
    const share = wantsShare && x.c.additive ? this.add(`share:${x.key}:${d.key}`, this.lang === 'id' ? `Porsi ${low(x.m.name)}` : `Share of ${low(x.m.name)}`, `DIVIDE(${measureRefText(x.m.name)}, CALCULATE(${measureRefText(x.m.name)}, ALLSELECTED(${columnRefText(this.tableName(d.tableId), d.column.name)})))`, PERCENT, x.m.tableId) : null;
    const value = share ?? m;
    const goal = ask.goal ?? (x.key === 'kpi:achievement' ? 1 : undefined);
    const key: TitleKey = grow ? 'growth' : share ? 'share' : ask.aims.includes('pareto') ? 'pareto' : cut ? dir : 'by';
    // Kelompok berurutan (umur, tahap) dibaca menurut urutannya, bukan menurut besarnya.
    const sequence = !ask.top && n <= 12 && (this.input.ordered?.has(d.key) || /^(ageGroup|education)$/.test(d.concept ?? ''));
    const type: VisualType = ask.shape === 'column' || (ask.shape === undefined && sequence) ? 'column' : ask.shape === 'line' ? 'line' : 'bar';
    const same = more.filter((y) => y.m.format.kind === x.m.format.kind && y.c.additive === x.c.additive && y.key !== x.key).slice(0, 2);
    this.push(
      {
        type,
        title: same.length ? this.title('versus', { m: value, second: listed(same.map((y) => y.m.name), this.lang), by: d }) : this.title(key, { m: x.m, by: d, n: limit, c: x.c }),
        ...(grow ? { subtitle: this.say(HINTS.growth) } : goal !== undefined && type === 'bar' ? { subtitle: this.say(HINTS.target) } : {}),
        fields: { axis: [this.by(d)], values: [this.ref(value), ...same.map((y) => this.ref(y.m))] },
        options: { sort: sequence ? 'axisAsc' : dir === 'bottom' ? 'valueAsc' : 'valueDesc', dataLabels: !same.length, maxCategories: cut ? limit : Math.min(60, Math.max(15, n)), ...(goal !== undefined ? { guides: [{ kind: 'fixed' as const, value: goal, label: 'Target' }] } : {}) },
        ...(goal !== undefined ? { formats: this.belowGoal(value, goal, x.c.good) } : {}),
        ...(cut ? { filters: [this.top(d, value, limit, dir)] } : {}),
        room: type === 'column' ? roomFor('column', n) : roomFor('bar', cut ? limit : Math.min(n, 15)),
        sign: `dim:${d.key}`,
      },
      ask,
    );
    // Angka lain yang satuannya berbeda mendapat grafiknya sendiri, bersebelahan.
    if (!ask.inherited) for (const y of more.filter((z) => !same.includes(z) && z.key !== x.key && this.reaches(z.key, d)).slice(0, 2)) this.bars({ ...ask, goal: undefined }, y, d);
  }

  private cross(ask: Ask, x: ReturnType<Designer['measuresOf']>[number], a: DimensionCandidate, b: DimensionCandidate): void {
    const [na, nb] = [this.size(a, ask), this.size(b, ask)];
    const title = this.title('cross', { m: x.m, by: a, second: this.say(b.name) });
    const sign = `cross:${[a.key, b.key].sort().join('|')}`;
    if (ask.shape === 'treemap') {
      const [outer, inner] = na <= nb ? [a, b] : [b, a];
      return this.push({ type: 'treemap', title, subtitle: this.lang === 'id' ? 'Klik dua kali sebuah kotak untuk membukanya.' : 'Double-click a box to open it.', fields: { category: [this.by(outer), this.by(inner)], values: [this.ref(x.m)] }, options: { dataLabels: true, maxCategories: 100 }, room: roomFor('treemap'), sign }, ask);
    }
    const heat = ask.shape === 'heatmap' || (!ask.shape && !ask.stack && (!x.c.additive || Math.min(na, nb) > 6));
    if (heat) {
      const [rows, columns] = na >= nb ? [a, b] : [b, a];
      const n = Math.max(na, nb);
      return this.push({ type: 'heatmap', title, subtitle: this.say(HINTS.darker), fields: { rows: [this.by(rows)], columns: [this.by(columns)], values: [this.ref(x.m)] }, options: { colorScale: 'palette', dataLabels: na * nb <= 150 }, room: { ...roomFor('heatmap', n), ideal: Math.min(20, 8 + Math.min(na, nb) * 1.6) }, sign }, ask);
    }
    const [axis, legend] = nb <= 7 || nb <= na ? [a, b] : [b, a];
    const n = this.size(axis, ask);
    const type: VisualType = ask.shape === 'column' ? 'column' : ask.shape === 'line' ? 'line' : ask.shape === 'area' ? 'area' : n <= 6 && ask.shape !== 'bar' ? 'column' : 'bar';
    this.push({ type, title, fields: { axis: [this.by(axis)], legend: [this.by(legend)], values: [this.ref(x.m)] }, options: { stacking: ask.stack ?? (x.c.additive ? 'stacked' : 'clustered'), showLegend: true, sort: 'valueDesc', maxCategories: 30 }, room: { ...(type === 'bar' ? roomFor('bar', Math.min(n, 15)) : roomFor('column', n)), ideal: 13 }, sign }, ask);
  }

  private target(ask: Ask, list: ReturnType<Designer['measuresOf']>, d: DimensionCandidate): void {
    const reach = this.input.catalog.measures.has('kpi:achievement') ? this.measure('kpi:achievement') : null;
    if (reach && this.reaches('kpi:achievement', d)) {
      return this.bars({ ...ask, versus: undefined, goal: ask.goal ?? 1, top: ask.top ?? { n: 0, dir: 'bottom' } }, { key: 'kpi:achievement', m: reach, c: this.candidate('kpi:achievement') }, d);
    }
    this.bars(ask, list.find((x) => x.key !== 'target') ?? list[0]!, d, list.filter((x) => x.key === 'target'));
  }

  private gauge(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    const reach = x.key === 'kpi:achievement';
    const percent = x.m.format.kind === 'percent';
    const goal = ask.goal ?? (reach ? 1 : undefined);
    const target = goal !== undefined ? this.add(`goal:${goal}`, this.lang === 'id' ? 'Sasaran' : 'Goal', String(goal), x.m.format, x.m.tableId) : this.input.catalog.measures.has('target') && !percent ? this.measure('target') : this.timed(x.key) && this.hasYears ? this.lastYear(x.key) : null;
    const top = target && !percent ? this.add(`max:${target.id}`, this.lang === 'id' ? `Ujung skala ${low(x.m.name)}` : `Scale end of ${low(x.m.name)}`, `${measureRefText(target.name)} * 1.3`, x.m.format, x.m.tableId) : null;
    this.push({ type: 'gauge', title: x.m.name, fields: { values: [this.ref(x.m)], ...(target ? { target: [this.ref(target)] } : {}), ...(top ? { max: [this.ref(top)] } : {}) }, options: { gaugeMin: 0, ...(percent ? { gaugeMax: reach ? 1.3 : 1 } : {}) }, room: roomFor('gauge'), sign: `gauge:${x.key}` }, ask);
  }

  private forecast(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    if (!this.timed(x.key)) return this.skip({ en: `${x.m.name} has no date, so it cannot be forecast.`, id: `${x.m.name} tidak punya tanggal, jadi tidak dapat diramalkan.` });
    const horizon = Math.min(24, Math.max(1, ask.horizon ?? 6));
    this.push({ type: 'line', title: this.title('forecast', { m: x.m, n: horizon }), subtitle: this.say(HINTS.forecast), fields: { axis: [this.time('month')], values: [this.ref(x.m)] }, options: { sort: 'axisAsc', maxCategories: 500, forecast: { enabled: true, horizon, level: 95 } }, room: { min: 14, ideal: 20, h: 11 }, sign: `forecast:${x.key}`, allYears: true }, ask);
  }

  private anomaly(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    if (!this.timed(x.key)) return this.skip({ en: `${x.m.name} has no date, so unusual days cannot be found.`, id: `${x.m.name} tidak punya tanggal, jadi hari yang tidak biasa tidak dapat dicari.` });
    const grain = this.fitGrain(x.key, ask.grain && ask.grain !== 'weekday' ? ask.grain : 'day');
    this.push({ type: 'line', title: this.title('anomaly', { m: x.m, grain }), subtitle: this.say(HINTS.anomaly), fields: { axis: [this.time(grain)], values: [this.ref(x.m)] }, options: { sort: 'axisAsc', maxCategories: 1500, anomaly: { enabled: true, ...(grain === 'day' ? { window: 7, weekday: true } : {}) } }, room: { min: 13, ideal: 16, h: 10 }, sign: `anomaly:${x.key}`, allYears: grain !== 'day' && grain !== 'week' }, ask);
  }

  private years(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    if (!this.timed(x.key)) return this.trend(ask, [x], []);
    const last = ask.time?.kind === 'years' ? String(ask.time.to) : '';
    this.push({ type: ask.shape === 'column' || ask.shape === 'bar' ? 'column' : 'line', title: this.title('years', { m: x.m }), fields: { axis: [this.time('month', true)], legend: [this.time('year')], values: [this.ref(x.m)] }, options: { sort: 'axisAsc', endLabels: true, showLegend: true, ...(x.c.additive ? {} : { near: true }), ...(last ? { highlight: [last] } : {}) }, room: roomFor('line'), sign: `years:${x.key}`, allYears: true }, ask);
  }

  private calendar(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    if (!this.timed(x.key)) return this.skip({ en: `${x.m.name} has no date, so there is no calendar for it.`, id: `${x.m.name} tidak punya tanggal, jadi tidak ada kalendernya.` });
    if (this.finest(x.key) > 0) return this.trend({ ...ask, shape: undefined, grain: undefined, aims: ['trend'] }, [x], []);
    this.push({ type: 'calendar', title: this.title('calendar', { m: x.m }), subtitle: this.say(HINTS.darker), fields: { when: [this.time('day')], values: [this.ref(x.m)] }, options: { colorScale: 'palette' }, room: { min: 24, ideal: 24, h: this.yearly ? 8 : 11 }, sign: `calendar:${x.key}` }, ask);
  }

  private map(ask: Ask, x: ReturnType<Designer['measuresOf']>[number], dims: DimensionCandidate[]): void {
    const geo = this.input.geo;
    const d = geo && this.dimension(geo.dimension);
    if (geo && d && this.reaches(x.key, d)) {
      if (dims[0] && dims[0].key !== d.key) this.skip({ en: `The map shows ${d.plural.en}, because there is no map with ${dims[0].plural.en}. The bars show every ${low(dims[0].name.en)}.`, id: `Petanya menampilkan ${low(d.name.id)}, karena tidak ada peta ${low(dims[0].name.id)}. Batangnya menampilkan setiap ${low(dims[0].name.id)}.` });
      this.push({ type: 'map', title: this.title('map', { m: x.m }), subtitle: this.say(HINTS.darker), fields: { location: [this.by(d)], values: [this.ref(x.m)] }, options: { colorScale: 'palette', dataLabels: this.size(d, ask) <= 14, map: { geoId: geo.geoId, property: geo.property, focus: true } }, room: roomFor('map'), sign: `map:${d.key}` }, ask);
      if (dims[0] && dims[0].key !== d.key) this.bars({ ...ask, shape: 'bar' }, x, dims[0]);
      return;
    }
    const first = dims[0] ?? this.mainDimensions(x.key)[0];
    if (!first) return;
    this.skip({ en: `NusaBI has no map for ${first.plural.en}. Import a GeoJSON file of the areas to draw one; until then, bars show the same numbers.`, id: `NusaBI tidak punya peta untuk ${low(first.name.id)}. Impor berkas GeoJSON wilayahnya untuk menggambarnya; sementara itu angkanya ditampilkan sebagai batang.` });
    this.bars({ ...ask, shape: 'bar' }, x, first);
  }

  private multiples(ask: Ask, x: ReturnType<Designer['measuresOf']>[number], dims: DimensionCandidate[]): void {
    const d = dims[0] ?? this.mainDimensions(x.key).find((y) => y.column.distinct <= 24);
    if (!d || !this.timed(x.key)) return;
    const n = Math.min(12, this.size(d, ask));
    this.push({ type: 'multiples', title: this.title('multiples', { m: x.m, by: d }), subtitle: this.lang === 'id' ? 'Semua grafik kecil memakai skala yang sama.' : 'Every small chart uses the same scale.', fields: { group: [this.by(d)], axis: [this.time(ask.grain && ask.grain !== 'weekday' ? ask.grain : 'month')], values: [this.ref(x.m)] }, options: { sort: 'valueDesc', maxCategories: 12, shape: 'line' }, room: { min: 18, ideal: 24, h: n <= 4 ? 8 : n <= 8 ? 12 : 16 }, sign: `multiples:${d.key}` }, ask);
  }

  private relation(ask: Ask, list: ReturnType<Designer['measuresOf']>, dims: DimensionCandidate[]): void {
    const pair = list.length > 1 ? list : [...list, ...this.companions(list[0]!.key, 1)];
    if (pair.length < 2) return this.bars({ ...ask, aims: [] }, list[0]!, dims[0] ?? this.mainDimensions(list[0]!.key)[0]!);
    const y = pair[pair.length - 1]!;
    for (const x of pair.slice(0, -1).slice(0, 2)) {
      const shared = this.input.catalog.dimensions.filter((d) => this.reaches(x.key, d) && this.reaches(y.key, d) && d.column.distinct >= 5 && d.column.distinct <= 2000 && d.column.role !== 'year');
      const d = dims.find((z) => shared.includes(z)) ?? shared.sort((a, b) => Number(b.column.role !== 'key') - Number(a.column.role !== 'key') || Math.abs(a.column.distinct - 40) - Math.abs(b.column.distinct - 40))[0];
      if (!d && !(this.timed(x.key) && this.timed(y.key))) {
        this.skip({ en: `${x.m.name} and ${low(y.m.name)} have nothing in common to compare them by.`, id: `${x.m.name} dan ${low(y.m.name)} tidak punya kesamaan untuk membandingkannya.` });
        continue;
      }
      const details = d ? this.by(d) : this.time('month');
      const word = d ? low(this.say(d.name)) : this.lang === 'id' ? 'bulan' : 'month';
      const colour = d ? shared.concat(dimensionsFor(this.input.catalog, x.c.tableId)).find((z) => z.tableId === d.tableId && z.key !== d.key && z.column.role === 'category' && z.column.distinct <= 6) : undefined;
      this.push({ type: 'scatter', title: this.title('relation', { m: x.m, second: y.m.name }), subtitle: this.say(HINTS.dot).replace('{by}', word), fields: { details: [details], x: [this.ref(x.m)], y: [this.ref(y.m)], ...(colour ? { legend: [this.by(colour)] } : {}) }, options: { trend: true, showLegend: !!colour }, room: roomFor('scatter'), sign: `relation:${x.key}:${y.key}` }, ask);
    }
  }

  private spread(ask: Ask, x: ReturnType<Designer['measuresOf']>[number], dims: DimensionCandidate[]): void {
    const c = x.c.column;
    const bin = c && this.input.bins?.get(`${c.tableId}|${c.name}`);
    const column = bin ?? (c && c.distinct <= 40 ? { tableId: c.tableId, column: c.name } : undefined);
    if (!column) return this.bars({ ...ask, aims: [] }, x, dims[0] ?? this.mainDimensions(x.key)[0]!);
    const rows = this.rowsOf(c!.tableId);
    this.push({ type: 'column', title: this.title('spread', { m: { ...x.m, name: this.say(x.c.name).replace(/^(Average|Rata-rata) /, '') } }), subtitle: this.lang === 'id' ? `Tinggi kolom adalah banyaknya ${low(rows.name)}.` : `The height of a column is the number of ${low(rows.name)}.`, fields: { axis: [{ kind: 'column', ...column }], values: [this.ref(rows)], ...(dims[0] && this.size(dims[0]) <= 4 ? { legend: [this.by(dims[0])] } : {}) }, options: { sort: 'axisAsc', maxCategories: 60 }, filters: [{ id: this.input.newId('flt'), field: column, filter: { kind: 'advanced', join: 'and', conditions: [{ op: 'notBlank' }] } }], room: roomFor('column', 20), sign: `spread:${x.key}` }, ask);
  }

  /** Banyaknya baris sebuah tabel, dengan nama halnya bila ada. */
  private rowsOf(tableId: string): Measure {
    const c = [...this.input.catalog.measures.values()].find((m) => m.tableId === tableId && m.key.startsWith('rows:'))!;
    return this.measure(c.key);
  }

  /** Hubungan dengan angka lain di tabel yang sama. */
  private companions(key: string, n: number): ReturnType<Designer['measuresOf']> {
    const fact = this.candidate(key).tableId;
    return [...this.input.catalog.measures.values()]
      .filter((c) => c.key !== key && c.key !== 'target' && c.tableId === fact && !c.key.startsWith('rows:') && !c.uses.includes(key) && !this.candidate(key).uses.includes(c.key) && c.weight > 20)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, n)
      .map((c) => ({ key: c.key, c, m: this.measure(c.key) }));
  }

  private why(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    const c = x.c;
    const flag = c.column?.role === 'flag' ? c.column : undefined;
    const average = c.column?.role === 'average' ? c.column : undefined;
    if (flag || average) {
      // Ya atau tidak, dan nilai rata-rata: faktor yang membedakannya dihitung dari setiap barisnya.
      const column = (flag ?? average)!;
      const few = this.input.catalog.profile.tables.find((t) => t.id === column.tableId)!.columns.filter((y) => y !== column && ((y.role === 'average' || y.role === 'sum') && y.distinct <= 11));
      const levels = this.input.levels?.get(column.tableId) ?? [];
      const factors: FieldRef[] = [...this.mainDimensions(x.key).filter((d) => d.column.distinct <= 24).slice(0, 4).map((d) => this.by(d)), ...few.slice(0, 6).map((y): FieldRef => ({ kind: 'column', tableId: y.tableId, column: y.name })), ...levels.map((name): FieldRef => ({ kind: 'column', tableId: column.tableId, column: name }))].slice(0, 9);
      if (factors.length) {
        const fields: Block['fields'] = flag ? { values: [this.ref(x.m)], size: [this.ref(this.rowsOf(flag.tableId))], category: factors } : { values: [{ kind: 'aggregate', tableId: average!.tableId, column: average!.name, agg: 'avg' }], category: factors };
        return this.push({ type: 'drivers', title: this.title('drivers', { m: x.m }), fields, options: {}, room: { ...roomFor('drivers'), h: levels.length ? 14 : 12 }, sign: `drivers:${x.key}` }, ask);
      }
    }
    this.change(ask, x);
    this.steps(ask, x);
  }

  private change(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    if (!this.timed(x.key)) return;
    // Bagian-bagian sebuah rasio tidak berjumlah perubahannya, jadi uraian penyebabnya hanya untuk jumlah.
    const factors = x.c.additive ? this.mainDimensions(x.key).filter((d) => d.column.distinct <= 60).slice(0, 5) : [];
    this.push({ type: 'insight', title: this.title('change', { m: x.m }), fields: { values: [this.ref(x.m)], axis: [this.time('day')], ...(factors.length ? { category: factors.map((d) => this.by(d)) } : {}) }, options: { insight: { grain: 'month' } }, room: roomFor('insight'), sign: `insight:${x.key}`, allYears: true }, ask);
  }

  private steps(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    const handy = (d: DimensionCandidate) => (d.column.distinct >= 3 && d.column.distinct <= 12 ? 0 : d.column.distinct > 12 ? 1 : 2);
    const factors = this.mainDimensions(x.key).filter((d) => d.column.distinct <= 60).slice(0, 6).map((d, i) => ({ d, i })).sort((a, b) => handy(a.d) - handy(b.d) || a.i - b.i).map(({ d }) => d).slice(0, 5);
    if (factors.length < 2) return;
    this.push({ type: 'breakdown', title: this.title('steps', { m: x.m }), subtitle: this.say(HINTS.steps), fields: { values: [this.ref(x.m)], category: factors.map((d) => this.by(d)) }, options: { breakdown: [{ by: 'max' }] }, room: { ...roomFor('breakdown'), min: 15, ideal: 15 }, sign: `steps:${x.key}` }, ask);
  }

  private differs(ask: Ask, x: ReturnType<Designer['measuresOf']>[number], dims: DimensionCandidate[]): void {
    const d = dims[0] ?? this.mainDimensions(x.key).find((y) => y.column.distinct <= 12);
    const c = x.c.column;
    if (!d || !c) return this.bars({ ...ask, shape: 'bar' }, x, d ?? this.mainDimensions(x.key)[0]!);
    const fields: Block['fields'] = c.role === 'flag' ? { group: [this.by(d)], values: [this.ref(x.m)], size: [this.ref(this.rowsOf(c.tableId))] } : { group: [this.by(d)], values: [{ kind: 'aggregate', tableId: c.tableId, column: c.name, agg: 'avg' }] };
    this.push({ type: 'compare', title: this.title('compare', { m: x.m, by: d }), fields, options: { level: 95 }, room: roomFor('compare'), sign: `compare:${d.key}` }, ask);
  }

  private cohort(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    const fact = x.c.tableId;
    const who = this.input.catalog.profile.tables.find((t) => t.id === fact)?.columns.find((c) => c.role === 'key' && !c.unique && /^(customer|policy|employee|respondent)$/.test(c.dimension?.id ?? ''));
    const when = this.input.catalog.times.get(fact);
    if (!who || !when) return this.skip({ en: 'Retention needs one row per visit with a customer code and a date, and this data has none.', id: 'Retensi membutuhkan satu baris per kunjungan dengan kode pelanggan dan tanggal, dan data ini tidak memilikinya.' });
    this.push({ type: 'cohort', title: this.title('cohort', {}), subtitle: this.say(HINTS.cohort), fields: { details: [{ kind: 'column', tableId: fact, column: who.name }], when: [{ kind: 'column', tableId: fact, column: when.column }] }, options: {}, room: roomFor('cohort'), sign: `cohort:${fact}` }, ask);
  }

  private groups(ask: Ask, list: ReturnType<Designer['measuresOf']>, dims: DimensionCandidate[]): void {
    const d = dims.find((y) => y.column.distinct >= 8) ?? this.input.catalog.dimensions.filter((y) => this.reaches(list[0]!.key, y) && y.column.distinct >= 8 && y.column.distinct <= 5000).sort((a, b) => b.column.distinct - a.column.distinct)[0];
    const values = [...list, ...this.companions(list[0]!.key, 3)].filter((y, i, all) => all.findIndex((z) => z.key === y.key) === i && d && this.reaches(y.key, d)).slice(0, 4);
    if (!d || values.length < 2) return this.skip({ en: 'Grouping needs at least eight members and two numbers.', id: 'Pengelompokan membutuhkan sedikitnya delapan anggota dan dua angka.' });
    this.push({ type: 'groups', title: this.title('groups', { by: d }), fields: { details: [this.by(d)], values: values.map((y) => this.ref(y.m)) }, options: {}, room: roomFor('groups'), sign: `groups:${d.key}` }, ask);
  }

  private funnel(ask: Ask, list: ReturnType<Designer['measuresOf']>, dims: DimensionCandidate[]): void {
    const s = this.input.stages;
    if (s && list.length > 1) {
      const keys = s.keys;
      const pick = columnRefText(s.table, s.name);
      const body = keys.map((k) => `"${this.measure(k).name.replace(/"/g, '""')}", ${this.of(k)}`).join(', ');
      const m = this.add(`stages:${keys.join('|')}`, this.lang === 'id' ? 'Banyaknya di setiap tahap' : 'Number at each step', `SWITCH(SELECTEDVALUE(${pick}), ${body})`, { kind: 'number', compact: true }, this.candidate(keys[0]!).tableId);
      return this.push({ type: 'funnel', title: this.title('funnel', { m: this.measure(keys[0]!), second: this.measure(keys[keys.length - 1]!).name }), subtitle: this.say(HINTS.ends), fields: { category: [{ kind: 'column', tableId: s.tableId, column: s.name }], values: [this.ref(m)] }, options: { sort: 'axisAsc', dataLabels: true, funnelPercent: 'first' }, room: roomFor('funnel'), sign: 'funnel' }, ask);
    }
    const d = dims[0] ?? this.input.catalog.dimensions.find((y) => this.reaches(list[0]!.key, y) && /stage|step|tahap|langkah|status/i.test(y.column.name));
    if (!d) return this.skip({ en: 'A funnel needs two or more numbers, or a column with the steps.', id: 'Corong membutuhkan dua angka atau lebih, atau kolom berisi tahapannya.' });
    this.push({ type: 'funnel', title: this.title('by', { m: list[0]!.m, by: d }), fields: { category: [this.by(d)], values: [this.ref(list[0]!.m)] }, options: { sort: 'valueDesc', dataLabels: true }, room: roomFor('funnel'), sign: 'funnel' }, ask);
  }

  private whatIf(ask: Ask, x: ReturnType<Designer['measuresOf']>[number]): void {
    const id = this.lang === 'id';
    const slider = (key: string, name: string, span: number): Measure => {
      const m = this.add(key, name, '0', { kind: 'percent', decimals: 0 }, x.m.tableId);
      const made = this.made.findIndex((y) => y.id === m.id);
      if (made >= 0) this.made[made] = { ...m, parameter: { min: -span, max: span, step: 0.01 } };
      return m;
    };
    const price = slider('slide:price', id ? 'Perubahan harga' : 'Price change', 0.2);
    const volume = slider('slide:volume', id ? 'Perubahan volume' : 'Volume change', 0.3);
    const after = this.add(`scenario:${x.key}`, id ? `${x.m.name} dalam skenario` : `${x.m.name} in the scenario`, `${measureRefText(x.m.name)} * (1 + ${measureRefText(price.name)}) * (1 + ${measureRefText(volume.name)})`, x.m.format, x.m.tableId);
    this.push({ type: 'parameter', title: price.name, fields: { values: [this.ref(price)] }, room: roomFor('parameter'), sign: 'slide:price' }, ask);
    this.push({ type: 'parameter', title: volume.name, fields: { values: [this.ref(volume)] }, room: roomFor('parameter'), sign: 'slide:volume' }, ask);
    this.push({ type: 'kpi', title: after.name, fields: { values: [this.ref(after)], target: [this.ref(x.m)] }, options: { compare: 'growth', compareLabel: id ? 'terhadap sekarang' : 'on today', ...(x.c.good ? { good: x.c.good } : {}) }, room: roomFor('parameter'), sign: 'scenario' }, ask);
    this.push({ type: 'sensitivity', title: this.title('sensitivity', { m: x.m }), subtitle: this.say(HINTS.sliders), fields: { values: [this.ref(after)], tooltips: [this.ref(price), this.ref(volume)] }, room: roomFor('sensitivity'), sign: 'sensitivity' }, ask);
  }

  private matrix(ask: Ask, list: ReturnType<Designer['measuresOf']>, dims: DimensionCandidate[]): void {
    const rows = dims.slice(0, dims.length > 2 ? 2 : 1);
    const column = dims[rows.length];
    const counted = ask.inherited && dims.length === 2 ? [{ key: '', m: this.rowsOf(list[0]!.c.tableId), c: { ...list[0]!.c, additive: true } }] : list.slice(0, column ? 1 : 4);
    const first = counted[0]!;
    if (!rows.length) return this.table(ask, list, dims);
    this.push({ type: 'matrix', title: column ? this.title('cross', { m: first.m, by: rows[0], second: this.say(column.name) }) : this.title('by', { m: first.m, by: rows[0] }), fields: { rows: rows.map((d) => this.by(d)), ...(column ? { columns: [this.by(column)] } : ask.grain && this.timed(list[0]!.key) ? { columns: [this.time(ask.grain)] } : {}), values: counted.map((y) => this.ref(y.m)) }, options: { totals: true }, formats: [{ id: this.input.newId('cf'), target: this.ref(first.m), kind: 'gradient', apply: 'background', gradient: { min: { kind: 'auto' }, max: { kind: 'auto' }, colors: ['neutral', 'teal'], blank: 'none' }, scope: { values: true, subtotals: false, totals: false } }], room: roomFor('matrix', this.size(rows[0]!) * (rows[1] ? 2 : 1)), sign: `matrix:${dims.map((d) => d.key).join('|')}` }, ask);
  }

  private table(ask: Ask, list: ReturnType<Designer['measuresOf']>, dims: DimensionCandidate[]): void {
    const d = dims[0] ?? this.mainDimensions(list[0]!.key).find((y) => y.column.distinct > 5) ?? this.mainDimensions(list[0]!.key)[0];
    if (!d) return;
    const fact = this.input.catalog.profile.tables.find((t) => t.id === d.tableId)?.kind === 'fact';
    const parent = dims[1] ?? this.input.catalog.dimensions.find((y) => !fact && y.tableId === d.tableId && y.key !== d.key && y.column.role === 'category' && y.column.distinct < d.column.distinct && y.column.distinct > 1);
    const more = list.length > 1 ? [] : this.companions(list[0]!.key, 2).filter((y) => this.reaches(y.key, d));
    const ratios = list.length > 2 ? [] : [...this.input.catalog.measures.values()].filter((c) => c.key.startsWith('kpi:') && c.uses.includes(list[0]!.key) && this.reaches(c.key, d) && !list.some((y) => y.key === c.key)).sort((a, b) => b.weight - a.weight).slice(0, 1).map((c) => ({ key: c.key, c, m: this.measure(c.key) }));
    const grow = this.timed(list[0]!.key) && this.yearly ? [this.growth(list[0]!.key)] : [];
    const values = [...list, ...more.slice(0, 1), ...ratios].filter((y) => this.reaches(y.key, d));
    const lead = list[0]!;
    const n = this.size(d, ask);
    const limit = ask.top?.n && ask.top.n < n ? ask.top.n : 0;
    this.push(
      {
        type: 'table',
        title: limit ? this.title(ask.top!.dir, { m: lead.m, by: d, n: limit, c: lead.c }) : this.title('detail', { by: d }),
        fields: { columns: [this.by(d), ...(parent && !(dims.length === 1 && d.column.distinct <= 8) ? [this.by(parent)] : [])], values: [...values.map((y) => this.ref(y.m)), ...grow.map((g) => this.ref(g))] },
        options: { totals: !limit, tableSort: { kind: 'measure', index: 0, dir: ask.top?.dir === 'bottom' ? 'asc' : 'desc' } },
        ...(limit ? { filters: [this.top(d, lead.m, limit, ask.top!.dir)] } : {}),
        formats: [
          ...(lead.c.additive ? [{ id: this.input.newId('cf'), target: this.ref(lead.m), kind: 'dataBar' as const, bar: { min: { kind: 'auto' as const }, max: { kind: 'auto' as const }, positive: 'teal' as const, negative: 'orange' as const }, scope: { values: true, subtotals: false, totals: false } }] : []),
          ...grow.map((g) => ({ id: this.input.newId('cf'), target: this.ref(g), kind: 'icons' as const, thresholds: 'number' as const, rules: [{ op: 'gt' as const, value: 0.02, color: (lead.c.good === 'down' ? 'orange' : 'green') as 'orange' | 'green', icon: 'up' as const }, { op: 'lt' as const, value: -0.02, color: (lead.c.good === 'down' ? 'green' : 'orange') as 'orange' | 'green', icon: 'down' as const }], scope: { values: true, subtotals: false, totals: false } })),
        ],
        room: { ...roomFor('table', limit || Math.min(n, 12)), ideal: 16 + Math.min(8, values.length * 2) },
        sign: `table:${d.key}`,
      },
      ask,
    );
  }

  // ---------------------------------------------------------------------------
  // Melengkapi

  private has = (sign: string, page?: number): boolean => this.blocks.some((b) => b.sign === sign && (page === undefined || b.page === page));

  /** Menambah bagian yang belum diminta, secukupnya, dan mencatatnya. */
  private complete(): void {
    const { reading } = this.input;
    const key = this.mainKey();
    if (!key || reading.only || this.input.addTo) return;
    const x = { key, c: this.candidate(key), m: this.measure(key) };
    const added: string[] = [];
    const extra = (page: number, draw: () => void) => {
      const before = this.blocks.length;
      draw();
      for (const b of this.blocks.slice(before)) {
        b.asked = false;
        b.page = page;
        added.push(b.title);
      }
    };
    const blank = (page: number, more: Partial<Ask> = {}): Ask => ({ measures: [key], by: [], aims: [], filters: [], page, text: '', ...more });
    const specific = this.blocks.filter((b) => b.type !== 'kpi' && b.page === 0).length;
    const explicitPages = reading.asks.some((a) => a.page > 0);

    // Angka utama di puncak halaman pertama.
    if (!explicitPages || this.blocks.some((b) => b.page === 0)) {
      const wanted = reading.audience === 'wall' ? 3 : 4;
      const have = this.blocks.filter((b) => b.type === 'kpi' && b.page === 0);
      const asked = [...new Set(reading.asks.filter((a) => a.page === 0).flatMap((a) => a.measures))].filter((k) => k !== 'target');
      const near = this.companionsOfDomain(key);
      for (const k of [...asked, key, ...near]) {
        if (have.length && !asked.includes(k) && specific >= 1 && this.blocks.filter((b) => b.type === 'kpi' && b.page === 0).length >= Math.max(3, have.length)) break;
        if (this.blocks.filter((b) => b.type === 'kpi' && b.page === 0).length >= Math.max(wanted, have.length)) break;
        this.kpi(k, this.measure(k), 0);
      }
    }
    if (explicitPages) return this.record(added);

    const dims = this.mainDimensions(key);
    const few = dims.filter((d) => d.column.distinct >= 2 && d.column.distinct <= 8);
    const many = dims.filter((d) => d.column.distinct > 8);
    const room = (limit: number) => this.blocks.filter((b) => b.type !== 'kpi' && b.page === 0).length < limit;
    const timed = this.timed(key);
    const taken = (d: DimensionCandidate) => this.blocks.some((b) => b.sign.includes(d.key));

    if (room(4) && timed && !this.blocks.some((b) => /^(trend|forecast|years|target:|ytd|anomaly)/.test(b.sign))) extra(0, () => this.trend(blank(0, { aims: ['trend'] }), [x], []));
    const geo = this.input.geo && this.dimension(this.input.geo.dimension);
    if (room(4) && geo && !specific && !taken(geo) && this.reaches(key, geo)) extra(0, () => this.map(blank(0, { shape: 'map', by: [geo.key] }), x, [geo]));
    const free = few.filter((d) => !taken(d));
    if (room(4) && free[0]) extra(0, () => this.bars(blank(0, { aims: x.c.additive && free[0]!.column.distinct <= 6 ? ['share'] : [] }), x, free[0]!));
    const ranked = many.filter((d) => !taken(d));
    if (room(4) && ranked[0]) extra(0, () => this.bars(blank(0, { top: { n: 10, dir: 'top' } }), x, ranked[0]!));
    if (room(4) && this.input.catalog.measures.has('target') && !this.blocks.some((b) => b.sign.startsWith('target') || b.title.toLowerCase().includes('target'))) {
      const d = dims.find((y) => this.reaches('target', y) && y.column.distinct <= 20 && !taken(y));
      if (d) extra(0, () => this.target(blank(0, { versus: 'target' }), [x], d));
    }
    const rest = few.filter((d) => !taken(d));
    if (room(5) && !specific && rest.length >= 2) extra(0, () => this.cross(blank(0), x, rest[0]!, rest[1]!));
    else if (room(4) && rest[0]) extra(0, () => this.bars(blank(0), x, rest[0]!));
    // Angka lain yang diminta mengisi tempat yang masih kosong, supaya barisnya penuh.
    for (const k of [...new Set(reading.asks.flatMap((a) => a.measures))].filter((k) => k !== 'target' && k !== key)) {
      const c = this.candidate(k);
      for (const d of this.mainDimensions(k).filter((d) => d.column.distinct >= 2 && d.column.distinct <= 30).slice(0, 4)) {
        if (!room(4) || taken(d)) continue;
        extra(0, () => this.bars(blank(0, { measures: [k], aims: c.additive && d.column.distinct <= 6 ? ['share'] : [] }), { key: k, c, m: this.measure(k) }, d));
      }
    }

    // Halaman berikutnya hanya untuk permintaan yang umum, yang meminta lengkap, atau yang menyebut banyaknya halaman.
    const pages = reading.pages ?? (!specific && reading.audience !== 'wall' ? 3 : reading.audience === 'detail' ? 3 : reading.audience === 'executive' && specific < 4 ? 2 : 1);
    if (pages >= 2 && timed) {
      extra(1, () => {
        if (!this.blocks.some((b) => b.sign.startsWith('insight'))) this.change(blank(1), x);
        if (!this.blocks.some((b) => b.sign.startsWith('steps'))) this.steps(blank(1), x);
        if (!this.blocks.some((b) => b.sign.startsWith('forecast')) && this.hasYears && x.c.additive) this.forecast(blank(1, { horizon: 6 }), x);
        else if (!this.blocks.some((b) => b.sign.startsWith('anomaly'))) this.anomaly(blank(1, { grain: 'day' }), x);
      });
    }
    if (pages >= 3) {
      extra(2, () => {
        const d = many.find((y) => y.column.distinct <= 400) ?? dims[0];
        if (d) this.table(blank(2), [x], [d]);
        const m = few[0];
        if (m && timed && !this.has(`heat:${m.key}:month`)) this.trend(blank(2, { shape: 'heatmap', grain: 'month', by: [m.key] }), [x], [m]);
        if (timed && !this.blocks.some((b) => b.sign.startsWith('heat') && b.sign.endsWith('weekday')) && few[1]) this.trend(blank(2, { grain: 'weekday', by: [few[1].key] }), [x], [few[1]]);
      });
    }
    this.record(added);
  }

  private record(added: string[]): void {
    if (added.length && this.blocks.some((b) => b.asked && b.type !== 'kpi')) this.notes.push({ kind: 'added', text: this.lang === 'id' ? `Ditambahkan supaya dashboardnya utuh: ${added.join('; ')}.` : `Added to make the dashboard complete: ${added.join('; ')}.` });
  }

  /** Angka lain yang biasa dibaca bersama angka utama. */
  private companionsOfDomain(key: string): string[] {
    const facts = this.facts(key);
    return [...this.input.catalog.measures.values()]
      .filter((c) => c.key !== key && c.key !== 'target' && c.weight >= 30 && [...this.facts(c.key)].some((f) => facts.has(f) || this.candidate(key).uses.some((u) => this.facts(u).has(f))) && !(c.key.startsWith('yes:') && this.input.catalog.measures.has(`share:${c.key.slice(4)}`)))
      .sort((a, b) => b.weight - a.weight)
      .map((c) => c.key);
  }


  // ---------------------------------------------------------------------------
  // Halaman

  run(): Design {
    const { reading, newId } = this.input;
    for (const ask of reading.asks) this.draw(ask);
    this.complete();
    this.split();

    const pages: Page[] = [];
    const wall = reading.audience === 'wall';
    const numbers = [...new Set(this.blocks.map((b) => b.page))].sort((a, b) => a - b);
    const d = this.input.dates;
    const lastYear = d ? Number(d.end.slice(0, 4)) : undefined;
    const named = reading.time?.kind === 'years' && reading.time.from === reading.time.to ? reading.time.to : reading.time?.kind === 'months' ? reading.time.year : undefined;
    const chosen = named && d && named >= Number(d.start.slice(0, 4)) && named <= lastYear! ? named : lastYear;
    const slicers = this.input.addTo ? [] : this.slicers();
    const key = this.mainKey();
    let headingId: string | undefined;

    numbers.forEach((n, index) => {
      const mine = this.blocks.filter((b) => b.page === n);
      const visuals: VisualConfig[] = [];
      const place = (b: Omit<VisualConfig, 'id'>): string => {
        const id = newId('vis');
        visuals.push({ id, ...b });
        return id;
      };
      let y = 0;
      const ignores: string[] = this.input.addTo?.yearSlicer ? [this.input.addTo.yearSlicer] : [];
      if (!this.input.addTo) {
        const buttons = (this.yearly ? 1 : 0) + slicers.length;
        const width = wall && !buttons ? 24 : 24 - Math.min(12, buttons * 4 + (buttons === 1 ? 1 : 0));
        const head = place({ type: 'text', layout: { x: 0, y: 0, w: width, h: HEAD }, fields: {}, options: { text: { heading: this.heading(index, mine), body: this.pageBody(index, mine) } } });
        if (index === 0) headingId = head;
        const boxes = buttons ? evenRow(buttons, 0, HEAD, width, 24 - width) : [];
        if (this.yearly) {
          const at = boxes.shift()!;
          const year = this.time('year');
          ignores.push(place({ type: 'slicer', title: this.lang === 'id' ? 'Tahun' : 'Year', layout: at, fields: { field: [year] }, options: { slicerMode: this.buttonsFit(Array.from({ length: lastYear! - Number(d!.start.slice(0, 4)) + 1 }, (_, i) => String(lastYear! - i)), at.w, false) ? 'buttons' : 'dropdown', singleSelect: true, required: true, sort: 'axisAsc', syncGroup: this.lang === 'id' ? 'tahun' : 'year' }, selection: { kind: 'in', values: [chosen!] } }));
        }
        for (const s of slicers) {
          const at = boxes.shift();
          if (at) place({ type: 'slicer', title: this.say(s.name), layout: at, fields: { field: [this.by(s)] }, options: { slicerMode: s.column.values.length === s.column.distinct && this.buttonsFit(s.column.values.map((v) => String(v.value)), at.w, true) ? 'buttons' : 'dropdown', syncGroup: this.say(s.name).toLowerCase() } });
        }
        y = HEAD;
      }
      const cards = mine.filter((b) => b.type === 'kpi' && b.sign.startsWith('kpi:'));
      const charts = mine.filter((b) => !cards.includes(b));
      const put = (b: Block, layout: GridLayout) =>
        place({
          type: b.type,
          ...(b.title ? { title: b.title } : {}),
          layout,
          fields: b.fields,
          options: { ...b.options, ...(b.subtitle ? { subtitle: b.subtitle } : {}), ...(b.allYears && ignores.length ? { ignores: [...ignores] } : {}) },
          ...(b.filters?.length ? { filters: b.filters } : {}),
          ...(b.formats?.length ? { conditionalFormats: b.formats } : {}),
        });
      if (cards.length) {
        const h = wall ? 6 : cards.length > 4 ? KPI_ROW + 1 : KPI_ROW;
        evenRow(cards.length, y, h).forEach((at, i) => put(cards[i]!, at));
        y += h;
      }
      arrange(charts.map((b) => b.room), y).forEach((at, i) => put(charts[i]!, at));
      pages.push({ id: newId('page'), name: this.pageName(index, n, mine), visuals });
    });

    const dimensions = key ? this.mainDimensions(key) : [];
    return { pages, filters: filterCards(reading, this.input.catalog, this.input.dates, newId, this.yearly), measures: this.made, notes: this.notes, headingId, ...(key ? { main: { key, measure: this.measure(key), dimensions } } : {}), ...(this.yearly && chosen ? { year: chosen } : {}) };
  }

  /** Semua nilainya muat sebagai tombol dalam tiga baris. */
  private buttonsFit(values: string[], columns: number, all: boolean): boolean {
    if (values.length > 7) return false;
    const room = columns * 50 - 24;
    let rows = 1;
    let x = 0;
    for (const v of [...(all ? [this.lang === 'id' ? 'Semua' : 'All'] : []), ...values]) {
      const w = 32 + v.length * 7.4;
      if (w > room) return false;
      if (x + w > room) {
        rows++;
        x = 0;
      }
      x += w + 6;
    }
    return rows <= 3;
  }

  /** Halaman yang terlalu penuh dipecah; yang diminta lebih dulu tetap di depan. */
  private split(): void {
    const limit = this.input.reading.audience === 'wall' ? 5 : 7;
    for (let n = 0; n < 12; n++) {
      const mine = this.blocks.filter((b) => b.page === n && b.type !== 'kpi');
      if (mine.length <= limit) continue;
      for (const b of this.blocks) if (b.page > n) b.page++;
      for (const b of mine.slice(limit)) b.page = n + 1;
    }
  }

  /** Tombol saringan: yang diminta, lalu kelompok terpenting yang nilainya sedikit. */
  private slicers(): DimensionCandidate[] {
    const { reading } = this.input;
    const asked = reading.slicers.map((k) => this.dimension(k)).filter((d): d is DimensionCandidate => !!d);
    if (reading.slicers.length || reading.only || reading.audience === 'wall') return asked.slice(0, 3);
    const key = this.mainKey();
    if (!key) return [];
    const used = this.blocks.flatMap((b) => Object.values(b.fields).flat());
    const fixed = new Set(reading.filters.map((f) => f.dimension));
    const reach = this.mainDimensions(key).filter((d) => d.column.distinct >= 2 && d.column.distinct <= 30 && !fixed.has(d.key));
    // Kelompok yang belum tampil di grafiknya paling berguna sebagai saringan.
    const shown = (d: DimensionCandidate) => used.some((f) => f?.kind === 'column' && f.tableId === d.tableId && f.column === d.column.name);
    return [...reach.filter((d) => !shown(d)), ...reach.filter(shown)].slice(0, 2);
  }

  private heading(index: number, blocks: Block[]): string {
    const { reading } = this.input;
    const id = this.lang === 'id';
    const key = this.mainKey();
    if (index === 0) {
      if (reading.title) return reading.title;
      if (!key) return id ? 'Dashboard' : 'Dashboard';
      const cards = this.blocks.filter((b) => b.sign.startsWith('kpi:') && b.page === blocks[0]?.page);
      const lead = this.measure(key);
      if (!this.timed(key) || !this.yearly) {
        const second = cards.map((c) => c.name).find((t) => t !== lead.name);
        return second ? `${lead.name}: {${lead.name}}. ${second}: {${second}}.` : `${lead.name}: {${lead.name}}`;
      }
      const year = this.add('year', id ? 'Tahun yang dipilih' : 'Chosen year', `SELECTEDVALUE(${this.yearRef()}) & ""`, { kind: 'text' }, lead.tableId);
      const before = this.lastYear(key);
      return id ? `${lead.name} {${year.name}}: {${lead.name}}, dari {${before.name}} setahun sebelumnya` : `${lead.name} in {${year.name}}: {${lead.name}}, from {${before.name}} the year before`;
    }
    const kinds = blocks.map((b) => b.sign.split(':')[0]);
    const name = key ? this.measure(key).name : '';
    if (kinds.includes('insight') || kinds.includes('steps') || kinds.includes('drivers')) return id ? `Mengapa ${low(name)} berubah` : `Why ${the(name)} moved`;
    if (kinds.includes('table') || kinds.includes('matrix')) return id ? 'Rinciannya, baris demi baris' : 'The details, row by row';
    return blocks.find((b) => !b.sign.startsWith('kpi:'))?.title ?? (id ? 'Selanjutnya' : 'More');
  }

  /** Satu kalimat cara membaca halamannya; halaman pertama diisi temuan (lihat compose.ts). */
  private pageBody(index: number, blocks: Block[]): string {
    if (index === 0) return '';
    const id = this.lang === 'id';
    const kinds = blocks.map((b) => b.sign.split(':')[0]);
    const out: string[] = [];
    if (kinds.includes('insight') || kinds.includes('steps')) {
      if (kinds.includes('insight')) out.push(id ? 'Panel pertama menjelaskan perubahan di bulan terakhir dan bagian mana penyebabnya.' : 'The first panel explains the change in the latest month and which parts caused it.');
      if (kinds.includes('steps')) out.push(id ? 'Panel di sebelahnya mengurai jumlahnya selangkah demi selangkah: klik batang mana pun untuk membukanya.' : 'The panel beside it takes the total apart step by step: click any bar to open it.');
    } else if (kinds.includes('table')) out.push(id ? 'Klik judul kolom untuk mengurutkan, atau sebuah baris untuk menyaring halaman ini.' : 'Click a column heading to sort, or a row to filter this page.');
    else out.push(id ? 'Klik bagian mana pun untuk menyaring halaman ini.' : 'Click any bar or point to filter this page.');
    return out.join(' ');
  }

  private yearRef(): string {
    const d = this.input.dates!;
    return columnRefText(d.table, d.year ?? d.date);
  }

  private pageName(index: number, page: number, blocks: Block[]): string {
    const id = this.lang === 'id';
    const given = this.input.reading.pageNames[page];
    if (given) return given;
    const kinds = blocks.map((b) => b.sign.split(':')[0]);
    if (index === 0) return id ? 'Ringkasan' : 'Overview';
    if (kinds.includes('insight') || kinds.includes('steps') || kinds.includes('drivers')) return id ? 'Mengapa' : 'Why';
    if (kinds.includes('forecast')) return id ? 'Ke depan' : 'Ahead';
    if (kinds.includes('table') || kinds.includes('matrix')) return id ? 'Rincian' : 'Details';
    const d = blocks.map((b) => this.input.catalog.dimensions.find((x) => b.sign.includes(x.key))).find(Boolean);
    return d ? up(id ? low(d.name.id) : d.plural.en) : id ? `Halaman ${index + 1}` : `Page ${index + 1}`;
  }
}

/** Saringan yang berlaku untuk semuanya: nilai yang disebut, dan rentang waktunya. `yearly`: tahunnya dipilih lewat tombol. */
export function filterCards(reading: Reading, catalog: Catalog, d: DateColumns | undefined, newId: (prefix: string) => string, yearly: boolean): FilterCard[] {
  const out: FilterCard[] = reading.filters.flatMap((f) => {
    const x = catalog.dimensions.find((y) => y.key === f.dimension);
    return x ? [{ id: newId('flt'), field: { tableId: x.tableId, column: x.column.name }, filter: { kind: 'basic' as const, mode: f.mode, values: f.values } }] : [];
  });
  const time = reading.time;
  if (!time || !d) return out;
  const date = { tableId: d.tableId, column: d.date };
  if (time.kind === 'last') out.push({ id: newId('flt'), field: date, filter: { kind: 'relativeDate', period: 'last', n: time.n, unit: time.unit, anchor: d.end } });
  else if (time.kind === 'years' && !yearly) out.push({ id: newId('flt'), field: date, filter: { kind: 'range', min: time.from > 1900 ? `${time.from}-01-01` : null, max: time.to < 2100 ? `${time.to}-12-31` : null } });
  else if (time.kind === 'months') out.push({ id: newId('flt'), field: { tableId: d.tableId, column: d.month ?? d.date, ...(d.month ? {} : { datePart: 'month' as const }) }, filter: { kind: 'basic', mode: 'include', values: time.months } });
  return out;
}

/** Tabel kejadian yang dipakai sebuah angka, termasuk lewat angka lain di rumusnya. */
export function factsOf(catalog: Catalog, key: string, seen = new Set<string>()): Set<string> {
  const c = catalog.measures.get(key);
  const out = new Set<string>();
  if (!c || seen.has(key)) return out;
  seen.add(key);
  if (!c.uses.length || c.column) out.add(c.tableId);
  for (const u of c.uses) for (const f of factsOf(catalog, u, seen)) out.add(f);
  return out;
}

