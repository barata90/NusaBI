import { useRoleStore } from '../app/role';
import { runQuery } from '../app/services';
import type { FieldTarget } from '../model/filters';
import { modelSnapshot } from '../model/store';
import { filtersForVisual } from '../report/filterContext';
import { localToday, topNRequests } from '../report/filterPane';
import { useScenarioStore, withScenario } from '../report/scenario';
import { useReportStore } from '../report/store';
import type { Page, VisualConfig } from '../report/types';
import type { ChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder, type VisualQueries } from '../visuals/query';
import { topNFilter, topNSql } from '../visuals/topN';
import { SKIP, visualContent, type PageContent, type Results } from './content';

async function resultsOf(builder: VisualQueryBuilder, page: Page, visual: VisualConfig): Promise<{ queries: VisualQueries; results: Results }> {
  const s = useReportStore.getState();
  const tables = modelSnapshot().tables;
  const exists = (t: FieldTarget) => !!tables.find((x) => x.id === t.tableId)?.columns.some((c) => c.name === t.column);
  const base = filtersForVisual(page, visual, s.crossFilters[page.id], s.drill[visual.id], { reportFilters: s.filters, today: localToday(), columnExists: exists });
  const top = await Promise.all(topNRequests(visual).map(async (r) => topNFilter(r, (await runQuery(topNSql(builder, r, base))).rows)));
  const queries = builder.build(visual, [...base, ...top], s.drill[visual.id], {});
  const results = Object.fromEntries(await Promise.all(Object.entries(queries.plans).map(async ([k, p]) => [k, await runQuery(p.sql)] as const)));
  return { queries, results };
}

/** Semua angka di sebuah halaman, dengan filter dan pilihan yang sedang berlaku. */
export async function collectPage(page: Page, env: ChartEnv): Promise<PageContent> {
  const model = modelSnapshot();
  const tables = useRoleStore.getState().tables ?? model.tables;
  const builder = new VisualQueryBuilder({ ...model, tables, measures: withScenario(model.measures, useScenarioStore.getState().values) });
  const out: PageContent = { name: page.name, figures: [], visuals: [] };
  const ordered = [...page.visuals].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  for (const v of ordered) {
    if (SKIP.includes(v.type)) continue;
    let got;
    try {
      got = await resultsOf(builder, page, v);
    } catch {
      continue; // Visual yang belum lengkap atau galat tidak punya isi untuk dibawa.
    }
    const { queries, results } = got;
    if (v.type === 'card' || v.type === 'kpi') {
      const r = results.main?.rows[0] ?? results.total?.rows[0];
      const f = queries.mainMeasures[0];
      if (r && f) out.figures.push({ label: v.title?.trim() || env.fieldLabel(f), text: env.valueText(f, r[0] ?? null) });
      continue;
    }
    const content = visualContent(v, queries, results, env);
    if (content) out.visuals.push(content);
  }
  return out;
}
