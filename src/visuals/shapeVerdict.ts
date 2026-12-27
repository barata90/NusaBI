/**
 * Kesimpulan untuk grafik yang memuat lebih dari satu seri, tabel, peta panas, neraca, piramida, aliran, dan papan status.
 * Aturannya tetap dan hanya membaca angka yang tampil, sehingga kalimatnya tidak dapat menyebut hal yang tidak terlihat.
 */
import type { QueryResult } from '../engine/result';
import type { Scalar } from '../model/filters';
import type { VisualConfig } from '../report/types';
import { axisText } from './analysisExplain';
import { percentText } from './analysisText';
import type { ChartEnv } from './chartEnv';
import { walkSteps } from './peopleData';
import { keyComparator, type VisualQueries } from './query';

type Results = Record<string, QueryResult>;
type Row = readonly Scalar[];

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function shapeVerdict(visual: VisualConfig, queries: VisualQueries, results: Results, env: ChartEnv): string | null {
  const rows: Row[] = results.main?.rows ?? [];
  const { mainKeys: keys, mainMeasures: measures } = queries;
  if (rows.length < 2 || !keys.length) return null;
  const { t } = env;
  const at = keys.length;
  const say = (m: number, v: number) => env.valueText(measures[m]!, v);
  const name = (i: number) => axisText(env, queries, [...new Set(rows.map((r) => r[i] ?? null))], i);
  switch (visual.type) {
    case 'line':
    case 'area': {
      const order = keyComparator(results, 0);
      const sorted = [...rows].sort((a, b) => order(a[0] ?? null, b[0] ?? null));
      const lines = new Map<string, Array<{ x: Scalar; v: number }>>();
      const add = (s: string, x: Scalar, v: unknown) => isNumber(v) && (lines.get(s) ?? lines.set(s, []).get(s)!).push({ x, v });
      if (at === 2) for (const r of sorted) add(env.keyText(keys[1]!, r[1] ?? null), r[0] ?? null, r[2]);
      else for (const r of sorted) measures.forEach((m, j) => add(env.fieldLabel(m), r[0] ?? null, r[1 + j]));
      const moves = [...lines].filter(([, p]) => p.length > 1).map(([s, p]) => ({ s, a: p[0]!, b: p.at(-1)!, size: Math.abs(p.at(-1)!.v - p[0]!.v) / (Math.abs(p[0]!.v) || 1) }));
      if (!moves.length) return null;
      const x = name(0);
      const one = (m: (typeof moves)[number]) => t('say.line', { name: m.s, from: say(0, m.a.v), to: say(0, m.b.v) });
      const [first, last] = [x(moves[0]!.a.x), x(moves[0]!.b.x)];
      if (moves.length <= 3 && moves.every((m) => x(m.a.x) === first && x(m.b.x) === last)) return t('say.lines', { start: first, end: last, lines: moves.map(one).join('; ') });
      const most = moves.reduce((a, b) => (b.size > a.size ? b : a));
      return t('say.most', { n: moves.length, start: x(most.a.x), end: x(most.b.x), line: one(most) });
    }
    case 'bar':
    case 'column': {
      if (at !== 2 || measures.length !== 1) return null;
      const x = name(0);
      const totals = new Map<string, { x: Scalar; sum: number; best: Row }>();
      for (const r of rows) {
        if (!isNumber(r[2])) continue;
        const k = JSON.stringify(r[0] ?? null);
        const g = totals.get(k);
        if (!g) totals.set(k, { x: r[0] ?? null, sum: r[2], best: r });
        else {
          g.sum += r[2];
          if (r[2] > (g.best[2] as number)) g.best = r;
        }
      }
      const list = [...totals.values()];
      if (list.length < 2) return null;
      if (visual.options.stacking !== 'stacked' || measures[0]!.format?.kind === 'percent') {
        const top = rows.filter((r) => isNumber(r[2])).reduce((a, b) => ((b[2] as number) > (a[2] as number) ? b : a));
        return t('say.pair', { a: x(top[0] ?? null), b: env.keyText(keys[1]!, top[1] ?? null), value: say(0, top[2] as number) });
      }
      const top = list.reduce((a, b) => (b.sum > a.sum ? b : a));
      return t('say.stack', { top: x(top.x), value: say(0, top.sum), name: env.keyText(keys[1]!, top.best[1] ?? null), share: percentText(env, (top.best[2] as number) / top.sum, 0) });
    }
    case 'heatmap':
    case 'multiples':
    case 'calendar': {
      const seen = rows.filter((r) => isNumber(r[at]));
      if (seen.length < 2 || at > 2) return null;
      const [low, high] = [seen.reduce((a, b) => ((b[at] as number) < (a[at] as number) ? b : a)), seen.reduce((a, b) => ((b[at] as number) > (a[at] as number) ? b : a))];
      const where = (r: Row) => keys.map((_, i) => name(i)(r[i] ?? null)).join(', ');
      return t('say.cross', { a: where(high), high: say(0, high[at] as number), b: where(low), low: say(0, low[at] as number) });
    }
    case 'flow': {
      const top = rows.filter((r) => isNumber(r[2])).reduce<Row | null>((a, b) => (a && (a[2] as number) >= (b[2] as number) ? a : b), null);
      return top && t('say.flow', { from: env.keyText(keys[0]!, top[0] ?? null), to: env.keyText(keys[1]!, top[1] ?? null), value: say(0, top[2] as number) });
    }
    case 'walk': {
      const { steps } = walkSteps(queries, results, env);
      const changes = steps.filter((s) => s.kind !== 0);
      if (!changes.length || steps[0]!.kind !== 0) return null;
      const most = changes.reduce((a, b) => (Math.abs(b.amount) > Math.abs(a.amount) ? b : a));
      return t('say.walk', { from: say(0, steps[0]!.amount), to: say(0, steps.at(-1)!.to), name: most.label, value: say(0, most.amount) });
    }
    case 'pyramid': {
      if (measures.length < 2) return null;
      const top = (j: number) => rows.filter((r) => isNumber(r[1 + j])).reduce<Row | null>((a, b) => (a && (a[1 + j] as number) >= (b[1 + j] as number) ? a : b), null);
      const [l, r] = [top(0), top(1)];
      return l && r && t('say.pyramid', { left: env.fieldLabel(measures[0]!), l: env.keyText(keys[0]!, l[0] ?? null), lv: say(0, l[1] as number), right: env.fieldLabel(measures[1]!), r: env.keyText(keys[0]!, r[0] ?? null), rv: say(1, r[2] as number) });
    }
    case 'board': {
      const states = keys[2];
      if (!states) return null;
      const counts = new Map<string, { value: Scalar; n: number }>();
      for (const r of rows) {
        const k = JSON.stringify(r[2] ?? null);
        counts.set(k, { value: r[2] ?? null, n: (counts.get(k)?.n ?? 0) + 1 });
      }
      const order = keyComparator(results, 2);
      const parts = [...counts.values()].sort((a, b) => order(a.value, b.value)).map((c) => `${env.keyText(states, c.value)} ${new Intl.NumberFormat(env.locale).format(c.n)}`);
      return t('say.board', { n: new Intl.NumberFormat(env.locale).format(rows.length), parts: parts.join(', ') });
    }
    case 'table':
    case 'lines':
    case 'scatter': {
      const j = measures.findIndex((_, i) => rows.some((r) => isNumber(r[at + i])));
      if (j < 0) return null;
      const top = rows.filter((r) => isNumber(r[at + j])).reduce((a, b) => ((b[at + j] as number) > (a[at + j] as number) ? b : a));
      return t('say.table', { measure: env.fieldLabel(measures[j]!), name: env.keyText(keys[0]!, top[0] ?? null), value: say(j, top[at + j] as number) });
    }
    default:
      return null;
  }
}
