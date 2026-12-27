import { create } from 'zustand';
import { team } from './team';

/** Komentar pembaca di samping grafik. Hanya ada bila laporannya dibaca lewat server NusaBI. */
export interface Comment {
  id: string;
  page: string;
  visual: string | null;
  /** Judul grafiknya dan pilihan yang aktif saat ditulis. */
  about: string;
  seen: string | null;
  data: string | null;
  text: string;
  name: string;
  everybody: boolean;
  at: string;
  mayRemove: boolean;
}

interface CommentState {
  list: Comment[];
  /** Panelnya terbuka, dan grafik yang dipilih di isiannya (null: seluruh halaman). */
  open: boolean;
  visual: string | null;
}

export const useCommentStore = create<CommentState>(() => ({ list: [], open: false, visual: null }));

export const openComments = (visual: string | null = null) => useCommentStore.setState({ open: true, visual });
export const closeComments = () => useCommentStore.setState({ open: false });

/** Komentar di sebuah halaman. Yang halamannya sudah dihapus dari laporan tetap terbaca di halaman pertama. */
export const commentsOn = (list: Comment[], page: string, pages: Array<{ id: string }>): Comment[] => list.filter((c) => c.page === page || (page === pages[0]?.id && !pages.some((p) => p.id === c.page)));

const path = (report: string) => `/api/reports/${encodeURIComponent(report)}/comments`;

/** Bertambah saat komentar ditulis atau dihapus dari halaman ini, supaya daftar yang diminta sebelumnya tidak menimpanya. */
let changes = 0;

export async function loadComments(report: string): Promise<void> {
  const before = changes;
  const list = await team<Comment[]>('GET', path(report)).catch(() => null);
  if (!list) return;
  if (before !== changes) return loadComments(report);
  useCommentStore.setState({ list });
}

export async function writeComment(report: string, comment: Pick<Comment, 'page' | 'visual' | 'about' | 'seen' | 'text' | 'everybody'>): Promise<void> {
  const made = await team<Comment>('POST', path(report), comment);
  changes++;
  useCommentStore.setState((s) => ({ list: [...s.list.filter((c) => c.id !== made.id), made] }));
}

export async function removeComment(report: string, id: string): Promise<void> {
  await team('DELETE', `${path(report)}/${encodeURIComponent(id)}`);
  changes++;
  useCommentStore.setState((s) => ({ list: s.list.filter((c) => c.id !== id) }));
}
