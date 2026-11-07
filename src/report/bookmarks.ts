import type { FieldTarget } from '../model/filters';
import { sameTarget } from '../model/filters';
import type { TableMeta } from '../model/types';
import { columnTarget, hierarchyFields } from './filterContext';
import { cardActive } from './filterPane';
import { normalizeSyncGroups } from './sync';
import type { Bookmark, BookmarkFilters, BookmarkSlicer, CrossFilter, DrillState, FilterCard, Page, VisualConfig } from './types';

/**
 * Bookmark menyimpan keadaan laporan: halaman aktif, pilihan slicer (semua halaman),
 * cross-filter per halaman, dan keadaan drill per visual. Saat diterapkan, bagian yang
 * merujuk elemen yang sudah tidak ada dilewati dan dilaporkan; bagian lain tetap diterapkan.
 */

export type BookmarkIssueCode =
  | 'pageMissing'
  | 'slicerMissing'
  | 'slicerFieldChanged'
  | 'crossFilterPage'
  | 'crossFilterSource'
  | 'crossFilterField'
  | 'drillMissing'
  | 'drillLevels'
  | 'filterPageMissing'
  | 'filterVisualMissing';

export interface BookmarkIssue {
  code: BookmarkIssueCode;
  /** Nama elemen yang bermasalah (slicer, halaman, atau visual). */
  name: string;
}

export interface InteractionState {
  pages: Page[];
  activePageId: string;
  crossFilters: Record<string, CrossFilter | null>;
  drill: Record<string, DrillState>;
  /** Kartu filter tingkat laporan (Sub-fase 2D-1). */
  filters?: FilterCard[];
}

function findVisual(pages: Page[], id: string): { page: Page; visual: VisualConfig } | null {
  for (const page of pages) {
    const visual = page.visuals.find((v) => v.id === id);
    if (visual) return { page, visual };
  }
  return null;
}

function slicerLabel(v: VisualConfig): string {
  const ref = v.fields.field?.[0];
  return v.title?.trim() || (ref && ref.kind === 'column' ? ref.column : v.id);
}

function visualLabel(v: VisualConfig): string {
  return v.title?.trim() || v.options.button?.label || v.id;
}

export function captureBookmark(id: string, name: string, state: InteractionState): Bookmark {
  const slicers: Record<string, BookmarkSlicer> = {};
  for (const page of state.pages) {
    for (const v of page.visuals) {
      if (v.type !== 'slicer') continue;
      slicers[v.id] = { field: columnTarget(v.fields.field?.[0]), selection: structuredClone(v.selection ?? null), label: slicerLabel(v) };
    }
  }
  const crossFilters: Record<string, CrossFilter> = {};
  for (const [pageId, cf] of Object.entries(state.crossFilters)) {
    if (cf && state.pages.some((p) => p.id === pageId)) crossFilters[pageId] = structuredClone(cf);
  }
  const drill: Record<string, DrillState> = {};
  for (const [visualId, d] of Object.entries(state.drill)) {
    if (findVisual(state.pages, visualId)) drill[visualId] = structuredClone(d);
  }
  return { id, name, pageId: state.activePageId, slicers, crossFilters, drill, filters: captureFilters(state) };
}

/** Filter panel Filter di semua tingkat: laporan, setiap halaman, dan setiap visual data. */
function captureFilters(state: InteractionState): BookmarkFilters {
  const pages: Record<string, FilterCard[]> = {};
  const visuals: Record<string, FilterCard[]> = {};
  for (const page of state.pages) {
    pages[page.id] = structuredClone(page.filters ?? []);
    for (const v of page.visuals) if (v.type !== 'button') visuals[v.id] = structuredClone(v.filters ?? []);
  }
  return { report: structuredClone(state.filters ?? []), pages, visuals };
}

function targetExists(target: FieldTarget, tables: TableMeta[]): boolean {
  const table = tables.find((t) => t.id === target.tableId);
  return !!table?.columns.some((c) => c.name === target.column);
}

export interface AppliedBookmark {
  pages: Page[];
  /** Kartu filter tingkat laporan sesudah diterapkan (sama dengan sebelumnya untuk bookmark lama). */
  filters: FilterCard[];
  activePageId: string;
  crossFilters: Record<string, CrossFilter | null>;
  drill: Record<string, DrillState>;
  issues: BookmarkIssue[];
}

/**
 * Menerapkan bookmark pada keadaan saat ini. Slicer yang tidak tercatat di bookmark (dibuat
 * sesudahnya) tidak diubah; cross-filter dan drill diganti seluruhnya dengan isi bookmark.
 */
export function applyBookmarkState(b: Bookmark, state: InteractionState, tables: TableMeta[]): AppliedBookmark {
  const issues: BookmarkIssue[] = [];
  const pageExists = state.pages.some((p) => p.id === b.pageId);
  if (!pageExists) issues.push({ code: 'pageMissing', name: '' });

  const selections = new Map<string, BookmarkSlicer['selection']>();
  for (const [visualId, s] of Object.entries(b.slicers)) {
    const found = findVisual(state.pages, visualId);
    if (!found || found.visual.type !== 'slicer') {
      issues.push({ code: 'slicerMissing', name: s.label ?? visualId });
      continue;
    }
    const current = columnTarget(found.visual.fields.field?.[0]);
    if (!current || !s.field || !sameTarget(current, s.field)) {
      issues.push({ code: 'slicerFieldChanged', name: slicerLabel(found.visual) });
      continue;
    }
    selections.set(visualId, structuredClone(s.selection));
  }
  let pages = state.pages.map((p) =>
    p.visuals.some((v) => selections.has(v.id))
      ? { ...p, visuals: p.visuals.map((v) => (selections.has(v.id) ? { ...v, selection: selections.get(v.id) ?? null } : v)) }
      : p,
  );
  // Slicer yang disinkronkan: bila isi bookmark berbeda antaranggota (mis. grup dibuat sesudah
  // bookmark), pilihan anggota di halaman tujuan bookmark yang dicatat bookmark dipakai.
  pages = normalizeSyncGroups(pages, (v, page) => (selections.has(v.id) ? 2 : 0) + (page.id === b.pageId ? 1 : 0));

  // Filter panel Filter: bookmark lama (tanpa `filters`) tidak mengubah filter.
  let filters = state.filters ?? [];
  if (b.filters) {
    filters = structuredClone(b.filters.report);
    const pageFilters = new Map(Object.entries(b.filters.pages));
    const visualFilters = new Map(Object.entries(b.filters.visuals));
    for (const [pageId, cards] of pageFilters) {
      if (!pages.some((p) => p.id === pageId) && cards.length) issues.push({ code: 'filterPageMissing', name: pageId });
    }
    const existing = new Set(pages.flatMap((p) => p.visuals.map((v) => v.id)));
    for (const [visualId, cards] of visualFilters) {
      if (!existing.has(visualId) && cards.length) issues.push({ code: 'filterVisualMissing', name: visualId });
    }
    pages = pages.map((p) => {
      const ownChanged = pageFilters.has(p.id);
      const touched = p.visuals.some((v) => visualFilters.has(v.id));
      if (!ownChanged && !touched) return p;
      const next: Page = { ...p, visuals: p.visuals.map((v) => (visualFilters.has(v.id) ? withFilters(v, visualFilters.get(v.id)!) : v)) };
      if (ownChanged) {
        const cards = pageFilters.get(p.id)!;
        if (cards.length) next.filters = structuredClone(cards);
        else delete next.filters;
      }
      return next;
    });
  }

  const crossFilters: Record<string, CrossFilter | null> = {};
  for (const [pageId, cf] of Object.entries(b.crossFilters)) {
    const page = state.pages.find((p) => p.id === pageId);
    if (!page) {
      issues.push({ code: 'crossFilterPage', name: pageId });
      continue;
    }
    if (!page.visuals.some((v) => v.id === cf.sourceVisualId)) {
      issues.push({ code: 'crossFilterSource', name: page.name });
      continue;
    }
    if (!cf.filters.every((f) => targetExists(f.target, tables))) {
      issues.push({ code: 'crossFilterField', name: page.name });
      continue;
    }
    crossFilters[pageId] = structuredClone(cf);
  }

  const drill: Record<string, DrillState> = {};
  for (const [visualId, d] of Object.entries(b.drill)) {
    const found = findVisual(state.pages, visualId);
    if (!found) {
      issues.push({ code: 'drillMissing', name: visualId });
      continue;
    }
    const levels = hierarchyFields(found.visual).length;
    if (levels <= 1) {
      issues.push({ code: 'drillLevels', name: visualLabel(found.visual) });
      continue;
    }
    if (d.level > levels - 1) {
      issues.push({ code: 'drillLevels', name: visualLabel(found.visual) });
      drill[visualId] = { level: levels - 1, path: d.path.slice(0, levels - 1) };
      continue;
    }
    drill[visualId] = structuredClone(d);
  }

  return { pages, filters, activePageId: pageExists ? b.pageId : state.activePageId, crossFilters, drill, issues };
}

function withFilters(v: VisualConfig, cards: FilterCard[]): VisualConfig {
  const next = { ...v };
  if (cards.length) next.filters = structuredClone(cards);
  else delete next.filters;
  return next;
}

/** Masalah bookmark terhadap laporan saat ini (tanpa mengubah apa pun). */
export function checkBookmark(b: Bookmark, state: InteractionState, tables: TableMeta[]): BookmarkIssue[] {
  return applyBookmarkState(b, state, tables).issues;
}

/** Jumlah filter yang tersimpan (pilihan slicer aktif, cross-filter, jalur drill, dan kartu panel Filter yang aktif). */
export function bookmarkFilterCount(b: Bookmark): number {
  const slicers = Object.values(b.slicers).filter((s) => s.selection !== null).length;
  const cards = b.filters
    ? [b.filters.report, ...Object.values(b.filters.pages), ...Object.values(b.filters.visuals)].reduce((n, list) => n + list.filter(cardActive).length, 0)
    : 0;
  return slicers + Object.keys(b.crossFilters).length + Object.values(b.drill).filter((d) => d.level > 0).length + cards;
}
