/** Penjelasan otomatis untuk visual analisis (Sub-fase 4A): apa yang diklik, dan artinya dibanding yang lain. */
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { BreakdownStep, CrossFilter, VisualConfig } from '../report/types';
import { breakdownColumns, compareView, driversView, groupsView, smallCharts, traits } from './analysisData';
import { countText, outcomeText, percentText, timesText } from './analysisText';
import type { ChartEnv } from './chartEnv';
import { selectionKey } from './common';
import type { VisualQueries } from './query';

export const ANALYSIS_EXPLAINED = ['compare', 'drivers', 'breakdown', 'groups', 'multiples'];

/** Uraian bertahap: langkah yang dibuka pembaca dibaca kembali dari pilihannya. */
export function pathOf(visual: VisualConfig, filter: CrossFilter): BreakdownStep[] {
  const tuple = filter.tuples.at(-1) ?? [];
  return filter.filters.flatMap((f, i): BreakdownStep[] => {
    const by = (visual.fields.category ?? []).findIndex((c) => c.kind === 'column' && c.tableId === f.target.tableId && c.column === f.target.column && (c.datePart ?? null) === (f.target.datePart ?? null));
    return by < 0 ? [] : [{ by, value: tuple[i] ?? null }];
  });
}

const lower = (s: string) => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);

/** Ciri sebuah kelompok dalam kata: "pergantian tinggi, gaji rata-rata rendah". */
export function describeGroup(env: ChartEnv, queries: VisualQueries, center: number[], most = 3): string {
  const found = traits(center).slice(0, most);
  if (!found.length) return env.t('grp.middle');
  return found.map((f) => env.t(f.high ? 'grp.high' : 'grp.low', { m: lower(env.fieldLabel(queries.mainMeasures[f.measure]!)) })).join(', ');
}

export interface AnalysisExplanation {
  title: string;
  sentences: string[];
}

export function explainAnalysis(visual: VisualConfig, queries: VisualQueries, results: Record<string, QueryResult>, filter: CrossFilter, env: ChartEnv): AnalysisExplanation | null {
  const { t } = env;
  const tuple = filter.tuples.at(-1) ?? [];
  const is = (a: Scalar, b: Scalar | undefined) => selectionKey([a]) === selectionKey([b ?? null]);
  if (visual.type === 'compare') {
    const view = compareView(queries, results, env, visual.options);
    const g = view.groups.find((x) => is(x.value, tuple[0]));
    if (!g) return null;
    const { say, gap } = outcomeText(env, queries);
    const base = view.groups[view.base]!;
    const out = [`${say(g.rate)} (${t('an.items', { n: countText(env, g.n) })}).`];
    if (!g.versus) out.push(t('cmp.isBase'));
    else {
      const d = g.versus;
      const parts = { name: g.label, base: base.label, a: say(g.rate), b: say(base.rate) };
      const [near, far] = [d.low, d.high].map(Math.abs).sort((a, b) => a - b);
      out.push(d.sure ? `${t('cmp.sure', { ...parts, direction: t(d.diff > 0 ? 'cmp.higher' : 'cmp.lower') })} ${t('cmp.range', { low: gap(near!), high: gap(far!) })}` : t('cmp.unsure', { ...parts, low: gap(d.low, true), high: gap(d.high, true) }));
    }
    return { title: g.label, sentences: out };
  }
  if (visual.type === 'drivers') {
    const view = driversView(queries, results, env);
    const target = filter.filters[0]?.target;
    const factor = queries.mainKeys.findIndex((k) => k.target?.tableId === target?.tableId && k.target?.column === target?.column && (k.target?.datePart ?? null) === (target?.datePart ?? null));
    const d = view?.every.find((x) => x.factor === factor && is(x.value, tuple[0]));
    if (!view || !d) return null;
    const { say } = outcomeText(env, queries);
    const name = env.fieldLabel(queries.mainMeasures[0]!);
    return {
      title: `${d.label} (${lower(env.fieldLabel(queries.mainKeys[factor]!))})`,
      sentences: [
        `${name}: ${t('an.out', { x: say(d.rate), n: countText(env, d.n) })}.`,
        t('drv.one', { rest: say(d.rest) }) + (view.kind === 'share' && Number.isFinite(d.ratio) ? ` ${t('drv.oneTimes', { ratio: timesText(env, d.ratio) })}` : ''),
        t(d.sure ? 'drv.oneSure' : 'drv.oneUnsure'),
      ],
    };
  }
  if (visual.type === 'breakdown') {
    const { all, columns } = breakdownColumns(queries, results, env);
    const picked = columns.flatMap((c) => c.items.filter((i) => c.picked !== undefined && is(i.value, c.picked)));
    const last = picked.at(-1);
    if (!last || last.amount === null || all === null) return null;
    const say = (v: number) => env.valueText(queries.mainMeasures[0]!, v);
    const column = columns.filter((c) => c.picked !== undefined).at(-1)!;
    const rank = column.items.filter((i) => (i.amount ?? -Infinity) > last.amount!).length + 1;
    const path = picked.map((p) => p.label).join(', ');
    const ratio = queries.mainMeasures[0]!.format?.kind === 'percent' || queries.mainMeasures[0]!.agg === 'avg';
    return { title: path, sentences: [ratio ? `${say(last.amount)}.` : t('brk.head', { path, value: say(last.amount), share: percentText(env, all ? last.amount / all : 0), all: say(all) }), rank === 1 ? t('explain.largest', { n: column.items.length }) : t('explain.rank', { rank, n: column.items.length })] };
  }
  if (visual.type === 'groups') {
    const view = groupsView(queries, results, env, visual.options);
    if (!view) return null;
    const wanted = new Set(filter.tuples.map((x) => selectionKey(x)));
    const members = view.points.filter((p) => wanted.has(selectionKey([p.value])));
    if (!members.length) return null;
    const g = members[0]!.of;
    const words = describeGroup(env, queries, view.centers[g]!);
    if (members.length === 1) {
      const p = members[0]!;
      return { title: p.label, sentences: [t('grp.one', { name: p.label, g: g + 1, n: view.sizes[g]!, words }), queries.mainMeasures.map((m, j) => `${env.fieldLabel(m)}: ${env.valueText(m, p.raw[j]!)}`).join('. ') + '.'] };
    }
    const names = members.map((p) => p.label);
    return { title: t('grp.name', { n: g + 1 }), sentences: [`${words[0]!.toUpperCase()}${words.slice(1)}.`, `${names.slice(0, 12).join(', ')}${names.length > 12 ? `, ${t('brk.more', { n: names.length - 12 })}` : ''}.`] };
  }
  if (visual.type === 'multiples') {
    const view = smallCharts(queries, results, env, { ...visual.options, maxCategories: 10_000 });
    const c = view.charts.find((x) => is(x.value, tuple[0]));
    if (!c || c.last === null) return null;
    const m = queries.mainMeasures[0]!;
    const seen = c.series[0]!.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
    const top = seen.reduce((a, b) => (b.v > a.v ? b : a));
    const axis = axisText(env, queries, view.axis);
    const rank = view.charts.filter((x) => (x.last ?? -Infinity) > c.last!).length + 1;
    return {
      title: c.label,
      sentences: [t('mul.last', { at: axis(view.axis[seen.at(-1)!.i] ?? null), v: env.valueText(m, c.last) }), rank === 1 ? t('explain.largest', { n: view.charts.length }) : t('explain.rank', { rank, n: view.charts.length }), t('mul.top', { at: axis(view.axis[top.i] ?? null), v: env.valueText(m, top.v) })],
    };
  }
  return null;
}

/** Penulis nilai sumbu: deret bulanan (semua tanggal jatuh di tanggal 1) ditulis sebagai bulan dan tahun. */
export function axisText(env: Pick<ChartEnv, 'keyText' | 'locale'>, queries: Pick<VisualQueries, 'mainKeys'>, values: Scalar[], key = 1): (v: Scalar) => string {
  const field = queries.mainKeys[key]!;
  const monthly = field.dataType === 'date' && values.length > 1 && values.every((v) => /^\d{4}-\d{2}-01/.test(String(v)));
  if (!monthly) return (v) => env.keyText(field, v);
  const f = new Intl.DateTimeFormat(env.locale, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return (v) => (v === null ? env.keyText(field, v) : f.format(new Date(`${String(v).slice(0, 10)}T00:00:00Z`)));
}
