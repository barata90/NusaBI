import { useEffect, useRef, useState } from 'react';
import { confirmAction, useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { useReportStore } from '../../report/store';
import { Icon } from '../common/Icon';
import { Menu } from '../common/Menu';

export function PageTabs() {
  const t = useT();
  const pages = useReportStore((s) => s.pages);
  const activeId = useReportStore((s) => s.activePageId);
  const setActive = useReportStore((s) => s.setActivePage);
  const addPage = useReportStore((s) => s.addPage);
  const renamePage = useReportStore((s) => s.renamePage);
  const duplicatePage = useReportStore((s) => s.duplicatePage);
  const removePage = useReportStore((s) => s.removePage);
  const canGoBack = useReportStore((s) => s.pageHistory.some((id) => id !== s.activePageId && s.pages.some((p) => p.id === id)));
  const goBack = useReportStore((s) => s.goBack);
  const [editing, setEditing] = useState<string | null>(null);
  const reading = useUiStore((s) => s.reportMode === 'read');
  const listRef = useRef<HTMLDivElement | null>(null);

  // Tab halaman aktif digulir ke dalam pandangan, termasuk halaman baru di akhir daftar (dibuat pengguna atau agen).
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeId, pages.length]);

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto px-2">
      <button type="button" className="icon-btn shrink-0" disabled={!canGoBack} onClick={() => goBack()} aria-label={t('report.back')} title={t('report.back')} data-testid="page-back">
        <Icon name="arrowLeft" size={16} />
      </button>
      <div ref={listRef} className="flex items-center gap-1" role="tablist" aria-label={t('report.pages')}>
        {pages.map((p) => {
          const active = p.id === activeId;
          return (
            <div key={p.id} className={`flex items-center rounded-md ${active ? 'bg-[var(--selected)]' : ''}`}>
              {editing === p.id ? (
                <input
                  className="input h-7 w-36"
                  defaultValue={p.name}
                  autoFocus
                  aria-label={t('report.renamePage')}
                  onBlur={(e) => {
                    if (e.target.value.trim()) renamePage(p.id, e.target.value.trim());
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
                  role="tab"
                  aria-selected={active}
                  className={`h-7 px-3 text-sm font-medium whitespace-nowrap ${active ? 'text-[var(--accent-text)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                  onClick={() => setActive(p.id)}
                  onDoubleClick={() => !reading && setEditing(p.id)}
                >
                  {p.name}
                </button>
              )}
              {active && editing !== p.id && !reading && (
                <Menu
                  label={`${p.name}: ${t('common.more')}`}
                  triggerClassName="icon-btn h-6 w-6"
                  trigger={<Icon name="chevronDown" size={14} />}
                  items={[
                    { label: t('report.renamePage'), onSelect: () => setEditing(p.id) },
                    { label: t('report.duplicatePage'), onSelect: () => duplicatePage(p.id, `${p.name} (2)`) },
                    {
                      label: t('report.deletePage'),
                      danger: true,
                      disabled: pages.length <= 1,
                      onSelect: () => {
                        void confirmAction(t('report.confirmDeletePage', { name: p.name }), true).then((ok) => ok && removePage(p.id));
                      },
                    },
                  ]}
                />
              )}
            </div>
          );
        })}
      </div>
      {!reading && (
        <button type="button" className="icon-btn ml-1" onClick={() => addPage(t('report.page', { n: pages.length + 1 }))} aria-label={t('report.addPage')} title={t('report.addPage')}>
          <Icon name="plus" size={16} />
        </button>
      )}
    </div>
  );
}
