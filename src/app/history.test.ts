import { beforeEach, describe, expect, it } from 'vitest';
import { useModelStore } from '../model/store';
import { useReportStore } from '../report/store';
import type { Page } from '../report/types';
import { MODEL } from '../test/fixtures';
import {
  beginHistoryGroup,
  canRedo,
  canUndo,
  clearHistory,
  endHistoryGroup,
  flushHistory,
  HISTORY_LIMIT,
  initHistory,
  onHistoryCleared,
  redo,
  topHistoryGroup,
  undo,
  useHistoryStore,
  withoutHistory,
} from './history';

/** Riwayat undo/redo diuji per jenis perubahan (laporan, model, langkah transformasi). */

let clock = 0;
let rematerialized: string[][] = [];

const pages = (): Page[] => [
  {
    id: 'p1',
    name: 'Satu',
    visuals: [
      { id: 'c1', type: 'card', layout: { x: 0, y: 0, w: 4, h: 4 }, fields: { values: [{ kind: 'measure', measureId: 'm_sales' }] }, options: {} },
      { id: 's1', type: 'slicer', layout: { x: 4, y: 0, w: 4, h: 4 }, fields: { field: [{ kind: 'column', tableId: 'produk', column: 'kategori' }] }, options: {} },
    ],
  },
  { id: 'p2', name: 'Dua', visuals: [] },
];

beforeEach(() => {
  useModelStore.getState().replaceAll(structuredClone(MODEL));
  useReportStore.getState().replaceAll({ pages: pages(), theme: { mode: 'light', paletteId: 'standar' } });
  rematerialized = [];
  clock = 0;
  initHistory({
    now: () => clock,
    rematerialize: async (ids) => {
      rematerialized.push(ids);
    },
  });
});

const report = () => useReportStore.getState();
const model = () => useModelStore.getState();
const step = (ms = 2000) => {
  flushHistory();
  clock += ms;
};
const kinds = () => useHistoryStore.getState().past.map((e) => e.kind);

describe('undo/redo per jenis perubahan', () => {
  it('tata letak', async () => {
    report().setLayouts('p1', [{ i: 'c1', x: 8, y: 2, w: 6, h: 5 }]);
    step();
    expect(kinds()).toEqual(['layout']);
    await undo();
    expect(report().pages[0]!.visuals[0]!.layout).toEqual({ x: 0, y: 0, w: 4, h: 4 });
    expect(canRedo()).toBe(true);
    await redo();
    expect(report().pages[0]!.visuals[0]!.layout).toEqual({ x: 8, y: 2, w: 6, h: 5 });
  });

  it('konfigurasi visual: mengetik judul digabung menjadi satu langkah', async () => {
    for (const title of ['P', 'Pe', 'Pen']) {
      report().updateVisual('c1', { title });
      step(200);
    }
    report().addField('c1', 'values', { kind: 'measure', measureId: 'm_rows' });
    step();
    expect(kinds()).toEqual(['visual', 'visual']);
    await undo();
    expect(report().pages[0]!.visuals[0]!.title).toBe('Pen');
    await undo();
    expect(report().pages[0]!.visuals[0]!.title).toBeUndefined();
    expect(canUndo()).toBe(false);
  });

  it('Sub-fase 3A: deteksi anomali dan pengaturan insight dapat diurungkan; menambah visual Insight satu langkah', async () => {
    report().updateOptions('c1', { anomaly: { enabled: true } });
    step();
    report().updateOptions('c1', { anomaly: { enabled: true, threshold: 2.5 } });
    step();
    report().addVisual('insight');
    step();
    expect(kinds()).toEqual(['visual', 'visual', 'visual']);
    expect(report().pages[0]!.visuals.map((v) => v.type)).toEqual(['card', 'slicer', 'insight']);
    await undo();
    expect(report().pages[0]!.visuals.map((v) => v.type)).toEqual(['card', 'slicer']);
    await undo();
    expect(report().pages[0]!.visuals[0]!.options.anomaly).toEqual({ enabled: true });
    await undo();
    expect(report().pages[0]!.visuals[0]!.options.anomaly).toBeUndefined();
  });

  it('format kondisional dan tambah/hapus visual', async () => {
    report().setConditionalFormats('c1', [{ id: 'cf', target: { kind: 'measure', measureId: 'm_sales' }, kind: 'rules', rules: [{ op: 'gt', value: 1, color: 'blue', icon: 'circle' }] }]);
    step();
    report().removeVisual('c1');
    step();
    await undo();
    expect(report().pages[0]!.visuals.map((v) => v.id)).toEqual(['c1', 's1']);
    expect(report().pages[0]!.visuals[0]!.conditionalFormats).toHaveLength(1);
    await undo();
    expect(report().pages[0]!.visuals[0]!.conditionalFormats).toBeUndefined();
  });

  it('halaman: tambah lalu undo kembali ke halaman semula yang masih ada', async () => {
    report().setActivePage('p2');
    step();
    report().addPage('Tiga');
    step();
    expect(report().pages).toHaveLength(3);
    await undo();
    expect(report().pages.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(report().activePageId).toBe('p2');
  });

  it('bookmark', async () => {
    const b = report().addBookmark('BM');
    step();
    report().renameBookmark(b.id, 'Ganti');
    step();
    await undo();
    expect(report().bookmarks[0]!.name).toBe('BM');
    await undo();
    expect(report().bookmarks).toEqual([]);
    await redo();
    await redo();
    expect(report().bookmarks[0]!.name).toBe('Ganti');
  });

  it('filter tingkat laporan, halaman, dan visual', async () => {
    const card = { id: 'f', field: { tableId: 'produk', column: 'kategori' }, filter: { kind: 'basic' as const, mode: 'include' as const, values: ['Elektronik'] } };
    report().setFilters({ level: 'report' }, [card]);
    step();
    report().setFilters({ level: 'page', pageId: 'p1' }, [card]);
    step();
    report().setFilters({ level: 'visual', visualId: 'c1' }, [card]);
    step();
    expect(kinds()).toEqual(['filter', 'filter', 'filter']);
    await undo();
    expect(report().pages[0]!.visuals[0]!.filters).toBeUndefined();
    await undo();
    expect(report().pages[0]!.filters).toBeUndefined();
    await undo();
    expect(report().filters).toEqual([]);
  });

  it('measure: hapus measure dan field yang memakainya satu langkah', async () => {
    const m = model().measures[0]!;
    model().upsertMeasure({ ...m, expression: 'SUM(Penjualan[qty])' });
    step();
    model().removeMeasure(m.id);
    report().pruneFields((ref) => ref.kind === 'measure' && ref.measureId === m.id);
    step();
    expect(kinds()).toEqual(['measure', 'measure']);
    await undo();
    expect(model().measures.find((x) => x.id === m.id)!.expression).toBe('SUM(Penjualan[qty])');
    expect(report().pages[0]!.visuals[0]!.fields.values).toEqual([{ kind: 'measure', measureId: 'm_sales' }]);
    await undo();
    expect(model().measures.find((x) => x.id === m.id)!.expression).toBe(m.expression);
  });

  it('relasi: undo menaikkan versi data agar cache query diperbarui', async () => {
    const version = model().dataVersion;
    model().updateRelationship('r1', { active: false });
    step();
    await undo();
    expect(model().relationships.find((r) => r.id === 'r1')!.active).toBe(true);
    expect(model().dataVersion).toBeGreaterThan(version + 1);
  });

  it('langkah transformasi dipulihkan lalu tabel dibangun ulang', async () => {
    model().updateTable('produk', { steps: [{ id: 's', enabled: true, kind: 'removeColumns', columns: ['harga'] }], rawSqlName: 'tbl_produk__sumber' });
    // Materialisasi sesudahnya (kolom, jumlah baris) bukan langkah terpisah.
    model().updateTable('produk', { rowCount: 4 });
    step();
    expect(kinds()).toEqual(['transform']);
    await undo();
    expect(model().tables.find((t) => t.id === 'produk')!.steps).toBeUndefined();
    // Data mentah yang sudah dipisahkan tetap dipakai.
    expect(model().tables.find((t) => t.id === 'produk')!.rawSqlName).toBe('tbl_produk__sumber');
    expect(rematerialized).toEqual([['produk']]);
    await redo();
    expect(model().tables.find((t) => t.id === 'produk')!.steps).toHaveLength(1);
    expect(rematerialized).toEqual([['produk'], ['produk']]);
  });

  it('penyembunyian tabel, kolom, dan measure', async () => {
    model().setColumnHidden('penjualan', 'id', true);
    step();
    model().setMeasureHidden('m_rows', true);
    step();
    expect(kinds()).toEqual(['model', 'measure']);
    await undo();
    await undo();
    expect(model().tables.find((t) => t.id === 'penjualan')!.hiddenColumns).toBeUndefined();
    expect(model().measures.find((m) => m.id === 'm_rows')!.hidden).toBeUndefined();
  });

  it('urutan kolom menurut kolom lain (sort by column)', async () => {
    model().setSortBy('produk', 'nama', 'id_produk');
    step();
    expect(kinds()).toEqual(['model']);
    expect(model().tables.find((t) => t.id === 'produk')!.sortBy).toEqual({ nama: 'id_produk' });
    await undo();
    expect(model().tables.find((t) => t.id === 'produk')!.sortBy).toBeUndefined();
    await redo();
    expect(model().tables.find((t) => t.id === 'produk')!.sortBy).toEqual({ nama: 'id_produk' });
    model().setSortBy('produk', 'nama', null);
    expect(model().tables.find((t) => t.id === 'produk')!.sortBy).toBeUndefined();
  });
});

describe('batas riwayat', () => {
  it('pilihan slicer tidak dicatat dan tidak ikut dipulihkan', async () => {
    report().updateVisual('c1', { title: 'Judul' });
    step();
    report().setSelection('s1', { kind: 'in', values: ['Pakaian'] });
    step();
    expect(kinds()).toEqual(['visual']);
    await undo();
    expect(report().pages[0]!.visuals[0]!.title).toBeUndefined();
    expect(report().pages[0]!.visuals[1]!.selection).toEqual({ kind: 'in', values: ['Pakaian'] });
  });

  it('impor (tabel bertambah) dan hapus tabel mengosongkan riwayat', () => {
    report().updateVisual('c1', { title: 'Judul' });
    step();
    expect(canUndo()).toBe(true);
    model().addTable({ ...MODEL.tables[0]!, id: 'baru', name: 'Baru', sqlName: 'tbl_baru' });
    step();
    expect(canUndo()).toBe(false);
    report().updateVisual('c1', { title: 'Lagi' });
    step();
    model().removeTable('baru');
    step();
    expect(canUndo()).toBe(false);
  });

  it('penggantian data (tanpa mengubah konfigurasi) tidak dicatat', () => {
    model().updateTable('penjualan', { rowCount: 999, source: { format: 'csv', fileName: 'baru.csv' } });
    model().bumpData();
    step();
    expect(canUndo()).toBe(false);
  });

  it('perubahan baru menghapus redo; riwayat dibatasi; laporan baru mengosongkan riwayat', async () => {
    report().updateVisual('c1', { title: 'A' });
    step();
    await undo();
    expect(canRedo()).toBe(true);
    report().updateVisual('c1', { title: 'B' });
    step();
    expect(canRedo()).toBe(false);
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) {
      report().setLayouts('p1', [{ i: 'c1', x: i % 2, y: 0, w: 4, h: 4 }]);
      step();
    }
    expect(useHistoryStore.getState().past).toHaveLength(HISTORY_LIMIT);
    report().reset('Halaman 1');
    clearHistory();
    expect(canUndo()).toBe(false);
  });

  it('perubahan tanpa riwayat (pemadatan grid otomatis) menjadi titik awal baru', async () => {
    withoutHistory(() => report().setLayouts('p1', [{ i: 'c1', x: 0, y: 3, w: 4, h: 4 }]));
    step();
    expect(canUndo()).toBe(false);
    report().updateVisual('c1', { title: 'T' });
    step();
    await undo();
    expect(report().pages[0]!.visuals[0]!.layout.y).toBe(3);
  });

  it('Sub-fase 3E: grup riwayat (satu giliran agen) menjadi satu langkah undo', async () => {
    report().updateVisual('c1', { title: 'Sebelum' });
    step();
    beginHistoryGroup('g1');
    const pageId = report().addPage('Agen');
    step();
    report().setActivePage(pageId);
    report().addVisual('card');
    step();
    model().upsertMeasure({ id: 'm_agen', name: 'Agen', tableId: 'penjualan', expression: '1', format: { kind: 'auto' } });
    step();
    report().updateVisual('c1', { title: 'Sesudah' });
    step();
    endHistoryGroup();
    expect(kinds()).toHaveLength(2);
    expect(topHistoryGroup()).toBe('g1');
    await undo();
    expect(report().pages.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(model().measures.some((m) => m.id === 'm_agen')).toBe(false);
    expect(report().pages[0]!.visuals[0]!.title).toBe('Sebelum');
    expect(topHistoryGroup()).toBeNull();
    await redo();
    expect(report().pages).toHaveLength(3);
    expect(model().measures.some((m) => m.id === 'm_agen')).toBe(true);
    // Perubahan biasa sesudah grup menjadi langkah sendiri.
    report().updateVisual('c1', { title: 'Lain' });
    step();
    expect(topHistoryGroup()).toBeNull();
    expect(kinds()).toHaveLength(3);
  });

  it('grup tanpa perubahan tidak menambah langkah', () => {
    beginHistoryGroup('kosong');
    endHistoryGroup();
    expect(canUndo()).toBe(false);
    expect(topHistoryGroup()).toBeNull();
  });

  it('pendengar dipanggil saat riwayat dikosongkan (laporan diganti), sampai dilepas', () => {
    let calls = 0;
    const off = onHistoryCleared(() => calls++);
    clearHistory();
    expect(calls).toBe(1);
    off();
    clearHistory();
    expect(calls).toBe(1);
  });
});
