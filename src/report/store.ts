import { renameCards, renameInPages } from '../model/columnRename';
import { create } from 'zustand';
import type { FilterPredicate } from '../model/filters';
import { newId } from '../model/store';
import type { TableMeta } from '../model/types';
import { renameLive } from './liveText';
import { applyBookmarkState, captureBookmark, type BookmarkIssue } from './bookmarks';
import { VISUALS } from '../visuals/registry';
import { fieldRefKey } from '../visuals/conditionalFormat';
import { setSyncedSelection, syncMembers } from './sync';
import type {
  Bookmark,
  ConditionalFormat,
  CrossFilter,
  FilterCard,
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
  /** Kartu filter tingkat laporan (Sub-fase 2D-1). */
  filters?: FilterCard[];
  /** Arti sebuah nilai (mis. nama alasan keluar) dalam bahasa sehari-hari; tampil saat nilainya diklik. */
  glossary?: Record<string, string>;
}

/** Lokasi kartu filter: seluruh laporan, satu halaman, atau satu visual. */
export type FilterScope = { level: 'report' } | { level: 'page'; pageId: string } | { level: 'visual'; visualId: string };

const HISTORY_LIMIT = 50;

interface ReportState extends ReportSnapshot {
  bookmarks: Bookmark[];
  geo: GeoAsset[];
  filters: FilterCard[];
  glossary: Record<string, string>;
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
  /** Mengganti seluruh isi sebuah visual (mis. hasil convertVisual); tempat dan id-nya tetap. */
  replaceVisual(visual: VisualConfig): void;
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
  /** Mengikutkan field visual dan kartu filter saat kolom diganti nama lewat transformasi (T19). */
  renameColumnRefs(tableId: string, map: ReadonlyMap<string, string>): void;
  renameMeasureInTexts(from: string, to: string): void;

  setConditionalFormats(visualId: string, formats: ConditionalFormat[]): void;

  /** Pilihan slicer; anggota grup sinkronisasi ikut berubah. */
  setSelection(visualId: string, predicate: FilterPredicate | null): void;
  /** Kartu filter panel Filter pada satu tingkat. */
  setFilters(scope: FilterScope, cards: FilterCard[]): void;
  /** Nama grup sinkronisasi slicer (null = tidak disinkronkan); anggota baru mengikuti pilihan grup. */
  setSyncGroup(visualId: string, group: string | null): void;
  /** Menambah salinan slicer yang disinkronkan ke halaman lain, atau menghapusnya dari halaman itu. */
  syncSlicerToPage(visualId: string, pageId: string, on: boolean): void;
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

/** Mengubah daftar visual yang diabaikan; daftar yang kosong dihapus, sehingga berkasnya sama dengan yang tidak pernah diatur. */
function withIgnores(v: VisualConfig, change: (list: string[]) => string[]): VisualConfig {
  if (!v.options.ignores) return v;
  const { ignores, ...options } = v.options;
  const next = change(ignores);
  return { ...v, options: next.length ? { ...options, ignores: next } : options };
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

function withCards<T extends { filters?: FilterCard[] }>(owner: T, cards: FilterCard[]): T {
  const next = { ...owner };
  if (cards.length) next.filters = cards;
  else delete next.filters;
  return next;
}

/** Nama grup sinkronisasi baru dari nama field slicer, unik di laporan. */
function newSyncGroup(pages: Page[], v: VisualConfig): string {
  const ref = v.fields.field?.[0];
  const base = ref && ref.kind === 'column' ? ref.column : 'slicer';
  const used = new Set(pages.flatMap((p) => p.visuals.map((x) => x.options.syncGroup?.trim().toLowerCase()).filter(Boolean)));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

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
    filters: [],
    glossary: {},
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
        const ids = new Map(src.visuals.map((v) => [v.id, newId('vis')]));
        const copy: Page = {
          id: newId('page'),
          name,
          visuals: src.visuals.map((v) => ({ ...withIgnores(structuredClone(v), (list) => list.map((x) => ids.get(x) ?? x)), id: ids.get(v.id)! })),
          ...(src.filters ? { filters: structuredClone(src.filters) } : {}),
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
    replaceVisual: (visual) => set((s) => ({ pages: mapVisual(s.pages, visual.id, () => visual), revision: s.revision + 1 })),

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
        pages: s.pages.map((p) => (p.visuals.some((v) => v.id === id) ? { ...p, visuals: p.visuals.filter((v) => v.id !== id).map((v) => withIgnores(v, (list) => list.filter((x) => x !== id))) } : p)),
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
          // Visual yang mengabaikan aslinya juga mengabaikan salinannya.
          pages: s.pages.map((p) => (p.id === found.page.id ? { ...p, visuals: [...p.visuals.map((v) => withIgnores(v, (list) => (list.includes(id) ? [...list, copyId] : list))), copy] } : p)),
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
    renameColumnRefs: (tableId, map) =>
      set((s) => (map.size ? { pages: renameInPages(s.pages, tableId, map), filters: renameCards(s.filters, tableId, map) ?? [], ...touch(s) } : s)),
    renameMeasureInTexts: (from, to) =>
      set((s) => {
        const pages = s.pages.map((p) => {
          const visuals = p.visuals.map((v) => renameLive(v, from, to));
          return visuals.some((v, i) => v !== p.visuals[i]) ? { ...p, visuals } : p;
        });
        return pages.some((p, i) => p !== s.pages[i]) ? { pages, ...touch(s) } : s;
      }),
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

    setSelection: (visualId, predicate) => set((s) => ({ pages: setSyncedSelection(s.pages, visualId, predicate), ...touch(s) })),
    setFilters: (scope, cards) =>
      set((s) => {
        if (scope.level === 'report') return { filters: cards, ...touch(s) };
        if (scope.level === 'page') {
          return { pages: s.pages.map((p) => (p.id === scope.pageId ? withCards(p, cards) : p)), ...touch(s) };
        }
        return { pages: mapVisual(s.pages, scope.visualId, (v) => withCards(v, cards)), ...touch(s) };
      }),
    setSyncGroup: (visualId, group) =>
      set((s) => {
        const name = group?.trim() || undefined;
        let pages = mapVisual(s.pages, visualId, (v) => {
          const options = { ...v.options };
          if (name) options.syncGroup = name;
          else delete options.syncGroup;
          return { ...v, options };
        });
        // Anggota baru mengikuti pilihan grup yang sudah ada.
        const joined = findVisual(pages, visualId)?.visual;
        if (joined && name) {
          const other = syncMembers(pages, joined).find((m) => m.visual.id !== visualId);
          if (other) pages = mapVisual(pages, visualId, (v) => ({ ...v, selection: structuredClone(other.visual.selection ?? null) }));
        }
        return { pages, ...touch(s) };
      }),
    syncSlicerToPage: (visualId, pageId, on) =>
      set((s) => {
        const found = findVisual(s.pages, visualId);
        const target = s.pages.find((p) => p.id === pageId);
        if (!found || found.visual.type !== 'slicer' || !target) return s;
        const members = syncMembers(s.pages, found.visual);
        const onTarget = members.filter((m) => m.page.id === pageId);
        if (!on) {
          // Slicer asal tidak dihapus lewat pengaturan sinkronisasi; hapus slicer itu langsung di kanvasnya.
          const ids = new Set(onTarget.map((m) => m.visual.id).filter((id) => id !== visualId));
          if (!ids.size) return s;
          return { pages: s.pages.map((p) => (p.id === pageId ? { ...p, visuals: p.visuals.filter((v) => !ids.has(v.id)) } : p)), ...touch(s) };
        }
        if (onTarget.length) return s;
        const group = found.visual.options.syncGroup?.trim() || newSyncGroup(s.pages, found.visual);
        let pages = mapVisual(s.pages, visualId, (v) => ({ ...v, options: { ...v.options, syncGroup: group } }));
        const src = findVisual(pages, visualId)!.visual;
        const copy: VisualConfig = { ...structuredClone(src), id: newId('vis') };
        // Posisi sama dengan slicer asal bila kosong; selain itu di bawah visual terbawah.
        const l = src.layout;
        const blocked = target.visuals.some((v) => v.layout.x < l.x + l.w && v.layout.x + v.layout.w > l.x && v.layout.y < l.y + l.h && v.layout.y + v.layout.h > l.y);
        copy.layout = blocked ? placeNew(target, l.w, l.h) : { ...l };
        pages = pages.map((p) => (p.id === pageId ? { ...p, visuals: [...p.visuals, copy] } : p));
        return { pages, ...touch(s) };
      }),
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
      const selectionChanged =
        (applied.pages !== s.pages && JSON.stringify(applied.pages) !== JSON.stringify(s.pages)) || JSON.stringify(applied.filters) !== JSON.stringify(s.filters);
      set((st) => ({
        pages: applied.pages,
        filters: applied.filters,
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
        const slicers = page?.visuals.filter((v) => v.type === 'slicer' && v.selection) ?? [];
        const hasSelection = slicers.length > 0;
        // Slicer yang disinkronkan ikut dikosongkan di halaman lain agar grup tetap seragam.
        let pages = s.pages;
        for (const v of slicers) pages = setSyncedSelection(pages, v.id, null);
        return {
          pages,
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
        filters: snapshot.filters ?? [],
        glossary: snapshot.glossary ?? {},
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
        filters: [],
        glossary: {},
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
