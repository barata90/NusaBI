import { create } from 'zustand';
import type { FilterPredicate } from '../model/filters';
import { newId } from '../model/store';
import type { TableMeta } from '../model/types';
import { applyBookmarkState, captureBookmark, type BookmarkIssue } from './bookmarks';
import { VISUALS } from '../visuals/registry';
import { fieldRefKey } from '../visuals/conditionalFormat';
import type {
  Bookmark,
  ConditionalFormat,
  CrossFilter,
  DrillState,
  FieldRef,
  GeoAsset,
  GridLayout,
  Page,
  ThemeSettings,
  VisualConfig,
  VisualOptions,
  VisualType,
  WellId,
} from './types';

export const GRID_COLS = 24;

export interface ReportSnapshot {
  pages: Page[];
  theme: ThemeSettings;
  bookmarks?: Bookmark[];
  /** GeoJSON peta choropleth (Sub-fase 2C-2). */
  geo?: GeoAsset[];
}

const HISTORY_LIMIT = 50;

interface ReportState extends ReportSnapshot {
  bookmarks: Bookmark[];
  geo: GeoAsset[];
  activePageId: string;
  /** Riwayat halaman untuk aksi "Kembali" (tidak disimpan). */
  pageHistory: string[];
  selectedVisualId: string | null;
  /** Status interaksi (tidak disimpan): cross-filter per halaman dan drill per visual. */
  crossFilters: Record<string, CrossFilter | null>;
  drill: Record<string, DrillState>;
  drillMode: Record<string, boolean>;
  revision: number;

  addPage(name: string): string;
  renamePage(id: string, name: string): void;
  duplicatePage(id: string, name: string): void;
  removePage(id: string): void;
  setActivePage(id: string): void;

  addVisual(type: VisualType, layout?: Partial<GridLayout>): string;
  updateVisual(id: string, patch: Partial<Omit<VisualConfig, 'id'>>): void;
  updateOptions(id: string, patch: Partial<VisualOptions>): void;
  removeVisual(id: string): void;
  duplicateVisual(id: string): void;
  setLayouts(pageId: string, layouts: Array<GridLayout & { i: string }>): void;
  select(id: string | null): void;

  addField(visualId: string, well: WellId, ref: FieldRef, index?: number): void;
  replaceField(visualId: string, well: WellId, index: number, ref: FieldRef): void;
  removeField(visualId: string, well: WellId, index: number): void;
  moveField(visualId: string, well: WellId, from: number, to: number): void;
  pruneFields(predicate: (ref: FieldRef) => boolean): void;

  setConditionalFormats(visualId: string, formats: ConditionalFormat[]): void;

  setSelection(visualId: string, predicate: FilterPredicate | null): void;
  setCrossFilter(pageId: string, cf: CrossFilter | null): void;
  setDrill(visualId: string, state: DrillState | null): void;
  toggleDrillMode(visualId: string): void;

  addBookmark(name: string): Bookmark;
  updateBookmark(id: string): void;
  renameBookmark(id: string, name: string): void;
  moveBookmark(id: string, delta: -1 | 1): void;
  removeBookmark(id: string): void;
  /** Menerapkan bookmark; mengembalikan masalah (elemen yang hilang), atau null bila bookmark tidak ada. */
  applyBookmark(id: string, tables: TableMeta[]): BookmarkIssue[] | null;
  /** Kembali ke halaman sebelumnya; false bila tidak ada riwayat. */
  goBack(): boolean;
  /** Menghapus pilihan slicer dan cross-filter di satu halaman. */
  clearPageFilters(pageId: string): void;

  /** Menambah aset GeoJSON, atau mengganti isi aset dengan id yang sama (impor ulang). */
  upsertGeo(asset: GeoAsset): void;

  setTheme(patch: Partial<ThemeSettings>): void;
  replaceAll(snapshot: ReportSnapshot): void;
  reset(firstPageName: string): void;
}

function makePage(name: string): Page {
  return { id: newId('page'), name, visuals: [] };
}

function mapVisual(pages: Page[], id: string, fn: (v: VisualConfig) => VisualConfig): Page[] {
  return pages.map((p) => (p.visuals.some((v) => v.id === id) ? { ...p, visuals: p.visuals.map((v) => (v.id === id ? fn(v) : v)) } : p));
}

export function findVisual(pages: Page[], id: string): { page: Page; visual: VisualConfig } | null {
  for (const page of pages) {
    const visual = page.visuals.find((v) => v.id === id);
    if (visual) return { page, visual };
  }
  return null;
}

/** Posisi kosong pertama: di bawah visual terbawah, atau di kanan bila masih muat. */
function placeNew(page: Page, w: number, h: number): GridLayout {
  if (page.visuals.length === 0) return { x: 0, y: 0, w, h };
  const bottom = Math.max(...page.visuals.map((v) => v.layout.y + v.layout.h));
  const lastRow = page.visuals.filter((v) => v.layout.y + v.layout.h === bottom);
  const right = Math.max(...lastRow.map((v) => v.layout.x + v.layout.w));
  const top = Math.min(...lastRow.map((v) => v.layout.y));
  if (right + w <= GRID_COLS) {
    const blocked = page.visuals.some(
      (v) => v.layout.x < right + w && v.layout.x + v.layout.w > right && v.layout.y < top + h && v.layout.y + v.layout.h > top,
    );
    if (!blocked) return { x: right, y: top, w, h };
  }
  return { x: 0, y: bottom, w, h };
}

const initialPage = makePage('Halaman 1');

function prefersDark(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

export const useReportStore = create<ReportState>((set, get) => {
  const touch = (s: ReportState) => ({ revision: s.revision + 1 });
  /** Perubahan field menghapus status drill dan cross-filter yang bersumber dari visual tersebut. */
  const resetInteraction = (s: ReportState, visualId: string) => {
    const drill = { ...s.drill };
    delete drill[visualId];
    const crossFilters = Object.fromEntries(
      Object.entries(s.crossFilters).map(([k, cf]) => [k, cf?.sourceVisualId === visualId ? null : cf]),
    );
    return { drill, crossFilters };
  };

  return {
    pages: [initialPage],
    theme: { mode: prefersDark() ? 'dark' : 'light', paletteId: 'standar' },
    bookmarks: [],
    geo: [],
    activePageId: initialPage.id,
    pageHistory: [],
    selectedVisualId: null,
    crossFilters: {},
    drill: {},
    drillMode: {},
    revision: 0,

    addPage: (name) => {
      const page = makePage(name);
      set((s) => ({ pages: [...s.pages, page], activePageId: page.id, selectedVisualId: null, ...touch(s) }));
      return page.id;
    },
    renamePage: (id, name) => set((s) => ({ pages: s.pages.map((p) => (p.id === id ? { ...p, name } : p)), ...touch(s) })),
    duplicatePage: (id, name) =>
      set((s) => {
        const src = s.pages.find((p) => p.id === id);
        if (!src) return s;
        const copy: Page = {
          id: newId('page'),
          name,
          visuals: src.visuals.map((v) => ({ ...structuredClone(v), id: newId('vis') })),
        };
        const idx = s.pages.findIndex((p) => p.id === id);
        const pages = [...s.pages.slice(0, idx + 1), copy, ...s.pages.slice(idx + 1)];
        return { pages, activePageId: copy.id, selectedVisualId: null, ...touch(s) };
      }),
    removePage: (id) =>
      set((s) => {
        if (s.pages.length <= 1) return s;
        const idx = s.pages.findIndex((p) => p.id === id);
        const pages = s.pages.filter((p) => p.id !== id);
        const activePageId = s.activePageId === id ? pages[Math.max(0, idx - 1)]!.id : s.activePageId;
        return { pages, activePageId, selectedVisualId: null, pageHistory: s.pageHistory.filter((p) => p !== id), ...touch(s) };
      }),
    setActivePage: (id) =>
      set((s) => {
        if (id === s.activePageId || !s.pages.some((p) => p.id === id)) return { selectedVisualId: null };
        return { activePageId: id, selectedVisualId: null, pageHistory: [...s.pageHistory, s.activePageId].slice(-HISTORY_LIMIT) };
      }),

    addVisual: (type, layout) => {
      const def = VISUALS[type];
      const id = newId('vis');
      set((s) => {
        const page = s.pages.find((p) => p.id === s.activePageId)!;
        const w = layout?.w ?? def.defaultSize.w;
        const h = layout?.h ?? def.defaultSize.h;
        const pos = layout?.x !== undefined && layout?.y !== undefined ? { x: layout.x, y: layout.y, w, h } : placeNew(page, w, h);
        const visual: VisualConfig = { id, type, layout: pos, fields: {}, options: { ...def.defaultOptions } };
        return {
          pages: s.pages.map((p) => (p.id === page.id ? { ...p, visuals: [...p.visuals, visual] } : p)),
          selectedVisualId: id,
          ...touch(s),
        };
      });
      return id;
    },
    updateVisual: (id, patch) =>
      set((s) => {
        const typeChanged = patch.type !== undefined;
        return {
          pages: mapVisual(s.pages, id, (v) => {
            const next = { ...v, ...patch };
            // Saat jenis visual diganti, pindahkan field ke sumur yang setara bila ada.
            if (typeChanged && patch.type !== v.type) {
              const def = VISUALS[patch.type!];
              const fields: VisualConfig['fields'] = {};
              const columns = [
                ...(v.fields.axis ?? []),
                ...(v.fields.category ?? []),
                ...(v.fields.rows ?? []),
                ...(v.fields.details ?? []),
                ...(v.fields.location ?? []),
                ...(v.fields.field ?? []),
              ];
              const measures = [...(v.fields.values ?? []), ...(v.fields.x ?? []), ...(v.fields.y ?? [])];
              const optional: WellId[] = ['tooltips', 'target', 'size', 'trend', 'min', 'max', 'group'];
              for (const well of def.wells) {
                const pool = well.accepts === 'column' ? columns : measures;
                const picked = optional.includes(well.id) ? [] : pool.splice(0, well.max ?? pool.length);
                if (picked.length) fields[well.id] = picked;
              }
              if (v.fields.legend && def.wells.some((w) => w.id === 'legend')) fields.legend = v.fields.legend;
              next.fields = fields;
              next.options = { ...def.defaultOptions, ...v.options, ...(patch.options ?? {}) };
              next.selection = null;
            }
            return next;
          }),
          ...(typeChanged ? resetInteraction(s, id) : {}),
          ...touch(s),
        };
      }),
    updateOptions: (id, patch) =>
      set((s) => ({ pages: mapVisual(s.pages, id, (v) => ({ ...v, options: { ...v.options, ...patch } })), ...touch(s) })),
    removeVisual: (id) =>
      set((s) => ({
        pages: s.pages.map((p) => ({ ...p, visuals: p.visuals.filter((v) => v.id !== id) })),
        selectedVisualId: s.selectedVisualId === id ? null : s.selectedVisualId,
        ...resetInteraction(s, id),
        ...touch(s),
      })),
    duplicateVisual: (id) => {
      const found = findVisual(get().pages, id);
      if (!found) return;
      const copyId = newId('vis');
      set((s) => {
        const copy: VisualConfig = { ...structuredClone(found.visual), id: copyId };
        copy.layout = placeNew(found.page, copy.layout.w, copy.layout.h);
        return {
          pages: s.pages.map((p) => (p.id === found.page.id ? { ...p, visuals: [...p.visuals, copy] } : p)),
          selectedVisualId: copyId,
          ...touch(s),
        };
      });
    },
    setLayouts: (pageId, layouts) =>
      set((s) => {
        let changed = false;
        const pages = s.pages.map((p) => {
          if (p.id !== pageId) return p;
          return {
            ...p,
            visuals: p.visuals.map((v) => {
              const l = layouts.find((x) => x.i === v.id);
              if (!l) return v;
              if (l.x === v.layout.x && l.y === v.layout.y && l.w === v.layout.w && l.h === v.layout.h) return v;
              changed = true;
              return { ...v, layout: { x: l.x, y: l.y, w: l.w, h: l.h } };
            }),
          };
        });
        return changed ? { pages, ...touch(s) } : s;
      }),
    select: (id) => set({ selectedVisualId: id }),

    addField: (visualId, well, ref, index) =>
      set((s) => {
        const found = findVisual(s.pages, visualId);
        if (!found) return s;
        const def = VISUALS[found.visual.type].wells.find((w) => w.id === well);
        if (!def) return s;
        return {
          pages: mapVisual(s.pages, visualId, (v) => {
            let list = [...(v.fields[well] ?? [])];
            if (def.max === 1) list = [ref];
            else {
              list.splice(index ?? list.length, 0, ref);
              if (def.max && list.length > def.max) list = list.slice(0, def.max);
            }
            return { ...v, fields: { ...v.fields, [well]: list }, selection: well === 'field' ? null : v.selection };
          }),
          ...resetInteraction(s, visualId),
          ...touch(s),
        };
      }),
    replaceField: (visualId, well, index, ref) =>
      set((s) => ({
        pages: mapVisual(s.pages, visualId, (v) => {
          const list = [...(v.fields[well] ?? [])];
          const old = list[index];
          list[index] = ref;
          // Format kondisional mengikuti field yang diganti (mis. agregasi Jumlah → Rata-rata).
          const swap = (r: typeof ref | undefined) => (r && old && fieldRefKey(r) === fieldRefKey(old) ? ref : r);
          const conditionalFormats = v.conditionalFormats?.map((f) => ({ ...f, target: swap(f.target)!, ...(f.basis ? { basis: swap(f.basis) } : {}) }));
          return { ...v, fields: { ...v.fields, [well]: list }, ...(conditionalFormats ? { conditionalFormats } : {}) };
        }),
        ...resetInteraction(s, visualId),
        ...touch(s),
      })),
    removeField: (visualId, well, index) =>
      set((s) => ({
        pages: mapVisual(s.pages, visualId, (v) => {
          const list = (v.fields[well] ?? []).filter((_, i) => i !== index);
          return { ...v, fields: { ...v.fields, [well]: list }, selection: well === 'field' ? null : v.selection };
        }),
        ...resetInteraction(s, visualId),
        ...touch(s),
      })),
    moveField: (visualId, well, from, to) =>
      set((s) => ({
        pages: mapVisual(s.pages, visualId, (v) => {
          const list = [...(v.fields[well] ?? [])];
          if (to < 0 || to >= list.length) return v;
          const [item] = list.splice(from, 1);
          list.splice(to, 0, item!);
          return { ...v, fields: { ...v.fields, [well]: list } };
        }),
        ...resetInteraction(s, visualId),
        ...touch(s),
      })),
    pruneFields: (predicate) =>
      set((s) => ({
        pages: s.pages.map((p) => ({
          ...p,
          visuals: p.visuals.map((v) => {
            const fields: VisualConfig['fields'] = {};
            let changed = false;
            for (const [well, list] of Object.entries(v.fields) as Array<[WellId, FieldRef[]]>) {
              const kept = list.filter((r) => !predicate(r));
              if (kept.length !== list.length) changed = true;
              fields[well] = kept;
            }
            return changed ? { ...v, fields, selection: fields.field?.length ? v.selection : null } : v;
          }),
        })),
        crossFilters: {},
        drill: {},
        ...touch(s),
      })),

    setConditionalFormats: (visualId, formats) =>
      set((s) => ({ pages: mapVisual(s.pages, visualId, (v) => ({ ...v, conditionalFormats: formats })), ...touch(s) })),

    setSelection: (visualId, predicate) =>
      set((s) => ({ pages: mapVisual(s.pages, visualId, (v) => ({ ...v, selection: predicate })), ...touch(s) })),
    setCrossFilter: (pageId, cf) => set((s) => ({ crossFilters: { ...s.crossFilters, [pageId]: cf } })),
    setDrill: (visualId, state) =>
      set((s) => {
        const drill = { ...s.drill };
        if (state) drill[visualId] = state;
        else delete drill[visualId];
        const crossFilters = Object.fromEntries(
          Object.entries(s.crossFilters).map(([k, cf]) => [k, cf?.sourceVisualId === visualId ? null : cf]),
        );
        return { drill, crossFilters };
      }),
    toggleDrillMode: (visualId) => set((s) => ({ drillMode: { ...s.drillMode, [visualId]: !s.drillMode[visualId] } })),

    addBookmark: (name) => {
      const s = get();
      const b = captureBookmark(newId('bm'), name, s);
      set((st) => ({ bookmarks: [...st.bookmarks, b], ...touch(st) }));
      return b;
    },
    updateBookmark: (id) =>
      set((s) => ({
        bookmarks: s.bookmarks.map((b) => (b.id === id ? captureBookmark(b.id, b.name, s) : b)),
        ...touch(s),
      })),
    renameBookmark: (id, name) => set((s) => ({ bookmarks: s.bookmarks.map((b) => (b.id === id ? { ...b, name } : b)), ...touch(s) })),
    moveBookmark: (id, delta) =>
      set((s) => {
        const i = s.bookmarks.findIndex((b) => b.id === id);
        const j = i + delta;
        if (i < 0 || j < 0 || j >= s.bookmarks.length) return s;
        const bookmarks = [...s.bookmarks];
        [bookmarks[i], bookmarks[j]] = [bookmarks[j]!, bookmarks[i]!];
        return { bookmarks, ...touch(s) };
      }),
    removeBookmark: (id) => set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== id), ...touch(s) })),
    applyBookmark: (id, tables) => {
      const s = get();
      const b = s.bookmarks.find((x) => x.id === id);
      if (!b) return null;
      const applied = applyBookmarkState(b, s, tables);
      const selectionChanged = applied.pages !== s.pages && JSON.stringify(applied.pages) !== JSON.stringify(s.pages);
      set((st) => ({
        pages: applied.pages,
        crossFilters: applied.crossFilters,
        drill: applied.drill,
        activePageId: applied.activePageId,
        selectedVisualId: null,
        pageHistory: applied.activePageId !== st.activePageId ? [...st.pageHistory, st.activePageId].slice(-HISTORY_LIMIT) : st.pageHistory,
        ...(selectionChanged ? touch(st) : {}),
      }));
      return applied.issues;
    },
    goBack: () => {
      const s = get();
      const history = [...s.pageHistory];
      while (history.length) {
        const prev = history.pop()!;
        if (prev !== s.activePageId && s.pages.some((p) => p.id === prev)) {
          set({ activePageId: prev, pageHistory: history, selectedVisualId: null });
          return true;
        }
      }
      set({ pageHistory: [] });
      return false;
    },
    clearPageFilters: (pageId) =>
      set((s) => {
        const page = s.pages.find((p) => p.id === pageId);
        const hasSelection = !!page?.visuals.some((v) => v.type === 'slicer' && v.selection);
        return {
          pages: hasSelection ? s.pages.map((p) => (p.id === pageId ? { ...p, visuals: p.visuals.map((v) => (v.type === 'slicer' ? { ...v, selection: null } : v)) } : p)) : s.pages,
          crossFilters: { ...s.crossFilters, [pageId]: null },
          ...(hasSelection ? touch(s) : {}),
        };
      }),

    upsertGeo: (asset) =>
      set((s) => ({
        geo: s.geo.some((g) => g.id === asset.id) ? s.geo.map((g) => (g.id === asset.id ? asset : g)) : [...s.geo, asset],
        ...touch(s),
      })),

    setTheme: (patch) => set((s) => ({ theme: { ...s.theme, ...patch } })),
    replaceAll: (snapshot) =>
      set({
        pages: snapshot.pages.length ? snapshot.pages : [makePage('Halaman 1')],
        theme: snapshot.theme,
        bookmarks: snapshot.bookmarks ?? [],
        geo: snapshot.geo ?? [],
        pageHistory: [],
        activePageId: snapshot.pages[0]?.id ?? '',
        selectedVisualId: null,
        crossFilters: {},
        drill: {},
        drillMode: {},
        revision: 0,
      }),
    reset: (firstPageName) => {
      const page = makePage(firstPageName);
      set((s) => ({
        pages: [page],
        theme: s.theme,
        bookmarks: [],
        geo: [],
        pageHistory: [],
        activePageId: page.id,
        selectedVisualId: null,
        crossFilters: {},
        drill: {},
        drillMode: {},
        revision: 0,
      }));
    },
  };
});

export function useActivePage(): Page {
  return useReportStore((s) => s.pages.find((p) => p.id === s.activePageId) ?? s.pages[0]!);
}
