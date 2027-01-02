import { fetchAgain } from '../engine/again';
import { t } from '../i18n';
import { projectById, projectReportUrl } from '../projects/catalog';
import { useReportStore } from '../report/store';
import { isDirty, openReportFile } from './actions';
import { confirmAction, toast, useUiStore } from './uiStore';

/** Membuka laporan sebuah proyek di dalam aplikasi, dalam mode baca, langsung di halaman yang dipilih. */
export async function openProject(id: string, page = 0): Promise<boolean> {
  const project = projectById(id);
  if (!project) return false;
  const ui = useUiStore.getState();
  // Proyek yang sama sudah terbuka dan belum diubah: cukup pindah halaman.
  if (ui.project === id && !isDirty()) {
    const target = useReportStore.getState().pages[page];
    if (target) useReportStore.getState().setActivePage(target.id);
    ui.setView('report');
    return true;
  }
  if (isDirty() && !(await confirmAction(t('file.confirmNew')))) return false;
  ui.setBusy(t('projects.opening', { name: project.title }));
  let text: string;
  try {
    const res = await fetchAgain(projectReportUrl(id));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    text = await res.text();
  } catch (e) {
    toast('error', t('projects.failed', { name: project.title, message: e instanceof Error ? e.message : String(e) }));
    return false;
  } finally {
    ui.setBusy(null);
  }
  const opened = await openReportFile({ name: project.title, text }, { confirmed: true, quiet: true });
  if (!opened) return false;
  ui.setReportMode('read');
  useUiStore.setState({ project: id });
  const target = useReportStore.getState().pages[page];
  if (target) useReportStore.setState({ activePageId: target.id, pageHistory: [] });
  return true;
}
