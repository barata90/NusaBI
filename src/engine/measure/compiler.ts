import { ambiguousTarget, ModelGraph } from '../../model/graph';
import type { DataType, Measure, ModelSnapshot, Relationship, TableMeta } from '../../model/types';
import { quoteString, sqlNumber } from '../sql';
import type { Node, NodeOf } from './ast';
import { MeasureError, isMeasureError, type Span } from './errors';
import { parseMeasure } from './parser';

/**
 * Kompilator measure → SQL DuckDB.
 *
 * Setiap fungsi agregasi (SUM, COUNTROWS, SUMX, …) dikompilasi menjadi sebuah *atom*:
 * agregasi atas tabel "rumah" dengan konteks filter tertentu (lapisan CALCULATE).
 * Ekspresi measure sendiri menjadi ekspresi skalar SQL yang merujuk kolom-kolom atom.
 * Query planner (src/model/planner.ts) lalu menghitung tiap kelompok atom pada tabel
 * rumahnya masing-masing dan menggabungkannya menurut kunci pengelompokan visual.
 */

export type ValueType = 'number' | 'text' | 'boolean' | 'date' | 'blank' | 'any';

export interface ColRef {
  tableId: string;
  column: string;
}

export interface Resolver {
  col(ref: ColRef): string;
  atom(id: string): string;
}

export interface Frag {
  render(r: Resolver): string;
  type: ValueType;
  cols: ColRef[];
  /** true bila nilai pasti tidak BLANK (literal). */
  nonNull?: boolean;
  /** Isi literal teks (untuk memeriksa perbandingan dengan tanggal saat validasi, T22). */
  textLiteral?: string;
}

/** Teks yang dapat dibaca DuckDB sebagai tanggal/waktu: yyyy-mm-dd, opsional dengan jam. */
const DATE_TEXT = /^\s*\d{4}-\d{1,2}-\d{1,2}([ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?\s*$/;

export type AggKind =
  | 'sum'
  | 'avg'
  | 'min'
  | 'max'
  | 'count'
  | 'countrows'
  | 'distinctcount'
  | 'distinctcountnoblank'
  // Fungsi statistik (Sub-fase 4A). `percentile:` diikuti bagian 0..1.
  | 'median'
  | 'stdevs'
  | 'stdevp'
  | 'vars'
  | 'varp'
  | `percentile:${number}`;

/** Agregasi yang hanya berlaku untuk angka. */
const isNumericAgg = (agg: AggKind) => agg === 'sum' || agg === 'avg' || agg === 'median' || agg.startsWith('stdev') || agg.startsWith('var') || agg.startsWith('percentile:');

export interface FilterSpec {
  tableId: string;
  columns: string[];
  predicate: Frag;
  /** KEEPFILTERS: tidak menimpa filter yang sudah ada pada kolom yang sama. */
  keep: boolean;
  /** Berasal dari FILTER(T, …) atas tabel (filter tabel diperluas). */
  tableFilter?: boolean;
  signature: string;
}

/** Pesan galat DuckDB saat VALUES dipakai sebagai nilai tunggal tetapi terdapat banyak nilai. */
export const MULTIPLE_VALUES_ERROR = 'NUSABI_MULTIPLE_VALUES';

/** Cakupan ALLSELECTED: semua kolom, tabel yang diperluas, atau kolom tertentu. */
export type Scope = { kind: 'all' } | { kind: 'table'; tableId: string } | { kind: 'columns'; cols: ColRef[] };

export type Removal =
  | { kind: 'all' }
  | { kind: 'table'; tableId: string }
  | { kind: 'columns'; cols: ColRef[] }
  /** ALLEXCEPT(T, T[c], …): hapus filter tabel diperluas T kecuali pada kolom `keep`. */
  | { kind: 'allExcept'; tableId: string; keep: ColRef[] }
  /** ALLSELECTED: hapus pengelompokan visual dan filter CALCULATE, pulihkan filter tingkat laporan (slicer, cross-filter, drill). */
  | { kind: 'selected'; scope: Scope };

export type Interval = 'day' | 'month' | 'quarter' | 'year';

/** Ekspresi batas tanggal (DATESBETWEEN/DATESINPERIOD) yang dievaluasi per baris konteks. */
export interface AnchorExpr {
  frag: Frag;
  /** Atom MIN/MAX kolom tanggal di konteks luar → kolom `lo`/`hi` relasi jangkar. */
  atoms: Record<string, 'lo' | 'hi'>;
}

/**
 * Himpunan nilai kolom yang bergantung pada konteks filter (fungsi tabel *time intelligence*
 * dan VALUES sebagai filter). `visible` = nilai kolom yang terlihat di konteks luar; tahap lain
 * menurunkan himpunan baru dari himpunan masukannya. Hasil selalu dibatasi pada nilai yang ada
 * di kolom (semantik DAX).
 */
export type SetExpr =
  | { kind: 'visible' }
  | { kind: 'toDate'; period: 'year' | 'quarter' | 'month'; input: SetExpr; yearEnd?: { month: number; day: number } }
  | { kind: 'shift'; input: SetExpr; n: number; interval: Interval }
  | { kind: 'parallel'; input: SetExpr; n: number; interval: Exclude<Interval, 'day'> }
  | { kind: 'previous'; input: SetExpr; interval: Interval; yearEnd?: { month: number; day: number } }
  | { kind: 'between'; start: AnchorExpr; end: AnchorExpr }
  | { kind: 'inPeriod'; start: AnchorExpr; n: number; interval: Interval }
  | { kind: 'edge'; which: 'first' | 'last'; input: SetExpr }
  /** STARTOF…/ENDOF…: tanggal pertama/terakhir di kolom pada periode yang memuat tanggal pertama/terakhir terlihat. */
  | { kind: 'periodEdge'; which: 'start' | 'end'; period: 'month' | 'quarter' | 'year'; input: SetExpr; yearEnd?: { month: number; day: number } }
  /** NEXTDAY/NEXTMONTH/NEXTQUARTER/NEXTYEAR: periode penuh sesudah periode tanggal terakhir yang terlihat. */
  | { kind: 'next'; interval: Interval; input: SetExpr; yearEnd?: { month: number; day: number } };

/** Filter dinamis: kolom dibatasi pada himpunan yang dihitung dari konteks di luar lapisan. */
export interface DynamicFilter {
  col: ColRef;
  /** true untuk himpunan tanggal (nilai dibandingkan sebagai DATE, BLANK diabaikan). */
  isDate: boolean;
  set: SetExpr;
  /**
   * CALCULATETABLE sebagai filter: lapisan yang diterapkan pada konteks luar sebelum nilai yang
   * terlihat dihitung (filter CALCULATETABLE mengubah konteks evaluasi tabelnya).
   */
  baseLayers?: ContextLayer[];
  signature: string;
}

export interface ContextLayer {
  removals: Removal[];
  filters: FilterSpec[];
  dynamics?: DynamicFilter[];
  /** FILTER(T, …): konteks luar pada tabel diperluas T dipertahankan walau ada penghapusan di lapisan yang sama. */
  retains?: string[];
  /** USERELATIONSHIP: id relasi yang diaktifkan untuk ekspresi di dalam lapisan ini. */
  useRelationships?: string[];
  /**
   * *Context transition* iterasi atas satu kolom: kolom ini difilter pada nilai baris iterasi
   * (filter lain pada kolom itu ditimpa). *Planner* menyatakannya sebagai kunci tambahan.
   */
  transition?: ColRef;
}

/** Iterasi dengan *context transition* atas nilai satu kolom (VALUES/DISTINCT/ALL). */
export interface IterSpec {
  col: ColRef;
  /** `visible` = nilai yang terlihat di konteks (VALUES/DISTINCT); `all` = semua nilai kolom (ALL). */
  domain: 'visible' | 'all';
  /** Ekspresi per nilai: merujuk atom `atoms` (dihitung per nilai kolom) dan kolom iterasi itu sendiri. */
  frag: Frag;
  atoms: Atom[];
  /**
   * Atom yang dievaluasi di konteks luar iterasi (mis. variabel yang didefinisikan di luar), konstan
   * untuk setiap nilai kolom; dihitung seperti atom biasa lalu digabung per baris kunci visual.
   */
  outer: Atom[];
}

/**
 * Relasi yang berlaku untuk sebuah atom setelah USERELATIONSHIP semua lapisannya (luar → dalam):
 * relasi yang disebut diaktifkan dan relasi aktif lain antara dua tabel yang sama dinonaktifkan,
 * sama dengan DAX. Mengembalikan null bila tidak ada USERELATIONSHIP (relasi model dipakai apa adanya).
 */
export function effectiveRelationships(relationships: Relationship[], layers: ContextLayer[]): Relationship[] | null {
  const ids = layers.flatMap((l) => l.useRelationships ?? []);
  if (!ids.length) return null;
  let rels = relationships;
  for (const id of ids) {
    const target = rels.find((r) => r.id === id);
    if (!target) continue;
    const pair = (r: Relationship) =>
      (r.fromTableId === target.fromTableId && r.toTableId === target.toTableId) || (r.fromTableId === target.toTableId && r.toTableId === target.fromTableId);
    rels = rels.map((r) => (r.id === id ? { ...r, active: true } : pair(r) && r.active ? { ...r, active: false } : r));
  }
  return rels;
}

/** Kunci himpunan relasi aktif (untuk mengelompokkan atom yang memakai graf relasi yang sama). */
export function relationshipKey(relationships: Relationship[]): string {
  return relationships
    .filter((r) => r.active)
    .map((r) => r.id)
    .sort()
    .join(',');
}

export interface Atom {
  id: string;
  homeTableId: string;
  agg: AggKind;
  /** Ekspresi tingkat baris atas tabel rumah (dan dimensi lewat RELATED). Null untuk COUNTROWS. */
  value: Frag | null;
  /** Kondisi baris dari FILTER(T, kondisi) pada argumen tabel iterator/COUNTROWS. */
  rowFilter?: Frag;
  layers: ContextLayer[];
  type: ValueType;
  signature: string;
  /** Atom iterasi dengan context transition: `agg` diterapkan atas `iter.frag` per nilai `iter.col`. */
  iter?: IterSpec;
}

export interface CompiledMeasure {
  frag: Frag;
  atoms: Atom[];
  type: ValueType;
}

/** Resolver kanonis untuk membentuk tanda tangan (signature) yang dapat dibandingkan. */
export const CANONICAL: Resolver = {
  col: (c) => `C${JSON.stringify([c.tableId, c.column])}`,
  atom: (id) => `A(${id})`,
};

export function layersSignature(layers: ContextLayer[]): string {
  return JSON.stringify(
    layers.map((l) => ({
      r: l.removals.map((r) => JSON.stringify(r)),
      f: l.filters.map((f) => f.signature),
      d: (l.dynamics ?? []).map((d) => d.signature),
      k: l.retains ?? [],
      ...(l.useRelationships?.length ? { u: l.useRelationships } : {}),
      ...(l.transition ? { t: [l.transition.tableId, l.transition.column] } : {}),
    })),
  );
}

/** Tanda tangan himpunan dinamis (batas jangkar dirender dengan nama kolom lo/hi agar stabil). */
export function setSignature(set: SetExpr): string {
  const anchor = (a: AnchorExpr) => a.frag.render({ col: CANONICAL.col, atom: (id) => a.atoms[id] ?? `A(${id})` });
  const walk = (s: SetExpr): unknown => {
    switch (s.kind) {
      case 'visible':
        return 'visible';
      case 'between':
        return ['between', anchor(s.start), anchor(s.end)];
      case 'inPeriod':
        return ['inPeriod', anchor(s.start), s.n, s.interval];
      default: {
        const { input, ...rest } = s;
        return [rest, walk(input)];
      }
    }
  };
  return JSON.stringify(walk(set));
}

/**
 * Variabel VAR. Variabel skalar dikompilasi sekali di konteks definisinya (semantik DAX: nilainya
 * tidak dievaluasi ulang di dalam CALCULATE); atomnya baru dihitung bila variabel dipakai.
 * Variabel tabel disimpan sebagai ekspresi dan disubstitusi di tempat pakai, hanya bila konteks
 * filter di tempat itu sama dengan konteks definisinya.
 */
interface VarBinding {
  name: string;
  node: Node;
  /** Lingkungan definisi (memuat variabel sebelumnya). */
  env: Env;
  isTable: boolean;
  /** Bernilai tabel sekaligus dapat dipakai sebagai nilai (FIRSTDATE/LASTDATE). */
  dual: boolean;
  frag?: Frag;
  atoms: Set<string>;
}

type VarScope = ReadonlyMap<string, VarBinding>;

type Env =
  | { mode: 'scalar'; layers: ContextLayer[]; stack: string[]; vars?: VarScope; iterCol?: ColRef }
  | { mode: 'row'; tableId: string; allowRelated: boolean; vars?: VarScope };

/** Nama yang tidak boleh dipakai sebagai nama variabel (kata kunci dan argumen interval). */
const RESERVED_VAR_NAMES = new Set(['VAR', 'RETURN', 'TRUE', 'FALSE', 'IN', 'NOT', 'DAY', 'MONTH', 'QUARTER', 'YEAR', 'BLANK']);

/** Fungsi yang menghasilkan tabel (untuk menentukan jenis variabel). */
const TABLE_VALUED_FUNCTIONS = new Set(['ALL', 'ALLEXCEPT', 'ALLSELECTED', 'FILTER', 'VALUES', 'DISTINCT', 'CALCULATETABLE', 'KEEPFILTERS', 'REMOVEFILTERS', 'USERELATIONSHIP']);

const NULL_FRAG: Frag = { render: () => 'NULL', type: 'blank', cols: [] };

function constFrag(sql: string, type: ValueType): Frag {
  return { render: () => sql, type, cols: [], nonNull: true };
}

function valueTypeOf(dt: DataType): ValueType {
  switch (dt) {
    case 'integer':
    case 'decimal':
      return 'number';
    case 'text':
      return 'text';
    case 'boolean':
      return 'boolean';
    case 'date':
    case 'datetime':
      return 'date';
    default:
      return 'any';
  }
}

function mergeCols(...frags: Frag[]): ColRef[] {
  const seen = new Set<string>();
  const out: ColRef[] = [];
  for (const f of frags) {
    for (const c of f.cols) {
      const key = `${c.tableId}\u0000${c.column}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(c);
      }
    }
  }
  return out;
}

export function quoteTableName(name: string): string {
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/** Teks referensi kolom untuk ekspresi, mis. 'Data Penjualan'[Nilai]. */
export function columnRefText(tableName: string, column: string): string {
  return `${quoteTableName(tableName)}[${column.replace(/]/g, ']]')}]`;
}

export function measureRefText(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}

/** Ringkasan fungsi yang didukung (untuk bantuan dan pelengkapan otomatis di editor). */
export const FUNCTION_SIGNATURES: Record<string, string> = {
  VAR: 'VAR nama = ekspresi … RETURN ekspresi',
  SUM: 'SUM(Tabel[Kolom])',
  AVERAGE: 'AVERAGE(Tabel[Kolom])',
  MIN: 'MIN(Tabel[Kolom]) | MIN(a, b)',
  MAX: 'MAX(Tabel[Kolom]) | MAX(a, b)',
  COUNT: 'COUNT(Tabel[Kolom])',
  COUNTA: 'COUNTA(Tabel[Kolom])',
  COUNTROWS: 'COUNTROWS(Tabel)',
  DISTINCTCOUNT: 'DISTINCTCOUNT(Tabel[Kolom])',
  DISTINCTCOUNTNOBLANK: 'DISTINCTCOUNTNOBLANK(Tabel[Kolom])',
  MEDIAN: 'MEDIAN(Tabel[Kolom])',
  'PERCENTILE.INC': 'PERCENTILE.INC(Tabel[Kolom], 0.9)',
  'STDEV.S': 'STDEV.S(Tabel[Kolom])',
  'STDEV.P': 'STDEV.P(Tabel[Kolom])',
  'VAR.S': 'VAR.S(Tabel[Kolom])',
  'VAR.P': 'VAR.P(Tabel[Kolom])',
  SUMX: 'SUMX(Tabel, ekspresi)',
  AVERAGEX: 'AVERAGEX(Tabel, ekspresi)',
  MINX: 'MINX(Tabel, ekspresi)',
  MAXX: 'MAXX(Tabel, ekspresi)',
  COUNTX: 'COUNTX(Tabel, ekspresi)',
  MEDIANX: 'MEDIANX(Tabel, ekspresi)',
  'PERCENTILEX.INC': 'PERCENTILEX.INC(Tabel, ekspresi, 0.9)',
  'STDEVX.S': 'STDEVX.S(Tabel, ekspresi)',
  'STDEVX.P': 'STDEVX.P(Tabel, ekspresi)',
  'VARX.S': 'VARX.S(Tabel, ekspresi)',
  'VARX.P': 'VARX.P(Tabel, ekspresi)',
  RELATED: 'RELATED(Dimensi[Kolom])',
  CALCULATE: 'CALCULATE(ekspresi, filter1, filter2, …)',
  CALCULATETABLE: 'CALCULATETABLE(Tabel, filter1, filter2, …)',
  ALL: 'ALL(Tabel | Tabel[Kolom], …)',
  REMOVEFILTERS: 'REMOVEFILTERS(Tabel | Tabel[Kolom], …)',
  KEEPFILTERS: 'KEEPFILTERS(Tabel[Kolom] = nilai)',
  ALLEXCEPT: 'ALLEXCEPT(Tabel, Tabel[Kolom], …)',
  ALLSELECTED: 'ALLSELECTED([Tabel | Tabel[Kolom], …])',
  FILTER: 'FILTER(Tabel, kondisi)',
  USERELATIONSHIP: 'USERELATIONSHIP(Fakta[Kolom], Dimensi[Kolom])',
  VALUES: 'VALUES(Tabel[Kolom])',
  DISTINCT: 'DISTINCT(Tabel[Kolom])',
  SELECTEDVALUE: 'SELECTEDVALUE(Tabel[Kolom], [alternatif])',
  HASONEVALUE: 'HASONEVALUE(Tabel[Kolom])',
  TOTALYTD: 'TOTALYTD(ekspresi, Tanggal[Tanggal], [filter], ["12-31"])',
  TOTALQTD: 'TOTALQTD(ekspresi, Tanggal[Tanggal], [filter])',
  TOTALMTD: 'TOTALMTD(ekspresi, Tanggal[Tanggal], [filter])',
  DATESYTD: 'DATESYTD(Tanggal[Tanggal], ["12-31"])',
  DATESQTD: 'DATESQTD(Tanggal[Tanggal])',
  DATESMTD: 'DATESMTD(Tanggal[Tanggal])',
  SAMEPERIODLASTYEAR: 'SAMEPERIODLASTYEAR(Tanggal[Tanggal])',
  DATEADD: 'DATEADD(Tanggal[Tanggal], jumlah, DAY | MONTH | QUARTER | YEAR)',
  PARALLELPERIOD: 'PARALLELPERIOD(Tanggal[Tanggal], jumlah, MONTH | QUARTER | YEAR)',
  PREVIOUSDAY: 'PREVIOUSDAY(Tanggal[Tanggal])',
  PREVIOUSMONTH: 'PREVIOUSMONTH(Tanggal[Tanggal])',
  PREVIOUSQUARTER: 'PREVIOUSQUARTER(Tanggal[Tanggal])',
  PREVIOUSYEAR: 'PREVIOUSYEAR(Tanggal[Tanggal], ["12-31"])',
  DATESBETWEEN: 'DATESBETWEEN(Tanggal[Tanggal], awal, akhir)',
  DATESINPERIOD: 'DATESINPERIOD(Tanggal[Tanggal], awal, jumlah, DAY | MONTH | QUARTER | YEAR)',
  FIRSTDATE: 'FIRSTDATE(Tanggal[Tanggal])',
  LASTDATE: 'LASTDATE(Tanggal[Tanggal])',
  STARTOFMONTH: 'STARTOFMONTH(Tanggal[Tanggal])',
  STARTOFQUARTER: 'STARTOFQUARTER(Tanggal[Tanggal])',
  STARTOFYEAR: 'STARTOFYEAR(Tanggal[Tanggal], ["12-31"])',
  ENDOFMONTH: 'ENDOFMONTH(Tanggal[Tanggal])',
  ENDOFQUARTER: 'ENDOFQUARTER(Tanggal[Tanggal])',
  ENDOFYEAR: 'ENDOFYEAR(Tanggal[Tanggal], ["12-31"])',
  NEXTDAY: 'NEXTDAY(Tanggal[Tanggal])',
  NEXTMONTH: 'NEXTMONTH(Tanggal[Tanggal])',
  NEXTQUARTER: 'NEXTQUARTER(Tanggal[Tanggal])',
  NEXTYEAR: 'NEXTYEAR(Tanggal[Tanggal], ["12-31"])',
  EOMONTH: 'EOMONTH(tanggal, bulan)',
  EDATE: 'EDATE(tanggal, bulan)',
  DATEDIFF: 'DATEDIFF(tanggal1, tanggal2, DAY | MONTH | QUARTER | YEAR)',
  DIVIDE: 'DIVIDE(pembilang, penyebut, [alternatif])',
  IF: 'IF(kondisi, jika_benar, [jika_salah])',
  SWITCH: 'SWITCH(ekspresi, nilai1, hasil1, …, [lainnya])',
  BLANK: 'BLANK()',
  ISBLANK: 'ISBLANK(nilai)',
  COALESCE: 'COALESCE(a, b, …)',
  AND: 'AND(a, b)',
  OR: 'OR(a, b)',
  NOT: 'NOT(kondisi)',
  TRUE: 'TRUE()',
  FALSE: 'FALSE()',
  ABS: 'ABS(angka)',
  ROUND: 'ROUND(angka, [desimal])',
  ROUNDUP: 'ROUNDUP(angka, [desimal])',
  ROUNDDOWN: 'ROUNDDOWN(angka, [desimal])',
  INT: 'INT(angka)',
  SQRT: 'SQRT(angka)',
  POWER: 'POWER(angka, pangkat)',
  MOD: 'MOD(angka, pembagi)',
  YEAR: 'YEAR(tanggal)',
  QUARTER: 'QUARTER(tanggal)',
  MONTH: 'MONTH(tanggal)',
  DAY: 'DAY(tanggal)',
  DATE: 'DATE(tahun, bulan, hari)',
  CONCATENATE: 'CONCATENATE(teks1, teks2)',
  UPPER: 'UPPER(teks)',
  LOWER: 'LOWER(teks)',
  LEN: 'LEN(teks)',
  LEFT: 'LEFT(teks, [jumlah])',
  RIGHT: 'RIGHT(teks, [jumlah])',
  MID: 'MID(teks, mulai, jumlah)',
  TRIM: 'TRIM(teks)',
  SUBSTITUTE: 'SUBSTITUTE(teks, lama, baru)',
  VALUE: 'VALUE(teks)',
};

const SIMPLE_AGGS: Record<string, AggKind> = {
  SUM: 'sum',
  AVERAGE: 'avg',
  MIN: 'min',
  MAX: 'max',
  COUNT: 'count',
  COUNTA: 'count',
  DISTINCTCOUNT: 'distinctcount',
  DISTINCTCOUNTNOBLANK: 'distinctcountnoblank',
  MEDIAN: 'median',
  'STDEV.S': 'stdevs',
  'STDEV.P': 'stdevp',
  'VAR.S': 'vars',
  'VAR.P': 'varp',
};

const ITERATORS: Record<string, AggKind> = {
  SUMX: 'sum',
  AVERAGEX: 'avg',
  MINX: 'min',
  MAXX: 'max',
  COUNTX: 'count',
  MEDIANX: 'median',
  'STDEVX.S': 'stdevs',
  'STDEVX.P': 'stdevp',
  'VARX.S': 'vars',
  'VARX.P': 'varp',
};

/** Fungsi tabel *time intelligence* (menghasilkan himpunan tanggal). */
export const TIME_TABLE_FUNCTIONS = new Set([
  'DATESYTD',
  'DATESQTD',
  'DATESMTD',
  'SAMEPERIODLASTYEAR',
  'DATEADD',
  'PARALLELPERIOD',
  'PREVIOUSDAY',
  'PREVIOUSMONTH',
  'PREVIOUSQUARTER',
  'PREVIOUSYEAR',
  'DATESBETWEEN',
  'DATESINPERIOD',
  'FIRSTDATE',
  'LASTDATE',
  'STARTOFMONTH',
  'STARTOFQUARTER',
  'STARTOFYEAR',
  'ENDOFMONTH',
  'ENDOFQUARTER',
  'ENDOFYEAR',
  'NEXTDAY',
  'NEXTMONTH',
  'NEXTQUARTER',
  'NEXTYEAR',
]);

/** Fungsi tabel tanggal yang menghasilkan satu tanggal dan dapat dipakai sebagai nilai. */
const SINGLE_DATE_FUNCTIONS = new Set(['FIRSTDATE', 'LASTDATE', 'STARTOFMONTH', 'STARTOFQUARTER', 'STARTOFYEAR', 'ENDOFMONTH', 'ENDOFQUARTER', 'ENDOFYEAR']);

/** Fungsi yang hanya bermakna sebagai argumen tabel/filter. */
const TABLE_ONLY_FUNCTIONS = new Set(['ALL', 'REMOVEFILTERS', 'KEEPFILTERS', 'ALLEXCEPT', 'ALLSELECTED', 'FILTER', 'USERELATIONSHIP']);

const INTERVALS: Record<string, Interval> = { DAY: 'day', MONTH: 'month', QUARTER: 'quarter', YEAR: 'year' };

/**
 * Tanggal akhir tahun fiskal untuk DATESYTD/TOTALYTD/PREVIOUSYEAR. Diterima "MM-DD", "M/D"
 * (urutan bulan/hari seperti DAX en-US), "D/M" bila bagian pertama > 12, dan "YYYY-MM-DD"
 * (tahun diabaikan, sama dengan DAX). Mengembalikan null bila tidak valid.
 */
export function parseYearEnd(text: string): { month: number; day: number } | null {
  const s = text.trim();
  let m: number;
  let d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (match) {
    m = Number(match[2]);
    d = Number(match[3]);
  } else if ((match = /^(\d{1,2})-(\d{1,2})$/.exec(s))) {
    m = Number(match[1]);
    d = Number(match[2]);
  } else if ((match = /^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?$/.exec(s))) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    [m, d] = a > 12 ? [b, a] : [a, b];
  } else {
    return null;
  }
  const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  if (!maxDay || d < 1 || d > maxDay) return null;
  return { month: m, day: d };
}

export class MeasureCompiler {
  readonly graph: ModelGraph;
  private readonly atomsBySignature = new Map<string, Atom>();
  private readonly atomsById = new Map<string, Atom>();
  private readonly astCache = new Map<string, Node>();

  constructor(
    readonly model: ModelSnapshot,
    graph?: ModelGraph,
  ) {
    this.graph = graph ?? new ModelGraph(model.tables, model.relationships);
  }

  /** Mengompilasi teks ekspresi. `selfMeasureId` dipakai untuk deteksi referensi melingkar. */
  compile(expression: string, selfMeasureId?: string): CompiledMeasure {
    const ast = parseMeasure(expression);
    return this.compileAst(ast, selfMeasureId ? [selfMeasureId] : []);
  }

  /**
   * Measure dengan aturan kelompok kecil dibungkus di sini, sehingga berlaku di semua visual, tabel, ekspor, dan format
   * kondisional tanpa pengecualian. Total halaman tetap tampil karena kelompoknya besar.
   */
  compileMeasure(measure: Measure): CompiledMeasure {
    const rule = measure.smallest;
    const people = rule && this.model.measures.find((m) => m.id === rule.of);
    if (!rule || !people) return this.compile(measure.expression, measure.id);
    return this.compile(`IF([${people.name}] >= ${rule.min}, ${measure.expression})`, measure.id);
  }

  /**
   * Mengompilasi ekspresi tingkat baris atas satu tabel, mis. kolom kalkulasi pada langkah
   * transformasi: `[Harga] * [Jumlah]`. Agregasi dan referensi measure tidak diizinkan.
   */
  compileRowExpression(expression: string, tableId: string): Frag {
    const ast = parseMeasure(expression);
    return this.node(ast, { mode: 'row', tableId, allowRelated: false });
  }

  private compileAst(ast: Node, stack: string[]): CompiledMeasure {
    const used = new Set<string>();
    const env: Env = { mode: 'scalar', layers: [], stack };
    this.usedAtoms = used;
    const frag = this.node(ast, env);
    this.usedAtoms = null;
    const atoms = [...this.atomsBySignature.values()].filter((a) => used.has(a.id));
    return { frag, atoms, type: frag.type };
  }

  private usedAtoms: Set<string> | null = null;

  // ---------------------------------------------------------------------------
  // Resolusi nama

  findTable(name: string): TableMeta | undefined {
    const lower = name.toLowerCase();
    return this.model.tables.find((t) => t.name.toLowerCase() === lower);
  }

  findMeasure(name: string): Measure | undefined {
    const lower = name.toLowerCase();
    return this.model.measures.find((m) => m.name.toLowerCase() === lower);
  }

  private resolveTable(name: string, span: Span): TableMeta {
    const table = this.findTable(name);
    if (!table) throw new MeasureError('unknownTable', span, { table: name });
    return table;
  }

  private resolveColumn(node: NodeOf<'column'>): { table: TableMeta; column: string; type: ValueType } {
    const table = this.resolveTable(node.table, node.span);
    const lower = node.column.toLowerCase();
    const col = table.columns.find((c) => c.name.toLowerCase() === lower);
    if (!col) throw new MeasureError('unknownColumn', node.span, { table: table.name, column: node.column });
    return { table, column: col.name, type: valueTypeOf(col.dataType) };
  }

  private colFrag(tableId: string, column: string, type: ValueType): Frag {
    const ref: ColRef = { tableId, column };
    return { render: (r) => r.col(ref), type, cols: [ref] };
  }

  // ---------------------------------------------------------------------------
  // Variabel (VAR … RETURN)

  /** Mengikat variabel satu blok VAR secara berurutan; setiap variabel melihat variabel sebelumnya. */
  private bindVars(node: NodeOf<'var'>, env: Env): VarScope {
    let scope: Map<string, VarBinding> = new Map(env.vars ?? []);
    const declared = new Set<string>();
    for (const v of node.vars) {
      const key = v.name.toLowerCase();
      if (declared.has(key) || RESERVED_VAR_NAMES.has(v.name.toUpperCase()) || this.findTable(v.name)) {
        throw new MeasureError('varNameConflict', v.nameSpan, { name: v.name });
      }
      declared.add(key);
      const defEnv: Env = { ...env, vars: scope };
      const isTable = this.isTableExpr(v.value, defEnv);
      const dual = isTable && v.value.type === 'call' && SINGLE_DATE_FUNCTIONS.has(v.value.name);
      const binding: VarBinding = { name: v.name, node: v.value, env: defEnv, isTable, dual, atoms: new Set() };
      if (!isTable || dual) {
        // Dikompilasi sekarang (galat semantik langsung terlihat), atom dicatat terpisah agar
        // variabel yang tidak dipakai tidak ikut dihitung.
        const saved = this.usedAtoms;
        this.usedAtoms = binding.atoms;
        try {
          binding.frag = this.node(v.value, defEnv);
        } finally {
          this.usedAtoms = saved;
        }
      }
      scope = new Map(scope);
      scope.set(key, binding);
    }
    return scope;
  }

  private useScalarVar(binding: VarBinding, span: Span, env: Env): Frag {
    if (!binding.frag) throw new MeasureError('tableAsValue', span, { table: binding.name });
    // Nilai yang bergantung pada konteks filter (atom) belum dapat dibaca di ekspresi baris,
    // karena ekspresi baris dihitung di dalam agregasi tabel rumah.
    if (env.mode === 'row' && binding.atoms.size > 0) throw new MeasureError('varInRowContext', span, { name: binding.name });
    for (const id of binding.atoms) this.usedAtoms?.add(id);
    return binding.frag;
  }

  /** Apakah ekspresi bernilai tabel (menentukan jenis variabel). */
  private isTableExpr(node: Node, env: Env): boolean {
    switch (node.type) {
      case 'table': {
        const binding = env.vars?.get(node.table.toLowerCase());
        return binding ? binding.isTable : true;
      }
      case 'call':
        return TABLE_VALUED_FUNCTIONS.has(node.name) || TIME_TABLE_FUNCTIONS.has(node.name);
      case 'var':
        return this.isTableExpr(node.body, { ...env, vars: this.bindVarsShallow(node, env) });
      default:
        return false;
    }
  }

  /** Lingkup jenis variabel saja (tanpa kompilasi) untuk menentukan jenis blok VAR bertingkat. */
  private bindVarsShallow(node: NodeOf<'var'>, env: Env): VarScope {
    const scope = new Map(env.vars ?? []);
    for (const v of node.vars) {
      const isTable = this.isTableExpr(v.value, { ...env, vars: scope });
      scope.set(v.name.toLowerCase(), { name: v.name, node: v.value, env, isTable, dual: false, atoms: new Set() });
    }
    return scope;
  }

  /**
   * Argumen tabel yang berupa variabel diganti dengan ekspresi definisinya. Variabel tabel
   * dievaluasi di konteks definisi, sehingga substitusi hanya sah bila konteks filter di tempat
   * pakai sama persis dengan konteks definisi; selain itu galat yang jelas.
   */
  private derefTable(node: Node, env: Env): { node: Node; env: Env } {
    if (node.type === 'var') return this.derefTable(node.body, { ...env, vars: this.bindVars(node, env) });
    if (node.type !== 'table') return { node, env };
    const binding = env.vars?.get(node.table.toLowerCase());
    if (!binding) return { node, env };
    if (!binding.isTable) throw new MeasureError('varNotTable', node.span, { name: binding.name });
    if (
      env.mode !== 'scalar' ||
      binding.env.mode !== 'scalar' ||
      layersSignature(env.layers) !== layersSignature(binding.env.layers)
    ) {
      throw new MeasureError('varTableContext', node.span, { name: binding.name });
    }
    return this.derefTable(binding.node, { ...binding.env, stack: env.stack });
  }

  /** Lingkungan baris yang mewarisi variabel dari lingkungan luar. */
  private rowEnv(tableId: string, allowRelated: boolean, outer: Env): Env {
    return { mode: 'row', tableId, allowRelated, vars: outer.vars };
  }

  // ---------------------------------------------------------------------------
  // Kompilasi node

  private node(node: Node, env: Env): Frag {
    switch (node.type) {
      case 'number':
        return constFrag(sqlNumber(node.value), 'number');
      case 'string':
        return { ...constFrag(quoteString(node.value), 'text'), textLiteral: node.value };
      case 'boolean':
        return constFrag(node.value ? 'TRUE' : 'FALSE', 'boolean');
      case 'column':
        return this.columnNode(node, env);
      case 'bracketRef':
        return this.bracketRef(node, env);
      case 'table': {
        const binding = env.vars?.get(node.table.toLowerCase());
        if (binding) return this.useScalarVar(binding, node.span, env);
        throw new MeasureError('tableAsValue', node.span, { table: node.table });
      }
      case 'var':
        return this.node(node.body, { ...env, vars: this.bindVars(node, env) });
      case 'list':
        throw new MeasureError('listOutsideIn', node.span);
      case 'unary':
        return this.unary(node, env);
      case 'binary':
        return this.binary(node, env);
      case 'in':
        return this.inNode(node, env);
      case 'call':
        return this.call(node, env);
    }
  }

  private columnNode(node: NodeOf<'column'>, env: Env): Frag {
    const { table, column, type } = this.resolveColumn(node);
    if (env.mode === 'scalar') {
      // Di dalam iterasi dengan context transition, kolom yang diiterasi bernilai nilai baris itu.
      if (env.iterCol && env.iterCol.tableId === table.id && env.iterCol.column === column) return this.colFrag(table.id, column, type);
      throw new MeasureError('columnOutsideRowContext', node.span, { column: columnRefText(table.name, column) });
    }
    if (table.id !== env.tableId) {
      const rowTable = this.graph.table(env.tableId);
      throw new MeasureError('columnNotInRowContext', node.span, {
        column: columnRefText(table.name, column),
        table: rowTable?.name ?? '',
      });
    }
    return this.colFrag(table.id, column, type);
  }

  private bracketRef(node: NodeOf<'bracketRef'>, env: Env): Frag {
    if (env.mode === 'row') {
      const table = this.graph.table(env.tableId)!;
      const lower = node.name.toLowerCase();
      const col = table.columns.find((c) => c.name.toLowerCase() === lower);
      if (col) return this.colFrag(table.id, col.name, valueTypeOf(col.dataType));
      if (this.findMeasure(node.name)) throw new MeasureError('measureInRowContext', node.span, { name: node.name });
      throw new MeasureError('unknownColumn', node.span, { table: table.name, column: node.name });
    }
    const measure = this.findMeasure(node.name);
    if (!measure) throw new MeasureError('unknownMeasure', node.span, { name: node.name });
    if (env.stack.includes(measure.id)) {
      throw new MeasureError('circularReference', node.span, { name: measure.name });
    }
    let ast = this.astCache.get(measure.id);
    try {
      if (!ast) {
        ast = parseMeasure(measure.expression);
        this.astCache.set(measure.id, ast);
      }
      // Measure yang dirujuk tidak melihat variabel pemanggilnya (lingkup leksikal).
      return this.node(ast, { ...env, stack: [...env.stack, measure.id], vars: undefined });
    } catch (e) {
      // Galat yang timbul karena konteks pemanggil (bukan isi measure) diteruskan apa adanya.
      if (isMeasureError(e) && (e.code === 'circularReference' || e.code === 'useRelationshipAmbiguous' || e.code === 'tableFilterOnDimension')) {
        throw new MeasureError(e.code, node.span, e.params);
      }
      if (isMeasureError(e)) {
        throw new MeasureError('referencedMeasureInvalid', node.span, { name: measure.name });
      }
      throw e;
    }
  }

  private toNumber(frag: Frag, span: Span): Frag {
    if (frag.type === 'text' || frag.type === 'date') throw new MeasureError('expectedNumeric', span);
    if (frag.type === 'boolean') {
      return { ...frag, type: 'number', render: (r) => `CAST(${frag.render(r)} AS INTEGER)` };
    }
    return frag;
  }

  private requireDate(frag: Frag, span: Span): Frag {
    if (frag.type === 'date' || frag.type === 'any' || frag.type === 'blank' || (frag.type === 'text' && frag.nonNull)) return frag;
    throw new MeasureError('incompatibleTypes', span, { left: 'date', right: frag.type });
  }

  private toBoolean(frag: Frag, span: Span): Frag {
    if (frag.type === 'text' || frag.type === 'date') throw new MeasureError('expectedBoolean', span);
    if (frag.type === 'number') return { ...frag, type: 'boolean', render: (r) => `(${frag.render(r)} <> 0)` };
    return frag;
  }

  /** Menyamakan tipe cabang (IF, SWITCH, COALESCE) agar CASE di SQL valid. */
  private unify(frags: Frag[]): { frags: Frag[]; type: ValueType } {
    const types = new Set(frags.map((f) => f.type).filter((t) => t !== 'blank' && t !== 'any'));
    if (types.size <= 1) {
      const type = types.size === 1 ? [...types][0]! : frags.some((f) => f.type === 'any') ? 'any' : 'blank';
      return { frags, type };
    }
    if (types.size === 2 && types.has('number') && types.has('boolean')) {
      return {
        frags: frags.map((f) =>
          f.type === 'boolean' ? { ...f, type: 'number', render: (r) => `CAST(${f.render(r)} AS INTEGER)` } : f,
        ),
        type: 'number',
      };
    }
    return {
      frags: frags.map((f) =>
        f.type === 'text' || f.type === 'blank' ? f : { ...f, type: 'text', render: (r) => `CAST(${f.render(r)} AS VARCHAR)` },
      ),
      type: 'text',
    };
  }

  private unary(node: NodeOf<'unary'>, env: Env): Frag {
    const operand = this.node(node.operand, env);
    if (node.op === 'NOT') {
      const b = this.toBoolean(operand, node.operand.span);
      return { type: 'boolean', cols: b.cols, render: (r) => `(NOT COALESCE(${b.render(r)}, FALSE))` };
    }
    const n = this.toNumber(operand, node.operand.span);
    if (node.op === '+') return n;
    return { type: 'number', cols: n.cols, nonNull: n.nonNull, render: (r) => `(-(${n.render(r)}))` };
  }

  private binary(node: NodeOf<'binary'>, env: Env): Frag {
    const left = this.node(node.left, env);
    const right = this.node(node.right, env);
    const cols = mergeCols(left, right);
    switch (node.op) {
      case '+':
      case '-': {
        if (left.type === 'date' || right.type === 'date') return this.dateArithmetic(node, left, right, cols);
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        if (a.type === 'blank' && b.type === 'blank') return NULL_FRAG;
        if (a.nonNull && b.nonNull) {
          return { type: 'number', cols, nonNull: true, render: (r) => `(${a.render(r)} ${node.op} ${b.render(r)})` };
        }
        // Semantik DAX: BLANK diperlakukan 0 bila operand lain tidak BLANK; BLANK ± BLANK = BLANK.
        return {
          type: 'number',
          cols,
          render: (r) => {
            const A = a.render(r);
            const B = b.render(r);
            return `(CASE WHEN ${A} IS NULL AND ${B} IS NULL THEN NULL ELSE COALESCE(${A}, 0) ${node.op} COALESCE(${B}, 0) END)`;
          },
        };
      }
      case '*': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        return {
          type: 'number',
          cols,
          nonNull: a.nonNull && b.nonNull,
          render: (r) => `(${a.render(r)} * ${b.render(r)})`,
        };
      }
      case '/': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        // Pembagian dengan 0/BLANK menghasilkan BLANK (DuckDB sendiri mengembalikan Infinity).
        return {
          type: 'number',
          cols,
          render: (r) => `(CAST(${a.render(r)} AS DOUBLE) / NULLIF(${b.render(r)}, 0))`,
        };
      }
      case '^': {
        const a = this.toNumber(left, node.left.span);
        const b = this.toNumber(right, node.right.span);
        return { type: 'number', cols, render: (r) => `power(${a.render(r)}, ${b.render(r)})` };
      }
      case '&':
        return {
          type: 'text',
          cols,
          nonNull: true,
          render: (r) => `concat(CAST(${left.render(r)} AS VARCHAR), CAST(${right.render(r)} AS VARCHAR))`,
        };
      case '&&':
      case '||': {
        const a = this.toBoolean(left, node.left.span);
        const b = this.toBoolean(right, node.right.span);
        const op = node.op === '&&' ? 'AND' : 'OR';
        return {
          type: 'boolean',
          cols,
          render: (r) => `(COALESCE(${a.render(r)}, FALSE) ${op} COALESCE(${b.render(r)}, FALSE))`,
        };
      }
      default:
        return this.comparison(node, left, right, cols);
    }
  }

  /** tanggal ± angka (hari) → tanggal; tanggal − tanggal → selisih hari. BLANK menghasilkan BLANK. */
  private dateArithmetic(node: NodeOf<'binary'>, left: Frag, right: Frag, cols: ColRef[]): Frag {
    if (left.type === 'date' && right.type === 'date') {
      if (node.op !== '-') throw new MeasureError('expectedNumeric', node.right.span);
      return { type: 'number', cols, render: (r) => `(CAST(${left.render(r)} AS DATE) - CAST(${right.render(r)} AS DATE))` };
    }
    const dateOnLeft = left.type === 'date';
    if (!dateOnLeft && node.op === '-') throw new MeasureError('expectedNumeric', node.right.span);
    const date = dateOnLeft ? left : right;
    const numNode = dateOnLeft ? node.right : node.left;
    const n = this.toNumber(dateOnLeft ? right : left, numNode.span);
    if (n.type === 'blank') return { ...NULL_FRAG, type: 'date' };
    return {
      type: 'date',
      cols,
      render: (r) => `CAST(CAST(${date.render(r)} AS DATE) ${node.op} CAST(trunc(${n.render(r)}) AS INTEGER) AS DATE)`,
    };
  }

  private comparison(node: NodeOf<'binary'>, left: Frag, right: Frag, cols: ColRef[]): Frag {
    const op = node.op === '==' ? '=' : node.op;
    // Perbandingan dengan BLANK() → IS NULL / IS NOT NULL.
    if (left.type === 'blank' || right.type === 'blank') {
      const other = left.type === 'blank' ? right : left;
      if (op === '=') return { type: 'boolean', cols, render: (r) => `(${other.render(r)} IS NULL)` };
      if (op === '<>') return { type: 'boolean', cols, render: (r) => `(${other.render(r)} IS NOT NULL)` };
    }
    const lt = left.type;
    const rt = right.type;
    const compatible =
      lt === rt ||
      lt === 'any' ||
      rt === 'any' ||
      lt === 'blank' ||
      rt === 'blank' ||
      (lt === 'date' && rt === 'text' && right.nonNull) ||
      (rt === 'date' && lt === 'text' && left.nonNull) ||
      ((lt === 'boolean' || lt === 'number') && (rt === 'boolean' || rt === 'number'));
    if (!compatible) {
      throw new MeasureError('incompatibleTypes', node.span, { left: lt, right: rt });
    }
    // T22: teks yang dibandingkan dengan tanggal harus berupa tanggal yang sah (yyyy-mm-dd); selain itu
    // DuckDB baru menolaknya saat query dijalankan dengan galat mentah.
    for (const [d, x] of [[left, right], [right, left]] as const) {
      if (d.type === 'date' && x.type === 'text' && x.textLiteral !== undefined && !DATE_TEXT.test(x.textLiteral)) {
        throw new MeasureError('invalidDateText', node.span, { value: x.textLiteral });
      }
    }
    const castBool = (f: Frag, other: Frag): Frag =>
      f.type === 'boolean' && other.type === 'number'
        ? { ...f, render: (r) => `CAST(${f.render(r)} AS INTEGER)` }
        : f;
    const a = castBool(left, right);
    const b = castBool(right, left);
    return { type: 'boolean', cols, render: (r) => `(${a.render(r)} ${op} ${b.render(r)})` };
  }

  private inNode(node: NodeOf<'in'>, env: Env): Frag {
    const operand = this.node(node.operand, env);
    if (node.list.length === 0) return constFrag('FALSE', 'boolean');
    const items = node.list.map((item) => this.node(item, env));
    const hasBlank = items.some((i) => i.type === 'blank');
    const values = items.filter((i) => i.type !== 'blank');
    const cols = mergeCols(operand, ...items);
    return {
      type: 'boolean',
      cols,
      render: (r) => {
        const x = operand.render(r);
        const parts: string[] = [];
        if (values.length) parts.push(`${x} IN (${values.map((v) => v.render(r)).join(', ')})`);
        if (hasBlank) parts.push(`${x} IS NULL`);
        return `(${parts.join(' OR ')})`;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Fungsi

  private arity(node: NodeOf<'call'>, min: number, max: number): void {
    const n = node.args.length;
    if (n < min || n > max) {
      throw new MeasureError('wrongArgCount', node.span, {
        name: node.name,
        min,
        max: Number.isFinite(max) ? max : -1,
        found: n,
      });
    }
  }

  private requireScalar(node: NodeOf<'call'>, env: Env): asserts env is Extract<Env, { mode: 'scalar' }> {
    if (env.mode !== 'scalar') throw new MeasureError('aggregateInRowContext', node.nameSpan, { name: node.name });
  }

  private columnArg(node: NodeOf<'call'>, index: number): { table: TableMeta; column: string; type: ValueType } {
    const arg = node.args[index]!;
    if (arg.type !== 'column') throw new MeasureError('expectedColumn', arg.span, { name: node.name });
    return this.resolveColumn(arg);
  }

  /** Argumen terakhir PERCENTILE.INC dan PERCENTILEX.INC: angka tetap dari 0 sampai 1. */
  private percentileShare(node: NodeOf<'call'>): number {
    const arg = node.args.at(-1);
    if (node.args.length < 2 || arg?.type !== 'number' || arg.value < 0 || arg.value > 1) throw new MeasureError('percentileShare', arg?.span ?? node.span, { name: node.name });
    return arg.value;
  }

  private makeAtom(
    homeTableId: string,
    agg: AggKind,
    value: Frag | null,
    env: Env,
    type: ValueType,
    extra: { rowFilter?: Frag; layers?: ContextLayer[]; span?: Span } = {},
  ): Frag {
    if (env.mode !== 'scalar') throw new Error('atom di luar konteks skalar');
    const layers = extra.layers ?? env.layers;
    // USERELATIONSHIP: atom dihitung dengan graf relasi efektifnya; jalur filter harus tetap unik.
    const rels = effectiveRelationships(this.model.relationships, layers);
    const graph = rels ? new ModelGraph(this.model.tables, rels) : this.graph;
    if (rels) {
      const target = ambiguousTarget(homeTableId, rels);
      if (target) {
        throw new MeasureError('useRelationshipAmbiguous', extra.span ?? { start: 0, end: 0 }, {
          table: this.graph.table(target)?.name ?? '',
          home: this.graph.table(homeTableId)?.name ?? '',
        });
      }
    }
    // Filter tabel FILTER(Fakta, …) di DAX ikut memfilter dimensi lewat tabel yang diperluas;
    // perilaku itu belum didukung, sehingga ditolak dengan galat yang jelas (bukan angka berbeda).
    for (const layer of layers) {
      for (const f of layer.filters) {
        if (f.tableFilter && f.tableId !== homeTableId && graph.canReach(f.tableId, homeTableId)) {
          throw new MeasureError('tableFilterOnDimension', extra.span ?? { start: 0, end: 0 }, {
            table: this.graph.table(f.tableId)?.name ?? '',
            home: this.graph.table(homeTableId)?.name ?? '',
          });
        }
      }
    }
    const signature = JSON.stringify([
      homeTableId,
      agg,
      value ? value.render(CANONICAL) : null,
      extra.rowFilter ? extra.rowFilter.render(CANONICAL) : null,
      layersSignature(layers),
    ]);
    let atom = this.atomsBySignature.get(signature);
    if (!atom) {
      atom = {
        id: `a${this.atomsBySignature.size}`,
        homeTableId,
        agg,
        value,
        ...(extra.rowFilter ? { rowFilter: extra.rowFilter } : {}),
        layers,
        type,
        signature,
      };
      this.atomsBySignature.set(signature, atom);
      this.atomsById.set(atom.id, atom);
    }
    this.usedAtoms?.add(atom.id);
    const id = atom.id;
    return { type, cols: [], render: (r) => r.atom(id) };
  }

  private call(node: NodeOf<'call'>, env: Env): Frag {
    const name = node.name;

    // Persentil: argumen terakhir adalah bagian 0..1 yang tetap; sisanya sama dengan agregasi biasa.
    const share = name === 'PERCENTILE.INC' || name === 'PERCENTILEX.INC' ? this.percentileShare(node) : null;
    if (name in SIMPLE_AGGS || name === 'PERCENTILE.INC') {
      if ((name === 'MIN' || name === 'MAX') && node.args.length === 2) {
        return this.scalarFunction(node, env);
      }
      this.requireScalar(node, env);
      this.arity(node, share === null ? 1 : 2, share === null ? 1 : 2);
      const { table, column, type } = this.columnArg(node, 0);
      const agg: AggKind = share === null ? SIMPLE_AGGS[name]! : `percentile:${share}`;
      if (isNumericAgg(agg) && type !== 'number' && type !== 'any') {
        throw new MeasureError('expectedNumeric', node.args[0]!.span, { name });
      }
      const value = this.colFrag(table.id, column, type);
      const resultType: ValueType = agg === 'min' || agg === 'max' ? type : 'number';
      return this.makeAtom(table.id, agg, value, env, resultType, { span: node.span });
    }

    if (name === 'COUNTROWS') {
      this.requireScalar(node, env);
      this.arity(node, 1, 1);
      return this.countRows(node.args[0]!, node, env);
    }

    if (name in ITERATORS || name === 'PERCENTILEX.INC') {
      this.requireScalar(node, env);
      this.arity(node, share === null ? 2 : 3, share === null ? 2 : 3);
      const agg: AggKind = share === null ? ITERATORS[name]! : `percentile:${share}`;
      const transition = this.transitionSource(node.args[0]!, env);
      if (transition) return this.iterateColumn(transition, agg, node.args[1]!, env, node);
      const source = this.iterTable(node.args[0]!, node.name, env);
      let value = this.node(node.args[1]!, this.rowEnv(source.tableId, true, env));
      if (isNumericAgg(agg)) value = this.toNumber(value, node.args[1]!.span);
      const resultType: ValueType = agg === 'min' || agg === 'max' ? value.type : 'number';
      return this.makeAtom(source.tableId, agg, value, env, resultType, { rowFilter: source.rowFilter, layers: source.layers, span: node.span });
    }

    if (name === 'RELATED') {
      this.arity(node, 1, 1);
      if (env.mode !== 'row' || !env.allowRelated) {
        throw new MeasureError('columnOutsideRowContext', node.span, { column: 'RELATED' });
      }
      const { table, column, type } = this.columnArg(node, 0);
      if (!this.graph.canReach(env.tableId, table.id)) {
        throw new MeasureError('relatedNotReachable', node.span, {
          table: table.name,
          from: this.graph.table(env.tableId)?.name ?? '',
        });
      }
      return this.colFrag(table.id, column, type);
    }

    if (name === 'CALCULATE') {
      this.requireScalar(node, env);
      this.arity(node, 1, Infinity);
      const layer = this.newLayer();
      for (const arg of node.args.slice(1)) this.filterArgument(arg, layer, env);
      return this.node(node.args[0]!, { ...env, layers: [...env.layers, layer] });
    }

    if (name === 'TOTALYTD' || name === 'TOTALQTD' || name === 'TOTALMTD') {
      this.requireScalar(node, env);
      this.arity(node, 2, name === 'TOTALYTD' ? 4 : 3);
      const period = name === 'TOTALYTD' ? 'year' : name === 'TOTALQTD' ? 'quarter' : 'month';
      // Argumen ketiga TOTALYTD berupa teks = tanggal akhir tahun (sama dengan DAX).
      let filterArg: Node | undefined = node.args[2];
      let yearEndArg: Node | undefined = node.args[3];
      if (name === 'TOTALYTD' && node.args.length === 3 && filterArg?.type === 'string') {
        yearEndArg = filterArg;
        filterArg = undefined;
      }
      const dates = this.datesArgument(node.args[1]!, name, env);
      const yearEnd = yearEndArg ? this.yearEndArg(yearEndArg, env) : undefined;
      const layer = this.newLayer();
      this.addDynamic(layer, dates, { kind: 'toDate', period, input: dates.set, ...(yearEnd ? { yearEnd } : {}) });
      if (filterArg) this.filterArgument(filterArg, layer, env);
      return this.node(node.args[0]!, { ...env, layers: [...env.layers, layer] });
    }

    if (SINGLE_DATE_FUNCTIONS.has(name)) {
      this.requireScalar(node, env);
      const isEdge = name === 'FIRSTDATE' || name === 'LASTDATE';
      if (isEdge) this.arity(node, 1, 1);
      // STARTOF…/ENDOF… sebagai nilai: tanggal tunggal himpunan periodenya.
      const dates = isEdge ? this.datesArgument(node.args[0]!, name, env) : this.timeTable(node, env);
      const agg = name === 'LASTDATE' ? 'max' : 'min';
      const value = this.colFrag(dates.col.tableId, dates.col.column, 'date');
      if (isEdge && dates.set.kind === 'visible') return this.makeAtom(dates.col.tableId, agg, value, env, 'date', { span: node.span });
      // Tanggal pertama/terakhir himpunan turunan: MIN/MAX kolom di bawah filter himpunan itu,
      // dengan filter lain pada tabel tanggal dihapus agar hasilnya persis batas himpunan.
      const layer = this.newLayer();
      layer.removals.push({ kind: 'table', tableId: dates.col.tableId });
      this.addDynamic(layer, dates, dates.set, false);
      return this.makeAtom(dates.col.tableId, agg, value, env, 'date', { layers: [...env.layers, layer], span: node.span });
    }

    if (name === 'SELECTEDVALUE' || name === 'HASONEVALUE' || name === 'VALUES' || name === 'DISTINCT') {
      this.requireScalar(node, env);
      this.arity(node, 1, name === 'SELECTEDVALUE' ? 2 : 1);
      const { table, column, type } = this.columnArg(node, 0);
      const value = this.colFrag(table.id, column, type);
      // Jumlah nilai terlihat (BLANK dihitung sebagai satu nilai, sama dengan VALUES di DAX).
      const count = this.makeAtom(table.id, 'distinctcount', value, env, 'number', { span: node.span });
      if (name === 'HASONEVALUE') {
        return { type: 'boolean', cols: [], render: (r) => `COALESCE(${count.render(r)} = 1, FALSE)` };
      }
      const only = this.makeAtom(table.id, 'min', value, env, type, { span: node.span });
      if (name === 'SELECTEDVALUE') {
        const alt = node.args[1] ? this.node(node.args[1], env) : NULL_FRAG;
        const { frags, type: unified } = this.unify([only, alt]);
        const [o, a] = frags as [Frag, Frag];
        return { type: unified, cols: [], render: (r) => `(CASE WHEN ${count.render(r)} = 1 THEN ${o.render(r)} ELSE ${a.render(r)} END)` };
      }
      // VALUES sebagai nilai tunggal: lebih dari satu nilai adalah galat saat dijalankan (seperti DAX).
      return {
        type,
        cols: [],
        render: (r) =>
          `(CASE WHEN ${count.render(r)} IS NULL THEN NULL WHEN ${count.render(r)} = 1 THEN ${only.render(r)} ELSE error('${MULTIPLE_VALUES_ERROR}') END)`,
      };
    }

    if (TIME_TABLE_FUNCTIONS.has(name)) {
      throw new MeasureError('tableFunctionAsValue', node.nameSpan, { name });
    }

    if (name === 'CALCULATETABLE') {
      throw new MeasureError('tableExpressionAsValue', node.nameSpan, { name });
    }

    if (TABLE_ONLY_FUNCTIONS.has(name)) {
      throw new MeasureError('invalidFilterArgument', node.nameSpan, { name });
    }

    return this.scalarFunction(node, env);
  }

  private newLayer(): ContextLayer {
    return { removals: [], filters: [], dynamics: [], retains: [] };
  }

  /** COUNTROWS atas tabel, FILTER, ALL, VALUES/DISTINCT, atau fungsi tabel tanggal. */
  private countRows(argIn: Node, node: NodeOf<'call'>, envIn: Env): Frag {
    const { node: arg, env } = this.derefTable(argIn, envIn);
    // COUNTROWS(FILTER(VALUES(T[c]), kondisi)): jumlah nilai yang lolos kondisi (context transition).
    if (arg.type === 'call' && arg.name === 'FILTER') {
      const transition = this.transitionSource(arg, env);
      if (transition) return this.iterateColumn(transition, 'count', null, env, node);
    }
    if (arg.type === 'call' && arg.name === 'CALCULATETABLE') {
      const { inner } = this.calculateTableLayer(arg, env);
      return this.countRows(arg.args[0]!, node, inner);
    }
    if (arg.type === 'call' && (arg.name === 'VALUES' || arg.name === 'DISTINCT')) {
      this.arity(arg, 1, 1);
      const { table, column, type } = this.columnArg(arg, 0);
      return this.makeAtom(table.id, 'distinctcount', this.colFrag(table.id, column, type), env, 'number', { span: node.span });
    }
    if (arg.type === 'call' && TIME_TABLE_FUNCTIONS.has(arg.name)) {
      if (env.mode !== 'scalar') throw new MeasureError('aggregateInRowContext', node.nameSpan, { name: node.name });
      const dates = this.timeTable(arg, env);
      const layer = this.newLayer();
      layer.removals.push({ kind: 'table', tableId: dates.col.tableId });
      this.addDynamic(layer, dates, dates.set, false);
      const value = this.colFrag(dates.col.tableId, dates.col.column, 'date');
      return this.makeAtom(dates.col.tableId, 'distinctcountnoblank', value, env, 'number', { layers: [...env.layers, layer], span: node.span });
    }
    const source = this.iterTable(arg, node.name, env);
    return this.makeAtom(source.tableId, 'countrows', null, env, 'number', { rowFilter: source.rowFilter, layers: source.layers, span: node.span });
  }

  /**
   * Sumber iterasi dengan *context transition*: `VALUES(T[c])`, `DISTINCT(T[c])`, atau `ALL(T[c])`,
   * opsional dibungkus `FILTER(…, kondisi)`. Null bila argumen bukan bentuk ini.
   */
  private transitionSource(argIn: Node, envIn: Env): { col: ColRef; domain: 'visible' | 'all'; conds: Array<{ node: Node; env: Env }> } | null {
    const { node: arg, env } = this.derefTable(argIn, envIn);
    if (arg.type !== 'call') return null;
    if (arg.name === 'FILTER' && arg.args.length === 2) {
      const inner = this.transitionSource(arg.args[0]!, env);
      return inner ? { ...inner, conds: [...inner.conds, { node: arg.args[1]!, env }] } : null;
    }
    const single = arg.args.length === 1 && arg.args[0]!.type === 'column' ? (arg.args[0] as NodeOf<'column'>) : null;
    if (!single || !(arg.name === 'VALUES' || arg.name === 'DISTINCT' || arg.name === 'ALL')) return null;
    const { table, column } = this.resolveColumn(single);
    return { col: { tableId: table.id, column }, domain: arg.name === 'ALL' ? 'all' : 'visible', conds: [] };
  }

  /**
   * Iterasi atas nilai satu kolom dengan *context transition*: ekspresi (boleh memakai measure dan
   * agregasi) dievaluasi untuk setiap nilai kolom dengan kolom itu difilter pada nilai tersebut, lalu
   * diagregasi. Domainnya persis seperti DAX: semua nilai yang terlihat (termasuk yang ekspresinya
   * BLANK dan baris BLANK untuk baris fakta yatim), lihat planner.
   */
  private iterateColumn(src: { col: ColRef; domain: 'visible' | 'all'; conds: Array<{ node: Node; env: Env }> }, agg: AggKind, valueNode: Node | null, env: Env, node: NodeOf<'call'>): Frag {
    if (env.mode !== 'scalar') throw new MeasureError('aggregateInRowContext', node.nameSpan, { name: node.name });
    const transition: ContextLayer = { removals: [], filters: [], transition: src.col };
    const tEnv: Env = { mode: 'scalar', layers: [...env.layers, transition], stack: env.stack, vars: env.vars, iterCol: src.col };
    const saved = this.usedAtoms;
    const used = new Set<string>();
    this.usedAtoms = used;
    let frag: Frag;
    try {
      const conds = src.conds.map((c) => this.toBoolean(this.node(c.node, { ...tEnv, vars: c.env.vars }), c.node.span));
      let value = valueNode ? this.node(valueNode, tEnv) : constFrag('1', 'number');
      if (valueNode && isNumericAgg(agg)) value = this.toNumber(value, valueNode.span);
      const v = value;
      frag = conds.length
        ? { type: v.type, cols: mergeCols(v, ...conds), render: (r) => `(CASE WHEN ${conds.map((c) => `COALESCE(${c.render(r)}, FALSE)`).join(' AND ')} THEN ${v.render(r)} END)` }
        : v;
    } finally {
      this.usedAtoms = saved;
    }
    const all = [...used].map((id) => this.atomsById.get(id)!);
    // Atom yang lapisannya tidak diawali lapisan iterasi ini berasal dari konteks luar (variabel).
    // Dibandingkan lewat tanda tangan karena atom dengan konteks sama dipakai ulang dari cache.
    const prefix = layersSignature(tEnv.layers);
    const inside = (a: Atom) => a.layers.length >= tEnv.layers.length && layersSignature(a.layers.slice(0, tEnv.layers.length)) === prefix;
    const atoms = all.filter(inside);
    const outer = all.filter((a) => !inside(a));
    if (atoms.some((a) => a.iter)) throw new MeasureError('nestedContextTransition', node.span);
    const type: ValueType = agg === 'min' || agg === 'max' ? frag.type : 'number';
    const signature = JSON.stringify(['iter', src.col.tableId, src.col.column, src.domain, agg, frag.render(CANONICAL), layersSignature(env.layers)]);
    let atom = this.atomsBySignature.get(signature);
    if (!atom) {
      atom = {
        id: `a${this.atomsBySignature.size}`,
        homeTableId: src.col.tableId,
        agg,
        value: null,
        layers: env.layers,
        type,
        signature,
        iter: { col: src.col, domain: src.domain, frag, atoms, outer },
      };
      this.atomsBySignature.set(signature, atom);
      this.atomsById.set(atom.id, atom);
    }
    this.usedAtoms?.add(atom.id);
    const id = atom.id;
    return { type, cols: [], render: (r) => r.atom(id) };
  }

  /**
   * Argumen tabel iterator/COUNTROWS: `T`, `ALL(T)`, `FILTER(T | ALL(T), kondisi)`.
   * Iterasi atas VALUES atau himpunan tanggal membutuhkan *context transition* dan ditolak.
   */
  private iterTable(argIn: Node, fnName: string, envIn: Env): { tableId: string; rowFilter?: Frag; layers?: ContextLayer[] } {
    const { node: arg, env } = this.derefTable(argIn, envIn);
    if (env.mode !== 'scalar') throw new Error('iterator di luar konteks skalar');
    if (arg.type === 'table') return { tableId: this.resolveTable(arg.table, arg.span).id };
    if (arg.type === 'call' && arg.name === 'CALCULATETABLE') {
      // Tabel dievaluasi di konteks yang diubah filter CALCULATETABLE; ekspresi baris iterator
      // hanya membaca kolom baris, sehingga hasilnya sama dengan CALCULATE di luar agregasi.
      const { inner } = this.calculateTableLayer(arg, env);
      const source = this.iterTable(arg.args[0]!, fnName, inner);
      return { ...source, layers: source.layers ?? (inner.mode === 'scalar' ? inner.layers : undefined) };
    }
    if (arg.type === 'call' && (arg.name === 'ALL' || arg.name === 'REMOVEFILTERS') && arg.args.length === 1 && arg.args[0]!.type === 'table') {
      const table = this.resolveTable(arg.args[0]!.table, arg.args[0]!.span);
      const layer = this.newLayer();
      layer.removals.push({ kind: 'table', tableId: table.id });
      return { tableId: table.id, layers: [...env.layers, layer] };
    }
    if (arg.type === 'call' && arg.name === 'FILTER') {
      this.arity(arg, 2, 2);
      const inner = this.iterTable(arg.args[0]!, fnName, env);
      const cond = this.toBoolean(this.node(arg.args[1]!, this.rowEnv(inner.tableId, true, env)), arg.args[1]!.span);
      const rowFilter: Frag = inner.rowFilter
        ? { type: 'boolean', cols: mergeCols(inner.rowFilter, cond), render: (r) => `(${inner.rowFilter!.render(r)} AND COALESCE(${cond.render(r)}, FALSE))` }
        : { type: 'boolean', cols: cond.cols, render: (r) => `COALESCE(${cond.render(r)}, FALSE)` };
      return { ...inner, rowFilter };
    }
    if (arg.type === 'call' && (arg.name === 'VALUES' || arg.name === 'DISTINCT' || TIME_TABLE_FUNCTIONS.has(arg.name) || arg.name === 'ALLSELECTED')) {
      throw new MeasureError('iteratorTableUnsupported', arg.span, { name: fnName, table: arg.name });
    }
    throw new MeasureError('expectedTable', arg.span, { name: fnName });
  }

  // ---------------------------------------------------------------------------
  // Time intelligence

  /** Kolom tanggal yang dipakai fungsi tanggal (tipe DATE/TIMESTAMP). */
  private dateColumn(node: Node, fnName: string): { col: ColRef; table: TableMeta } {
    if (node.type !== 'column') throw new MeasureError('expectedColumn', node.span, { name: fnName });
    const { table, column, type } = this.resolveColumn(node);
    if (type !== 'date') throw new MeasureError('tiNeedsDateColumn', node.span, { name: fnName, column: columnRefText(table.name, column) });
    return { col: { tableId: table.id, column }, table };
  }

  /** Argumen `dates`: kolom tanggal (nilai terlihat di konteks) atau fungsi tabel tanggal bertingkat. */
  private datesArgument(nodeIn: Node, fnName: string, envIn: Env): { col: ColRef; set: SetExpr } {
    const { node, env } = this.derefTable(nodeIn, envIn);
    if (node.type === 'call' && TIME_TABLE_FUNCTIONS.has(node.name)) return this.timeTable(node, env);
    const { col } = this.dateColumn(node, fnName);
    return { col, set: { kind: 'visible' } };
  }

  private constInt(node: Node, fnName: string, env?: Env): number {
    // Variabel yang berisi konstanta (VAR n = -1) diperlakukan sama dengan literalnya.
    const binding = node.type === 'table' ? env?.vars?.get(node.table.toLowerCase()) : undefined;
    if (binding && !binding.isTable) return this.constInt(binding.node, fnName, binding.env);
    let n: number | null = null;
    if (node.type === 'number') n = node.value;
    else if (node.type === 'unary' && node.op !== 'NOT' && node.operand.type === 'number') {
      n = node.op === '-' ? -node.operand.value : node.operand.value;
    }
    if (n === null || !Number.isInteger(n)) throw new MeasureError('tiConstantRequired', node.span, { name: fnName });
    return n;
  }

  private intervalArg(node: Node, fnName: string, allowDay = true): Interval {
    const key = node.type === 'table' ? node.table.toUpperCase() : node.type === 'string' ? node.value.toUpperCase() : '';
    const interval = INTERVALS[key];
    if (!interval || (!allowDay && interval === 'day')) {
      throw new MeasureError('tiInvalidInterval', node.span, { name: fnName, allowed: allowDay ? 'DAY, MONTH, QUARTER, YEAR' : 'MONTH, QUARTER, YEAR' });
    }
    return interval;
  }

  private yearEndArg(node: Node, env?: Env): { month: number; day: number } {
    const binding = node.type === 'table' ? env?.vars?.get(node.table.toLowerCase()) : undefined;
    if (binding && !binding.isTable) return this.yearEndArg(binding.node, binding.env);
    const parsed = node.type === 'string' ? parseYearEnd(node.value) : null;
    if (!parsed) throw new MeasureError('tiInvalidYearEnd', node.span);
    return parsed;
  }

  /**
   * Batas tanggal DATESBETWEEN/DATESINPERIOD. Dievaluasi di konteks luar CALCULATE; hanya
   * konstanta dan MIN/MAX/FIRSTDATE/LASTDATE kolom tanggal yang sama yang didukung, karena
   * nilainya dihitung dari himpunan tanggal yang terlihat per baris visual.
   */
  private anchorArg(node: Node, env: Env, col: ColRef, fnName: string): AnchorExpr {
    if (env.mode !== 'scalar') throw new Error('anchor di luar konteks skalar');
    const saved = this.usedAtoms;
    const used = new Set<string>();
    this.usedAtoms = used;
    let frag: Frag;
    try {
      frag = this.node(node, env);
    } finally {
      this.usedAtoms = saved;
    }
    if (frag.type !== 'date' && frag.type !== 'blank' && frag.type !== 'any' && !(frag.type === 'text' && frag.nonNull)) {
      throw new MeasureError('incompatibleTypes', node.span, { left: 'date', right: frag.type });
    }
    const outer = layersSignature(env.layers);
    const atoms: Record<string, 'lo' | 'hi'> = {};
    for (const id of used) {
      const atom = this.atomsById.get(id)!;
      const sameColumn =
        atom.homeTableId === col.tableId &&
        !atom.rowFilter &&
        atom.value?.cols.length === 1 &&
        atom.value.cols[0]!.column === col.column &&
        atom.value.render(CANONICAL) === CANONICAL.col(col);
      if (!sameColumn || (atom.agg !== 'min' && atom.agg !== 'max') || layersSignature(atom.layers) !== outer) {
        throw new MeasureError('tiAnchorUnsupported', node.span, { name: fnName, column: columnRefText(this.graph.table(col.tableId)?.name ?? '', col.column) });
      }
      atoms[id] = atom.agg === 'min' ? 'lo' : 'hi';
    }
    const base = frag;
    const asDate: Frag = base.type === 'text' ? { ...base, render: (r) => `CAST(${base.render(r)} AS DATE)` } : base;
    return { frag: asDate, atoms };
  }

  /** Fungsi tabel tanggal → himpunan dinamis atas kolom tanggalnya. */
  private timeTable(node: NodeOf<'call'>, env: Env): { col: ColRef; set: SetExpr } {
    const name = node.name;
    const a = node.args;
    switch (name) {
      case 'DATESYTD':
      case 'DATESQTD':
      case 'DATESMTD': {
        this.arity(node, 1, name === 'DATESYTD' ? 2 : 1);
        const d = this.datesArgument(a[0]!, name, env);
        const period = name === 'DATESYTD' ? 'year' : name === 'DATESQTD' ? 'quarter' : 'month';
        const yearEnd = a[1] ? this.yearEndArg(a[1], env) : undefined;
        return { col: d.col, set: { kind: 'toDate', period, input: d.set, ...(yearEnd ? { yearEnd } : {}) } };
      }
      case 'SAMEPERIODLASTYEAR': {
        this.arity(node, 1, 1);
        const d = this.datesArgument(a[0]!, name, env);
        return { col: d.col, set: { kind: 'shift', input: d.set, n: -1, interval: 'year' } };
      }
      case 'DATEADD': {
        this.arity(node, 3, 3);
        const d = this.datesArgument(a[0]!, name, env);
        return { col: d.col, set: { kind: 'shift', input: d.set, n: this.constInt(a[1]!, name, env), interval: this.intervalArg(a[2]!, name) } };
      }
      case 'PARALLELPERIOD': {
        this.arity(node, 3, 3);
        const d = this.datesArgument(a[0]!, name, env);
        const interval = this.intervalArg(a[2]!, name, false) as Exclude<Interval, 'day'>;
        return { col: d.col, set: { kind: 'parallel', input: d.set, n: this.constInt(a[1]!, name, env), interval } };
      }
      case 'PREVIOUSDAY':
      case 'PREVIOUSMONTH':
      case 'PREVIOUSQUARTER':
      case 'PREVIOUSYEAR': {
        this.arity(node, 1, name === 'PREVIOUSYEAR' ? 2 : 1);
        const d = this.datesArgument(a[0]!, name, env);
        const interval = INTERVALS[name.slice('PREVIOUS'.length)]!;
        const yearEnd = a[1] ? this.yearEndArg(a[1], env) : undefined;
        return { col: d.col, set: { kind: 'previous', input: d.set, interval, ...(yearEnd ? { yearEnd } : {}) } };
      }
      case 'DATESBETWEEN': {
        this.arity(node, 3, 3);
        const { col } = this.dateColumn(a[0]!, name);
        return { col, set: { kind: 'between', start: this.anchorArg(a[1]!, env, col, name), end: this.anchorArg(a[2]!, env, col, name) } };
      }
      case 'DATESINPERIOD': {
        this.arity(node, 4, 4);
        const { col } = this.dateColumn(a[0]!, name);
        return {
          col,
          set: { kind: 'inPeriod', start: this.anchorArg(a[1]!, env, col, name), n: this.constInt(a[2]!, name, env), interval: this.intervalArg(a[3]!, name) },
        };
      }
      case 'FIRSTDATE':
      case 'LASTDATE': {
        this.arity(node, 1, 1);
        const d = this.datesArgument(a[0]!, name, env);
        return { col: d.col, set: { kind: 'edge', which: name === 'FIRSTDATE' ? 'first' : 'last', input: d.set } };
      }
      case 'STARTOFMONTH':
      case 'STARTOFQUARTER':
      case 'STARTOFYEAR':
      case 'ENDOFMONTH':
      case 'ENDOFQUARTER':
      case 'ENDOFYEAR': {
        const isYear = name.endsWith('YEAR');
        this.arity(node, 1, isYear ? 2 : 1);
        const d = this.datesArgument(a[0]!, name, env);
        const period = isYear ? 'year' : name.endsWith('QUARTER') ? 'quarter' : 'month';
        const yearEnd = a[1] ? this.yearEndArg(a[1], env) : undefined;
        return { col: d.col, set: { kind: 'periodEdge', which: name.startsWith('START') ? 'start' : 'end', period, input: d.set, ...(yearEnd ? { yearEnd } : {}) } };
      }
      case 'NEXTDAY':
      case 'NEXTMONTH':
      case 'NEXTQUARTER':
      case 'NEXTYEAR': {
        this.arity(node, 1, name === 'NEXTYEAR' ? 2 : 1);
        const d = this.datesArgument(a[0]!, name, env);
        const interval = INTERVALS[name.slice('NEXT'.length)]!;
        const yearEnd = a[1] ? this.yearEndArg(a[1], env) : undefined;
        return { col: d.col, set: { kind: 'next', interval, input: d.set, ...(yearEnd ? { yearEnd } : {}) } };
      }
      default:
        throw new MeasureError('unknownFunction', node.nameSpan, { name });
    }
  }

  /**
   * Apakah filter pada kolom ini menghapus filter seluruh tabelnya (perilaku tabel tanggal DAX):
   * kolom tanggal tabel yang ditandai sebagai tabel tanggal, atau kolom bertipe tanggal yang menjadi
   * kunci sisi one sebuah relasi aktif.
   */
  isDateTableColumn(col: ColRef): boolean {
    const table = this.graph.table(col.tableId);
    if (!table) return false;
    if (table.dateTable?.column === col.column) return true;
    const meta = table.columns.find((c) => c.name === col.column);
    if (!meta || (meta.dataType !== 'date' && meta.dataType !== 'datetime')) return false;
    return this.model.relationships.some((r) => r.active && r.toTableId === col.tableId && r.toColumn === col.column);
  }

  /** Menambah filter dinamis ke lapisan beserta penghapusan filter yang menyertainya. */
  private addDynamic(layer: ContextLayer, target: { col: ColRef }, set: SetExpr, implicitRemoval = true, isDate = true, baseLayers?: ContextLayer[]): void {
    if (implicitRemoval && isDate && this.isDateTableColumn(target.col)) {
      layer.removals.push({ kind: 'table', tableId: target.col.tableId });
    }
    const base = baseLayers?.length ? baseLayers : undefined;
    const signature = JSON.stringify([target.col.tableId, target.col.column, isDate, setSignature(set), ...(base ? [layersSignature(base)] : [])]);
    (layer.dynamics ??= []).push({ col: target.col, isDate, set, signature, ...(base ? { baseLayers: base } : {}) });
  }

  /** Lapisan filter CALCULATETABLE (argumen filter dievaluasi di konteks luar, seperti CALCULATE). */
  private calculateTableLayer(node: NodeOf<'call'>, env: Env): { layer: ContextLayer; inner: Env } {
    if (env.mode !== 'scalar') throw new MeasureError('aggregateInRowContext', node.nameSpan, { name: node.name });
    this.arity(node, 1, Infinity);
    const layer = this.newLayer();
    for (const arg of node.args.slice(1)) this.filterArgument(arg, layer, env);
    return { layer, inner: { ...env, layers: [...env.layers, layer] } };
  }

  /**
   * CALCULATETABLE sebagai argumen filter CALCULATE. Didukung bila tabelnya berupa nilai satu kolom
   * yang dapat dinyatakan sebagai himpunan: VALUES/DISTINCT dan fungsi tabel tanggal (boleh bertingkat
   * dengan CALCULATETABLE lain). Himpunan dihitung di konteks luar yang diubah filter CALCULATETABLE.
   */
  private calculateTableFilter(node: NodeOf<'call'>, layer: ContextLayer, env: Env, base: ContextLayer[] = []): void {
    const { layer: sub, inner } = this.calculateTableLayer(node, env);
    const { node: table, env: tableEnv } = this.derefTable(node.args[0]!, inner);
    const layers = [...base, sub];
    if (table.type === 'call' && table.name === 'CALCULATETABLE') return this.calculateTableFilter(table, layer, tableEnv, layers);
    if (table.type === 'call' && (table.name === 'VALUES' || table.name === 'DISTINCT')) {
      this.arity(table, 1, 1);
      const { table: t, column } = this.columnArg(table, 0);
      this.addDynamic(layer, { col: { tableId: t.id, column } }, { kind: 'visible' }, false, false, layers);
      return;
    }
    if (table.type === 'call' && TIME_TABLE_FUNCTIONS.has(table.name)) {
      const dates = this.timeTable(table, tableEnv);
      this.addDynamic(layer, dates, dates.set, true, true, layers);
      return;
    }
    throw new MeasureError('calculateTableFilterUnsupported', node.span, { table: table.type === 'call' ? `${table.name}(…)` : table.type === 'table' ? table.table : '…' });
  }

  /** Menerjemahkan argumen filter CALCULATE ke lapisan konteks. */
  private filterArgument(argIn: Node, layer: ContextLayer, envIn: Env): void {
    const { node: arg, env } = this.derefTable(argIn, envIn);
    if (arg.type === 'call' && (arg.name === 'ALL' || arg.name === 'REMOVEFILTERS')) {
      if (arg.args.length === 0) {
        layer.removals.push({ kind: 'all' });
        return;
      }
      const first = arg.args[0]!;
      if (first.type === 'table') {
        if (arg.args.length > 1) throw new MeasureError('invalidFilterArgument', arg.span, { name: arg.name });
        const table = this.resolveTable(first.table, first.span);
        layer.removals.push({ kind: 'table', tableId: table.id });
        return;
      }
      layer.removals.push({ kind: 'columns', cols: this.sameTableColumns(arg) });
      return;
    }
    if (arg.type === 'call' && arg.name === 'CALCULATETABLE') {
      this.calculateTableFilter(arg, layer, env);
      return;
    }
    if (arg.type === 'call' && arg.name === 'USERELATIONSHIP') {
      this.arity(arg, 2, 2);
      const [a, b] = [this.columnArg(arg, 0), this.columnArg(arg, 1)];
      const match = (r: Relationship, x: typeof a, y: typeof b) =>
        r.fromTableId === x.table.id && r.fromColumn === x.column && r.toTableId === y.table.id && r.toColumn === y.column;
      const rel = this.model.relationships.find((r) => match(r, a, b) || match(r, b, a));
      if (!rel) {
        throw new MeasureError('useRelationshipNotFound', arg.span, {
          a: columnRefText(a.table.name, a.column),
          b: columnRefText(b.table.name, b.column),
        });
      }
      (layer.useRelationships ??= []).push(rel.id);
      return;
    }
    if (arg.type === 'call' && arg.name === 'ALLEXCEPT') {
      this.arity(arg, 2, Infinity);
      const first = arg.args[0]!;
      if (first.type !== 'table') throw new MeasureError('expectedTable', first.span, { name: arg.name });
      const table = this.resolveTable(first.table, first.span);
      const keep = arg.args.slice(1).map((a) => {
        if (a.type !== 'column') throw new MeasureError('expectedColumn', a.span, { name: arg.name });
        const { table: t, column } = this.resolveColumn(a);
        if (!this.graph.canReach(table.id, t.id)) {
          throw new MeasureError('relatedNotReachable', a.span, { table: t.name, from: table.name });
        }
        return { tableId: t.id, column };
      });
      layer.removals.push({ kind: 'allExcept', tableId: table.id, keep });
      return;
    }
    if (arg.type === 'call' && arg.name === 'ALLSELECTED') {
      if (arg.args.length === 0) {
        layer.removals.push({ kind: 'selected', scope: { kind: 'all' } });
        return;
      }
      const first = arg.args[0]!;
      if (first.type === 'table') {
        if (arg.args.length > 1) throw new MeasureError('invalidFilterArgument', arg.span, { name: arg.name });
        layer.removals.push({ kind: 'selected', scope: { kind: 'table', tableId: this.resolveTable(first.table, first.span).id } });
        return;
      }
      layer.removals.push({ kind: 'selected', scope: { kind: 'columns', cols: this.sameTableColumns(arg) } });
      return;
    }
    if (arg.type === 'call' && arg.name === 'KEEPFILTERS') {
      if (arg.args.length !== 1) {
        throw new MeasureError('wrongArgCount', arg.span, { name: arg.name, min: 1, max: 1, found: arg.args.length });
      }
      const inner = arg.args[0]!;
      // FILTER sudah mempertahankan filter yang ada; KEEPFILTERS(FILTER(…)) setara dengannya.
      if (inner.type === 'call' && inner.name === 'FILTER') {
        this.filterArgument(inner, layer, env);
        return;
      }
      if (inner.type === 'call' && (TIME_TABLE_FUNCTIONS.has(inner.name) || TABLE_ONLY_FUNCTIONS.has(inner.name) || inner.name === 'VALUES' || inner.name === 'CALCULATETABLE')) {
        throw new MeasureError('invalidFilterArgument', inner.span, { name: `KEEPFILTERS(${inner.name})` });
      }
      layer.filters.push(this.booleanFilter(inner, true, env));
      return;
    }
    if (arg.type === 'call' && arg.name === 'FILTER') {
      this.arity(arg, 2, 2);
      const scope = this.filterSource(arg.args[0]!, layer, env);
      const cond = this.toBoolean(this.node(arg.args[1]!, this.rowEnv(scope.tableId, true, env)), arg.args[1]!.span);
      if (scope.columns) {
        const outside = cond.cols.find((c) => c.tableId !== scope.tableId || !scope.columns!.includes(c.column));
        if (outside) {
          throw new MeasureError('columnNotInRowContext', arg.args[1]!.span, {
            column: columnRefText(this.graph.table(outside.tableId)?.name ?? '', outside.column),
            table: scope.columns.map((c) => columnRefText(this.graph.table(scope.tableId)?.name ?? '', c)).join(', '),
          });
        }
      }
      layer.filters.push({
        tableId: scope.tableId,
        columns: [...new Set(cond.cols.filter((c) => c.tableId === scope.tableId).map((c) => c.column))],
        predicate: cond,
        keep: true,
        ...(scope.table ? { tableFilter: true } : {}),
        signature: JSON.stringify([scope.tableId, 'filter', cond.render(CANONICAL)]),
      });
      return;
    }
    if (arg.type === 'call' && (arg.name === 'VALUES' || arg.name === 'DISTINCT')) {
      this.arity(arg, 1, 1);
      const { table, column } = this.columnArg(arg, 0);
      this.addDynamic(layer, { col: { tableId: table.id, column } }, { kind: 'visible' }, false, false);
      return;
    }
    if (arg.type === 'call' && TIME_TABLE_FUNCTIONS.has(arg.name)) {
      const dates = this.timeTable(arg, env);
      this.addDynamic(layer, dates, dates.set);
      return;
    }
    if (arg.type === 'table') {
      // Tabel sebagai filter = baris yang terlihat di konteks luar (filter tabel diperluas dipertahankan).
      const table = this.resolveTable(arg.table, arg.span);
      (layer.retains ??= []).push(table.id);
      return;
    }
    const spec = this.booleanFilter(arg, false, env);
    // Filter pada kolom tanggal tabel tanggal menghapus filter lain pada tabel tanggal (DAX).
    if (spec.columns.some((c) => this.isDateTableColumn({ tableId: spec.tableId, column: c }))) {
      layer.removals.push({ kind: 'table', tableId: spec.tableId });
    }
    layer.filters.push(spec);
  }

  /** Kolom-kolom argumen ALL/ALLSELECTED yang harus berasal dari satu tabel. */
  private sameTableColumns(arg: NodeOf<'call'>): ColRef[] {
    const cols: ColRef[] = [];
    let tableId: string | null = null;
    for (const a of arg.args) {
      if (a.type !== 'column') throw new MeasureError('expectedColumn', a.span, { name: arg.name });
      const { table, column } = this.resolveColumn(a);
      if (tableId && tableId !== table.id) throw new MeasureError('filterMultipleTables', arg.span);
      tableId = table.id;
      cols.push({ tableId: table.id, column });
    }
    return cols;
  }

  /**
   * Sumber FILTER sebagai argumen CALCULATE. Mengembalikan tabel konteks baris kondisi dan,
   * untuk sumber berupa kolom, kolom yang boleh dirujuk kondisi.
   */
  private filterSource(srcIn: Node, layer: ContextLayer, envIn: Env): { tableId: string; columns?: string[]; table?: boolean } {
    const { node: src, env } = this.derefTable(srcIn, envIn);
    if (src.type === 'table') {
      const table = this.resolveTable(src.table, src.span);
      (layer.retains ??= []).push(table.id);
      return { tableId: table.id, table: true };
    }
    if (src.type === 'call' && (src.name === 'ALL' || src.name === 'REMOVEFILTERS') && src.args.length > 0) {
      const first = src.args[0]!;
      if (first.type === 'table') {
        if (src.args.length > 1) throw new MeasureError('invalidFilterArgument', src.span, { name: src.name });
        const table = this.resolveTable(first.table, first.span);
        layer.removals.push({ kind: 'table', tableId: table.id });
        return { tableId: table.id, table: true };
      }
      const cols = this.sameTableColumns(src);
      layer.removals.push({ kind: 'columns', cols });
      return { tableId: cols[0]!.tableId, columns: cols.map((c) => c.column) };
    }
    if (src.type === 'call' && (src.name === 'VALUES' || src.name === 'DISTINCT')) {
      this.arity(src, 1, 1);
      const { table, column } = this.columnArg(src, 0);
      this.addDynamic(layer, { col: { tableId: table.id, column } }, { kind: 'visible' }, false, false);
      return { tableId: table.id, columns: [column] };
    }
    if (src.type === 'call' && TIME_TABLE_FUNCTIONS.has(src.name)) {
      const dates = this.timeTable(src, env);
      this.addDynamic(layer, dates, dates.set);
      return { tableId: dates.col.tableId, columns: [dates.col.column] };
    }
    if (src.type === 'call' && src.name === 'FILTER') {
      this.arity(src, 2, 2);
      // FILTER bertingkat: kondisi dalam ditambahkan sebagai filter tersendiri (irisan).
      this.filterArgument(src, layer, env);
      const inner = this.derefTable(src.args[0]!, env);
      if (inner.node.type === 'table') return { tableId: this.resolveTable(inner.node.table, inner.node.span).id, table: true };
      return this.filterSourceShape(inner.node, inner.env);
    }
    throw new MeasureError('invalidFilterArgument', src.span, { name: 'FILTER' });
  }

  /** Bentuk sumber FILTER tanpa menambah efek ke lapisan (untuk FILTER bertingkat). */
  private filterSourceShape(srcIn: Node, envIn: Env): { tableId: string; columns?: string[]; table?: boolean } {
    const { node: src, env } = this.derefTable(srcIn, envIn);
    if (src.type === 'table') return { tableId: this.resolveTable(src.table, src.span).id, table: true };
    if (src.type === 'call' && src.args[0]?.type === 'table') return { tableId: this.resolveTable(src.args[0].table, src.args[0].span).id, table: true };
    if (src.type === 'call' && src.args[0]?.type === 'column') {
      const { table, column } = this.resolveColumn(src.args[0]);
      return { tableId: table.id, columns: [column] };
    }
    if (src.type === 'call' && src.name === 'FILTER' && src.args[0]) return this.filterSourceShape(src.args[0], env);
    throw new MeasureError('invalidFilterArgument', src.span, { name: 'FILTER' });
  }

  private booleanFilter(arg: Node, keep: boolean, env: Env): FilterSpec {
    const columnNodes: NodeOf<'column'>[] = [];
    const walk = (n: Node): void => {
      switch (n.type) {
        case 'column':
          columnNodes.push(n);
          break;
        case 'binary':
          walk(n.left);
          walk(n.right);
          break;
        case 'unary':
          walk(n.operand);
          break;
        case 'in':
          walk(n.operand);
          n.list.forEach(walk);
          break;
        case 'call':
          n.args.forEach(walk);
          break;
        case 'list':
          n.items.forEach(walk);
          break;
        default:
          break;
      }
    };
    walk(arg);
    if (columnNodes.length === 0) throw new MeasureError('filterNeedsColumn', arg.span);
    const tables = new Set(columnNodes.map((c) => this.resolveColumn(c).table.id));
    if (tables.size > 1) throw new MeasureError('filterMultipleTables', arg.span);
    const tableId = [...tables][0]!;
    const predicate = this.toBoolean(this.node(arg, this.rowEnv(tableId, false, env)), arg.span);
    const columns = [...new Set(predicate.cols.map((c) => c.column))];
    return {
      tableId,
      columns,
      predicate,
      keep,
      signature: JSON.stringify([tableId, keep, predicate.render(CANONICAL)]),
    };
  }

  private scalarFunction(node: NodeOf<'call'>, env: Env): Frag {
    const name = node.name;
    const args = (): Frag[] => node.args.map((a) => this.node(a, env));
    const num = (i: number, frags: Frag[]): Frag => this.toNumber(frags[i]!, node.args[i]!.span);

    switch (name) {
      case 'BLANK':
        this.arity(node, 0, 0);
        return NULL_FRAG;
      case 'TRUE':
      case 'FALSE':
        this.arity(node, 0, 0);
        return constFrag(name, 'boolean');
      case 'IF': {
        this.arity(node, 2, 3);
        const f = args();
        const cond = this.toBoolean(f[0]!, node.args[0]!.span);
        const { frags, type } = this.unify([f[1]!, f[2] ?? NULL_FRAG]);
        const [t, e] = frags as [Frag, Frag];
        return {
          type,
          cols: mergeCols(...f),
          render: (r) => `(CASE WHEN ${cond.render(r)} THEN ${t.render(r)} ELSE ${e.render(r)} END)`,
        };
      }
      case 'SWITCH': {
        this.arity(node, 3, Infinity);
        const f = args();
        const subject = f[0]!;
        const rest = f.slice(1);
        const elseFrag = rest.length % 2 === 1 ? rest.pop()! : NULL_FRAG;
        const conds: Frag[] = [];
        const results: Frag[] = [];
        for (let i = 0; i < rest.length; i += 2) {
          conds.push(rest[i]!);
          results.push(rest[i + 1]!);
        }
        const { frags, type } = this.unify([...results, elseFrag]);
        const elseU = frags.pop()!;
        const isTrueSwitch = node.args[0]!.type === 'boolean' || (node.args[0]!.type === 'call' && node.args[0]!.name === 'TRUE');
        return {
          type,
          cols: mergeCols(...f),
          render: (r) => {
            const whens = conds
              .map((c, i) => {
                const when = isTrueSwitch ? c.render(r) : `${subject.render(r)} = ${c.render(r)}`;
                return `WHEN ${when} THEN ${frags[i]!.render(r)}`;
              })
              .join(' ');
            return `(CASE ${whens} ELSE ${elseU.render(r)} END)`;
          },
        };
      }
      case 'DIVIDE': {
        this.arity(node, 2, 3);
        const f = args();
        const a = num(0, f);
        const b = num(1, f);
        const alt = f[2] ? num(2, f) : NULL_FRAG;
        return {
          type: 'number',
          cols: mergeCols(...f),
          render: (r) => {
            const B = b.render(r);
            return `(CASE WHEN ${B} IS NULL OR ${B} = 0 THEN ${alt.render(r)} ELSE CAST(${a.render(r)} AS DOUBLE) / ${B} END)`;
          },
        };
      }
      case 'NOT': {
        this.arity(node, 1, 1);
        const b = this.toBoolean(args()[0]!, node.args[0]!.span);
        return { type: 'boolean', cols: b.cols, render: (r) => `(NOT COALESCE(${b.render(r)}, FALSE))` };
      }
      case 'AND':
      case 'OR': {
        this.arity(node, 2, 2);
        const f = args();
        const a = this.toBoolean(f[0]!, node.args[0]!.span);
        const b = this.toBoolean(f[1]!, node.args[1]!.span);
        return {
          type: 'boolean',
          cols: mergeCols(a, b),
          render: (r) => `(COALESCE(${a.render(r)}, FALSE) ${name} COALESCE(${b.render(r)}, FALSE))`,
        };
      }
      case 'ISBLANK': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'boolean', cols: a.cols, render: (r) => `(${a.render(r)} IS NULL)` };
      }
      case 'COALESCE': {
        this.arity(node, 2, Infinity);
        const { frags, type } = this.unify(args());
        return { type, cols: mergeCols(...frags), render: (r) => `COALESCE(${frags.map((x) => x.render(r)).join(', ')})` };
      }
      case 'MIN':
      case 'MAX': {
        const f = args();
        const { frags, type } = this.unify(f);
        const fn = name === 'MIN' ? 'least' : 'greatest';
        return { type, cols: mergeCols(...f), render: (r) => `${fn}(${frags.map((x) => x.render(r)).join(', ')})` };
      }
      case 'ABS':
      case 'SQRT':
      case 'INT': {
        this.arity(node, 1, 1);
        const a = num(0, args());
        const fn = name === 'ABS' ? 'abs' : name === 'SQRT' ? 'sqrt' : 'floor';
        return { type: 'number', cols: a.cols, render: (r) => `${fn}(${a.render(r)})` };
      }
      case 'ROUND':
      case 'ROUNDUP':
      case 'ROUNDDOWN': {
        this.arity(node, 1, 2);
        const f = args();
        const a = num(0, f);
        const d = f[1] ? num(1, f) : constFrag('0', 'number');
        return {
          type: 'number',
          cols: mergeCols(...f),
          render: (r) => {
            const A = a.render(r);
            const D = d.render(r);
            // Pembulatan menjauhi nol (DAX/Excel). round(…, 9) membersihkan galat representasi
            // floating point, mis. 2.345 * 100 = 234.49999999999997.
            const scaled = `round(abs(CAST(${A} AS DOUBLE)) * power(10, ${D}), 9)`;
            const inner = name === 'ROUND' ? `floor(${scaled} + 0.5)` : name === 'ROUNDUP' ? `ceil(${scaled})` : `floor(${scaled})`;
            return `(sign(${A}) * ${inner} / power(10, ${D}))`;
          },
        };
      }
      case 'POWER': {
        this.arity(node, 2, 2);
        const f = args();
        const a = num(0, f);
        const b = num(1, f);
        return { type: 'number', cols: mergeCols(a, b), render: (r) => `power(${a.render(r)}, ${b.render(r)})` };
      }
      case 'MOD': {
        this.arity(node, 2, 2);
        const f = args();
        const a = num(0, f);
        const b = num(1, f);
        // Tanda hasil mengikuti pembagi (perilaku DAX/Excel).
        return {
          type: 'number',
          cols: mergeCols(a, b),
          render: (r) => {
            const A = a.render(r);
            const B = b.render(r);
            return `(${A} - ${B} * floor(CAST(${A} AS DOUBLE) / NULLIF(${B}, 0)))`;
          },
        };
      }
      case 'YEAR':
      case 'QUARTER':
      case 'MONTH':
      case 'DAY': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        if (a.type !== 'date' && a.type !== 'any' && a.type !== 'blank' && !(a.type === 'text' && a.nonNull)) {
          throw new MeasureError('incompatibleTypes', node.args[0]!.span, { left: 'date', right: a.type });
        }
        const fn = name.toLowerCase();
        return { type: 'number', cols: a.cols, render: (r) => `${fn}(CAST(${a.render(r)} AS DATE))` };
      }
      case 'EOMONTH':
      case 'EDATE': {
        this.arity(node, 2, 2);
        const f = args();
        const d = this.requireDate(f[0]!, node.args[0]!.span);
        const m = num(1, f);
        const shifted = (r: Resolver) => `CAST(CAST(${d.render(r)} AS DATE) + to_months(CAST(trunc(${m.render(r)}) AS INTEGER)) AS DATE)`;
        // Penjumlahan bulan DuckDB menjepit ke akhir bulan (31 Jan + 1 bulan = 29 Feb), sama dengan DAX.
        return { type: 'date', cols: mergeCols(...f), render: (r) => (name === 'EOMONTH' ? `last_day(${shifted(r)})` : shifted(r)) };
      }
      case 'DATEDIFF': {
        this.arity(node, 3, 3);
        const f = node.args.slice(0, 2).map((a) => this.node(a, env));
        const a = this.requireDate(f[0]!, node.args[0]!.span);
        const b = this.requireDate(f[1]!, node.args[1]!.span);
        const interval = this.intervalArg(node.args[2]!, name);
        // Jumlah batas interval yang dilewati (DAX dan DuckDB sama-sama menghitung batas, bukan durasi penuh).
        return {
          type: 'number',
          cols: mergeCols(a, b),
          render: (r) => `datediff('${interval}', CAST(${a.render(r)} AS DATE), CAST(${b.render(r)} AS DATE))`,
        };
      }
      case 'DATE': {
        this.arity(node, 3, 3);
        const f = args();
        const [y, m, d] = [num(0, f), num(1, f), num(2, f)];
        return {
          type: 'date',
          cols: mergeCols(y, m, d),
          render: (r) => `make_date(CAST(${y.render(r)} AS BIGINT), CAST(${m.render(r)} AS BIGINT), CAST(${d.render(r)} AS BIGINT))`,
        };
      }
      case 'CONCATENATE': {
        this.arity(node, 2, 2);
        const f = args();
        return {
          type: 'text',
          cols: mergeCols(...f),
          nonNull: true,
          render: (r) => `concat(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${f[1]!.render(r)} AS VARCHAR))`,
        };
      }
      case 'UPPER':
      case 'LOWER': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'text', cols: a.cols, render: (r) => `${name.toLowerCase()}(CAST(${a.render(r)} AS VARCHAR))` };
      }
      case 'LEN': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'number', cols: a.cols, render: (r) => `length(CAST(${a.render(r)} AS VARCHAR))` };
      }
      case 'LEFT':
      case 'RIGHT': {
        this.arity(node, 1, 2);
        const f = args();
        const n = f[1] ? num(1, f) : constFrag('1', 'number');
        const fn = name.toLowerCase();
        return {
          type: 'text',
          cols: mergeCols(...f),
          render: (r) => `${fn}(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${n.render(r)} AS BIGINT))`,
        };
      }
      case 'MID': {
        this.arity(node, 3, 3);
        const f = args();
        const start = num(1, f);
        const len = num(2, f);
        return {
          type: 'text',
          cols: mergeCols(...f),
          render: (r) => `substr(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${start.render(r)} AS BIGINT), CAST(${len.render(r)} AS BIGINT))`,
        };
      }
      case 'TRIM': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        // Seperti DAX: spasi di awal/akhir dibuang dan spasi ganda di tengah dirapatkan.
        return { type: 'text', cols: a.cols, render: (r) => `trim(regexp_replace(CAST(${a.render(r)} AS VARCHAR), ' +', ' ', 'g'))` };
      }
      case 'SUBSTITUTE': {
        this.arity(node, 3, 3);
        const f = args();
        return {
          type: 'text',
          cols: mergeCols(...f),
          render: (r) =>
            `replace(CAST(${f[0]!.render(r)} AS VARCHAR), CAST(${f[1]!.render(r)} AS VARCHAR), CAST(${f[2]!.render(r)} AS VARCHAR))`,
        };
      }
      case 'VALUE': {
        this.arity(node, 1, 1);
        const a = args()[0]!;
        return { type: 'number', cols: a.cols, render: (r) => `TRY_CAST(${a.render(r)} AS DOUBLE)` };
      }
      default:
        throw new MeasureError('unknownFunction', node.nameSpan, { name });
    }
  }
}

/** SQL agregasi untuk sebuah atom dengan ekspresi nilai (dan kondisi baris FILTER) yang sudah dirender. */
export function aggregateSql(agg: AggKind, value: string | null, filter?: string): string {
  const f = filter ? ` FILTER (WHERE ${filter})` : '';
  switch (agg) {
    case 'sum':
      return `SUM(${value})${f}`;
    case 'avg':
      return `AVG(${value})${f}`;
    case 'min':
      return `MIN(${value})${f}`;
    case 'max':
      return `MAX(${value})${f}`;
    // Hitungan nol diperlakukan sebagai BLANK, sama seperti DAX.
    case 'count':
      return `NULLIF(COUNT(${value})${f}, 0)`;
    case 'countrows':
      return `NULLIF(COUNT(*)${f}, 0)`;
    case 'distinctcount':
      // DISTINCTCOUNT di DAX menghitung BLANK sebagai satu nilai tersendiri.
      return `NULLIF(COUNT(DISTINCT ${value})${f} + COALESCE(MAX(CASE WHEN ${value} IS NULL THEN 1 ELSE 0 END)${f}, 0), 0)`;
    case 'distinctcountnoblank':
      return `NULLIF(COUNT(DISTINCT ${value})${f}, 0)`;
    case 'median':
      return `MEDIAN(${value})${f}`;
    case 'stdevs':
      return `STDDEV_SAMP(${value})${f}`;
    case 'stdevp':
      return `STDDEV_POP(${value})${f}`;
    case 'vars':
      return `VAR_SAMP(${value})${f}`;
    case 'varp':
      return `VAR_POP(${value})${f}`;
    default:
      return `QUANTILE_CONT(${value}, ${Number(agg.slice('percentile:'.length))})${f}`;
  }
}
