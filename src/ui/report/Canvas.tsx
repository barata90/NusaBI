import { useMemo, useRef } from 'react';
import ReactGridLayout, { useContainerWidth, verticalCompactor, type Layout } from 'react-grid-layout';
import { withoutHistory } from '../../app/history';
import { useUiStore } from '../../app/uiStore';
import { useT } from '../../i18n';
import { GRID_COLS, useActivePage, useReportStore } from '../../report/store';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { layoutToWrite } from './canvasLayout';
import { VisualFrame } from './VisualFrame';

export const ROW_HEIGHT = 30;

/** Kanvas halaman: grid 24 kolom dengan drag (lewat judul) dan resize (sudut kanan bawah). */
export function Canvas() {
  const t = useT();
  const page = useActivePage();
  const selectedId = useReportStore((s) => s.selectedVisualId);
  const select = useReportStore((s) => s.select);
  const setLayouts = useReportStore((s) => s.setLayouts);
  const reading = useUiStore((s) => s.reportMode === 'read');
  const { width, containerRef, mounted } = useContainerWidth();
  // Perubahan tata letak dari geser/ubah ukuran dicatat di riwayat undo; pemadatan otomatis (mis.
  // sesudah laporan dimuat, visual dihapus, atau visual digeser dengan panah) tidak dicatat sebagai
  // langkah sendiri. Di luar seret/ubah ukuran, store adalah sumber kebenaran (lihat layoutToWrite, T24).
  const interactingUntil = useRef(0);
  const begin = () => {
    interactingUntil.current = Number.POSITIVE_INFINITY;
  };
  const end = () => {
    interactingUntil.current = Date.now() + 400;
  };

  const layout: Layout = useMemo(
    () => page.visuals.map((v) => ({ i: v.id, x: v.layout.x, y: v.layout.y, w: v.layout.w, h: v.layout.h, minW: 2, minH: 3 })),
    [page.visuals],
  );

  return (
    <div
      ref={containerRef}
      id="report-canvas-export"
      className="min-h-full bg-[var(--canvas)]"
      aria-label={t('report.canvas', { name: page.name })}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('react-grid-layout')) select(null);
      }}
    >
      {page.visuals.length === 0 && (
        <p className="p-10 text-center text-sm text-[var(--text-muted)]" data-export-ignore="true">
          {t('report.emptyPage')}
        </p>
      )}
      {mounted && (
        <ReactGridLayout
          width={width}
          layout={layout}
          gridConfig={{ cols: GRID_COLS, rowHeight: ROW_HEIGHT, margin: [12, 12], containerPadding: [16, 16] }}
          dragConfig={{ enabled: !reading, handle: '.visual-drag-handle', cancel: '.no-drag' }}
          resizeConfig={{ enabled: !reading, handles: ['se'] }}
          compactor={verticalCompactor}
          onDragStart={begin}
          onResizeStart={begin}
          onDragStop={end}
          onResizeStop={end}
          onLayoutChange={(next) => {
            const interacting = Date.now() <= interactingUntil.current;
            const current = useReportStore.getState().pages.find((p) => p.id === page.id);
            if (!current) return;
            const stored = current.visuals.map((v) => ({ i: v.id, ...v.layout }));
            const write = layoutToWrite(stored, next, interacting);
            if (!write) return;
            if (interacting) setLayouts(page.id, write);
            else withoutHistory(() => setLayouts(page.id, write));
          }}
        >
          {page.visuals.map((v) => (
            <div key={v.id}>
              <ErrorBoundary scope="visual" label={v.title} resetKeys={[v]}>
                <VisualFrame visual={v} pageId={page.id} selected={selectedId === v.id} />
              </ErrorBoundary>
            </div>
          ))}
        </ReactGridLayout>
      )}
      <p id="canvas-keyboard-hint" className="sr-only">
        {t('report.keyboardHint')}
      </p>
    </div>
  );
}
