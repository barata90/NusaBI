import type { QueryResult } from '../../src/engine/result';
import type { ColumnFilter, FieldTarget } from '../../src/model/filters';
import type { ModelSnapshot } from '../../src/model/types';
import { filtersForVisual } from '../../src/report/filterContext';
import { topNRequests } from '../../src/report/filterPane';
import { liveMeasures, liveTextsOf } from '../../src/report/liveText';
import type { ReportFile } from '../../src/report/serialize';
import { VisualQueryBuilder } from '../../src/visuals/query';
import { topNFilter, topNSql } from '../../src/visuals/topN';

/**
 * Sesudah data baru dipakai, server menghitung setiap halaman satu kali dan menyimpan jawabannya. SQL-nya disusun oleh kode
 * yang sama dengan yang berjalan di browser, jadi pembaca pertama menemukan jawabannya sudah ada, juga untuk data yang besar.
 */
export async function calculatePages(file: ReportFile, model: ModelSnapshot, today: string, run: (sql: string) => Promise<QueryResult>, stopped: () => boolean): Promise<number> {
  const builder = new VisualQueryBuilder(model);
  const exists = (t: FieldTarget) => !!model.tables.find((x) => x.id === t.tableId)?.columns.some((c) => c.name === t.column);
  let asked = 0;
  const ask = (sql: string) => {
    asked++;
    return run(sql);
  };
  for (const page of file.report.pages) {
    for (const visual of page.visuals) {
      if (stopped()) return asked;
      try {
        const base: ColumnFilter[] = filtersForVisual(page, visual, undefined, undefined, { reportFilters: file.report.filters ?? [], today, columnExists: exists });
        const live = liveMeasures(liveTextsOf(visual), model.measures);
        if (live.length) await ask(builder.numbers(live.map((m) => m.id), base).plan.sql);
        const top: ColumnFilter[] = [];
        for (const request of topNRequests(visual)) top.push(topNFilter(request, (await ask(topNSql(builder, request, base))).rows));
        const queries = builder.build(visual, [...base, ...top], undefined, {});
        const results: Record<string, QueryResult> = {};
        for (const [k, plan] of Object.entries(queries.plans)) results[k] = await ask(plan.sql);
        for (const plan of Object.values(queries.followUp?.(results) ?? {})) await ask(plan.sql);
      } catch {
        // Visual yang belum lengkap, atau query yang terlalu berat, tidak menghentikan visual lain.
      }
    }
  }
  return asked;
}
