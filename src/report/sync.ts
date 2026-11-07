import type { FilterPredicate } from '../model/filters';
import { targetKey } from '../model/filters';
import { columnTarget } from './filterContext';
import type { Page, VisualConfig } from './types';

/**
 * Slicer yang disinkronkan (Sub-fase 2D-1). Slicer dengan nama grup yang sama dan field yang sama
 * berbagi pilihan di semua halaman. Setiap anggota tetap menyimpan pilihannya sendiri di berkas,
 * sehingga bookmark lama tetap berlaku; setiap perubahan pilihan disalin ke semua anggota.
 * Anggota grup dengan field berbeda tidak disinkronkan (ditandai di panel).
 */

export function syncGroupOf(v: VisualConfig): string | null {
  if (v.type !== 'slicer') return null;
  const g = v.options.syncGroup?.trim();
  return g ? g : null;
}

/** Kunci sinkronisasi: grup + field. Null bila slicer tidak disinkronkan atau belum punya field. */
export function syncKey(v: VisualConfig): string | null {
  const group = syncGroupOf(v);
  const target = columnTarget(v.fields.field?.[0]);
  if (!group || !target) return null;
  return `${group.toLowerCase()}|${targetKey(target)}`;
}

/** Semua slicer (termasuk `visual` sendiri) yang disinkronkan dengan `visual`. */
export function syncMembers(pages: Page[], visual: VisualConfig): Array<{ page: Page; visual: VisualConfig }> {
  const key = syncKey(visual);
  const out: Array<{ page: Page; visual: VisualConfig }> = [];
  for (const page of pages) {
    for (const v of page.visuals) {
      if (v.id === visual.id || (key !== null && syncKey(v) === key)) out.push({ page, visual: v });
    }
  }
  return out;
}

/** Slicer dalam grup yang sama tetapi memakai field lain (tidak ikut disinkronkan). */
export function syncConflicts(pages: Page[], visual: VisualConfig): Array<{ page: Page; visual: VisualConfig }> {
  const group = syncGroupOf(visual)?.toLowerCase();
  const key = syncKey(visual);
  if (!group) return [];
  const out: Array<{ page: Page; visual: VisualConfig }> = [];
  for (const page of pages) {
    for (const v of page.visuals) {
      if (v.id !== visual.id && syncGroupOf(v)?.toLowerCase() === group && syncKey(v) !== key) out.push({ page, visual: v });
    }
  }
  return out;
}

/** Menerapkan pilihan ke slicer dan seluruh anggota grupnya. */
export function setSyncedSelection(pages: Page[], visualId: string, predicate: FilterPredicate | null): Page[] {
  const source = pages.flatMap((p) => p.visuals).find((v) => v.id === visualId);
  if (!source) return pages;
  const ids = new Set(syncMembers(pages, source).map((m) => m.visual.id));
  return pages.map((p) =>
    p.visuals.some((v) => ids.has(v.id)) ? { ...p, visuals: p.visuals.map((v) => (ids.has(v.id) ? { ...v, selection: structuredClone(predicate) } : v)) } : p,
  );
}

/**
 * Menyamakan pilihan setiap grup sinkronisasi. Anggota yang dipilih `prefer` (mis. slicer yang
 * dicatat bookmark di halaman tujuannya) didahulukan sebagai sumber pilihan; selain itu anggota
 * pertama menurut urutan halaman.
 */
export function normalizeSyncGroups(pages: Page[], prefer: (v: VisualConfig, page: Page) => number = () => 0): Page[] {
  const groups = new Map<string, Array<{ page: Page; visual: VisualConfig }>>();
  for (const page of pages) {
    for (const v of page.visuals) {
      const key = syncKey(v);
      if (!key) continue;
      const list = groups.get(key) ?? [];
      list.push({ page, visual: v });
      groups.set(key, list);
    }
  }
  const updates = new Map<string, FilterPredicate | null>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const json = new Set(members.map((m) => JSON.stringify(m.visual.selection ?? null)));
    if (json.size <= 1) continue;
    const source = [...members].sort((a, b) => prefer(b.visual, b.page) - prefer(a.visual, a.page))[0]!;
    for (const m of members) updates.set(m.visual.id, source.visual.selection ?? null);
  }
  if (!updates.size) return pages;
  return pages.map((p) =>
    p.visuals.some((v) => updates.has(v.id))
      ? { ...p, visuals: p.visuals.map((v) => (updates.has(v.id) ? { ...v, selection: structuredClone(updates.get(v.id) ?? null) } : v)) }
      : p,
  );
}
