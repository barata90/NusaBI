import { useRoleStore } from '../app/role';
import { runQuery } from '../app/services';
import type { ColumnFilter, FieldTarget } from '../model/filters';
import { modelSnapshot } from '../model/store';
import { filtersForVisual } from '../report/filterContext';
import { localToday, topNRequests } from '../report/filterPane';
import { fillLive, liveMeasures, liveTextsOf } from '../report/liveText';
import { useScenarioStore, withScenario } from '../report/scenario';
import { useReportStore } from '../report/store';
import type { Page, VisualConfig } from '../report/types';
import type { ChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder, type VisualQueries } from '../visuals/query';
import { topNFilter, topNSql } from '../visuals/topN';
import { SKIP, visualContent, type PageContent, type Results } from './content';

/** Filter yang berlaku pada sebuah visual saat ini, tanpa Top N. */
function filtersOf(page: Page, visual: VisualConfig): ColumnFilter[] {
  const s = useReportStore.getState();
  const tables = modelSnapshot().tables;
  const exists = (t: FieldTarget) => !!tables.find((x) => x.id === t.tableId)?.columns.some((c) => c.name === t.column);
  return filtersForVisual(page, visual, s.crossFilters[page.id], s.drill[visual.id], { reportFilters: s.filters, today: localToday(), columnExists: exists });
}

/** Visual yang sama dengan semua angka hidup di dalam teksnya sudah diisi. */
async function filled(builder: VisualQueryBuilder, page: Page, v: VisualConfig, env: ChartEnv): Promise<VisualConfig> {
  const used = liveMeasures(liveTextsOf(v), modelSnapshot().measures);
  if (!used.length) return v;
  const { plan, fields } = builder.numbers(used.map((m) => m.id), filtersOf(page, v));
  const row = (await runQuery(plan.sql)).rows[0] ?? [];
  const values = fields.map((f, i) => ({ name: f.name, text: env.valueText(f, row[i] ?? null) }));
  const f = (s: string) => fillLive(s, values);
  const { subtitle, say, text } = v.options;
  return { ...v, ...(v.title ? { title: f(v.title) } : {}), options: { ...v.options, ...(subtitle ? { subtitle: f(subtitle) } : {}), ...(say ? { say: f(say) } : {}), ...(text ? { text: { heading: f(text.heading ?? ''), body: f(text.body ?? '') } } : {}) } };
}

async function resultsOf(builder: VisualQueryBuilder, page: Page, visual: VisualConfig): Promise<{ queries: VisualQueries; results: Results }> {
  const base = filtersOf(page, visual);
  const top = await Promise.all(topNRequests(visual).map(async (r) => topNFilter(r, (await runQuery(topNSql(builder, r, base))).rows)));
  const queries = builder.build(visual, [...base, ...top], useReportStore.getState().drill[visual.id], {});
  const results = Object.fromEntries(await Promise.all(Object.entries(queries.plans).map(async ([k, p]) => [k, await runQuery(p.sql)] as const)));
  return { queries, results };
}

async function contentOf(builder: VisualQueryBuilder, page: Page, raw: VisualConfig, env: ChartEnv): Promise<{ v: VisualConfig; queries?: VisualQueries; results?: Results }> {
  const v = await filled(builder, page, raw, env);
  return SKIP.includes(v.type) ? { v } : { v, ...(await resultsOf(builder, page, v)) };
}

/** Semua angka di sebuah halaman, dengan filter dan pilihan yang sedang berlaku. */
export async function collectPage(page: Page, env: ChartEnv): Promise<PageContent> {
  const model = modelSnapshot();
  const tables = useRoleStore.getState().tables ?? model.tables;
  const builder = new VisualQueryBuilder({ ...model, tables, measures: withScenario(model.measures, useScenarioStore.getState().values) });
  const out: PageContent = { name: page.name, figures: [], visuals: [] };
  const ordered = [...page.visuals].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  for (const raw of ordered) {
    const got = await contentOf(builder, page, raw, env).catch(() => null);
    if (!got) continue; // Visual yang belum lengkap atau galat tidak punya isi untuk dibawa.
    const { v, queries, results } = got;
    if (v.type === 'text') out.heading ??= v.options.text?.heading;
    if (!queries || !results) continue;
    if (v.type === 'card' || v.type === 'kpi') {
      const r = results.main?.rows[0] ?? results.total?.rows[0];
      const f = queries.mainMeasures[0];
      if (r && f) out.figures.push({ id: v.id, label: v.title?.trim() || env.fieldLabel(f), text: env.valueText(f, r[0] ?? null) });
      continue;
    }
    const content = visualContent(v, queries, results, env);
    if (content) out.visuals.push(content);
  }
  return out;
}
