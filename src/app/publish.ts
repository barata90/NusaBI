import { create } from 'zustand';
import { useLangStore } from '../i18n';
import { openReportFile } from './actions';
import { isPublication, type Publication } from './publication';
import { useUiStore, type GovernTab } from './uiStore';

const GOVERN_TABS: GovernTab[] = ['quality', 'catalog', 'lineage', 'access'];

interface PublishState {
  status: 'checking' | 'none' | 'loading' | 'ready' | 'error' | 'editing';
  publication: Publication | null;
  error: string;
}

export const usePublishStore = create<PublishState>(() => ({ status: 'checking', publication: null, error: '' }));

export async function loadPublication(): Promise<void> {
  const base = import.meta.env.BASE_URL;
  let publication = usePublishStore.getState().publication;
  if (!publication) {
    try {
      const response = await fetch(`${base}publish.json`);
      const raw: unknown = response.ok && (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : null;
      if (!isPublication(raw)) return usePublishStore.setState({ status: 'none' });
      publication = raw;
    } catch {
      return usePublishStore.setState({ status: 'none' });
    }
  }
  // Alamat dapat membuka satu bagian langsung, mis. dari tautan "lihat cara laporan ini dibuat":
  // ?edit penyunting, ?edit=quality (catalog, lineage, access) tata kelola, ?edit=sql layar SQL, ?tour panduan halaman,
  // dan ?new NusaBI yang kosong untuk mencoba berkas sendiri.
  const ask = new URLSearchParams(location.search);
  if (publication.lang) useLangStore.getState().setLang(publication.lang);
  if (ask.has('new')) {
    document.title = 'NusaBI';
    return usePublishStore.setState({ status: 'none' });
  }
  usePublishStore.setState({ status: 'loading', publication, error: '' });
  document.title = publication.title;
  try {
    const response = await fetch(base + publication.report);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    useUiStore.getState().setReportMode('read');
    await openReportFile({ name: publication.report, text: await response.text() });
    useUiStore.setState({ toasts: [] });
    if (ask.has('edit')) {
      editPublication();
      const part = ask.get('edit') ?? '';
      const tab = GOVERN_TABS.find((x) => x === part);
      if (tab) useUiStore.setState({ view: 'govern', governTab: tab });
      // ?edit=sql&sql=SELECT… membuka query itu langsung.
      else if (part === 'sql') useUiStore.setState({ view: 'lab', labSql: ask.get('sql') ?? '' });
    } else {
      usePublishStore.setState({ status: 'ready' });
      if (ask.has('tour')) useUiStore.getState().setTouring(true);
    }
  } catch (e) {
    usePublishStore.setState({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

export function editPublication(): void {
  useUiStore.getState().setReportMode('edit');
  usePublishStore.setState({ status: 'editing' });
}
