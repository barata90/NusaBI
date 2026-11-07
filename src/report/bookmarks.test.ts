import { beforeEach, describe, expect, it } from 'vitest';
import { TABLES } from '../test/fixtures';
import { applyBookmarkState, bookmarkFilterCount, captureBookmark, type InteractionState } from './bookmarks';
import { useReportStore } from './store';
import type { CrossFilter, Page, VisualConfig } from './types';

const layout = { x: 0, y: 0, w: 4, h: 4 };
const slicer = (id: string, column: string, selection: VisualConfig['selection'] = null, title?: string): VisualConfig => ({
  id,
  type: 'slicer',
  layout,
  fields: { field: [{ kind: 'column', tableId: 'produk', column }] },
  options: {},
  selection,
  ...(title ? { title } : {}),
});
const column = (id: string): VisualConfig => ({
  id,
  type: 'column',
  layout,
  fields: {
    axis: [
      { kind: 'column', tableId: 'penjualan', column: 'tanggal', datePart: 'year' },
      { kind: 'column', tableId: 'penjualan', column: 'tanggal', datePart: 'quarter' },
      { kind: 'column', tableId: 'penjualan', column: 'tanggal', datePart: 'month' },
    ],
    values: [{ kind: 'measure', measureId: 'm_sales' }],
  },
  options: {},
});

const crossFilter = (source: string, column = 'kategori'): CrossFilter => ({
  sourceVisualId: source,
  tuples: [['Elektronik']],
  filters: [{ target: { tableId: 'produk', column }, values: ['Elektronik'] }],
});

function state(): InteractionState {
  const pages: Page[] = [
    { id: 'p1', name: 'Ringkasan', visuals: [slicer('s_kat', 'kategori', { kind: 'in', values: ['Pakaian'] }, 'Kategori'), column('col'), slicer('s_nama', 'nama')] },
    { id: 'p2', name: 'Detail', visuals: [column('col2')] },
  ];
  return {
    pages,
    activePageId: 'p2',
    crossFilters: { p1: crossFilter('col'), p2: null },
    drill: { col: { level: 1, path: [{ value: 2024 }] } },
  };
}

describe('bookmark: simpan dan pulihkan', () => {
  it('menyimpan halaman aktif, pilihan semua slicer, cross-filter, dan drill', () => {
    const b = captureBookmark('b1', 'Pakaian', state());
    expect(b.pageId).toBe('p2');
    expect(b.slicers.s_kat).toEqual({ field: { tableId: 'produk', column: 'kategori' }, selection: { kind: 'in', values: ['Pakaian'] }, label: 'Kategori' });
    expect(b.slicers.s_nama?.selection).toBeNull();
    expect(Object.keys(b.crossFilters)).toEqual(['p1']);
    expect(b.drill).toEqual({ col: { level: 1, path: [{ value: 2024 }] } });
    expect(bookmarkFilterCount(b)).toBe(3);
  });

  it('menerapkan kembali keadaan yang sama tanpa masalah', () => {
    const b = captureBookmark('b1', 'Pakaian', state());
    const changed = state();
    changed.activePageId = 'p1';
    changed.pages[0]!.visuals[0]!.selection = null;
    changed.crossFilters = {};
    changed.drill = {};
    const applied = applyBookmarkState(b, changed, TABLES);
    expect(applied.issues).toEqual([]);
    expect(applied.activePageId).toBe('p2');
    expect(applied.pages[0]!.visuals[0]!.selection).toEqual({ kind: 'in', values: ['Pakaian'] });
    expect(applied.crossFilters).toEqual({ p1: crossFilter('col') });
    expect(applied.drill).toEqual({ col: { level: 1, path: [{ value: 2024 }] } });
  });

  it('slicer yang dibuat sesudah bookmark tidak diubah', () => {
    const b = captureBookmark('b1', 'x', state());
    const later = state();
    later.pages[1]!.visuals.push(slicer('s_baru', 'kategori', { kind: 'in', values: ['Elektronik'] }));
    const applied = applyBookmarkState(b, later, TABLES);
    expect(applied.pages[1]!.visuals[1]!.selection).toEqual({ kind: 'in', values: ['Elektronik'] });
  });
});

describe('bookmark yang merujuk elemen yang hilang', () => {
  it('halaman, slicer, sumber cross-filter, dan visual drill yang dihapus dilaporkan; sisanya tetap diterapkan', () => {
    const b = captureBookmark('b1', 'x', { ...state(), activePageId: 'p_hapus' });
    b.pageId = 'p_hapus';
    const now = state();
    now.activePageId = 'p1';
    // Slicer kategori dihapus, visual sumber cross-filter dan visual drill dihapus.
    now.pages[0]!.visuals = [slicer('s_nama', 'nama')];
    now.pages[0]!.visuals[0]!.selection = { kind: 'in', values: ['Laptop'] };
    const applied = applyBookmarkState(b, now, TABLES);
    expect(applied.issues).toEqual([
      { code: 'pageMissing', name: '' },
      { code: 'slicerMissing', name: 'Kategori' },
      { code: 'crossFilterSource', name: 'Ringkasan' },
      { code: 'drillMissing', name: 'col' },
    ]);
    // Halaman aktif tidak berubah; slicer yang masih ada dipulihkan.
    expect(applied.activePageId).toBe('p1');
    expect(applied.pages[0]!.visuals[0]!.selection).toBeNull();
    expect(applied.crossFilters).toEqual({});
    expect(applied.drill).toEqual({});
  });

  it('slicer yang fieldnya diganti tidak menerima pilihan lama', () => {
    const b = captureBookmark('b1', 'x', state());
    const now = state();
    now.pages[0]!.visuals[0] = slicer('s_kat', 'nama', { kind: 'in', values: ['Laptop'] }, 'Kategori');
    const applied = applyBookmarkState(b, now, TABLES);
    expect(applied.issues).toContainEqual({ code: 'slicerFieldChanged', name: 'Kategori' });
    expect(applied.pages[0]!.visuals[0]!.selection).toEqual({ kind: 'in', values: ['Laptop'] });
  });

  it('kolom cross-filter yang tidak ada lagi di model dan hierarki drill yang menyusut', () => {
    const s0 = state();
    s0.crossFilters = { p1: crossFilter('col', 'kolom_hilang') };
    s0.drill = { col: { level: 2, path: [{ value: 2024 }, { value: 1 }] } };
    const b = captureBookmark('b1', 'x', s0);
    const now = state();
    const col = now.pages[0]!.visuals[1]!;
    col.fields.axis = col.fields.axis!.slice(0, 2);
    const applied = applyBookmarkState(b, now, TABLES);
    expect(applied.issues).toEqual([
      { code: 'crossFilterField', name: 'Ringkasan' },
      { code: 'drillLevels', name: 'col' },
    ]);
    expect(applied.drill).toEqual({ col: { level: 1, path: [{ value: 2024 }] } });
  });
});

describe('store: daftar bookmark, riwayat halaman, dan hapus filter', () => {
  beforeEach(() => {
    const s = state();
    useReportStore.getState().replaceAll({ pages: s.pages, theme: { mode: 'light', paletteId: 'standar' } });
  });

  it('tambah, ganti nama, urutkan, perbarui, dan hapus', () => {
    const st = useReportStore.getState();
    const a = st.addBookmark('A');
    const b = useReportStore.getState().addBookmark('B');
    useReportStore.getState().renameBookmark(a.id, 'A2');
    useReportStore.getState().moveBookmark(b.id, -1);
    expect(useReportStore.getState().bookmarks.map((x) => x.name)).toEqual(['B', 'A2']);
    useReportStore.getState().moveBookmark(b.id, -1);
    expect(useReportStore.getState().bookmarks.map((x) => x.name)).toEqual(['B', 'A2']);
    // Perbarui: keadaan saat ini (pilihan slicer dihapus) menggantikan isi bookmark.
    expect(useReportStore.getState().bookmarks[1]!.slicers.s_kat!.selection).not.toBeNull();
    useReportStore.getState().setSelection('s_kat', null);
    useReportStore.getState().updateBookmark(a.id);
    expect(useReportStore.getState().bookmarks.find((x) => x.id === a.id)!.slicers.s_kat!.selection).toBeNull();
    useReportStore.getState().removeBookmark(b.id);
    expect(useReportStore.getState().bookmarks.map((x) => x.name)).toEqual(['A2']);
  });

  it('menerapkan bookmark memulihkan pilihan dan mencatat riwayat halaman', () => {
    const b = useReportStore.getState().addBookmark('Awal');
    useReportStore.getState().setSelection('s_kat', { kind: 'in', values: ['Elektronik'] });
    useReportStore.getState().setActivePage('p2');
    expect(useReportStore.getState().pageHistory).toEqual(['p1']);
    expect(useReportStore.getState().applyBookmark(b.id, TABLES)).toEqual([]);
    const s = useReportStore.getState();
    expect(s.activePageId).toBe('p1');
    expect(s.pages[0]!.visuals[0]!.selection).toEqual({ kind: 'in', values: ['Pakaian'] });
    expect(s.pageHistory).toEqual(['p1', 'p2']);
    expect(useReportStore.getState().goBack()).toBe(true);
    expect(useReportStore.getState().activePageId).toBe('p2');
    expect(useReportStore.getState().applyBookmark('tidak-ada', TABLES)).toBeNull();
  });

  it('kembali melewati halaman yang sudah dihapus; tanpa riwayat mengembalikan false', () => {
    const st = useReportStore.getState();
    const p3 = st.addPage('Tiga');
    useReportStore.getState().setActivePage('p2');
    useReportStore.getState().setActivePage(p3);
    useReportStore.getState().removePage('p2');
    expect(useReportStore.getState().goBack()).toBe(false);
    useReportStore.getState().setActivePage('p1');
    expect(useReportStore.getState().goBack()).toBe(true);
    expect(useReportStore.getState().activePageId).toBe(p3);
  });

  it('hapus semua filter halaman: pilihan slicer dan cross-filter halaman itu saja', () => {
    useReportStore.getState().setCrossFilter('p1', crossFilter('col'));
    useReportStore.getState().setCrossFilter('p2', crossFilter('col2'));
    useReportStore.getState().clearPageFilters('p1');
    const s = useReportStore.getState();
    expect(s.pages[0]!.visuals.filter((v) => v.type === 'slicer').map((v) => v.selection)).toEqual([null, null]);
    expect(s.crossFilters.p1).toBeNull();
    expect(s.crossFilters.p2).not.toBeNull();
  });
});
