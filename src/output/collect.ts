import { useRoleStore } from '../app/role';
import { runQuery } from '../app/services';
import { modelSnapshot } from '../model/store';
import { localToday } from '../report/filterPane';
import { useScenarioStore, withScenario } from '../report/scenario';
import { useReportStore } from '../report/store';
import type { Page } from '../report/types';
import type { ChartEnv } from '../visuals/chartEnv';
import type { PageContent } from './content';
import { pageContent } from './pageContent';

/** Isi halaman seperti yang sedang dilihat orangnya: peran, penggeser, filter, dan pilihannya ikut. */
export function collectPage(page: Page, env: ChartEnv): Promise<PageContent> {
  const model = modelSnapshot();
  const { filters, crossFilters, drill } = useReportStore.getState();
  const tables = useRoleStore.getState().tables ?? model.tables;
  return pageContent({ model: { ...model, tables, measures: withScenario(model.measures, useScenarioStore.getState().values) }, reportFilters: filters, crossFilter: crossFilters[page.id], drill, today: localToday(), run: runQuery }, page, env);
}
