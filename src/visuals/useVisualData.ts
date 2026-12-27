import { useEffect, useMemo, useRef, useState } from 'react';
import { useRoleStore } from '../app/role';
import { runQuery } from '../app/services';
import type { QueryResult } from '../engine/result';
import { useModelStore } from '../model/store';
import type { ColumnFilter, FieldTarget } from '../model/filters';
import { crossReaches, filtersForVisual, marksSelection } from '../report/filterContext';
import { localToday, topNRequests } from '../report/filterPane';
import { useScenarioStore, withScenario } from '../report/scenario';
import { useReportStore } from '../report/store';
import type { CrossFilter, VisualConfig } from '../report/types';
import { VisualQueryBuilder, VisualQueryError, type RuntimeOptions, type VisualQueries } from './query';
import { MARKED, markedPlan } from './marked';
import { topNFilter, topNSql } from './topN';
import { forecastInput, forecastKey, type VisualDerived } from './forecastData';
import { computeForecast } from '../forecast/client';

export type VisualDataState =
  | { status: 'needsFields' }
  | { status: 'error'; error: unknown }
  | { status: 'loading'; queries: VisualQueries; results: Record<string, QueryResult> | null; derived?: VisualDerived }
  | { status: 'ready'; queries: VisualQueries; results: Record<string, QueryResult>; derived?: VisualDerived };

/**
 * Hasil turunan yang dihitung sesudah query (peramalan di Web Worker). Galat peramalan disimpan di
 * hasilnya sendiri sehingga visual tetap tampil dengan catatan.
 */
async function deriveResults(queries: VisualQueries, results: Record<string, QueryResult>): Promise<VisualDerived> {
  const input = forecastInput(queries, results);
  if (!input || input.status !== 'ok') return {};
  const key = forecastKey(input);
  try {
    return { forecast: { key, result: await computeForecast(input.values, input.settings) } };
  } catch (e) {
    return { forecast: { key, error: e instanceof Error ? e.message : String(e) } };
  }
}

const DEBOUNCE_MS = 60;

/**
 * Filter yang berlaku untuk visual (tanpa Top N), diserialisasi agar pembanding store tetap stabil.
 * Kartu panel Filter yang kolomnya tidak ada lagi di model tidak diterapkan (ditandai di panel Filter).
 * `clicked` false: tanpa pilihan di grafik lain (grafik yang menandai pilihannya tetap menampilkan semuanya).
 */
export function useVisualFilters(visual: VisualConfig, clicked = true): ColumnFilter[] {
  const columnsKey = useModelStore((s) => s.tables.map((t) => `${t.id}:${t.columns.map((c) => c.name).join(',')}`).join('|'));
  const json = useReportStore((s) => {
    const page = s.pages.find((p) => p.visuals.some((v) => v.id === visual.id));
    if (!page) return '[]';
    void columnsKey;
    const tables = useModelStore.getState().tables;
    const exists = (t: FieldTarget) => !!tables.find((x) => x.id === t.tableId)?.columns.some((c) => c.name === t.column);
    return JSON.stringify(filtersForVisual(page, visual, clicked ? s.crossFilters[page.id] : null, s.drill[visual.id], { reportFilters: s.filters, today: localToday(), columnExists: exists }));
  });
  return useMemo(() => JSON.parse(json) as ColumnFilter[], [json]);
}

/** Pilihan di grafik lain yang harus ditandai di visual ini, atau teks kosong. */
function useMarking(visual: VisualConfig): string {
  return useReportStore((s) => {
    if (!marksSelection(visual)) return '';
    const page = s.pages.find((p) => p.visuals.some((v) => v.id === visual.id));
    const cross = page && s.crossFilters[page.id];
    return crossReaches(visual, cross) ? JSON.stringify(cross.filters) : '';
  });
}

type TopNState = { status: 'ready'; filters: ColumnFilter[] } | { status: 'loading'; filters: ColumnFilter[] | null } | { status: 'error'; error: unknown };

/**
 * Menghitung kartu Top N visual lebih dulu (query engine), lalu menambahkannya ke filter visual.
 * Selama dihitung, filter hasil sebelumnya dipertahankan agar visual tidak berkedip.
 */
function useTopNFilters(builder: VisualQueryBuilder, visual: VisualConfig, base: ColumnFilter[], dataVersion: number): TopNState {
  const requests = useMemo(() => topNRequests(visual), [visual]);
  const planned = useMemo((): { sqls: string[] } | { error: unknown } => {
    try {
      return { sqls: requests.map((r) => topNSql(builder, r, base)) };
    } catch (error) {
      return { error };
    }
  }, [builder, requests, base]);
  const signature = 'sqls' in planned ? JSON.stringify(planned.sqls) : '';
  const [state, setState] = useState<{ signature: string; version: number; filters: ColumnFilter[] | null; error: unknown }>({ signature: '', version: -1, filters: null, error: null });
  const last = useRef<ColumnFilter[] | null>(null);
  useEffect(() => {
    if (!('sqls' in planned) || planned.sqls.length === 0) return;
    let cancelled = false;
    Promise.all(planned.sqls.map((sql) => runQuery(sql)))
      .then((results) => {
        if (cancelled) return;
        const filters = [...base, ...results.map((r, i) => topNFilter(requests[i]!, r.rows))];
        last.current = filters;
        setState({ signature, version: dataVersion, filters, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ signature, version: dataVersion, filters: null, error });
      });
    return () => {
      cancelled = true;
    };
    // `signature` merangkum SQL Top N (termasuk filter dasar); `planned` sengaja tidak dijadikan dependensi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, dataVersion]);
  if ('error' in planned) return { status: 'error', error: planned.error };
  if (requests.length === 0) return { status: 'ready', filters: base };
  const fresh = state.signature === signature && state.version === dataVersion;
  if (fresh && state.error) return { status: 'error', error: state.error };
  if (fresh && state.filters) return { status: 'ready', filters: state.filters };
  return { status: 'loading', filters: last.current };
}

export function useQueryBuilder(): VisualQueryBuilder {
  // Melihat sebagai peran: tabel dibaca dari pandangan yang sudah dipersempit.
  const own = useModelStore((s) => s.tables);
  const limited = useRoleStore((s) => s.tables);
  const tables = limited ?? own;
  const relationships = useModelStore((s) => s.relationships);
  const measures = useModelStore((s) => s.measures);
  // Penggeser yang sedang dicoba pembaca menggantikan nilai bawaannya di semua visual.
  const tried = useScenarioStore((s) => s.values);
  return useMemo(() => new VisualQueryBuilder({ tables, relationships, measures: withScenario(measures, tried) }), [tables, relationships, measures, tried]);
}

/**
 * Menyusun query visual, menjalankannya lewat cache (dengan debounce), dan
 * mempertahankan hasil sebelumnya selama query baru berjalan agar tidak berkedip.
 */
export function useVisualData(visual: VisualConfig, runtime: RuntimeOptions = {}): VisualDataState {
  const builder = useQueryBuilder();
  const dataVersion = useModelStore((s) => s.dataVersion);
  const marking = useMarking(visual);
  const base = useVisualFilters(visual, !marking);
  const topN = useTopNFilters(builder, visual, base, dataVersion);
  const filters = topN.status === 'error' ? base : topN.filters;
  const drill = useReportStore((s) => s.drill[visual.id]);
  const runtimeKey = JSON.stringify(runtime);

  const built = useMemo((): { queries: VisualQueries } | { error: unknown } => {
    try {
      const queries = builder.build(visual, filters ?? base, drill, JSON.parse(runtimeKey) as RuntimeOptions);
      if (marking) queries.plans[MARKED] = markedPlan(builder, visual, filters ?? base, JSON.parse(marking) as CrossFilter['filters'], drill);
      return { queries };
    } catch (e) {
      return { error: e };
    }
  }, [builder, visual, filters, base, drill, runtimeKey, marking]);

  // Query utama menunggu Top N pertama selesai dihitung (tanpa itu visual sesaat tampil tanpa filter Top N).
  const waiting = filters === null;
  // Opsi runtime ikut tanda tangan: query lanjutan (mis. kontribusi visual Insight) bergantung padanya
  // walaupun SQL query utama tidak berubah.
  // Pengaturan peramalan ikut tanda tangan: hasil turunan berubah walaupun SQL tidak.
  const signature =
    'queries' in built && !waiting ? JSON.stringify([Object.entries(built.queries.plans).map(([k, p]) => [k, p.sql]), runtimeKey, built.queries.forecast ?? null]) : '';
  const [state, setState] = useState<{ signature: string; version: number; results: Record<string, QueryResult> | null; derived?: VisualDerived; error: unknown }>({
    signature: '',
    version: -1,
    results: null,
    error: null,
  });
  const lastResults = useRef<Record<string, QueryResult> | null>(null);
  const lastDerived = useRef<VisualDerived | undefined>(undefined);

  useEffect(() => {
    if (!('queries' in built) || !signature) return;
    let cancelled = false;
    const plans = built.queries.plans;
    const timer = setTimeout(() => {
      const followUp = built.queries.followUp;
      Promise.all(Object.entries(plans).map(async ([name, plan]) => [name, await runQuery(plan.sql)] as const))
        .then(async (entries) => {
          let results: Record<string, QueryResult> = Object.fromEntries(entries);
          // Query lanjutan (mis. nilai "Lainnya") bergantung pada hasil query utama.
          const more = followUp?.(results) ?? {};
          if (Object.keys(more).length) {
            const extra = await Promise.all(Object.entries(more).map(async ([name, plan]) => [name, await runQuery(plan.sql)] as const));
            results = { ...results, ...Object.fromEntries(extra) };
          }
          const derived = await deriveResults(built.queries, results);
          if (cancelled) return;
          lastResults.current = results;
          lastDerived.current = derived;
          setState({ signature, version: dataVersion, results, derived, error: null });
        })
        .catch((error: unknown) => {
          if (!cancelled) setState({ signature, version: dataVersion, results: null, error });
        });
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `signature` merangkum seluruh SQL; `built` sengaja tidak dijadikan dependensi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, dataVersion]);

  if ('error' in built) {
    if (built.error instanceof VisualQueryError && built.error.code === 'needsFields') return { status: 'needsFields' };
    return { status: 'error', error: built.error };
  }
  if (topN.status === 'error') return { status: 'error', error: topN.error };
  const fresh = state.signature === signature && state.version === dataVersion;
  if (fresh && state.error) return { status: 'error', error: state.error };
  if (fresh && state.results) return { status: 'ready', queries: built.queries, results: state.results, derived: state.derived };
  return { status: 'loading', queries: built.queries, results: lastResults.current, derived: lastDerived.current };
}
