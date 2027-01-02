import { create } from 'zustand';
import type { Composition } from '../composer/compose';
import type { Note } from '../composer/design';
import { code } from '../engine/again';
import { browserEngine } from '../engine/duckdb';
import { quoteIdent } from '../engine/sql';
import { materializeTable } from '../engine/transform/materialize';
import { t, useLangStore } from '../i18n';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import type { TableMeta } from '../model/types';
import { findVisual, useReportStore } from '../report/store';
import type { GeoAsset, Page } from '../report/types';
import { describeError } from '../ui/errors';
import { VisualQueryBuilder } from '../visuals/query';
import { importFile, isDirty, previewFile, resetReport } from './actions';
import { beginHistoryGroup, clearHistory, endHistoryGroup } from './history';
import { queryCache, runQuery } from './services';
import { confirmAction, toast, useUiStore } from './uiStore';

/**
 * Dashboard dari prompt memakai mesin bawaan (src/composer/): semuanya berjalan di browser, tanpa kunci API dan tanpa biaya.
 * Di sini hasilnya diterapkan ke model dan laporan. Bila tidak ada tabel yang berubah, seluruhnya menjadi satu langkah undo.
 */

export interface ComposeOutcome {
  prompt: string;
  notes: Note[];
  pages: Array<{ id: string; name: string; visuals: number }>;
  visualIds: string[];
  measures: number;
  measureIds: string[];
  relationships: number;
  tables: number;
  /** Langkah di riwayat undo; null bila tabelnya berubah sehingga tidak dapat diurungkan. */
  group: string | null;
  /** Data contoh yang dipakai. */
  starter?: string;
  ms: number;
}

interface ComposerState {
  /** Yang sedang dikerjakan; null bila tidak ada. */
  step: 'data' | 'design' | null;
  last: ComposeOutcome | null;
}

export const useComposerStore = create<ComposerState>(() => ({ step: null, last: null }));

const isEmptyReport = (): boolean => {
  const { pages, filters } = useReportStore.getState();
  return pages.every((p) => !p.visuals.length && !p.filters?.length) && !filters.length;
};

/** Memuat data contoh sebagai laporan baru. Mengembalikan false bila dibatalkan atau gagal. */
export async function loadStarter(id: string): Promise<boolean> {
  if (isDirty() && !(await confirmAction(t('file.confirmNew')))) return false;
  const ui = useUiStore.getState();
  ui.setBusy(t('composer.loadingData'));
  useComposerStore.setState({ step: 'data' });
  try {
    const { starterById, csvOf } = await code(() => import('../composer/starters'));
    const starter = starterById(id);
    if (!starter) return false;
    const lang = useLangStore.getState().lang;
    await resetReport();
    for (const table of starter.build(lang)) {
      const file = new File([csvOf(table)], `${table.name}.csv`, { type: 'text/csv' });
      const preview = await previewFile(file, { name: table.name, format: 'csv' });
      if (!(await importFile(file, { name: table.name, format: 'csv', csv: { ...preview.csvDetected } }, { quiet: true }))) return false;
    }
    clearHistory();
    return true;
  } catch (e) {
    toast('error', t('composer.failed', { message: describeError(e, t) }));
    return false;
  } finally {
    useComposerStore.setState({ step: null });
    ui.setBusy(null);
  }
}

/** Tombol tahun di sebuah halaman, supaya grafik tambahan mengikutinya (atau sengaja mengabaikannya). */
function yearSlicerOf(page: Page | undefined, tables: TableMeta[]): string | undefined {
  const dates = tables.find((x) => x.dateTable);
  return page?.visuals.find((v) => v.type === 'slicer' && v.options.required && v.fields.field?.[0]?.kind === 'column' && v.fields.field[0].tableId === dates?.id)?.id;
}

/**
 * Membuat dashboard dari prompt. `starter` memuat data contoh lebih dulu; tanpa itu, data yang terbuka yang dipakai. Halaman
 * baru ditambahkan sesudah halaman yang ada; laporan kosong langsung diisi. `add`: grafiknya ditaruh di bawah halaman yang terbuka.
 */
export async function composeDashboard(prompt: string, { starter, add = false }: { starter?: string; add?: boolean } = {}): Promise<ComposeOutcome | null> {
  const text = prompt.trim();
  if (!text || useComposerStore.getState().step) return null;
  if (starter && !(await loadStarter(starter))) return null;
  const before = modelSnapshot();
  if (!before.tables.length) {
    toast('info', t('composer.noData'));
    return null;
  }
  const ui = useUiStore.getState();
  ui.setBusy(t('composer.designing'));
  useComposerStore.setState({ step: 'design' });
  const touched: string[] = [];
  const started = performance.now();
  try {
    const { compose } = await code(() => import('../composer/compose'));
    const { lang } = useLangStore.getState();
    const currency = starter ? await code(() => import('../composer/starters')).then((m) => m.starterById(starter)?.currency?.[lang]) : undefined;
    let map: GeoAsset | null = null;
    const findMap = async (values: string[]) => {
      // Petanya pelengkap: bila berkasnya tidak dapat diambil, dashboardnya tetap jadi dengan batang.
      const prepared = await code(() => import('../geo/world')).then((m) => m.countryMap(values, { id: newId('geo'), lang })).catch(() => null);
      map = prepared?.asset ?? null;
      return prepared && { geoId: prepared.asset.id, property: prepared.property };
    };
    const report = useReportStore.getState();
    const page = report.pages.find((p) => p.id === report.activePageId);
    const addTo = add && page ? { yearSlicer: yearSlicerOf(page, before.tables) } : undefined;
    const made = await compose({ engine: browserEngine, model: before, prompt: text, lang, currency, newId, findMap, addTo, onTable: (name) => touched.push(name) });
    if (addTo && !made.pages.some((p) => p.visuals.length)) return { prompt: text, notes: made.notes, pages: [], visualIds: [], measures: 0, measureIds: [], relationships: 0, tables: 0, group: null, ms: Math.round(performance.now() - started) };
    const group = commit(before.tables, made, made.geoId ? map : null, addTo ? page! : null);
    const outcome: ComposeOutcome = {
      prompt: text,
      notes: made.notes,
      pages: made.pages.map((p) => ({ id: p.id, name: p.name, visuals: p.visuals.filter((v) => v.type !== 'text' && v.type !== 'slicer').length })),
      visualIds: made.pages.flatMap((p) => p.visuals.map((v) => v.id)),
      measures: made.measures.length,
      measureIds: made.measures.map((m) => m.id),
      relationships: made.relationships.length,
      tables: made.created.length,
      group,
      ...(starter ? { starter } : {}),
      ms: Math.round(performance.now() - started),
    };
    if (!add) useComposerStore.setState({ last: outcome });
    // Hasilnya dilihat dulu sebagai pembaca; tombol Edit membuka penyusunannya.
    if (!add) ui.setReportMode('read');
    ui.setView('report');
    return outcome;
  } catch (e) {
    await restoreTables(before.tables, touched);
    toast('error', t('composer.failed', { message: describeError(e, t) }));
    return null;
  } finally {
    useComposerStore.setState({ step: null });
    ui.setBusy(null);
  }
}

/** Memasang peta negara bawaan pada sebuah visual peta, dicocokkan dengan nilai lokasinya. */
export async function applyWorldMap(visualId: string, values: string[]): Promise<void> {
  try {
    const { countryMap } = await code(() => import('../geo/world'));
    const prepared = await countryMap(values, { id: newId('geo'), lang: useLangStore.getState().lang });
    if (!prepared) {
      toast('info', t('map.worldNoMatch'));
      return;
    }
    const store = useReportStore.getState();
    store.upsertGeo(prepared.asset);
    store.updateOptions(visualId, { map: { geoId: prepared.asset.id, property: prepared.property, focus: true } });
  } catch (e) {
    toast('error', t('geo.failed', { file: 'world.json', message: describeError(e, t) }));
  }
}

/** Memasang peta negara pada sebuah visual peta, dicocokkan dengan nilai kolom lokasinya sendiri. */
export async function drawOnWorldMap(visualId: string): Promise<boolean> {
  const field = findVisual(useReportStore.getState().pages, visualId)?.visual.fields.location?.[0];
  if (!field) return false;
  const builder = new VisualQueryBuilder(modelSnapshot());
  const values = (await runQuery(builder.plan([builder.resolve(field)], [], [], { limit: 400 }).sql)).rows.map((r) => String(r[0] ?? ''));
  await applyWorldMap(visualId, values);
  return !!findVisual(useReportStore.getState().pages, visualId)?.visual.options.map?.geoId;
}

/** Nama halaman yang belum dipakai: "Ringkasan 2". */
function freeNames(pages: Page[], taken: string[]): Page[] {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  return pages.map((p) => {
    let name = p.name;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${p.name} ${i}`;
    used.add(name.toLowerCase());
    return { ...p, name };
  });
}

function commit(old: TableMeta[], made: Composition, map: GeoAsset | null, onto: Page | null): string | null {
  // Nama tampilan saja tidak mengubah data, jadi tetap dapat diurungkan.
  const tablesChanged = made.created.length > 0 || made.tables.some((x) => {
    const before = old.find((y) => y.id === x.id);
    return !before || before.steps !== x.steps || before.rawSqlName !== x.rawSqlName;
  });
  const group = newId('compose');
  const replace = !onto && isEmptyReport();
  const names = useReportStore.getState().pages.map((p) => p.name);
  const pages = replace ? made.pages : freeNames(made.pages, names);
  if (!tablesChanged) beginHistoryGroup(group);
  else queryCache.clear();
  useModelStore.setState((s) => ({
    tables: made.tables,
    relationships: [...s.relationships, ...made.relationships],
    measures: [...s.measures, ...made.measures],
    dataVersion: s.dataVersion + (tablesChanged ? 1 : 0),
    revision: s.revision + 1,
  }));
  // Saringan permintaan ini hanya berlaku untuk halaman yang dibuatnya bila laporannya sudah berisi.
  const own = replace ? pages : pages.map((p) => ({ ...p, ...(made.design.filters.length ? { filters: made.design.filters.map((f) => ({ ...f, id: newId('flt') })) } : {}) }));
  // Grafik tambahan ditaruh di bawah isi halamannya, dengan saringan permintaannya sendiri.
  const below = onto ? Math.max(0, ...onto.visuals.map((v) => v.layout.y + v.layout.h)) : 0;
  const extra = onto
    ? made.pages.flatMap((p, i) => {
        const shift = below + made.pages.slice(0, i).reduce((n, q) => n + Math.max(0, ...q.visuals.map((v) => v.layout.y + v.layout.h)), 0);
        return p.visuals.map((v) => ({ ...v, layout: { ...v.layout, y: v.layout.y + shift }, ...(made.design.filters.length ? { filters: [...(v.filters ?? []), ...made.design.filters.map((f) => ({ ...f, id: newId('flt') }))] } : {}) }));
      })
    : [];
  useReportStore.setState((s) => ({
    pages: onto ? s.pages.map((p) => (p.id === onto.id ? { ...p, visuals: [...p.visuals, ...extra] } : p)) : replace ? own : [...s.pages, ...own],
    activePageId: onto?.id ?? own[0]!.id,
    pageHistory: replace ? [] : s.pageHistory,
    filters: replace ? made.design.filters : s.filters,
    theme: replace ? { ...s.theme, ...made.theme } : s.theme,
    ...(map ? { geo: [...s.geo, map] } : {}),
    selectedVisualId: null,
    revision: s.revision + 1,
  }));
  if (tablesChanged) clearHistory();
  else endHistoryGroup();
  return tablesChanged ? null : group;
}

/** Membuang tabel yang terlanjur dibuat dan membangun ulang tabel yang langkahnya sempat diubah. */
async function restoreTables(old: TableMeta[], touched: string[]): Promise<void> {
  const keep = new Set(old.map((x) => x.sqlName));
  for (const name of touched) if (!keep.has(name)) await browserEngine.exec(`DROP TABLE IF EXISTS ${quoteIdent(name)}`).catch(() => undefined);
  for (const meta of old) if (meta.steps?.length) await materializeTable(browserEngine, meta, old).catch(() => undefined);
  queryCache.clear();
}
