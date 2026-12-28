import { again } from '../engine/again';
import { browserEngine } from '../engine/duckdb';
import { materializeTable } from '../engine/transform/materialize';
import { dependencyOrder, dependentsOf } from '../engine/transform/deps';
import { t } from '../i18n';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import type { TableMeta } from '../model/types';
import { useReportStore } from '../report/store';
import { materializePlan } from '../templates/apply';
import { planTemplate, type SkippedItem } from '../templates/plan';
import type { TemplateDef, TemplateMapping } from '../templates/types';
import { validateMapping, type ValidationResult } from '../templates/validate';
import { describeError } from '../ui/errors';
import { describeIssue, importFile, isDirty, previewFile, resetReport, suggestTableName } from './actions';
import { clearHistory } from './history';
import { queryCache } from './services';
import { confirmAction, toast, useUiStore } from './uiStore';

/**
 * Aksi aplikasi untuk template laporan (Sub-fase 3B): validasi pemetaan pada data di browser, penerapan
 * rencana ke model dan laporan, dan pemuatan dataset demo. Penerapan template mengubah daftar tabel,
 * sehingga riwayat undo dikosongkan (sama seperti membuka laporan).
 */

const engine = browserEngine;

/** Tabel pengguna yang dapat menjadi sumber template (tabel tanggal tidak). */
export function templateSourceTables(): TableMeta[] {
  return useModelStore.getState().tables.filter((x) => x.source.format !== 'calendar' && !x.dateTable);
}

export function validateTemplate(tpl: TemplateDef, mapping: TemplateMapping): Promise<ValidationResult> {
  return validateMapping(engine, tpl, mapping, useModelStore.getState().tables);
}

export interface TemplateOutcome {
  pages: string[];
  tables: { modified: number; created: number };
  relationships: number;
  inactiveRelationships: number;
  measures: number;
  skipped: SkippedItem[];
  /** Langkah transformasi template yang gagal, per nama tabel. */
  issues: Array<{ table: string; messages: string[] }>;
}

/** Laporan kosong: satu halaman tanpa visual dan tanpa filter (diganti oleh halaman template). */
function reportIsEmpty(): boolean {
  const { pages, filters } = useReportStore.getState();
  return pages.length === 1 && pages[0]!.visuals.length === 0 && !pages[0]!.filters?.length && !filters.length;
}

export async function applyTemplate(tpl: TemplateDef, mapping: TemplateMapping, validation: ValidationResult): Promise<TemplateOutcome | null> {
  const ui = useUiStore.getState();
  ui.setBusy(t('template.applying'));
  const before = modelSnapshot();
  const replacePages = reportIsEmpty();
  try {
    const plan = planTemplate({
      tpl,
      mapping,
      columns: validation.columns,
      categories: validation.categories,
      tables: before.tables,
      relationships: before.relationships,
      measures: before.measures,
      pageNames: replacePages ? [] : useReportStore.getState().pages.map((p) => p.name),
      newId,
    });
    const applied = await materializePlan(engine, plan, before);
    queryCache.clear();
    useModelStore.setState((s) => ({
      tables: applied.tables,
      relationships: [...s.relationships, ...applied.relationships],
      measures: [...s.measures, ...applied.measures],
      dataVersion: s.dataVersion + 1,
      revision: s.revision + 1,
    }));
    if (plan.pages.length) {
      useReportStore.setState((s) => ({
        pages: replacePages ? plan.pages : [...s.pages, ...plan.pages],
        activePageId: plan.pages[0]!.id,
        pageHistory: replacePages ? [] : s.pageHistory,
        selectedVisualId: null,
        revision: s.revision + 1,
      }));
    }
    clearHistory();
    ui.selectTable(plan.tableIds[tpl.tables[0]!.id] ?? null);
    ui.setView('report');
    const name = (id: string) => applied.tables.find((x) => x.id === id)?.name ?? id;
    const outcome: TemplateOutcome = {
      pages: plan.pages.map((p) => p.name),
      tables: { modified: plan.modified.length, created: plan.created.length },
      relationships: applied.relationships.length,
      inactiveRelationships: applied.relationships.filter((r) => !r.active).length,
      measures: applied.measures.length,
      skipped: applied.skipped,
      issues: applied.issues.map((i) => ({ table: name(i.tableId), messages: i.issues.map(describeIssue) })),
    };
    toast('success', t('template.applied', { name: tpl.name[mapping.locale], pages: outcome.pages.length, measures: outcome.measures }));
    return outcome;
  } catch (e) {
    // Tabel fisik sudah dikembalikan oleh materializePlan; tabel dependen dibangun ulang dengan metadata lama.
    await rebuildDependents(before.tables).catch(() => undefined);
    queryCache.clear();
    toast('error', t('template.failed', { message: describeError(e, t) }));
    return null;
  } finally {
    ui.setBusy(null);
  }
}

async function rebuildDependents(tables: TableMeta[]): Promise<void> {
  const ids = new Set(tables.flatMap((x) => dependentsOf(x.id, tables)));
  for (const id of dependencyOrder(tables).order) {
    const meta = tables.find((x) => x.id === id);
    if (meta && ids.has(id)) await materializeTable(engine, meta, tables);
  }
}

/**
 * Laporan baru berisi dataset demo template: berkas CSV dimuat dengan opsi yang terdeteksi seperti dialog
 * impor. Mengembalikan false bila pengguna membatalkan atau impor gagal.
 */
export async function loadTemplateDemo(tpl: TemplateDef): Promise<boolean> {
  if (!tpl.demo) return false;
  if (isDirty() && !(await confirmAction(t('template.demoConfirm')))) return false;
  const ui = useUiStore.getState();
  ui.setBusy(t('template.demoLoading'));
  let files: File[];
  try {
    const { demoFiles } = await again(() => import('./templateDemo'));
    files = await demoFiles(tpl.demo.files);
  } catch (e) {
    toast('error', t('template.failed', { message: describeError(e, t) }));
    return false;
  } finally {
    ui.setBusy(null);
  }
  await resetReport();
  for (const file of files) {
    const name = suggestTableName(file.name);
    const preview = await previewFile(file, { name, format: 'csv' });
    const meta = await importFile(file, { name, format: 'csv', csv: { ...preview.csvDetected } });
    if (!meta) return false;
  }
  clearHistory();
  return true;
}
