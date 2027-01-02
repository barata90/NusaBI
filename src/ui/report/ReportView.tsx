import { useState } from 'react';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { loadSample } from '../../app/actions';
import { toast, useUiStore } from '../../app/uiStore';
import { RoleBanner } from './RoleBanner';
import { useT } from '../../i18n';
import { useModelStore } from '../../model/store';
import { useReportStore } from '../../report/store';
import type { WellDef } from '../../visuals/registry';
import { EmptyState } from '../data/DataView';
import { BookmarksPane } from './BookmarksPane';
import { Canvas } from './Canvas';
import { dragFieldLabel, refsForWell, type DragField } from './fieldDrag';
import { FieldsPane } from './FieldsPane';
import { FiltersPane } from './FiltersPane';
import { ProjectBar } from '../projects/ProjectBar';
import { ComposeBar } from './ComposeBar';
import { PageTabs } from './PageTabs';
import { VisualizationsPane } from './VisualizationsPane';

export function ReportView() {
  const t = useT();
  const hasTables = useModelStore((s) => s.tables.length > 0);
  const addField = useReportStore((s) => s.addField);
  const pages = useReportStore((s) => s.pages);
  const [dragging, setDragging] = useState<DragField | null>(null);
  const reading = useUiStore((s) => s.reportMode === 'read');
  const [panes, setPanes] = useState(() => {
    try {
      return { bookmarks: false, filters: false, ...(JSON.parse(localStorage.getItem('nusabi.panes') ?? '') as { visuals: boolean; fields: boolean }) };
    } catch {
      return { visuals: true, fields: true, bookmarks: false, filters: false };
    }
  });
  // Selama panel asisten terbuka, panel Visualisasi dan Data disembunyikan lebih dulu agar kanvas tetap
  // lapang; pengguna tetap dapat membukanya. Pilihan ini tidak mengubah pengaturan panel yang disimpan.
  const assistantOpen = useUiStore((s) => s.assistantOpen);
  const [assistPanes, setAssistPanes] = useState({ visuals: false, fields: false });
  const shown = assistantOpen ? { ...panes, ...assistPanes } : panes;
  const togglePane = (key: 'visuals' | 'fields' | 'bookmarks' | 'filters') => {
    if (assistantOpen && (key === 'visuals' || key === 'fields')) {
      setAssistPanes((p) => ({ ...p, [key]: !p[key] }));
      return;
    }
    setPanes((p) => {
      const next = { ...p, [key]: !p[key] };
      try {
        localStorage.setItem('nusabi.panes', JSON.stringify(next));
      } catch {
        // abaikan
      }
      return next;
    });
  };
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor));

  const onDragStart = (e: DragStartEvent) => setDragging((e.active.data.current as { field: DragField }).field);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    const field = (e.active.data.current as { field: DragField } | undefined)?.field;
    const target = e.over?.data.current as { visualId: string; well: WellDef } | undefined;
    if (!field || !target) return;
    const visual = pages.flatMap((p) => p.visuals).find((v) => v.id === target.visualId);
    if (!visual) return;
    const refs = refsForWell(field, target.well, visual.type);
    if (!refs) {
      toast('warning', t('well.columnOnly'));
      return;
    }
    refs.forEach((r) => addField(target.visualId, target.well.id, r));
  };

  if (!hasTables && pages.every((p) => p.visuals.length === 0)) {
    return <EmptyState onSample={() => void loadSample()} />;
  }

  return (
    <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
      <div className="flex h-full min-h-0">
        <div className="flex min-w-0 flex-1 flex-col">
          <ProjectBar />
          <ComposeBar />
          <RoleBanner />
          {/* relative: elemen sr-only di kanvas tetap terpotong oleh area gulir, sehingga dokumen tidak ikut bergulir. */}
          <div className="relative min-h-0 flex-1 overflow-auto">
            <Canvas />
          </div>
          <div className="flex items-center border-t border-[var(--border)] bg-[var(--surface)]">
            <div className="min-w-0 flex-1">
              <PageTabs />
            </div>
            <div className="flex shrink-0 gap-1 px-2">
              <button type="button" className="btn h-7 px-2 text-xs" aria-pressed={shown.filters} onClick={() => togglePane('filters')} data-testid="toggle-filters">
                {t('pane.filters')}
              </button>
              {!reading && (
                <>
                  <button type="button" className="btn h-7 px-2 text-xs" aria-pressed={shown.visuals} onClick={() => togglePane('visuals')}>
                    {t('pane.visuals')}
                  </button>
                  <button type="button" className="btn h-7 px-2 text-xs" aria-pressed={shown.fields} onClick={() => togglePane('fields')}>
                    {t('pane.fields')}
                  </button>
                </>
              )}
              <button type="button" className="btn h-7 px-2 text-xs" aria-pressed={shown.bookmarks} onClick={() => togglePane('bookmarks')} data-testid="toggle-bookmarks">
                {t('pane.bookmarks')}
              </button>
            </div>
          </div>
        </div>
        {shown.filters && <FiltersPane />}
        {shown.bookmarks && <BookmarksPane />}
        {shown.visuals && !reading && <VisualizationsPane />}
        {shown.fields && !reading && <FieldsPane />}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <div className="rounded-md border border-[var(--accent)] bg-[var(--surface)] px-2 py-1 text-sm font-medium shadow-lg">{dragFieldLabel(dragging)}</div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
