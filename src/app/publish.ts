import { create } from 'zustand';
import { useLangStore } from '../i18n';
import { openReportFile } from './actions';
import { isPublication, type Publication } from './publication';
import { useUiStore } from './uiStore';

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
  usePublishStore.setState({ status: 'loading', publication, error: '' });
  if (publication.lang) useLangStore.getState().setLang(publication.lang);
  document.title = publication.title;
  try {
    const response = await fetch(base + publication.report);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    useUiStore.getState().setReportMode('read');
    await openReportFile({ name: publication.report, text: await response.text() });
    useUiStore.setState({ toasts: [] });
    // ?edit membuka penyunting langsung, mis. dari tautan "lihat cara laporan ini dibuat".
    if (new URLSearchParams(location.search).has('edit')) editPublication();
    else usePublishStore.setState({ status: 'ready' });
  } catch (e) {
    usePublishStore.setState({ status: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

export function editPublication(): void {
  useUiStore.getState().setReportMode('edit');
  usePublishStore.setState({ status: 'editing' });
}
