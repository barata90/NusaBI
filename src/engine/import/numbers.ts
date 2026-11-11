import { quoteIdent, quoteString } from '../sql';

/**
 * Tafsir angka dalam teks (T02, T03, T11).
 *
 * `plain`: titik sebagai desimal tanpa pemisah ribuan (`1234.5`), seperti CAST DuckDB.
 * `id`: format Indonesia, titik pemisah ribuan dan koma desimal (`1.234,5`).
 * `en`: format internasional, koma pemisah ribuan dan titik desimal (`1,234.5`).
 *
 * Format lokal juga menerima awalan/akhiran mata uang (Rp, IDR, US$, $, USD, €, EUR), akhiran persen
 * (`12,5%` = 0,125), dan, bila `parens` aktif, kurung sebagai negatif (`(1.500)` = -1.500).
 *
 * Nilai dengan satu kelompok tiga digit seperti `2.300` atau `1,250` bermakna ganda: `2.300` adalah
 * 2.300 (dua ribu tiga ratus) menurut format Indonesia dan 2,3 menurut format internasional. Nilai
 * seperti itu tidak pernah ditafsirkan diam-diam: format otomatis hanya dipilih bila nilai lain di
 * kolom yang sama memastikan formatnya, dan bila tidak, laporan konversi menyebutnya beserta contoh.
 */
export type NumberFormat = 'plain' | 'id' | 'en';

export interface NumberParse {
  format: NumberFormat;
  /** Kurung sebagai negatif, hanya untuk format lokal. */
  parens?: boolean;
}

const CURRENCY_PREFIX = String.raw`^([+-]?)\s*(?:rp\.?|idr|us\$|usd|\$|€|eur)\s*`;
const CURRENCY_SUFFIX = String.raw`\s*(?:rp|idr|usd|eur|€)$`;
const ID_RE = String.raw`[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?`;
const EN_RE = String.raw`[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const PLAIN_DECIMAL_RE = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?`;
const PLAIN_INTEGER_RE = String.raw`[+-]?\d+(?:\.0+)?`;
/** Satu kelompok tiga digit sesudah satu sampai tiga digit (tanpa nol di depan): tafsir ganda. */
const AMBIGUOUS_DOT = String.raw`[+-]?[1-9]\d{0,2}\.\d{3}`;
const AMBIGUOUS_COMMA = String.raw`[+-]?[1-9]\d{0,2},\d{3}`;

const lit = (s: string) => quoteString(s);

/** Teks mentah yang sudah dirapikan (spasi tak terputus menjadi spasi biasa, tanpa spasi di tepi). */
function rawText(c: string): string {
  return `trim(replace(CAST(${c} AS VARCHAR), chr(160), ' '))`;
}

function stripCurrency(x: string): string {
  return `trim(regexp_replace(regexp_replace(${x}, ${lit(CURRENCY_PREFIX)}, '\\1', 'i'), ${lit(CURRENCY_SUFFIX)}, '', 'i'))`;
}

interface Parts {
  /** Inti angka tanpa mata uang, persen, dan kurung. */
  core: string;
  neg: string;
  pct: string;
  /** Nilai berbentuk kurung (terlepas dari opsi `parens`). */
  hasParens: string;
}

function parts(column: string, parens: boolean): Parts {
  const c = quoteIdent(column);
  const s1 = stripCurrency(rawText(c));
  const hasParens = `regexp_full_match(${s1}, '\\(.*\\)')`;
  const neg = parens ? hasParens : 'FALSE';
  const s2 = parens ? `(CASE WHEN ${hasParens} THEN ${stripCurrency(`substr(${s1}, 2, length(${s1}) - 2)`)} ELSE ${s1} END)` : s1;
  const pct = `ends_with(${s2}, '%')`;
  const core = `rtrim(CASE WHEN ${pct} THEN substr(${s2}, 1, length(${s2}) - 1) ELSE ${s2} END)`;
  return { core, neg, pct, hasParens };
}

/** Ekspresi konversi teks ke angka menurut format; nilai yang tidak sesuai format menjadi NULL. */
export function numberParseExpr(column: string, to: 'integer' | 'decimal', p: NumberParse): string {
  if (p.format === 'plain') {
    const raw = rawText(quoteIdent(column));
    if (to === 'decimal') return `(CASE WHEN regexp_full_match(${raw}, ${lit(PLAIN_DECIMAL_RE)}) THEN TRY_CAST(${raw} AS DOUBLE) END)`;
    // Bilangan bulat: pecahan ditolak (CAST DuckDB membulatkan "12.5" menjadi 13 tanpa galat).
    return `(CASE WHEN regexp_full_match(${raw}, ${lit(PLAIN_INTEGER_RE)}) THEN TRY_CAST(regexp_replace(${raw}, '\\.0+$', '') AS BIGINT) END)`;
  }
  const { core, neg, pct } = parts(column, !!p.parens);
  const re = p.format === 'id' ? ID_RE : EN_RE;
  const norm = p.format === 'id' ? `replace(replace(${core}, '.', ''), ',', '.')` : `replace(${core}, ',', '')`;
  const valid = `regexp_full_match(${core}, ${lit(re)})`;
  if (to === 'decimal') {
    return `(CASE WHEN ${valid} THEN (CASE WHEN ${neg} THEN -1.0 ELSE 1.0 END) * TRY_CAST(${norm} AS DOUBLE) / (CASE WHEN ${pct} THEN 100.0 ELSE 1.0 END) END)`;
  }
  const whole = `regexp_replace(${norm}, '\\.0+$', '')`;
  return `(CASE WHEN ${valid} AND NOT ${pct} AND NOT contains(${whole}, '.') THEN (CASE WHEN ${neg} THEN -1 ELSE 1 END) * TRY_CAST(${whole} AS BIGINT) END)`;
}

/** Cakupan hitungan nilai bertafsir ganda: teks polos (titik desimal), format lokal tanpa/dengan kurung. */
export type AmbiguityScope = 'plain' | 'local' | 'localParens';

export interface Ambiguity {
  dot: number;
  comma: number;
  examplesDot: string[];
  examplesComma: string[];
}

export interface NumberStats {
  /** Nilai tidak kosong. */
  n: number;
  /** Terbaca penuh sebagai format Indonesia/internasional tanpa kurung, dan dengan kurung. */
  okId: number;
  okEn: number;
  okIdParens: number;
  okEnParens: number;
  /** Hanya sah menurut satu format (bukti format). */
  evidenceId: number;
  evidenceEn: number;
  parens: number;
  /** Nilai bertafsir ganda (`2.300`, `1,250`) yang benar-benar terbaca pada tiap cakupan. */
  ambiguity: Record<AmbiguityScope, Ambiguity>;
}

const emptyAmbiguity = (): Ambiguity => ({ dot: 0, comma: 0, examplesDot: [], examplesComma: [] });

/** Query statistik bukti format angka untuk kolom teks `column` di relasi `from`. */
export function numberStatsSql(from: string, column: string): { stats: string; examples: (scope: AmbiguityScope, kind: 'dot' | 'comma') => string } {
  const c = quoteIdent(column);
  const { core, hasParens } = parts(column, true);
  const nonEmpty = `${c} IS NOT NULL AND ${rawText(c)} <> ''`;
  const idOk = `regexp_full_match(core, ${lit(ID_RE)})`;
  const enOk = `regexp_full_match(core, ${lit(EN_RE)})`;
  const amb = (scope: AmbiguityScope, kind: 'dot' | 'comma') => {
    const re = lit(kind === 'dot' ? AMBIGUOUS_DOT : AMBIGUOUS_COMMA);
    if (scope === 'plain') return `regexp_full_match(raw, ${re})`;
    return `regexp_full_match(core, ${re})${scope === 'local' ? ' AND NOT par' : ''}`;
  };
  const base = `SELECT ${rawText(c)} AS raw, ${core} AS core, ${hasParens} AS par FROM ${from} WHERE ${nonEmpty}`;
  const stats = `WITH v AS (${base}) SELECT
    count(*) AS n,
    count(*) FILTER (WHERE ${idOk} AND NOT par) AS ok_id,
    count(*) FILTER (WHERE ${enOk} AND NOT par) AS ok_en,
    count(*) FILTER (WHERE ${idOk}) AS ok_id_p,
    count(*) FILTER (WHERE ${enOk}) AS ok_en_p,
    count(*) FILTER (WHERE ${idOk} AND NOT ${enOk}) AS ev_id,
    count(*) FILTER (WHERE ${enOk} AND NOT ${idOk}) AS ev_en,
    count(*) FILTER (WHERE par) AS par,
    count(*) FILTER (WHERE ${amb('plain', 'dot')}) AS a_plain_dot,
    count(*) FILTER (WHERE ${amb('local', 'dot')}) AS a_local_dot,
    count(*) FILTER (WHERE ${amb('local', 'comma')}) AS a_local_comma,
    count(*) FILTER (WHERE ${amb('localParens', 'dot')}) AS a_par_dot,
    count(*) FILTER (WHERE ${amb('localParens', 'comma')}) AS a_par_comma
  FROM v`;
  const examples = (scope: AmbiguityScope, kind: 'dot' | 'comma') => `WITH v AS (${base}) SELECT DISTINCT raw FROM v WHERE ${amb(scope, kind)} ORDER BY raw LIMIT 3`;
  return { stats, examples };
}

export function emptyStats(): NumberStats {
  return {
    n: 0,
    okId: 0,
    okEn: 0,
    okIdParens: 0,
    okEnParens: 0,
    evidenceId: 0,
    evidenceEn: 0,
    parens: 0,
    ambiguity: { plain: emptyAmbiguity(), local: emptyAmbiguity(), localParens: emptyAmbiguity() },
  };
}

/** Mengisi statistik dari baris hasil `numberStatsSql().stats` (urutan kolom sama). */
export function statsFromRow(r: readonly unknown[]): NumberStats {
  const n = (i: number) => Number(r[i] ?? 0);
  const s = emptyStats();
  Object.assign(s, { n: n(0), okId: n(1), okEn: n(2), okIdParens: n(3), okEnParens: n(4), evidenceId: n(5), evidenceEn: n(6), parens: n(7) });
  s.ambiguity.plain.dot = n(8);
  s.ambiguity.local.dot = n(9);
  s.ambiguity.local.comma = n(10);
  s.ambiguity.localParens.dot = n(11);
  s.ambiguity.localParens.comma = n(12);
  return s;
}

export function scopeOf(p: NumberParse): AmbiguityScope {
  return p.format === 'plain' ? 'plain' : p.parens ? 'localParens' : 'local';
}

export interface NumberChoice {
  parse: NumberParse;
  /** Format yang dapat membaca semua nilai bila diaktifkan pengguna (mis. kurung sebagai negatif). */
  suggestion: NumberParse | null;
}

function fits(s: NumberStats, format: 'id' | 'en', parens: boolean): boolean {
  const ok = format === 'id' ? (parens ? s.okIdParens : s.okId) : parens ? s.okEnParens : s.okEn;
  if (ok !== s.n) return false;
  const own = format === 'id' ? s.evidenceId : s.evidenceEn;
  const other = format === 'id' ? s.evidenceEn : s.evidenceId;
  const amb = s.ambiguity[parens ? 'localParens' : 'local'];
  // Bukti format lain membatalkan; tanpa bukti sama sekali hanya boleh bila tidak ada nilai bertafsir ganda.
  return other === 0 && (own > 0 || (amb.dot === 0 && amb.comma === 0));
}

/**
 * Format otomatis: format lokal dipakai hanya bila format itu membaca semua nilai dan tidak ada
 * nilai bertafsir ganda yang tidak dipastikan nilai lain. Kurung sebagai negatif tidak pernah
 * dipilih otomatis (kurung dapat berarti hal lain), tetapi disarankan bila membuat semua nilai terbaca.
 * Selain itu dipakai `plain`, dan nilai yang gagal atau bertafsir ganda dilaporkan.
 */
export function chooseNumberFormat(s: NumberStats): NumberChoice {
  if (s.n === 0) return { parse: { format: 'plain' }, suggestion: null };
  if (fits(s, 'id', false)) return { parse: { format: 'id' }, suggestion: null };
  if (fits(s, 'en', false)) return { parse: { format: 'en' }, suggestion: null };
  const suggestion = fits(s, 'id', true) ? { format: 'id' as const, parens: true } : fits(s, 'en', true) ? { format: 'en' as const, parens: true } : null;
  return { parse: { format: 'plain' }, suggestion };
}

export type NumberNoteKind = 'dotAsDecimal' | 'dotAsThousands' | 'commaAsThousands' | 'commaAsDecimal';

export interface NumberNote {
  kind: NumberNoteKind;
  count: number;
  examples: string[];
}

/** Nilai bertafsir ganda yang maknanya ditentukan oleh format terpilih (dilaporkan ke pengguna). */
export function numberNotes(s: NumberStats, p: NumberParse): NumberNote[] {
  const notes: NumberNote[] = [];
  const a = s.ambiguity[scopeOf(p)];
  const dot = (kind: NumberNoteKind) => a.dot > 0 && notes.push({ kind, count: a.dot, examples: a.examplesDot });
  const comma = (kind: NumberNoteKind) => a.comma > 0 && notes.push({ kind, count: a.comma, examples: a.examplesComma });
  if (p.format === 'plain') dot('dotAsDecimal');
  else if (p.format === 'en') {
    if (s.evidenceEn === 0) {
      dot('dotAsDecimal');
      comma('commaAsThousands');
    }
  } else if (s.evidenceId === 0) {
    dot('dotAsThousands');
    comma('commaAsDecimal');
  }
  return notes;
}
