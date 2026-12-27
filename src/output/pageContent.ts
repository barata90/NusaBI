import type { QueryResult } from '../engine/result';
import type { ColumnFilter, FieldTarget } from '../model/filters';
import type { ModelSnapshot } from '../model/types';
import { filtersForVisual } from '../report/filterContext';
import { topNRequests } from '../report/filterPane';
import { fillLive, liveMeasures, liveTextsOf } from '../report/liveText';
import type { CrossFilter, DrillState, FilterCard, Page, VisualConfig } from '../report/types';
import type { ChartEnv } from '../visuals/chartEnv';
import { VisualQueryBuilder, type VisualQueries } from '../visuals/query';
import { topNFilter, topNSql } from '../visuals/topN';
import { SKIP, visualContent, type PageContent, type Results } from './content';

/**
 * Isi sebuah halaman: angka, tabel, dan kesimpulannya. Tidak bergantung pada layar, sehingga dipakai oleh ekspor di browser
 * dan oleh server saat menyusun surel dan slide sesudah pembaruan.
 */
export interface ContentSource {
  /** Tabelnya sudah dipersempit bila dibaca sebagai peran, dan penggeser skenario sudah diterapkan pada measure-nya. */
  model: ModelSnapshot;
  reportFilters: FilterCard[];
  crossFilter?: CrossFilter | null;
  drill?: Record<string, DrillState>;
  /** Tanggal hari ini (ISO) untuk filter tanggal relatif. */
  today: string;
  run(sql: string): Promise<QueryResult>;
}

/** Filter yang berlaku pada sebuah visual saat ini, tanpa Top N. */
function filtersOf(s: ContentSource, page: Page, visual: VisualConfig): ColumnFilter[] {
  const exists = (t: FieldTarget) => !!s.model.tables.find((x) => x.id === t.tableId)?.columns.some((c) => c.name === t.column);
  return filtersForVisual(page, visual, s.crossFilter ?? undefined, s.drill?.[visual.id], { reportFilters: s.reportFilters, today: s.today, columnExists: exists });
}

/** Visual yang sama dengan semua angka hidup di dalam teksnya sudah diisi. */
async function filled(s: ContentSource, builder: VisualQueryBuilder, page: Page, v: VisualConfig, env: ChartEnv): Promise<VisualConfig> {
  const used = liveMeasures(liveTextsOf(v), s.model.measures);
  if (!used.length) return v;
  const { plan, fields } = builder.numbers(used.map((m) => m.id), filtersOf(s, page, v));
  const row = (await s.run(plan.sql)).rows[0] ?? [];
  const values = fields.map((f, i) => ({ name: f.name, text: env.valueText(f, row[i] ?? null) }));
  const f = (text: string) => fillLive(text, values);
  const { subtitle, say, text } = v.options;
  return { ...v, ...(v.title ? { title: f(v.title) } : {}), options: { ...v.options, ...(subtitle ? { subtitle: f(subtitle) } : {}), ...(say ? { say: f(say) } : {}), ...(text ? { text: { heading: f(text.heading ?? ''), body: f(text.body ?? '') } } : {}) } };
}

async function resultsOf(s: ContentSource, builder: VisualQueryBuilder, page: Page, visual: VisualConfig): Promise<{ queries: VisualQueries; results: Results }> {
  const base = filtersOf(s, page, visual);
  const top = await Promise.all(topNRequests(visual).map(async (r) => topNFilter(r, (await s.run(topNSql(builder, r, base))).rows)));
  const queries = builder.build(visual, [...base, ...top], s.drill?.[visual.id], {});
  const results = Object.fromEntries(await Promise.all(Object.entries(queries.plans).map(async ([k, p]) => [k, await s.run(p.sql)] as const)));
  return { queries, results };
}

async function contentOf(s: ContentSource, builder: VisualQueryBuilder, page: Page, raw: VisualConfig, env: ChartEnv): Promise<{ v: VisualConfig; queries?: VisualQueries; results?: Results }> {
  const v = await filled(s, builder, page, raw, env);
  return SKIP.includes(v.type) ? { v } : { v, ...(await resultsOf(s, builder, page, v)) };
}

/** Semua angka di sebuah halaman, dengan filter dan pilihan yang sedang berlaku. */
export async function pageContent(s: ContentSource, page: Page, env: ChartEnv): Promise<PageContent> {
  const builder = new VisualQueryBuilder(s.model);
  const out: PageContent = { name: page.name, figures: [], visuals: [] };
  const ordered = [...page.visuals].sort((a, b) => a.layout.y - b.layout.y || a.layout.x - b.layout.x);
  for (const raw of ordered) {
    const got = await contentOf(s, builder, page, raw, env).catch(() => null);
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

/** Satu measure dengan filter seluruh laporan, di luar halaman mana pun; null bila measure-nya sudah tidak ada. */
export async function reportFigure(s: ContentSource, measureId: string, env: ChartEnv): Promise<{ name: string; value: number | null; text: string } | null> {
  if (!s.model.measures.some((m) => m.id === measureId)) return null;
  const nowhere: Page = { id: '', name: '', visuals: [] };
  const visual = { id: '', type: 'card', wells: {}, layout: { x: 0, y: 0, w: 1, h: 1 }, options: {} } as unknown as VisualConfig;
  const { plan, fields } = new VisualQueryBuilder(s.model).numbers([measureId], filtersOf({ ...s, crossFilter: null }, nowhere, visual));
  const value = (await s.run(plan.sql)).rows[0]?.[0] ?? null;
  return { name: env.fieldLabel(fields[0]!), value: typeof value === 'number' ? value : null, text: env.valueText(fields[0]!, value) };
}

/** Menjalankan semua query sebuah halaman tanpa memakai hasilnya, supaya jawabannya sudah tersimpan saat pembaca datang. */
export async function askPage(s: ContentSource, page: Page, stopped: () => boolean = () => false): Promise<void> {
  const builder = new VisualQueryBuilder(s.model);
  for (const visual of page.visuals) {
    if (stopped()) return;
    try {
      const live = liveMeasures(liveTextsOf(visual), s.model.measures);
      if (live.length) await s.run(builder.numbers(live.map((m) => m.id), filtersOf(s, page, visual)).plan.sql);
      const { queries, results } = await resultsOf(s, builder, page, visual);
      for (const plan of Object.values(queries.followUp?.(results) ?? {})) await s.run(plan.sql);
    } catch {
      // Visual yang belum lengkap, atau query yang terlalu berat, tidak menghentikan visual lain.
    }
  }
}
