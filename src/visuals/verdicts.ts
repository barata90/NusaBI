/**
 * Kesimpulan satu kalimat setiap visual, dalam satu tempat: dipakai di layar, di PowerPoint, dan di Excel, sehingga
 * ketiganya selalu mengatakan hal yang sama.
 */
import type { QueryResult } from '../engine/result';
import type { MessageKey } from '../i18n';
import type { VisualConfig } from '../report/types';
import { breakdownColumns, cohortView, compareView, driversView, groupsView, type CohortView, type CompareView, type DriversView, type GroupsView } from './analysisData';
import { countText, outcomeText, percentText, timesText } from './analysisText';
import { axisText } from './analysisExplain';
import type { ChartEnv } from './chartEnv';
import { selectionKey } from './common';
import type { VisualQueries } from './query';
import { readItems, type ReadingSentence } from './readingData';
import { shapeVerdict } from './shapeVerdict';

type Results = Record<string, QueryResult>;

export function compareVerdict(view: CompareView, queries: VisualQueries, env: ChartEnv): string {
  const { t } = env;
  if (view.groups.length < 2) return t('cmp.one');
  const { say, gap } = outcomeText(env, queries);
  const base = view.groups[view.base]!;
  const rest = view.groups.filter((g) => g.versus);
  if (rest.length === 1) {
    const [g, d] = [rest[0]!, rest[0]!.versus!];
    const parts = { name: g.label, base: base.label, a: say(g.rate), b: say(base.rate) };
    if (!d.sure) {
      const need = Number.isFinite(d.need) && d.need < 1e7 ? ` ${t('cmp.need', { n: countText(env, Number(d.need.toPrecision(2))) })}` : '';
      return `${t('cmp.unsure', { ...parts, low: gap(d.low, true), high: gap(d.high, true) })}${need}`;
    }
    const [near, far] = [d.low, d.high].map(Math.abs).sort((a, b) => a - b);
    return `${t('cmp.sure', { ...parts, direction: t(d.diff > 0 ? 'cmp.higher' : 'cmp.lower') })} ${t('cmp.range', { low: gap(near!), high: gap(far!) })}`;
  }
  const sure = rest.filter((g) => g.versus!.sure);
  if (!sure.length) return t('cmp.none', { m: rest.length, base: base.label });
  const byRate = [...view.groups].sort((a, b) => b.rate - a.rate);
  return t('cmp.some', { n: sure.length, m: rest.length, base: base.label, name: byRate[0]!.label, a: say(byRate[0]!.rate), last: byRate.at(-1)!.label, z: say(byRate.at(-1)!.rate) });
}

export function driversVerdict(view: DriversView, queries: VisualQueries, env: ChartEnv): string {
  const { t } = env;
  const { say } = outcomeText(env, queries);
  const top = view.up[0] ?? view.down[0];
  if (!top) return t('drv.none', { all: say(view.all.rate) });
  return t(view.kind === 'share' ? 'drv.top.share' : 'drv.top.average', { factor: env.fieldLabel(queries.mainKeys[top.factor]!), value: top.label, rate: say(top.rate), rest: say(top.rest), ratio: timesText(env, top.ratio), all: say(view.all.rate) });
}

export function breakdownVerdict({ all, columns }: ReturnType<typeof breakdownColumns>, queries: VisualQueries, env: ChartEnv): string {
  const measure = queries.mainMeasures[0]!;
  const last = columns.at(-1);
  if (all === null || !last) return env.t('brk.start');
  const place = [...columns.filter((c) => c.picked !== undefined).map((c) => c.items.find((i) => selectionKey([i.value]) === selectionKey([c.picked!]))), ...(last.picked === undefined ? [last.items[0]] : [])].filter((i) => i !== undefined);
  const end = place.at(-1)?.amount ?? null;
  if (end === null) return env.t('brk.start');
  const path = place.map((p) => p.label).join(', ');
  const value = env.valueText(measure, end);
  // Rata-rata dan persentase tidak dapat dibagi menjadi bagian-bagian.
  if (measure.format?.kind === 'percent' || measure.agg === 'avg') return `${path}: ${value}.`;
  return env.t('brk.head', { path, value, share: percentText(env, all ? end / all : 0), all: env.valueText(measure, all) });
}

export const groupsVerdict = (view: GroupsView, env: ChartEnv, words?: { many?: string }): string =>
  `${words?.many ? env.t('grp.headOf', { n: countText(env, view.points.length), many: words.many, k: view.k }) : env.t('grp.head', { n: countText(env, view.points.length), k: view.k })} ${env.t(view.score >= 0.5 ? 'grp.clear' : view.score >= 0.25 ? 'grp.some' : 'grp.weak')}`;

/** Bulan terjauh yang sudah dilalui paling sedikit tiga kohor. */
export const cohortReach = (view: CohortView): number => [12, 9, 6, 3, 2, 1].find((k) => view.rows.filter((r) => r.kept.length > k).length >= 3) ?? 0;

export function cohortVerdict(view: CohortView, summed: boolean, env: ChartEnv): string {
  const far = cohortReach(view);
  return far > 0 ? env.t(summed ? 'coh.headStay' : 'coh.head', { k: far, share: percentText(env, view.average[far]!) }) : env.t('an.items', { n: countText(env, view.entities) });
}

const YEAR = /^\d{4}$/;
/** "Money paid" di tengah kalimat menjadi "money paid"; singkatan seperti "PDRB" dibiarkan. */
const inside = (name: string) => (/^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);

/** Sumbu waktu: tanggal, bagian tanggal, atau kolom teks yang semuanya tahun. */
function isTime(queries: Pick<VisualQueries, 'mainKeys'>, rows: QueryResult['rows']): boolean {
  const axis = queries.mainKeys[0]!;
  return axis.dataType === 'date' || axis.dataType === 'datetime' || !!axis.datePart || (rows.length > 1 && rows.every((r) => YEAR.test(String(r[0]))));
}

/** Bacaan otomatis: kesimpulan dan alasannya, dari satu sumbu dan satu measure. */
export function readingSentences(visual: Pick<VisualConfig, 'options'>, queries: Pick<VisualQueries, 'mainKeys' | 'mainMeasures'>, results: Results, env: ChartEnv): string[] {
  const measure = queries.mainMeasures[0]!;
  const words = visual.options.words;
  const rows = results.main!.rows.filter((r) => typeof r[1] === 'number');
  const text = axisText(env, queries, rows.map((r) => r[0] ?? null), 0);
  const time = isTime(queries, rows);
  const ordered = time ? [...rows].sort((a, b) => String(a[0]).localeCompare(String(b[0]), undefined, { numeric: true })) : rows;
  const total = results.total?.rows[0]?.[0];
  const sentences = readItems(
    ordered.map((r) => ({ name: text(r[0] ?? null), value: r[1] as number })),
    { total: typeof total === 'number' ? total : null, ratio: measure.format?.kind === 'percent', time, overlap: visual.options.overlap },
  );
  const percent = new Intl.NumberFormat(env.locale, { style: 'percent', maximumFractionDigits: 0 });
  return sentences.map((s: ReadingSentence) => {
    const args: Record<string, string | number> = { measure: words?.what || inside(env.fieldLabel(measure)), one: words?.one || env.t('reading.one'), many: words?.many || env.t('reading.many'), direction: env.t(s.up ? 'reading.up' : 'reading.down'), ...s.names };
    for (const [k, v] of Object.entries(s.values ?? {})) args[k] = env.valueText(measure, v);
    // Perubahan kecil ditulis dengan desimal ("0,2%"); bagian dari total cukup "kurang dari 1%".
    for (const [k, v] of Object.entries(s.shares ?? {})) args[k] = k === 'change' && v < 0.1 ? percentText(env, v, v < 0.001 ? 2 : 1) : v > 0 && v < 0.01 ? env.t('reading.under') : percent.format(v);
    for (const [k, v] of Object.entries(s.counts ?? {})) args[k] = new Intl.NumberFormat(env.locale).format(v);
    return env.t(`reading.${s.key}` as MessageKey, args);
  });
}

/** Kesimpulan untuk visual apa pun yang dapat disimpulkan; `null` bila bentuknya tidak punya satu kesimpulan. */
export function verdictOf(visual: VisualConfig, queries: VisualQueries, results: Results, env: ChartEnv): string | null {
  switch (visual.type) {
    case 'compare': {
      const view = compareView(queries, results, env, visual.options);
      return view.groups.length > 1 ? compareVerdict(view, queries, env) : null;
    }
    case 'drivers': {
      const view = driversView(queries, results, env);
      return view?.tested ? driversVerdict(view, queries, env) : null;
    }
    case 'breakdown': {
      const view = breakdownColumns(queries, results, env);
      return view.all === null ? null : breakdownVerdict(view, queries, env);
    }
    case 'groups': {
      const view = groupsView(queries, results, env, visual.options);
      return view && groupsVerdict(view, env, visual.options.words);
    }
    case 'cohort': {
      const summed = queries.mainMeasures.length > 0;
      const view = cohortView(results, { summed, rows: visual.options.maxCategories ?? 13 });
      return view && cohortVerdict(view, summed, env);
    }
    case 'reading':
      return readingSentences(visual, queries, results, env)[0] ?? null;
    case 'bar':
    case 'column':
    case 'pie':
    case 'treemap':
    case 'funnel':
    case 'line':
    case 'area': {
      if ((results.main?.rows.length ?? 0) < 2) return null;
      if (queries.mainKeys.length !== 1 || queries.mainMeasures.length !== 1) return shapeVerdict(visual, queries, results, env);
      // Jumlah yang ditampilkan grafik belum tentu seluruhnya, jadi bagian dihitung dari yang tampil saja.
      const said = readingSentences({ options: { ...visual.options, overlap: !results.total } }, queries, { main: results.main!, ...(results.total ? { total: results.total } : {}) }, env);
      // Deret waktu: puncaknya, lalu titik terakhir dibanding titik sebelumnya.
      return (said.length > 1 && isTime(queries, results.main!.rows) ? `${said[0]} ${said.at(-1)}` : said[0]) ?? null;
    }
    default:
      return shapeVerdict(visual, queries, results, env);
  }
}
