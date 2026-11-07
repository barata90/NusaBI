import { t } from '../i18n';
import { useModelStore } from '../model/store';
import type { BookmarkIssue } from '../report/bookmarks';
import { useReportStore } from '../report/store';
import type { ButtonAction } from '../report/types';
import { toast } from './uiStore';

/** Kalimat masalah bookmark untuk pengguna. */
export function describeBookmarkIssues(issues: BookmarkIssue[]): string {
  const pages = useReportStore.getState().pages;
  return issues
    .map((i) => {
      const name = i.code === 'crossFilterPage' ? (pages.find((p) => p.id === i.name)?.name ?? i.name) : i.name;
      return t(`bm.issue.${i.code}`, { name });
    })
    .join('; ');
}

/** Menerapkan bookmark dan memberi tahu bagian yang tidak dapat diterapkan. */
export function applyBookmarkWithFeedback(id: string): boolean {
  const store = useReportStore.getState();
  const b = store.bookmarks.find((x) => x.id === id);
  if (!b) {
    toast('warning', t('btn.missing.bookmark'));
    return false;
  }
  const issues = store.applyBookmark(id, useModelStore.getState().tables) ?? [];
  if (issues.length) toast('warning', t('bm.appliedWithIssues', { name: b.name, issues: describeBookmarkIssues(issues) }));
  else toast('info', t('bm.applied', { name: b.name }));
  return true;
}

/** Aksi tombol navigasi. Tujuan yang sudah dihapus dilaporkan tanpa mengubah laporan. */
export function runButtonAction(action: ButtonAction): void {
  const store = useReportStore.getState();
  switch (action.kind) {
    case 'page':
      if (store.pages.some((p) => p.id === action.pageId)) store.setActivePage(action.pageId);
      else toast('warning', t('btn.missing.page'));
      return;
    case 'bookmark':
      applyBookmarkWithFeedback(action.bookmarkId);
      return;
    case 'back':
      if (!store.goBack()) toast('info', t('btn.noHistory'));
      return;
    case 'clearFilters': {
      const page = store.pages.find((p) => p.id === store.activePageId);
      if (!page) return;
      store.clearPageFilters(page.id);
      toast('info', t('btn.cleared', { name: page.name }));
      return;
    }
    default:
      return;
  }
}
