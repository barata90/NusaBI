import type { QueryEngine } from '../engine/result';
import { quoteIdent, quoteString } from '../engine/sql';
import type { Scalar } from '../model/filters';
import { typesCompatible } from '../model/relationships';
import { isNumericType, isTemporalType, type ColumnMeta, type DataType, type ModelSnapshot, type Relationship, type TableMeta } from '../model/types';
import { dimensionConceptOf, measureConceptOf, type DimensionConcept, type MeasureConcept } from './concepts';
import { nameWords } from './words';

/**
 * Membaca data sebelum membaca prompt: peran setiap kolom (tanggal, kode, kelompok, jumlah, rata-rata, ya/tidak), isinya,
 * dan tabel mana yang berisi kejadian. Semuanya dihitung di DuckDB dengan beberapa query ringkasan; baris datanya tidak dibaca.
 */

export type ColumnRole =
  | 'date'
  /** Kode atau nomor; dapat dihubungkan dan dihitung, tidak dijumlahkan. */
  | 'key'
  /** Angka yang boleh dijumlahkan. */
  | 'sum'
  /** Angka yang harus dirata-rata: harga, skor, persentase, suhu. */
  | 'average'
  /** Ya atau tidak. */
  | 'flag'
  | 'category'
  /** Nama satu hal di antara banyak hal: produk, pelanggan. */
  | 'name'
  | 'year'
  | 'month'
  /** Periode berupa teks: 2024-01, 2024 Q1. */
  | 'period'
  | 'place'
  | 'text'
  | 'other';

export interface ColumnProfile {
  tableId: string;
  table: string;
  name: string;
  dataType: DataType;
  words: string[];
  role: ColumnRole;
  rows: number;
  distinct: number;
  nulls: number;
  unique: boolean;
  min: Scalar;
  max: Scalar;
  mean: number | null;
  /** Nilai yang paling sering, untuk kolom dengan sedikit nilai. */
  values: Array<{ value: Scalar; rows: number }>;
  /** Nilai yang berarti "ya" untuk kolom ya/tidak. */
  yes?: Scalar;
  measure?: MeasureConcept;
  dimension?: DimensionConcept;
  /** Kode mata uang yang disebut di nama kolomnya. */
  currency?: string;
}

export interface TableProfile {
  id: string;
  name: string;
  rows: number;
  words: string[];
  columns: ColumnProfile[];
  /** `fact`: berisi kejadian atau angka; `lookup`: satu baris satu hal; `dates`: tabel tanggal. */
  kind: 'fact' | 'lookup' | 'dates';
  /** Kepentingan sebagai sumber angka. */
  weight: number;
}

export interface DataProfile {
  tables: TableProfile[];
  relationships: Relationship[];
}

export interface Link {
  fromTableId: string;
  fromColumn: string;
  toTableId: string;
  toColumn: string;
  /** Bagian baris yang kodenya ditemukan di tabel tujuan, 0–1. */
  matched: number;
}

const KEY_WORDS = new Set(['id', 'kode', 'code', 'nomor', 'key', 'sku', 'nik', 'nip', 'npsn', 'zip', 'postal', 'phone', 'telepon', 'telp', 'uuid', 'guid', 'barcode', 'ean', 'isbn', 'ref', 'reference', 'iso', 'pk', 'fk', 'idx', 'index', 'trx', 'imo']);
const AVERAGE_WORDS = new Set(['rate', 'ratio', 'percent', 'pct', 'percentage', '%', 'share', 'average', 'avg', 'mean', 'median', 'index', 'indeks', 'persen', 'persentase', 'rasio', 'tingkat', 'rata', 'level', 'per', 'speed', 'kecepatan', 'margin', 'humidity', 'kelembapan', 'elevation', 'elevasi', 'bmi', 'probability', 'peluang', 'second', 'detik']);
/** Angka urutan: langkah ke berapa, peringkat ke berapa. Membagi data, bukan dijumlahkan. */
const ORDER_WORDS = new Set(['step', 'langkah', 'rank', 'peringkat', 'urutan', 'sequence', 'stage', 'tahap', 'wave', 'gelombang', 'floor', 'lantai', 'grade', 'class', 'kelas']);
const YEAR_WORDS = new Set(['year', 'tahun', 'thn', 'yr', 'fy']);
const MONTH_WORDS = new Set(['month', 'bulan', 'bln', 'mon']);
const LAT = new Set(['lat', 'latitude', 'lintang']);
const LON = new Set(['lon', 'lng', 'long', 'longitude', 'bujur']);
const YES = new Set(['yes', 'y', 'ya', 'true', 't', '1', 'on time', 'tepat waktu', 'pass', 'passed', 'lulus', 'active', 'aktif', 'approved', 'disetujui', 'success', 'berhasil', 'selesai', 'completed']);
const NO = new Set(['no', 'n', 'tidak', 'false', 'f', '0', 'late', 'terlambat', 'fail', 'failed', 'gagal', 'inactive', 'tidak aktif', 'nonaktif', 'rejected', 'ditolak', 'denied', 'belum', 'bukan']);
const CURRENCIES: Record<string, string> = { usd: 'USD', idr: 'IDR', rp: 'IDR', rupiah: 'IDR', eur: 'EUR', euro: 'EUR', gbp: 'GBP', myr: 'MYR', rm: 'MYR', sgd: 'SGD', aed: 'AED', qar: 'QAR', sar: 'SAR', cad: 'CAD', aud: 'AUD', jpy: 'JPY', inr: 'INR', thb: 'THB', dollar: 'USD', dolar: 'USD' };

/** Kolom dengan nilai sebanyak ini atau kurang disebut kelompok walaupun barisnya sedikit. */
const FEW = 40;
const VALUE_LIMIT = 400;

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);

function isKeyName(words: string[]): boolean {
  if (words.some((w) => KEY_WORDS.has(w))) return true;
  // "no transaksi", "invoice no": nomor; "number of orders" tetap sebuah jumlah.
  return words.length > 1 && (words[0] === 'no' || words[words.length - 1] === 'no' || words[words.length - 1] === 'number');
}

function roleOf(column: ColumnMeta, words: string[], s: { rows: number; distinct: number; min: Scalar; max: Scalar; length: number | null }, inLookup: boolean): ColumnRole {
  const { rows, distinct } = s;
  if (isTemporalType(column.dataType)) return 'date';
  if (column.dataType === 'boolean') return 'flag';
  if (isNumericType(column.dataType)) {
    const min = num(s.min);
    const max = num(s.max);
    if (words.some((w) => YEAR_WORDS.has(w)) && min !== null && max !== null && min >= 1900 && max <= 2100) return 'year';
    if (words.some((w) => MONTH_WORDS.has(w)) && min !== null && max !== null && min >= 1 && max <= 12) return 'month';
    if (words.some((w) => LAT.has(w) || LON.has(w))) return 'place';
    if (isKeyName(words) && column.dataType === 'integer') return 'key';
    if (column.dataType === 'integer' && distinct <= FEW && words.some((w) => ORDER_WORDS.has(w))) return 'category';
    if (distinct === 2 && min === 0 && max === 1) return 'flag';
    if (words.some((w) => AVERAGE_WORDS.has(w))) return 'average';
    const concept = measureConceptOf(words);
    if (concept) return concept.agg === 'avg' ? 'average' : 'sum';
    // Angka di tabel keterangan adalah sifat barangnya (ukuran, kapasitas), dan dijumlahkan di sana jarang berarti.
    return inLookup ? 'average' : 'sum';
  }
  if (column.dataType === 'text') {
    if (/^\d{4}[-/. ]?(q[1-4]|k[1-4]|0[1-9]|1[0-2])$/i.test(String(s.min ?? '')) && /^\d{4}/.test(String(s.max ?? ''))) return 'period';
    if (isKeyName(words) && (distinct > FEW || distinct >= rows * 0.9)) return 'key';
    if (distinct <= FEW || (distinct <= 200 && distinct <= rows * 0.2)) return isKeyName(words) ? 'key' : 'category';
    if ((s.length ?? 0) > 48) return 'text';
    return 'name';
  }
  return 'other';
}

/** Angka ringkas satu tabel dalam satu query. */
async function tableStats(engine: QueryEngine, t: TableMeta) {
  const from = quoteIdent(t.sqlName);
  const rows = Number((await engine.query(`SELECT count(*) FROM ${from}`)).rows[0]?.[0] ?? 0);
  // Menghitung nilai unik secara tepat mahal di tabel besar; taksirannya cukup untuk menentukan peran kolom.
  const distinct = rows > 300_000 ? 'approx_count_distinct' : 'count_distinct';
  const columns = t.columns.filter((c) => c.dataType !== 'other');
  const parts = columns.flatMap((c) => {
    const q = quoteIdent(c.name);
    const numeric = isNumericType(c.dataType);
    return [
      distinct === 'count_distinct' ? `count(DISTINCT ${q})` : `approx_count_distinct(${q})`,
      `count(${q})`,
      c.dataType === 'boolean' ? 'NULL' : `CAST(min(${q}) AS VARCHAR)`,
      c.dataType === 'boolean' ? 'NULL' : `CAST(max(${q}) AS VARCHAR)`,
      numeric ? `CAST(avg(${q}) AS DOUBLE)` : c.dataType === 'text' ? `CAST(avg(length(${q})) AS DOUBLE)` : 'NULL',
    ];
  });
  const row = parts.length ? ((await engine.query(`SELECT ${parts.join(', ')} FROM ${from}`)).rows[0] ?? []) : [];
  return { rows, columns: columns.map((c, i) => ({ column: c, distinct: Number(row[i * 5] ?? 0), filled: Number(row[i * 5 + 1] ?? 0), min: row[i * 5 + 2] ?? null, max: row[i * 5 + 3] ?? null, mid: num(row[i * 5 + 4]) })) };
}

export async function profileData(engine: QueryEngine, model: Pick<ModelSnapshot, 'tables' | 'relationships'>): Promise<DataProfile> {
  const tables: TableProfile[] = [];
  const isOne = new Set(model.relationships.map((r) => r.toTableId));
  const isMany = new Set(model.relationships.map((r) => r.fromTableId));
  for (const t of model.tables) {
    const stats = await tableStats(engine, t);
    const dated = stats.columns.some((c) => isTemporalType(c.column.dataType));
    const keyed = stats.columns.some((c) => c.distinct === stats.rows && c.distinct === c.filled && stats.rows > 1 && (isKeyName(nameWords(c.column.name)) || c.column.dataType === 'text'));
    // Tabel kecil dengan kunci unik dan tanpa tanggal kejadian adalah tabel keterangan.
    const lookup = !isMany.has(t.id) && (isOne.has(t.id) || (keyed && (!dated || stats.rows <= 2000) && stats.rows <= 100_000));
    const columns: ColumnProfile[] = [];
    for (const s of stats.columns) {
      const words = nameWords(s.column.name);
      const numeric = isNumericType(s.column.dataType);
      const role = roleOf(s.column, words, { rows: stats.rows, distinct: s.distinct, min: s.min, max: s.max, length: s.mid }, lookup);
      const own = words.filter((w) => !KEY_WORDS.has(w) && w !== 'nama' && w !== 'name' && w !== 'no');
      const asName = own.length ? own : nameWords(t.name);
      const column: ColumnProfile = {
        tableId: t.id,
        table: t.name,
        name: s.column.name,
        dataType: s.column.dataType,
        words,
        role,
        rows: stats.rows,
        distinct: s.distinct,
        nulls: stats.rows - s.filled,
        unique: stats.rows > 0 && s.filled === stats.rows && s.distinct >= stats.rows,
        min: numeric ? num(s.min) : s.min,
        max: numeric ? num(s.max) : s.max,
        mean: numeric ? s.mid : null,
        values: [],
        ...(numeric && (role === 'sum' || role === 'average') ? { measure: measureConceptOf(words) } : {}),
        ...(role === 'category' || role === 'name' || role === 'key' || role === 'flag' ? { dimension: dimensionConceptOf(asName) } : {}),
      };
      const currency = words.map((w) => CURRENCIES[w]).find(Boolean);
      if (currency) column.currency = currency;
      if ((s.column.dataType === 'text' || s.column.dataType === 'boolean' || role === 'category') && s.distinct > 0 && s.distinct <= VALUE_LIMIT && role !== 'text') {
        const q = quoteIdent(s.column.name);
        const res = await engine.query(`SELECT ${q}, count(*) AS n FROM ${quoteIdent(t.sqlName)} WHERE ${q} IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT ${VALUE_LIMIT}`);
        column.values = res.rows.map((r) => ({ value: r[0] ?? null, rows: Number(r[1]) }));
      }
      if (role === 'flag') column.yes = s.column.dataType === 'boolean' ? true : 1;
      else if (role === 'category' && s.distinct === 2) {
        const texts = column.values.map((v) => String(v.value).trim().toLowerCase());
        const yes = texts.findIndex((x) => YES.has(x));
        if (yes >= 0 && NO.has(texts[1 - yes] ?? '')) {
          column.role = 'flag';
          column.yes = column.values[yes]!.value;
        }
      }
      columns.push(column);
    }
    const sums = columns.filter((c) => c.role === 'sum').length;
    const kind: TableProfile['kind'] = t.dateTable || t.source.format === 'calendar' || isDateTable(columns, stats.rows) ? 'dates' : lookup ? 'lookup' : 'fact';
    const weight = kind === 'fact' ? (columns.some((c) => c.role === 'date') ? 4 : 0) + Math.min(6, sums * 1.5) + columns.filter((c) => c.role === 'key').length + Math.log10(Math.max(1, stats.rows)) : 0;
    tables.push({ id: t.id, name: t.name, rows: stats.rows, words: nameWords(t.name), columns, kind, weight });
  }
  return { tables, relationships: model.relationships };
}

/** Tabel tanggal buatan sendiri: satu tanggal unik per baris, sisanya tahun, bulan, dan nama hari. */
function isDateTable(columns: ColumnProfile[], rows: number): boolean {
  const date = columns.find((c) => c.role === 'date' && c.unique);
  return !!date && rows > 27 && columns.every((c) => c === date || c.role !== 'sum' || c.distinct <= 53) && columns.some((c) => c.role === 'year');
}

/**
 * Mencari hubungan antartabel: kolom yang unik di satu tabel dan isinya ditemukan di kolom tabel lain. Nama yang sama
 * atau berarti sama (`product_id` dan `kode_produk`) cukup; nama yang berbeda hanya diterima bila hampir semua isinya cocok.
 */
export async function findLinks(engine: QueryEngine, model: Pick<ModelSnapshot, 'tables' | 'relationships'>, profile: DataProfile): Promise<Link[]> {
  const out: Link[] = [];
  const known = (a: string, b: string) => [...model.relationships, ...out].some((r) => (r.fromTableId === a && r.toTableId === b) || (r.fromTableId === b && r.toTableId === a));
  const sql = (id: string) => quoteIdent(model.tables.find((t) => t.id === id)!.sqlName);
  for (const one of profile.tables) {
    if (one.kind === 'fact' && !one.columns.some((c) => c.unique && c.role === 'key')) continue;
    for (const many of profile.tables) {
      if (many.id === one.id || known(many.id, one.id)) continue;
      const pairs: Array<{ from: ColumnProfile; to: ColumnProfile; score: number }> = [];
      for (const to of one.columns) {
        if (!to.unique || to.distinct < 2 || (one.kind === 'dates' ? to.role !== 'date' : !['key', 'name', 'category'].includes(to.role))) continue;
        for (const from of many.columns) {
          if (from.unique && many.kind === 'lookup') continue;
          if (!typesCompatible(from.dataType, to.dataType) || from.dataType === 'decimal' || from.dataType === 'boolean') continue;
          const score = nameLikeness(from, to, one.words);
          if (one.kind === 'dates' ? from.role === 'date' : score > 0 || (to.dataType === 'text' && (from.role === 'key' || from.role === 'category') && to.role === 'key')) pairs.push({ from, to, score });
        }
      }
      pairs.sort((a, b) => b.score - a.score);
      for (const { from, to, score } of pairs.slice(0, 6)) {
        const f = quoteIdent(from.name);
        const t = quoteIdent(to.name);
        const cast = from.dataType !== to.dataType ? [`CAST(f.${f} AS DATE)`, `CAST(${t} AS DATE)`] : [`f.${f}`, t];
        const res = await engine.query(
          `SELECT count(f.${f}), count(o.k) FROM (SELECT ${f} FROM ${sql(many.id)} LIMIT 200000) AS f LEFT JOIN (SELECT DISTINCT ${cast[1]} AS k FROM ${sql(one.id)}) AS o ON ${cast[0]} = o.k`,
        );
        const filled = Number(res.rows[0]?.[0] ?? 0);
        const matched = filled ? Number(res.rows[0]?.[1] ?? 0) / filled : 0;
        if (matched >= (score >= 2 ? 0.5 : score > 0 ? 0.8 : 0.97)) {
          out.push({ fromTableId: many.id, fromColumn: from.name, toTableId: one.id, toColumn: to.name, matched });
          break;
        }
      }
    }
  }
  return out;
}

/** 3 = nama sama; 2 = arti sama; 1 = sebagian namanya sama; 0 = berbeda. */
function nameLikeness(a: ColumnProfile, b: ColumnProfile, tableWords: string[]): number {
  if (a.name.toLowerCase() === b.name.toLowerCase()) return 3;
  if (a.words.join(' ') === b.words.join(' ')) return 3;
  if (a.dimension && a.dimension === b.dimension && a.role !== 'date') return 2;
  const own = (c: ColumnProfile) => c.words.filter((w) => !KEY_WORDS.has(w));
  const x = own(a);
  const y = own(b);
  // Kunci bernama "id" saja: bandingkan dengan nama tabelnya ("customer_id" dan Customers[id]).
  if (!y.length && x.some((w) => tableWords.includes(w))) return 2;
  return x.some((w) => w.length > 2 && y.includes(w)) ? 1 : 0;
}

/** Tabel yang dapat dicapai dari sebuah tabel kejadian lewat hubungan aktif (banyak ke satu). */
export function reachable(relationships: ReadonlyArray<Pick<Relationship, 'fromTableId' | 'toTableId' | 'active'>>, from: string): Set<string> {
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length) {
    const at = queue.shift()!;
    for (const r of relationships) {
      if (!r.active || r.fromTableId !== at || seen.has(r.toTableId)) continue;
      seen.add(r.toTableId);
      queue.push(r.toTableId);
    }
  }
  return seen;
}

/** Ejaan sebuah nilai di data untuk kolom dengan nilai terlalu banyak untuk disimpan di profil. */
export async function findSpelling(engine: QueryEngine, table: TableMeta, column: string, text: string): Promise<string | null> {
  const c = quoteIdent(column);
  const res = await engine.query(`SELECT ${c} FROM ${quoteIdent(table.sqlName)} WHERE lower(${c}) = lower(${quoteString(text)}) LIMIT 1`);
  return res.rows.length ? String(res.rows[0]![0]) : null;
}
