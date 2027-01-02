import { create } from 'zustand';
import type { TransformStep } from '../engine/transform/types';
import { useModelStore } from '../model/store';
import type { Governance } from '../govern/types';
import type { Measure, Relationship, TableMeta } from '../model/types';
import { useReportStore } from '../report/store';
import type { Bookmark, FilterCard, Page, VisualConfig } from '../report/types';

/**
 * Riwayat undo/redo (Sub-fase 2D-1).
 *
 * Yang dicatat: konfigurasi laporan (halaman, tata letak, field dan format visual, format
 * kondisional, kartu filter, bookmark, tombol, grup sinkronisasi) dan bagian model yang dapat
 * dipulihkan tanpa data (relasi, measure, langkah transformasi, nama tabel, penanda tabel tanggal,
 * penyembunyian field). Store bersifat immutable, sehingga cuplikan cukup menyimpan rujukan.
 *
 * Yang tidak dicatat: data (impor, ganti file sumber, tabel turunan/tanggal baru, hapus tabel),
 * pilihan slicer, cross-filter, drill, halaman aktif, tema, dan aset GeoJSON. Karena isi tabel
 * DuckDB tidak ikut disimpan, riwayat dikosongkan setiap kali daftar tabel berubah dan saat
 * laporan baru/dibuka. Langkah transformasi yang dipulihkan dibangun ulang dari data mentah.
 *
 * Perubahan dideteksi dengan membandingkan cuplikan setelah setiap perubahan store (digabung per
 * microtask, sehingga satu aksi yang mengubah dua store menjadi satu langkah). Perubahan beruntun
 * pada objek yang sama dalam waktu singkat (mengetik judul, menggeser dengan panah) digabung.
 */

export const HISTORY_LIMIT = 100;
const COALESCE_MS = 1000;

export type ChangeKind = 'layout' | 'visual' | 'page' | 'bookmark' | 'filter' | 'measure' | 'relationship' | 'transform' | 'model' | 'govern';

interface TableUndo {
  name: string;
  steps?: TransformStep[];
  dateTable?: { column: string };
  hidden?: boolean;
  hiddenColumns?: string[];
  sortBy?: Record<string, string>;
  labels?: Record<string, string>;
}

export interface UndoState {
  /** Halaman aktif saat cuplikan diambil (tidak dipulihkan; dipakai untuk kembali ke halaman perubahan). */
  activePageId: string;
  pages: Page[];
  bookmarks: Bookmark[];
  filters: FilterCard[];
  relationships: Relationship[];
  measures: Measure[];
  govern: Governance;
  tables: Record<string, TableUndo>;
}

interface Entry {
  state: UndoState;
  kind: ChangeKind;
  key: string;
  /** Halaman aktif saat perubahan dibuat; undo/redo kembali ke halaman ini. */
  pageId: string;
  at: number;
  /** Grup perubahan (satu giliran agen) yang dicatat sebagai satu langkah. */
  group?: string;
}

interface HistoryState {
  past: Entry[];
  future: Entry[];
}

export const useHistoryStore = create<HistoryState>(() => ({ past: [], future: [] }));

interface HistoryDeps {
  /** Membangun ulang tabel yang langkah transformasinya dipulihkan (dan tabel dependennya). */
  rematerialize(tableIds: string[]): Promise<void>;
  now(): number;
}

let deps: HistoryDeps = { rematerialize: async () => undefined, now: () => Date.now() };
let baseline: UndoState | null = null;
let scheduled = false;
let restoring = false;
let unsubscribe: (() => void) | null = null;
/** Grup yang sedang berjalan; `recorded` menandai bahwa langkahnya sudah masuk riwayat. */
let group: { id: string; recorded: boolean; depth: number } | null = null;

function tableUndo(t: TableMeta): TableUndo {
  return { name: t.name, steps: t.steps, dateTable: t.dateTable, hidden: t.hidden, hiddenColumns: t.hiddenColumns, sortBy: t.sortBy, labels: t.labels };
}

export function captureUndoState(): UndoState {
  const r = useReportStore.getState();
  const m = useModelStore.getState();
  return {
    activePageId: r.activePageId,
    pages: r.pages,
    bookmarks: r.bookmarks,
    filters: r.filters,
    relationships: m.relationships,
    measures: m.measures,
    govern: m.govern,
    tables: Object.fromEntries(m.tables.map((t) => [t.id, tableUndo(t)])),
  };
}

const json = (v: unknown) => JSON.stringify(v ?? null);

/** Visual tanpa pilihan slicer (pilihan adalah keadaan interaksi, bukan konfigurasi). */
function config(v: VisualConfig): Omit<VisualConfig, 'selection'> {
  const { selection: _selection, ...rest } = v;
  return rest;
}

function sameTableSet(a: UndoState, b: UndoState): boolean {
  const ka = Object.keys(a.tables);
  const kb = Object.keys(b.tables);
  return ka.length === kb.length && ka.every((k) => k in b.tables);
}

/**
 * Kunci perubahan kartu filter: menambah/menghapus kartu dan mengubah isi kartu tertentu adalah
 * langkah yang berbeda, sehingga memilih nilai sesaat setelah menambah kartu tidak digabung.
 */
function filterKey(a: FilterCard[] | undefined, b: FilterCard[] | undefined): string {
  const ids = (x: FilterCard[] | undefined) => (x ?? []).map((c) => c.id).join(',');
  if (ids(a) !== ids(b)) return `cards=${ids(b)}`;
  return (b ?? []).filter((c, i) => json(c) !== json(a?.[i])).map((c) => c.id).join(',');
}

/** Jenis dan kunci perubahan antara dua cuplikan; null bila bagian yang dicatat tidak berubah. */
export function describeChange(a: UndoState, b: UndoState): { kind: ChangeKind; key: string } | null {
  // Model lebih dulu: perubahan model sering disertai penyesuaian visual (mis. field measure yang dihapus).
  if (a.measures !== b.measures && json(a.measures) !== json(b.measures)) {
    const ids = b.measures.filter((m) => json(m) !== json(a.measures.find((x) => x.id === m.id))).map((m) => m.id);
    return { kind: 'measure', key: `measure:${ids.sort().join(',') || 'removed'}` };
  }
  if (a.relationships !== b.relationships && json(a.relationships) !== json(b.relationships)) return { kind: 'relationship', key: 'relationship' };
  if (a.govern !== b.govern && json(a.govern) !== json(b.govern)) return { kind: 'govern', key: 'govern' };
  const stepChanged: string[] = [];
  const otherChanged: string[] = [];
  for (const [id, tb] of Object.entries(b.tables)) {
    const ta = a.tables[id];
    if (!ta) continue;
    if (ta.steps !== tb.steps && json(ta.steps) !== json(tb.steps)) stepChanged.push(id);
    else if (ta.name !== tb.name || json(ta.dateTable) !== json(tb.dateTable) || !!ta.hidden !== !!tb.hidden || json(ta.hiddenColumns) !== json(tb.hiddenColumns) || json(ta.sortBy) !== json(tb.sortBy) || json(ta.labels) !== json(tb.labels)) otherChanged.push(id);
  }
  if (stepChanged.length) return { kind: 'transform', key: `transform:${stepChanged.sort().join(',')}` };
  if (otherChanged.length) return { kind: 'model', key: `model:${otherChanged.sort().join(',')}` };

  if (a.pages !== b.pages) {
    const pageIdsA = a.pages.map((p) => p.id).join('|');
    const pageIdsB = b.pages.map((p) => p.id).join('|');
    if (pageIdsA !== pageIdsB) return { kind: 'page', key: 'pages' };
    const changed: Array<{ kind: ChangeKind; id: string }> = [];
    b.pages.forEach((pb, i) => {
      const pa = a.pages[i]!;
      if (pa === pb) return;
      if (pa.name !== pb.name) changed.push({ kind: 'page', id: `${pb.id}.name` });
      if (json(pa.filters) !== json(pb.filters)) changed.push({ kind: 'filter', id: `${pb.id}:${filterKey(pa.filters, pb.filters)}` });
      const ids = (p: Page) => p.visuals.map((v) => v.id).join('|');
      if (ids(pa) !== ids(pb)) {
        changed.push({ kind: 'visual', id: pb.id });
        return;
      }
      pb.visuals.forEach((vb, j) => {
        const va = pa.visuals[j]!;
        if (va === vb) return;
        const ca = config(va) as Record<string, unknown>;
        const cb = config(vb) as Record<string, unknown>;
        const props = [...new Set([...Object.keys(ca), ...Object.keys(cb)])].filter((k) => json(ca[k]) !== json(cb[k])).sort();
        if (!props.length) return;
        if (props.length === 1 && props[0] === 'layout') changed.push({ kind: 'layout', id: pb.id });
        else if (props.length === 1 && props[0] === 'filters') changed.push({ kind: 'filter', id: `${vb.id}:${filterKey(va.filters, vb.filters)}` });
        // Kunci memuat properti yang berubah: mengetik judul digabung, menambah field sesudahnya tidak.
        else changed.push({ kind: 'visual', id: `${vb.id}.${props.join('+')}` });
      });
    });
    if (changed.length) {
      const kinds = [...new Set(changed.map((c) => c.kind))];
      const kind = kinds.length === 1 ? kinds[0]! : 'visual';
      return { kind, key: `${kind}:${[...new Set(changed.map((c) => c.id))].sort().join(',')}` };
    }
  }
  if (a.filters !== b.filters && json(a.filters) !== json(b.filters)) return { kind: 'filter', key: `filter:report:${filterKey(a.filters, b.filters)}` };
  if (a.bookmarks !== b.bookmarks && json(a.bookmarks) !== json(b.bookmarks)) return { kind: 'bookmark', key: 'bookmark' };
  return null;
}

/** Memeriksa perubahan sejak cuplikan terakhir dan mencatatnya. */
function check(): void {
  scheduled = false;
  const current = captureUndoState();
  if (!baseline || restoring) {
    baseline = current;
    return;
  }
  if (!sameTableSet(baseline, current)) {
    // Tabel ditambah/dihapus (impor, tabel turunan/tanggal baru, hapus tabel): data tidak dapat dipulihkan.
    useHistoryStore.setState({ past: [], future: [] });
    baseline = current;
    return;
  }
  const change = describeChange(baseline, current);
  if (change && group) {
    // Semua perubahan grup menjadi satu langkah: cuplikan sebelum perubahan pertama grup.
    if (!group.recorded) {
      const { past } = useHistoryStore.getState();
      const entry: Entry = { state: baseline, kind: change.kind, key: `group:${group.id}`, pageId: baseline.activePageId, at: deps.now(), group: group.id };
      useHistoryStore.setState({ past: [...past, entry].slice(-HISTORY_LIMIT), future: [] });
      group.recorded = true;
    } else if (useHistoryStore.getState().future.length) useHistoryStore.setState({ future: [] });
  } else if (change) {
    const now = deps.now();
    const { past } = useHistoryStore.getState();
    const last = past[past.length - 1];
    if (last && last.key === change.key && now - last.at < COALESCE_MS) {
      useHistoryStore.setState({ past: [...past.slice(0, -1), { ...last, at: now }], future: [] });
    } else {
      const entry: Entry = { state: baseline, kind: change.kind, key: change.key, pageId: baseline.activePageId, at: now };
      useHistoryStore.setState({ past: [...past, entry].slice(-HISTORY_LIMIT), future: [] });
    }
  }
  baseline = current;
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(check);
}

/** Memulai pencatatan riwayat (sekali, saat aplikasi dimuat). */
export function initHistory(options: Partial<HistoryDeps> = {}): void {
  deps = { ...deps, ...options };
  unsubscribe?.();
  baseline = captureUndoState();
  useHistoryStore.setState({ past: [], future: [] });
  const a = useReportStore.subscribe(schedule);
  const b = useModelStore.subscribe(schedule);
  unsubscribe = () => {
    a();
    b();
  };
}

/** Menjalankan pemeriksaan yang tertunda sekarang (dipakai test dan sebelum undo/redo). */
export function flushHistory(): void {
  if (scheduled) check();
}

/**
 * Memulai grup: semua perubahan sampai `endHistoryGroup` dicatat sebagai satu langkah undo (dipakai
 * agen, yang mengubah laporan lewat banyak alat dalam satu giliran). Perubahan pengguna selama grup
 * berjalan ikut masuk ke langkah yang sama. Grup di dalam grup (alat agen yang membuat dashboard) ikut grup luarnya.
 */
export function beginHistoryGroup(id: string): void {
  flushHistory();
  if (group) group.depth++;
  else group = { id, recorded: false, depth: 0 };
}

export function endHistoryGroup(): void {
  flushHistory();
  if (group && group.depth > 0) group.depth--;
  else group = null;
}

/** Grup langkah teratas riwayat undo, bila langkah itu berasal dari sebuah grup. */
export function topHistoryGroup(): string | null {
  const { past } = useHistoryStore.getState();
  return past[past.length - 1]?.group ?? null;
}

const clearListeners = new Set<() => void>();

/**
 * Pendengar yang dipanggil setiap kali riwayat dikosongkan, yaitu saat laporan diganti (baru, dibuka,
 * contoh dimuat, template diterapkan). Dipakai agen untuk memulai percakapan baru. Mengembalikan fungsi
 * pelepas.
 */
export function onHistoryCleared(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => clearListeners.delete(listener);
}

/** Mengosongkan riwayat (laporan baru/dibuka/contoh dimuat). */
export function clearHistory(): void {
  flushHistory();
  baseline = captureUndoState();
  useHistoryStore.setState({ past: [], future: [] });
  // Langkah sebelum pengosongan sudah tidak ada, jadi perubahan grup sesudahnya dicatat sebagai langkah baru.
  if (group) group.recorded = false;
  for (const listener of clearListeners) listener();
}

/**
 * Menjalankan perubahan yang tidak dicatat sebagai langkah (mis. pemadatan tata letak otomatis
 * oleh grid setelah laporan dimuat), lalu menjadikannya titik awal baru.
 */
export function withoutHistory(fn: () => void): void {
  flushHistory();
  fn();
  scheduled = false;
  baseline = captureUndoState();
}

export function canUndo(): boolean {
  return useHistoryStore.getState().past.length > 0;
}

export function canRedo(): boolean {
  return useHistoryStore.getState().future.length > 0;
}

function mergeSelections(target: Page[], current: Page[]): Page[] {
  const selections = new Map(current.flatMap((p) => p.visuals.map((v) => [v.id, v.selection] as const)));
  return target.map((p) =>
    p.visuals.some((v) => selections.has(v.id) && selections.get(v.id) !== v.selection)
      ? { ...p, visuals: p.visuals.map((v) => (selections.has(v.id) ? { ...v, selection: selections.get(v.id) ?? null } : v)) }
      : p,
  );
}

/** Memulihkan cuplikan; tabel yang langkahnya berubah dibangun ulang dari data mentah. */
async function restore(target: UndoState, pageId: string): Promise<void> {
  const current = captureUndoState();
  restoring = true;
  const rematerialize: string[] = [];
  try {
    const report = useReportStore.getState();
    const pages = mergeSelections(target.pages, current.pages);
    const visualIds = new Set(pages.flatMap((p) => p.visuals.map((v) => v.id)));
    const activePageId = pages.some((p) => p.id === pageId) ? pageId : pages.some((p) => p.id === report.activePageId) ? report.activePageId : pages[0]!.id;
    useReportStore.setState({
      pages,
      bookmarks: target.bookmarks,
      filters: target.filters,
      activePageId,
      selectedVisualId: report.selectedVisualId && visualIds.has(report.selectedVisualId) ? report.selectedVisualId : null,
      crossFilters: Object.fromEntries(Object.entries(report.crossFilters).map(([k, cf]) => [k, cf && visualIds.has(cf.sourceVisualId) ? cf : null])),
      drill: Object.fromEntries(Object.entries(report.drill).filter(([id]) => visualIds.has(id))),
      revision: report.revision + 1,
    });
    const model = useModelStore.getState();
    let dataChanged = target.relationships !== current.relationships && json(target.relationships) !== json(current.relationships);
    const tables = model.tables.map((t) => {
      const u = target.tables[t.id];
      if (!u) return t;
      const next: TableMeta = { ...t, name: u.name, steps: u.steps, dateTable: u.dateTable, hidden: u.hidden, hiddenColumns: u.hiddenColumns, sortBy: u.sortBy, labels: u.labels };
      for (const k of ['steps', 'dateTable', 'hidden', 'hiddenColumns', 'sortBy', 'labels'] as const) if (next[k] === undefined) delete next[k];
      if (json(t.steps) !== json(u.steps)) rematerialize.push(t.id);
      if (t.name !== u.name || json(t.dateTable) !== json(u.dateTable) || json(t.sortBy) !== json(u.sortBy)) dataChanged = true;
      return next;
    });
    useModelStore.setState({
      relationships: target.relationships,
      measures: target.measures,
      govern: target.govern,
      tables,
      revision: model.revision + 1,
      ...(dataChanged ? { dataVersion: model.dataVersion + 1 } : {}),
    });
  } finally {
    scheduled = false;
    baseline = captureUndoState();
    restoring = false;
    // Undo/redo di tengah grup: perubahan grup berikutnya menjadi langkah baru.
    if (group) group.recorded = false;
  }
  if (rematerialize.length) await deps.rematerialize(rematerialize);
}

let running: Promise<void> = Promise.resolve();

/** Mengurungkan perubahan terakhir. */
export function undo(): Promise<void> {
  running = running.then(async () => {
    flushHistory();
    const { past, future } = useHistoryStore.getState();
    const entry = past[past.length - 1];
    if (!entry) return;
    const current = captureUndoState();
    useHistoryStore.setState({ past: past.slice(0, -1), future: [...future, { ...entry, state: current }] });
    await restore(entry.state, entry.pageId);
  });
  return running;
}

/** Mengulangi perubahan yang terakhir diurungkan. */
export function redo(): Promise<void> {
  running = running.then(async () => {
    flushHistory();
    const { past, future } = useHistoryStore.getState();
    const entry = future[future.length - 1];
    if (!entry) return;
    const current = captureUndoState();
    useHistoryStore.setState({ past: [...past, { ...entry, state: current, at: 0 }], future: future.slice(0, -1) });
    await restore(entry.state, entry.pageId);
  });
  return running;
}
