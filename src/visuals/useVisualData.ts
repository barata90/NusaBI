import { useEffect, useMemo, useRef, useState } from 'react';
import { runQuery } from '../app/services';
import type { QueryResult } from '../engine/result';
import { useModelStore } from '../model/store';
import type { ColumnFilter } from '../model/filters';
import { filtersForVisual } from '../report/filterContext';
import { useReportStore } from '../report/store';
import type { VisualConfig } from '../report/types';
import { VisualQueryBuilder, VisualQueryError, type RuntimeOptions, type VisualQueries } from './query';

export type VisualDataState =
  | { status: 'needsFields' }
  | { status: 'error'; error: unknown }
  | { status: 'loading'; queries: VisualQueries; results: Record<string, QueryResult> | null }
  | { status: 'ready'; queries: VisualQueries; results: Record<string, QueryResult> };

const DEBOUNCE_MS = 60;

/** Filter yang berlaku untuk visual, diserialisasi agar pembanding store tetap stabil. */
export function useVisualFilters(visual: VisualConfig): ColumnFilter[] {
  const json = useReportStore((s) => {
    const page = s.pages.find((p) => p.visuals.some((v) => v.id === visual.id));
    if (!page) return '[]';
    return JSON.stringify(filtersForVisual(page, visual, s.crossFilters[page.id], s.drill[visual.id]));
  });
  return useMemo(() => JSON.parse(json) as ColumnFilter[], [json]);
}

export function useQueryBuilder(): VisualQueryBuilder {
  const tables = useModelStore((s) => s.tables);
  const relationships = useModelStore((s) => s.relationships);
  const measures = useModelStore((s) => s.measures);
  return useMemo(() => new VisualQueryBuilder({ tables, relationships, measures }), [tables, relationships, measures]);
}

/**
 * Menyusun query visual, menjalankannya lewat cache (dengan debounce), dan
 * mempertahankan hasil sebelumnya selama query baru berjalan agar tidak berkedip.
 */
export function useVisualData(visual: VisualConfig, runtime: RuntimeOptions = {}): VisualDataState {
  const builder = useQueryBuilder();
  const dataVersion = useModelStore((s) => s.dataVersion);
  const filters = useVisualFilters(visual);
  const drill = useReportStore((s) => s.drill[visual.id]);
  const runtimeKey = JSON.stringify(runtime);

  const built = useMemo((): { queries: VisualQueries } | { error: unknown } => {
    try {
      return { queries: builder.build(visual, filters, drill, JSON.parse(runtimeKey) as RuntimeOptions) };
    } catch (e) {
      return { error: e };
    }
  }, [builder, visual, filters, drill, runtimeKey]);

  const signature = 'queries' in built ? JSON.stringify(Object.entries(built.queries.plans).map(([k, p]) => [k, p.sql])) : '';
  const [state, setState] = useState<{ signature: string; version: number; results: Record<string, QueryResult> | null; error: unknown }>({
    signature: '',
    version: -1,
    results: null,
    error: null,
  });
  const lastResults = useRef<Record<string, QueryResult> | null>(null);

  useEffect(() => {
    if (!('queries' in built)) return;
    let cancelled = false;
    const plans = built.queries.plans;
    const timer = setTimeout(() => {
      Promise.all(Object.entries(plans).map(async ([name, plan]) => [name, await runQuery(plan.sql)] as const))
        .then((entries) => {
          if (cancelled) return;
          const results = Object.fromEntries(entries);
          lastResults.current = results;
          setState({ signature, version: dataVersion, results, error: null });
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
  const fresh = state.signature === signature && state.version === dataVersion;
  if (fresh && state.error) return { status: 'error', error: state.error };
  if (fresh && state.results) return { status: 'ready', queries: built.queries, results: state.results };
  return { status: 'loading', queries: built.queries, results: lastResults.current };
}
