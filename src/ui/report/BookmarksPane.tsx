import { useMemo, useState } from 'react';
import { applyBookmarkWithFeedback, describeBookmarkIssues } from '../../app/navigation';
import { confirmAction, toast, useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { bookmarkFilterCount, checkBookmark } from '../../report/bookmarks';
import { useReportStore } from '../../report/store';
import { Icon } from '../common/Icon';
import { Menu } from '../common/Menu';

/** Panel bookmark: tambah, terapkan, ganti nama, urutkan, perbarui, dan hapus. */
export function BookmarksPane() {
  const t = useT();
  const bookmarks = useReportStore((s) => s.bookmarks);
  const pages = useReportStore((s) => s.pages);
  const crossFilters = useReportStore((s) => s.crossFilters);
  const drill = useReportStore((s) => s.drill);
  const activePageId = useReportStore((s) => s.activePageId);
  const tables = useModelStore((s) => s.tables);
  const addBookmark = useReportStore((s) => s.addBookmark);
  const updateBookmark = useReportStore((s) => s.updateBookmark);
  const renameBookmark = useReportStore((s) => s.renameBookmark);
  const moveBookmark = useReportStore((s) => s.moveBookmark);
  const removeBookmark = useReportStore((s) => s.removeBookmark);
  const [editing, setEditing] = useState<string | null>(null);
  // Mode baca: bookmark hanya dapat diterapkan.
  const reading = useUiStore((s) => s.reportMode === 'read');

  // Masalah setiap bookmark dihitung ulang terhadap laporan saat ini.
  const issues = useMemo(() => {
    const state = { pages, activePageId, crossFilters, drill };
    return new Map(bookmarks.map((b) => [b.id, checkBookmark(b, state, tables)]));
  }, [bookmarks, pages, activePageId, crossFilters, drill, tables]);

  const add = () => {
    const names = new Set(bookmarks.map((b) => b.name.toLowerCase()));
    let n = bookmarks.length + 1;
    while (names.has(t('bm.defaultName', { n }).toLowerCase())) n++;
    const b = addBookmark(t('bm.defaultName', { n }));
    toast('success', t('bm.added', { name: b.name }));
  };

  return (
    <aside className="flex w-64 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)]" aria-label={t('bm.pane')} data-testid="bookmarks-pane">
      <div className="border-b border-[var(--border)] p-3">
        <h2 className="panel-title mb-2">{t('bm.pane')}</h2>
        {!reading && (
          <button type="button" className="btn h-8 w-full" onClick={add} data-testid="bookmark-add">
            <Icon name="plus" size={16} />
            {t('bm.add')}
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2">
        {bookmarks.length === 0 && <p className="p-1 text-sm text-[var(--text-muted)]">{t('bm.empty')}</p>}
        <ul className="space-y-1">
          {bookmarks.map((b, i) => {
            const problems = issues.get(b.id) ?? [];
            const pageName = pages.find((p) => p.id === b.pageId)?.name ?? '⚠';
            return (
              <li key={b.id} className="rounded-md border border-[var(--border)] p-1" data-testid="bookmark-item">
                <div className="flex items-center gap-1">
                  {editing === b.id ? (
                    <input
                      className="input h-7 min-w-0 flex-1"
                      defaultValue={b.name}
                      autoFocus
                      aria-label={t('bm.renameLabel')}
                      onBlur={(e) => {
                        if (e.target.value.trim()) renameBookmark(b.id, e.target.value.trim());
                        setEditing(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left text-sm hover:bg-[var(--hover)]"
                      onClick={() => applyBookmarkWithFeedback(b.id)}
                      onDoubleClick={() => !reading && setEditing(b.id)}
                      aria-label={t('bm.apply', { name: b.name })}
                      title={t('bm.apply', { name: b.name })}
                      data-testid={`bookmark-${b.name}`}
                    >
                      <Icon name="bookmark" size={14} className="shrink-0 text-[var(--text-secondary)]" />
                      <span className="truncate font-medium">{b.name}</span>
                    </button>
                  )}
                  {problems.length > 0 && (
                    <span className="text-[var(--danger)]" title={t('bm.hasIssues', { issues: describeBookmarkIssues(problems) })} data-testid="bookmark-issue">
                      <Icon name="alert" size={14} aria-label={t('bm.hasIssues', { issues: describeBookmarkIssues(problems) })} />
                    </span>
                  )}
                  {!reading && (
                    <Menu
                      label={t('bm.menu', { name: b.name })}
                      align="right"
                      triggerClassName="icon-btn h-6 w-6"
                      trigger={<Icon name="more" size={14} />}
                      items={[
                        {
                          label: t('bm.update'),
                          onSelect: () => {
                            updateBookmark(b.id);
                            toast('success', t('bm.updated', { name: b.name }));
                          },
                        },
                        { label: t('bm.rename'), onSelect: () => setEditing(b.id) },
                        { label: t('bm.moveUp'), onSelect: () => moveBookmark(b.id, -1), disabled: i === 0 },
                        { label: t('bm.moveDown'), onSelect: () => moveBookmark(b.id, 1), disabled: i === bookmarks.length - 1 },
                        'separator',
                        {
                          label: t('bm.delete'),
                          danger: true,
                          onSelect: () => void confirmAction(t('bm.confirmDelete', { name: b.name }), true).then((ok) => ok && removeBookmark(b.id)),
                        },
                      ]}
                    />
                  )}
                </div>
                <p className="truncate px-1.5 text-xs text-[var(--text-muted)]">{t('bm.summary', { page: pageName, n: bookmarkFilterCount(b) })}</p>
                {problems.length > 0 && <p className="px-1.5 text-xs text-[var(--danger)]">{t('bm.hasIssues', { issues: describeBookmarkIssues(problems) })}</p>}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
