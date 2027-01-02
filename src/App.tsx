import { Suspense, useEffect, useState } from 'react';
import { handleDroppedFiles, isDirty } from './app/actions';
import { redo, undo } from './app/history';
import { useStartAddress } from './app/start';
import { setTeamDialog, useTeamStore } from './app/team';
import { useUiStore, type View } from './app/uiStore';
import { getDuckDB } from './engine/duckdb';
import { useLangStore, useT, type MessageKey } from './i18n';
import { useReportStore } from './report/store';
import { ErrorBoundary } from './ui/common/ErrorBoundary';
import { later } from './ui/common/later';
import { Icon, type IconName } from './ui/common/Icon';
import { Overlays } from './ui/common/Overlays';
import { DataView } from './ui/data/DataView';
import { ImportDialog } from './ui/data/ImportDialog';
import { Header } from './ui/Header';
import { ModelView } from './ui/model/ModelView';
import { RelinkDialog } from './ui/report/RelinkDialog';
import { usePublishStore } from './app/publish';
import { ReaderShell } from './ui/reader/ReaderShell';
import { ReportView } from './ui/report/ReportView';
import { SaveDialog } from './ui/report/SaveDialog';

// Tata kelola (Sub-fase 4B) dimuat saat pertama kali dibuka.
const HomeView = later(() => import('./ui/home/HomeView'), (m) => m.HomeView);
const ProjectsView = later(() => import('./ui/projects/ProjectsView'), (m) => m.ProjectsView);
const LabView = later(() => import('./ui/lab/LabView'), (m) => m.LabView);
const Tour = later(() => import('./ui/reader/Tour'), (m) => m.Tour);
const CompareDialog = later(() => import('./ui/report/CompareDialog'), (m) => m.CompareDialog);
const GovernView = later(() => import('./ui/govern/GovernView'), (m) => m.GovernView);
// Template laporan (definisi, perencana, dialog) dimuat saat dialognya pertama kali dibuka.
const TemplateDialog = later(() => import('./ui/templates/TemplateDialog'), (m) => m.TemplateDialog);
// Asisten agentik (Sub-fase 3E) dimuat saat panelnya pertama kali dibuka.
const AssistantPanel = later(() => import('./ui/assistant/AssistantPanel'), (m) => m.AssistantPanel);

// Server NusaBI (Sub-fase 5A): hanya dimuat bila aplikasi dijalankan oleh server itu.
const TeamShell = later(() => import('./ui/team/TeamShell'), (m) => m.TeamShell);
const DatabaseDialog = later(() => import('./ui/team/DatabaseDialog'), (m) => m.DatabaseDialog);
const PublishDialog = later(() => import('./ui/team/PublishDialog'), (m) => m.PublishDialog);

const NAV: Array<{ view: View; label: MessageKey; icon: IconName }> = [
  { view: 'home', label: 'nav.home', icon: 'home' },
  { view: 'projects', label: 'nav.projects', icon: 'gallery' },
  { view: 'report', label: 'nav.report', icon: 'report' },
  { view: 'data', label: 'nav.data', icon: 'table' },
  { view: 'model', label: 'nav.model', icon: 'model' },
  { view: 'govern', label: 'nav.govern', icon: 'shield' },
  { view: 'lab', label: 'nav.lab', icon: 'code' },
];

export default function App() {
  const t = useT();
  const view = useUiStore((s) => s.view);
  const setView = useUiStore((s) => s.setView);
  const templateOpen = useUiStore((s) => s.templateOpen);
  const touring = useUiStore((s) => s.touring);
  const comparison = useUiStore((s) => s.comparison);
  const assistantOpen = useUiStore((s) => s.assistantOpen);
  const mode = useReportStore((s) => s.theme.mode);
  const lang = useLangStore((s) => s.lang);
  const [dragging, setDragging] = useState(false);
  const published = usePublishStore((s) => s.status);
  const teamDialog = useTeamStore((s) => s.dialog);
  useStartAddress(published === 'none');

  // Mulai memuat engine segera agar impor pertama terasa cepat. Laporan yang dibaca lewat server tidak membutuhkannya.
  useEffect(() => {
    if (published === 'checking' || published === 'team' || (published !== 'editing' && useTeamStore.getState().info)) return;
    getDuckDB().catch(() => undefined);
  }, [published]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', mode === 'dark');
  }, [mode]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Seret-lepas file ke seluruh jendela.
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      handleDroppedFiles(Array.from(e.dataTransfer?.files ?? []));
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // Pintasan keyboard: Ctrl/Cmd+S simpan; Ctrl/Cmd+Z urungkan; Ctrl/Cmd+Shift+Z atau Ctrl+Y ulangi.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        useUiStore.getState().setSaveOpen(true);
        return;
      }
      if (key !== 'z' && key !== 'y') return;
      // Di kolom isian, undo bawaan browser untuk teks tetap berlaku; dialog terbuka juga tidak diubah.
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (document.querySelector('[aria-modal="true"]') || useUiStore.getState().busy) return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) void redo();
      else void undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (published === 'checking') return null;
  if (published === 'team')
    return (
      <Suspense fallback={null}>
        <TeamShell />
      </Suspense>
    );
  if (published === 'loading' || published === 'ready' || published === 'error') return <ReaderShell />;

  return (
    <div className="flex h-full flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-[var(--surface)] focus:px-3 focus:py-2">
        {t('app.skipToContent')}
      </a>
      <Header />
      <div className="flex min-h-0 flex-1">
        <nav aria-label={t('nav.views')} className="flex w-16 shrink-0 flex-col items-center gap-1 border-r border-[var(--border)] bg-[var(--surface)] py-2">
          {NAV.map((item) => (
            <button
              key={item.view}
              type="button"
              aria-current={view === item.view ? 'page' : undefined}
              onClick={() => setView(item.view)}
              className={`flex w-14 flex-col items-center gap-0.5 rounded-md py-1.5 text-[11px] font-medium ${
                view === item.view ? 'bg-[var(--selected)] text-[var(--accent-text)]' : 'text-[var(--text-secondary)] hover:bg-[var(--hover)]'
              }`}
            >
              <Icon name={item.icon} size={20} />
              {t(item.label)}
            </button>
          ))}
        </nav>
        <main id="main" className="min-w-0 flex-1">
          <ErrorBoundary scope="panel" resetKeys={[view]}>
            {view === 'report' && <ReportView />}
            {view === 'report' && touring && (
              <Suspense fallback={null}>
                <Tour />
              </Suspense>
            )}
            {view === 'home' && (
              <Suspense fallback={null}>
                <HomeView />
              </Suspense>
            )}
            {view === 'projects' && (
              <Suspense fallback={null}>
                <ProjectsView />
              </Suspense>
            )}
            {view === 'data' && <DataView />}
            {view === 'model' && <ModelView />}
            {view === 'lab' && (
              <Suspense fallback={null}>
                <LabView />
              </Suspense>
            )}
            {view === 'govern' && (
              <Suspense fallback={null}>
                <GovernView />
              </Suspense>
            )}
          </ErrorBoundary>
        </main>
        {assistantOpen && (
          <ErrorBoundary scope="panel" onReset={() => useUiStore.getState().setAssistantOpen(false)}>
            <Suspense fallback={null}>
              <AssistantPanel />
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-[var(--accent)]/15 p-8">
          <div className="rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--surface)] px-8 py-6 text-center text-base font-medium shadow-xl">
            <Icon name="upload" size={28} className="mx-auto mb-2 text-[var(--accent-text)]" />
            {t('drop.overlay')}
          </div>
        </div>
      )}
      <ErrorBoundary scope="panel" onReset={() => useUiStore.getState().shiftImport()}>
        <ImportDialog />
      </ErrorBoundary>
      <ErrorBoundary scope="panel" onReset={() => useUiStore.getState().setSaveOpen(false)}>
        <SaveDialog />
      </ErrorBoundary>
      <ErrorBoundary scope="panel" onReset={() => useUiStore.getState().setRelink(null)}>
        <RelinkDialog />
      </ErrorBoundary>
      {comparison && (
        <ErrorBoundary scope="panel" onReset={() => useUiStore.getState().setComparison(null)}>
          <Suspense fallback={null}>
            <CompareDialog comparison={comparison} />
          </Suspense>
        </ErrorBoundary>
      )}
      {teamDialog && (
        <ErrorBoundary scope="panel" onReset={() => setTeamDialog(null)}>
          <Suspense fallback={null}>{teamDialog === 'database' ? <DatabaseDialog /> : <PublishDialog />}</Suspense>
        </ErrorBoundary>
      )}
      {templateOpen && (
        <ErrorBoundary scope="panel" onReset={() => useUiStore.getState().setTemplateOpen(false)}>
          <Suspense fallback={null}>
            <TemplateDialog />
          </Suspense>
        </ErrorBoundary>
      )}
      <Overlays />
    </div>
  );
}
