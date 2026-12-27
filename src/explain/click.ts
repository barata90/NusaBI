/** Seluruh isi penjelasan sebuah klik: judul, kalimat, catatan penyusun laporan, dan akibatnya untuk grafik lain di halamannya. */
import type { QueryResult } from '../engine/result';
import type { MessageKey } from '../i18n';
import type { ColumnFilter, FieldTarget, Scalar } from '../model/filters';
import type { Measure } from '../model/types';
import { crossReaches, filtersForVisual, marksSelection, type FilterContextOptions } from '../report/filterContext';
import { liveMeasures, liveTextsOf } from '../report/liveText';
import type { CrossFilter, Page, VisualConfig } from '../report/types';
import { ANALYSIS_EXPLAINED, axisText, explainAnalysis } from '../visuals/analysisExplain';
import type { ChartEnv } from '../visuals/chartEnv';
import { colorRank, type ResolvedField, type VisualQueries, type VisualQueryBuilder } from '../visuals/query';
import { explainPoint, type ExplainInput, type ExplainSentence } from './explain';

const YEAR = /^\d{4}$/;
const inside = (name: string) => (/^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);
/** Nama yang berakhir dengan tanda tanya tidak diikuti koma atau titik dua lagi. */
const tidy = (s: string) => s.replace(/\?[,:] /g, '? ');
const equal = (a: Scalar, b: Scalar) => a === b || String(a) === String(b);
const sameField = (a: FieldTarget | undefined, b: FieldTarget) => a?.tableId === b.tableId && a.column === b.column && (a.datePart ?? null) === (b.datePart ?? null);

export interface ClickText {
  title: string;
  /** Satu paragraf per angka. */
  said: string[];
  notes: string[];
}

export interface ClickContext {
  visual: VisualConfig;
  filter: CrossFilter;
  queries: VisualQueries;
  results: Record<string, QueryResult>;
  env: ChartEnv;
  glossary?: Record<string, string>;
}

/** Nilai yang dipilih, ditulis seperti di grafiknya: bulan sebagai "Okt 2026", bukan "2026-10-01". */
function chosenNames({ filter, queries, results, env }: ClickContext, tuple: Scalar[]): string[] {
  return tuple.map((v, j) => {
    const at = queries.mainKeys.findIndex((k) => sameField(k.target, filter.filters[j]!.target));
    return at < 0 ? (v === null ? env.t('visual.blank') : String(v)) : axisText(env, queries, results.main?.rows.map((r) => r[at] ?? null) ?? [], at)(v);
  });
}

/** Kalimat dengan angka yang sudah diformat menurut angkanya sendiri. */
function write(env: ChartEnv, measure: ResolvedField, s: ExplainSentence): string {
  const percent = (v: number) => (v > 0 && v < 0.001 ? env.t('explain.tiny') : new Intl.NumberFormat(env.locale, { style: 'percent', maximumFractionDigits: v < 0.1 ? 1 : 0 }).format(v));
  const args: Record<string, string | number> = { measure: inside(env.fieldLabel(measure)), ...s.names };
  for (const [k, v] of Object.entries(s.values ?? {})) args[k] = env.valueText(measure, v);
  for (const [k, v] of Object.entries(s.shares ?? {})) args[k] = percent(v);
  for (const [k, v] of Object.entries(s.counts ?? {})) args[k] = new Intl.NumberFormat(env.locale).format(v);
  return tidy(env.t(`explain.${s.key}` as MessageKey, args));
}

export function explainClick(context: ClickContext): ClickText | null {
  const { visual, filter, queries, results, env, glossary = {} } = context;
  const tuple = filter.tuples.at(-1);
  if (!tuple) return null;
  const names = chosenNames(context, tuple);
  const note = (more: string | null = null) => [...new Set([...tuple.map(String), ...(more ? [more] : [])].map((x) => glossary[x]).filter((x): x is string => !!x))];
  const plain: ClickText = { title: tidy(names.slice(0, 6).join(', ')), said: [], notes: note() };
  if (ANALYSIS_EXPLAINED.includes(visual.type)) {
    const found = explainAnalysis(visual, queries, results, filter, env);
    return found ? { title: found.title, said: [found.sentences.join(' ')], notes: note() } : plain;
  }
  const { mainKeys, mainMeasures } = queries;
  const rows = results.main?.rows;
  if (!rows || mainMeasures.length === 0) return plain;
  const tell = (i: number, input: Omit<ExplainInput, 'ratio' | 'additive'>, most = Infinity) => {
    const measure = mainMeasures[i]!;
    const ratio = measure.format?.kind === 'percent';
    return explainPoint({ ...input, ratio, additive: !ratio && !!measure.adds })
      .slice(0, most)
      .map((s) => write(env, measure, s))
      .join(' ');
  };
  const numbers = (from: QueryResult['rows'], i: number) => from.map((r) => Number(r[mainKeys.length + i] ?? NaN));
  const sum = (list: number[]) => list.reduce((a, x) => a + (Number.isFinite(x) ? x : 0), 0);

  // Pita di antara dua unit adalah satu kejadian: asal dan tujuannya disebut bersama, dibanding semua pita yang lain.
  if (visual.type === 'flow') {
    const link = (from: Scalar, to: Scalar) => env.t('flow.link', { from: env.keyText(mainKeys[0]!, from), to: env.keyText(mainKeys[1]!, to) });
    const index = rows.findIndex((r) => equal(r[0] ?? null, tuple[0] ?? null) && equal(r[1] ?? null, tuple[1] ?? null));
    if (index < 0) return plain;
    const values = numbers(rows, 0);
    const items = rows.map((r, i) => ({ name: link(r[0] ?? null, r[1] ?? null), value: values[i]! }));
    return { ...plain, title: items[index]!.name, said: [tell(0, { items, index, total: sum(values), time: false })] };
  }

  const at = mainKeys.map((k) => filter.filters.findIndex((f) => sameField(k.target, f.target)));
  const vary = at.findIndex((j) => j >= 0);
  if (vary < 0) return plain;
  // Hanya baris dengan kunci lain yang sama (mis. seri yang sama) yang dapat dibandingkan.
  const alike = rows.filter((r) => at.every((j, i) => i === vary || j < 0 || equal(r[i] ?? null, tuple[j] ?? null)));
  const axis = mainKeys[vary]!;
  const time = axis.dataType === 'date' || axis.dataType === 'datetime' || !!axis.datePart || (alike.length > 1 && alike.every((r) => YEAR.test(String(r[vary]))));
  const sorted = time ? [...alike].sort((a, b) => String(a[vary]).localeCompare(String(b[vary]), undefined, { numeric: true })) : alike;
  const index = sorted.findIndex((r) => equal(r[vary] ?? null, tuple[at[vary]!] ?? null));
  if (index < 0) return plain;
  const kind = visual.type === 'walk' ? 'change' : visual.type === 'board' ? 'single' : 'compare';
  // Neraca orang: jenis pertama menurut kolom pengurut adalah jumlah orang, yang lain adalah perubahan.
  const rank = kind === 'change' && mainKeys[1] ? colorRank(results, 1) : null;
  const levels = rank ? sorted.map((r) => rank(r[1] ?? null, 0) === 0) : [];
  // Papan status: keadaan kotak yang diklik ikut disebut, lengkap dengan catatannya di daftar istilah.
  const state = kind === 'single' ? mainKeys.findIndex((_, i) => at[i]! < 0) : -1;
  const extra = state >= 0 ? env.keyText(mainKeys[state]!, sorted[index]![state] ?? null) : null;
  const title = extra ? tidy(`${names.join(', ')}: ${inside(extra)}`) : plain.title;
  if (kind === 'single' && !numbers(sorted, 0)[index]) return { title, said: [], notes: note(extra) };
  const totals = results.total?.rows[0] ?? results.grand?.rows[0];
  const nameOf = axisText(env, queries, sorted.map((r) => r[vary] ?? null), vary);
  const said = mainMeasures.slice(0, 2).map((m, i) => {
    const values = numbers(sorted, i);
    const items = sorted.map((r, k) => ({ name: nameOf(r[vary] ?? null), value: values[k]! }));
    const whole = totals?.[i];
    return tell(i, { items, index, total: typeof whole === 'number' ? whole : m.adds ? sum(values) : null, time, kind, levels }, i === 0 ? Infinity : 2);
  });
  return { title, said: said.filter(Boolean), notes: note(extra) };
}

/** Isi yang bukan grafik: teks, tombol, dan pengendali. */
const NOT_CHARTS = ['text', 'button', 'slicer', 'parameter'];

export interface EffectSentence {
  key: MessageKey;
  n?: number;
  m?: number;
}

/** Kalimat tentang akibat pilihan ini untuk halamannya: berapa grafik lain yang hanya menampilkan pilihannya, menandainya, atau tetap. */
export function effectOnPage(builder: VisualQueryBuilder, page: Page, filter: CrossFilter, measures: Measure[], options: FilterContextOptions): EffectSentence[] {
  const changes = (v: VisualConfig, sql: (filters: ColumnFilter[]) => string) => {
    try {
      return sql(filtersForVisual(page, v, filter, undefined, options)) !== sql(filtersForVisual(page, v, null, undefined, options));
    } catch {
      return false;
    }
  };
  const others = page.visuals.filter((v) => v.id !== filter.sourceVisualId);
  const charts = others.filter((v) => !NOT_CHARTS.includes(v.type));
  const follow = charts.filter((v) => changes(v, (f) => JSON.stringify(Object.values(builder.build(v, f, undefined).plans).map((p) => p.sql))));
  const marking = follow.filter((v) => marksSelection(v) && crossReaches(v, filter)).length;
  const [n, m] = [follow.length - marking, charts.length];
  if (follow.length > 0) {
    return [
      ...(n > 0 ? [{ key: n === m ? 'explain.scope' : n === 1 ? 'explain.one' : 'explain.some', n, m } as const] : []),
      ...(marking > 0 ? [{ key: marking === 1 ? 'explain.markOne' : 'explain.markSome', n: marking, m } as const] : []),
      ...(follow.length < m ? [{ key: 'explain.rest' } as const] : []),
    ];
  }
  const words = others.some((v) => {
    const used = v.type === 'text' ? liveMeasures(liveTextsOf(v), measures) : [];
    return used.length > 0 && changes(v, (f) => builder.numbers(used.map((m) => m.id), f).plan.sql);
  });
  if (words) return [{ key: 'explain.headline' }];
  return m ? [{ key: 'explain.alone' }] : [];
}
