import type { FieldTarget } from '../model/filters';
import { sameTarget } from '../model/filters';
import type { TableMeta } from '../model/types';
import { columnTarget, hierarchyFields } from './filterContext';
import type { Bookmark, BookmarkSlicer, CrossFilter, DrillState, Page, VisualConfig } from './types';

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
  | 'drillLevels';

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
  return { id, name, pageId: state.activePageId, slicers, crossFilters, drill };
}

function targetExists(target: FieldTarget, tables: TableMeta[]): boolean {
  const table = tables.find((t) => t.id === target.tableId);
  return !!table?.columns.some((c) => c.name === target.column);
}

export interface AppliedBookmark {
  pages: Page[];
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
  const pages = state.pages.map((p) =>
    p.visuals.some((v) => selections.has(v.id))
      ? { ...p, visuals: p.visuals.map((v) => (selections.has(v.id) ? { ...v, selection: selections.get(v.id) ?? null } : v)) }
      : p,
  );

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

  return { pages, activePageId: pageExists ? b.pageId : state.activePageId, crossFilters, drill, issues };
}

/** Masalah bookmark terhadap laporan saat ini (tanpa mengubah apa pun). */
export function checkBookmark(b: Bookmark, state: InteractionState, tables: TableMeta[]): BookmarkIssue[] {
  return applyBookmarkState(b, state, tables).issues;
}

/** Jumlah filter yang tersimpan (pilihan slicer aktif, cross-filter, dan jalur drill). */
export function bookmarkFilterCount(b: Bookmark): number {
  const slicers = Object.values(b.slicers).filter((s) => s.selection !== null).length;
  return slicers + Object.keys(b.crossFilters).length + Object.values(b.drill).filter((d) => d.level > 0).length;
}
