import { beforeEach, describe, expect, it } from 'vitest';
import { TABLES } from '../test/fixtures';
import { applyBookmarkState, bookmarkFilterCount, captureBookmark, type InteractionState } from './bookmarks';
import { useReportStore } from './store';
import { normalizeSyncGroups, syncConflicts, syncMembers } from './sync';
import type { Bookmark, FilterCard, Page, VisualConfig } from './types';

/** Slicer yang disinkronkan antar halaman dan filter panel Filter di bookmark (Sub-fase 2D-1). */

const layout = { x: 0, y: 0, w: 4, h: 4 };
const slicer = (id: string, column: string, group?: string, selection: VisualConfig['selection'] = null): VisualConfig => ({
  id,
  type: 'slicer',
  layout,
  fields: { field: [{ kind: 'column', tableId: 'produk', column }] },
  options: group ? { syncGroup: group } : {},
  selection,
});
const cardV = (id: string, filters?: FilterCard[]): VisualConfig => ({ id, type: 'card', layout: { x: 4, y: 0, w: 4, h: 4 }, fields: { values: [{ kind: 'measure', measureId: 'm_sales' }] }, options: {}, ...(filters ? { filters } : {}) });
const elek: FilterCard = { id: 'fk', field: { tableId: 'produk', column: 'kategori' }, filter: { kind: 'basic', mode: 'include', values: ['Elektronik'] } };
const jawa: FilterCard = { id: 'fp', field: { tableId: 'toko', column: 'pulau' }, filter: { kind: 'basic', mode: 'include', values: ['Jawa'] }, locked: true };
const qty: FilterCard = { id: 'fv', field: { tableId: 'penjualan', column: 'qty' }, filter: { kind: 'range', min: 2, max: null, minExclusive: true } };

function pages(): Page[] {
  return [
    { id: 'p1', name: 'Satu', visuals: [slicer('a', 'kategori', 'Kategori'), cardV('c1')] },
    { id: 'p2', name: 'Dua', visuals: [slicer('b', 'kategori', 'kategori'), slicer('x', 'nama', 'Kategori'), cardV('c2', [qty])], filters: [jawa] },
    { id: 'p3', name: 'Tiga', visuals: [slicer('c', 'kategori'), cardV('c3')] },
  ];
}

const sel = (p: Page[], id: string) => p.flatMap((x) => x.visuals).find((v) => v.id === id)!.selection ?? null;

describe('grup sinkronisasi slicer', () => {
  it('anggota: nama grup sama (tidak peka huruf besar/kecil) dan field sama; field lain ditandai', () => {
    const ps = pages();
    const a = ps[0]!.visuals[0]!;
    expect(syncMembers(ps, a).map((m) => m.visual.id)).toEqual(['a', 'b']);
    expect(syncConflicts(ps, a).map((m) => m.visual.id)).toEqual(['x']);
    expect(syncMembers(ps, ps[2]!.visuals[0]!).map((m) => m.visual.id)).toEqual(['c']);
  });

  it('memilih di satu halaman mengubah anggota grup di halaman lain saja', () => {
    useReportStore.getState().replaceAll({ pages: pages(), theme: { mode: 'light', paletteId: 'standar' } });
    useReportStore.getState().setSelection('a', { kind: 'in', values: ['Pakaian'] });
    const ps = useReportStore.getState().pages;
    expect(sel(ps, 'b')).toEqual({ kind: 'in', values: ['Pakaian'] });
    expect(sel(ps, 'x')).toBeNull();
    expect(sel(ps, 'c')).toBeNull();
    // Hapus semua filter di halaman 2 ikut mengosongkan anggota di halaman 1.
    useReportStore.getState().clearPageFilters('p2');
    expect(sel(useReportStore.getState().pages, 'a')).toBeNull();
  });

  it('bergabung ke grup mengikuti pilihan grup; sinkron ke halaman lain menyalin slicer', () => {
    useReportStore.getState().replaceAll({ pages: pages(), theme: { mode: 'light', paletteId: 'standar' } });
    const st = useReportStore.getState();
    st.setSelection('a', { kind: 'in', values: ['Elektronik'] });
    useReportStore.getState().setSyncGroup('c', 'KATEGORI');
    expect(sel(useReportStore.getState().pages, 'c')).toEqual({ kind: 'in', values: ['Elektronik'] });
    // Slicer tanpa grup yang disinkronkan ke halaman lain mendapat grup baru dari nama field.
    useReportStore.getState().replaceAll({ pages: pages(), theme: { mode: 'light', paletteId: 'standar' } });
    useReportStore.getState().syncSlicerToPage('c', 'p1', true);
    let ps = useReportStore.getState().pages;
    const copy = ps[0]!.visuals.find((v) => v.type === 'slicer' && v.id !== 'a')!;
    expect(copy.options.syncGroup).toBe('kategori 2');
    expect(ps[2]!.visuals[0]!.options.syncGroup).toBe('kategori 2');
    // Posisi slicer asal terisi oleh slicer a, sehingga salinan ditempatkan di posisi kosong berikutnya.
    expect(copy.layout).toEqual({ x: 8, y: 0, w: 4, h: 4 });
    useReportStore.getState().syncSlicerToPage('c', 'p1', false);
    ps = useReportStore.getState().pages;
    expect(ps[0]!.visuals.map((v) => v.id)).toEqual(['a', 'c1']);
  });

  it('menyamakan pilihan grup: anggota yang didahulukan menjadi sumber', () => {
    const ps = pages();
    ps[0]!.visuals[0]!.selection = { kind: 'in', values: ['Pakaian'] };
    ps[1]!.visuals[0]!.selection = { kind: 'in', values: ['Elektronik'] };
    const out = normalizeSyncGroups(ps, (v) => (v.id === 'b' ? 1 : 0));
    expect(sel(out, 'a')).toEqual({ kind: 'in', values: ['Elektronik'] });
    expect(normalizeSyncGroups(out)).toBe(out);
  });
});

describe('bookmark menyimpan filter panel Filter', () => {
  const base = (): InteractionState => ({ pages: pages(), activePageId: 'p1', crossFilters: {}, drill: {}, filters: [elek] });

  it('menyimpan kartu laporan, halaman, dan visual; menerapkan ulang setelah diubah', () => {
    const b = captureBookmark('b1', 'Filter', base());
    expect(b.filters!.report).toEqual([elek]);
    expect(b.filters!.pages).toEqual({ p1: [], p2: [jawa], p3: [] });
    expect(b.filters!.visuals.c2).toEqual([qty]);
    expect(bookmarkFilterCount(b)).toBe(3);

    const changed = base();
    changed.filters = [];
    changed.pages[1]!.filters = [];
    changed.pages[1]!.visuals[2]!.filters = undefined;
    changed.pages[2]!.filters = [elek];
    const applied = applyBookmarkState(b, changed, TABLES);
    expect(applied.issues).toEqual([]);
    expect(applied.filters).toEqual([elek]);
    expect(applied.pages[1]!.filters).toEqual([jawa]);
    expect(applied.pages[1]!.visuals[2]!.filters).toEqual([qty]);
    // Halaman yang tidak memiliki filter saat bookmark dibuat kembali tanpa filter.
    expect(applied.pages[2]!.filters).toBeUndefined();
  });

  it('bookmark lama tanpa filter tidak mengubah filter; elemen yang hilang dilaporkan', () => {
    const b = captureBookmark('b1', 'Filter', base());
    const legacy: Bookmark = { ...b };
    delete legacy.filters;
    const current = base();
    current.filters = [];
    expect(applyBookmarkState(legacy, current, TABLES).filters).toEqual([]);
    const gone = base();
    gone.pages = gone.pages.filter((p) => p.id !== 'p2');
    const issues = applyBookmarkState(b, gone, TABLES).issues.map((i) => i.code);
    expect(issues).toContain('filterPageMissing');
    expect(issues).toContain('filterVisualMissing');
  });

  it('pilihan slicer yang disinkronkan diseragamkan saat bookmark diterapkan', () => {
    // Bookmark dibuat sebelum slicer b bergabung ke grup: hanya pilihan a yang berbeda dari b.
    const st = base();
    st.pages[0]!.visuals[0]!.selection = { kind: 'in', values: ['Pakaian'] };
    const b = captureBookmark('b1', 'Pakaian', st);
    delete b.slicers.b;
    const now = base();
    now.pages[1]!.visuals[0]!.selection = { kind: 'in', values: ['Elektronik'] };
    now.pages[0]!.visuals[0]!.selection = { kind: 'in', values: ['Elektronik'] };
    const applied = applyBookmarkState(b, now, TABLES);
    expect(sel(applied.pages, 'a')).toEqual({ kind: 'in', values: ['Pakaian'] });
    expect(sel(applied.pages, 'b')).toEqual({ kind: 'in', values: ['Pakaian'] });
  });

  beforeEach(() => {
    useReportStore.getState().reset('Halaman 1');
  });

  it('store: tambah bookmark lalu terapkan memulihkan filter laporan', () => {
    const store = useReportStore.getState();
    store.replaceAll({ pages: pages(), theme: { mode: 'light', paletteId: 'standar' }, filters: [elek] });
    const b = useReportStore.getState().addBookmark('Dengan filter');
    useReportStore.getState().setFilters({ level: 'report' }, []);
    useReportStore.getState().setFilters({ level: 'page', pageId: 'p2' }, []);
    expect(useReportStore.getState().filters).toEqual([]);
    useReportStore.getState().applyBookmark(b.id, TABLES);
    expect(useReportStore.getState().filters).toEqual([elek]);
    expect(useReportStore.getState().pages[1]!.filters).toEqual([jawa]);
  });
});
