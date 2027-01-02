import type { VersionChange } from '../report/compare';
import { create } from 'zustand';

export type View = 'home' | 'projects' | 'report' | 'data' | 'model' | 'warehouse' | 'studio' | 'govern' | 'lab';
export type GovernTab = 'quality' | 'catalog' | 'lineage' | 'access';

/**
 * Mode laporan: `edit` untuk menyusun (klik tombol hanya memilihnya, Ctrl/Cmd+klik menjalankan
 * aksi), `read` untuk membaca (tombol langsung bekerja, panel penyusunan dan tata letak terkunci,
 * kartu filter tersembunyi tidak tampil dan kartu terkunci tidak dapat diubah).
 */
export type ReportMode = 'edit' | 'read';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error' | 'warning';
  message: string;
}

interface ConfirmRequest {
  message: string;
  danger?: boolean;
  resolve(ok: boolean): void;
}

/** Laporan yang dimuat tanpa data tertanam dan menunggu file sumber. */
export interface RelinkRequest {
  tables: Array<{ tableId: string; name: string; fileName: string; format: string }>;
}

export interface Comparison {
  name: string;
  savedAt: string;
  changes: VersionChange[];
}

interface UiState {
  view: View;
  governTab: GovernTab;
  /** Isi penyunting SQL; bertahan saat berpindah tampilan, tidak disimpan di laporan. */
  labSql: string;
  selectedTableId: string | null;
  importQueue: File[];
  toasts: Toast[];
  confirm: ConfirmRequest | null;
  saveOpen: boolean;
  /** Dialog "Laporan dari template" (Sub-fase 3B). */
  templateOpen: boolean;
  /** Dialog asisten bahasa alami (Sub-fase 3C). */
  assistantOpen: boolean;
  /** Kalimat yang menunggu di kotak tulis asisten saat panelnya dibuka. */
  assistantDraft: string;
  relink: RelinkRequest | null;
  busy: string | null;
  /** Pembatal proses yang sedang berjalan (mis. impor besar, T32); null bila tidak dapat dibatalkan. */
  busyCancel: (() => void) | null;
  measureEditorId: string | null;
  /** Tabel yang sedang dibuka di editor transformasi. */
  transformTableId: string | null;
  reportMode: ReportMode;
  /** Panduan halaman sedang berjalan. */
  touring: boolean;
  /** Hasil membandingkan laporan yang terbuka dengan berkas versi lain. */
  comparison: Comparison | null;
  /** Proyek portofolio yang laporannya sedang terbuka (lihat src/projects/catalog.ts). */
  project: string | null;

  setView(view: View): void;
  setGovernTab(tab: GovernTab): void;
  setLabSql(sql: string): void;
  selectTable(id: string | null): void;
  enqueueImports(files: File[]): void;
  shiftImport(): void;
  toast(kind: Toast['kind'], message: string): void;
  dismissToast(id: number): void;
  askConfirm(message: string, danger?: boolean): Promise<boolean>;
  closeConfirm(ok: boolean): void;
  setSaveOpen(open: boolean): void;
  setTemplateOpen(open: boolean): void;
  setAssistantOpen(open: boolean): void;
  setRelink(req: RelinkRequest | null): void;
  setBusy(message: string | null, cancel?: () => void): void;
  editMeasure(id: string | null): void;
  openTransform(id: string | null): void;
  setReportMode(mode: ReportMode): void;
  setTouring(on: boolean): void;
  setComparison(c: Comparison | null): void;
}

let toastId = 0;

export const useUiStore = create<UiState>((set, get) => ({
  view: 'home',
  governTab: 'quality',
  labSql: '',
  selectedTableId: null,
  importQueue: [],
  toasts: [],
  confirm: null,
  saveOpen: false,
  templateOpen: false,
  assistantOpen: false,
  assistantDraft: '',
  relink: null,
  busy: null,
  busyCancel: null,
  measureEditorId: null,
  transformTableId: null,
  reportMode: 'edit',
  touring: false,
  comparison: null,
  project: null,

  setView: (view) => set({ view }),
  setGovernTab: (governTab) => set({ governTab }),
  setLabSql: (labSql) => set({ labSql }),
  selectTable: (id) => set({ selectedTableId: id }),
  enqueueImports: (files) => set((s) => ({ importQueue: [...s.importQueue, ...files] })),
  shiftImport: () => set((s) => ({ importQueue: s.importQueue.slice(1) })),
  toast: (kind, message) => {
    const id = ++toastId;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, message }] }));
    const ttl = kind === 'error' ? 12000 : kind === 'warning' ? 9000 : 5000;
    setTimeout(() => get().dismissToast(id), ttl);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  askConfirm: (message, danger) =>
    new Promise<boolean>((resolve) => {
      set({ confirm: { message, danger, resolve } });
    }),
  closeConfirm: (ok) => {
    get().confirm?.resolve(ok);
    set({ confirm: null });
  },
  setSaveOpen: (saveOpen) => set({ saveOpen }),
  setTemplateOpen: (templateOpen) => set({ templateOpen }),
  setAssistantOpen: (assistantOpen) => set({ assistantOpen }),
  setRelink: (relink) => set({ relink }),
  setBusy: (busy, cancel) => set({ busy, busyCancel: busy && cancel ? cancel : null }),
  editMeasure: (measureEditorId) => set({ measureEditorId }),
  openTransform: (transformTableId) => set({ transformTableId }),
  setReportMode: (reportMode) => set({ reportMode }),
  setTouring: (touring) => set({ touring }),
  setComparison: (comparison) => set({ comparison }),
}));

export const toast = (kind: Toast['kind'], message: string) => useUiStore.getState().toast(kind, message);
export const confirmAction = (message: string, danger = false) => useUiStore.getState().askConfirm(message, danger);
