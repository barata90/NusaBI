import { create } from 'zustand';
import { fetchAgain } from '../engine/again';
import { t, useLangStore } from '../i18n';
import { openReportFile } from './actions';
import { isPublication, type Publication } from './publication';
import { openTeamReport, startTeam, team, teamErrorText, teamSource, useTeamStore, type TeamInfo, type TeamReport } from './team';
import { toast, useUiStore, type GovernTab } from './uiStore';

const GOVERN_TABS: GovernTab[] = ['quality', 'catalog', 'lineage', 'access'];

interface PublishState {
  /** `team`: dijalankan oleh server NusaBI, di luar laporan (masuk, daftar laporan, orang). */
  status: 'checking' | 'none' | 'loading' | 'ready' | 'error' | 'editing' | 'team';
  publication: Publication | null;
  error: string;
}

export const usePublishStore = create<PublishState>(() => ({ status: 'checking', publication: null, error: '' }));

/**
 * Tidak ada publish.json: NusaBI biasa. Halaman yang mengumumkannya (`<link rel="preload" href="…/publish.json">`) pasti memuat
 * sebuah laporan, jadi di sana yang tampil adalah penjelasan dan tombol untuk mencoba lagi.
 */
function missing(error: string): void {
  const promised = document.querySelector('link[rel="preload"][href$="publish.json"]') !== null;
  usePublishStore.setState(promised ? { status: 'error', error } : { status: 'none' });
}

export async function loadPublication(): Promise<void> {
  const base = import.meta.env.BASE_URL;
  let publication = usePublishStore.getState().publication;
  if (!publication) {
    try {
      const response = await fetchAgain(`${base}publish.json`);
      const raw: unknown = response.ok && (response.headers.get('content-type') ?? '').includes('json') ? await response.json() : null;
      const server = (raw as { server?: TeamInfo } | null)?.server;
      if (server) return openTeam(server);
      if (!isPublication(raw)) return missing(`HTTP ${response.status}`);
      publication = raw;
    } catch (e) {
      return missing(e instanceof Error ? e.message : String(e));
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
    const response = await fetchAgain(base + publication.report);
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

/**
 * Aplikasi yang dijalankan server NusaBI. Alamatnya menentukan yang dibuka: `/` daftar laporan, `?report=id` membaca,
 * `?report=id&edit` menyunting, `?new` laporan baru, `?people` orang dan hak baca.
 */
async function openTeam(info: TeamInfo): Promise<void> {
  if (!useTeamStore.getState().info) await startTeam(info);
  await showTeam();
}

/** Membuka yang diminta alamatnya, begitu orangnya sudah masuk. */
export async function showTeam(): Promise<void> {
  const { me, info } = useTeamStore.getState();
  const ask = new URLSearchParams(location.search);
  const id = ask.get('report');
  if (!me || me.change || (!id && !ask.has('new'))) return usePublishStore.setState({ status: 'team' });
  if (me.edits && (ask.has('new') || ask.has('edit'))) {
    useUiStore.getState().setReportMode('edit');
    usePublishStore.setState({ status: 'editing' });
    if (!id) return;
    try {
      const text = await teamSource(id, ask.get('version') ?? undefined);
      const found = (await team<TeamReport[]>('GET', '/api/reports')).find((r) => r.id === id);
      useTeamStore.setState({ editing: { id, title: found?.title ?? id, schedule: found?.schedule ?? null, live: found?.live ?? null } });
      document.title = found?.title ?? id;
      await openReportFile({ name: id, text });
    } catch (e) {
      toast('error', teamErrorText(e, t));
    }
    return;
  }
  const home = { label: t('team.home.all'), href: '/' };
  usePublishStore.setState({ status: 'loading', publication: { report: '', title: info!.title, home }, error: '' });
  try {
    useUiStore.getState().setReportMode('read');
    const title = await openTeamReport(id!);
    document.title = title;
    usePublishStore.setState({ status: 'ready', publication: { report: '', title, home } });
    if (ask.has('tour')) useUiStore.getState().setTouring(true);
  } catch (e) {
    usePublishStore.setState(useTeamStore.getState().me ? { status: 'error', error: teamErrorText(e, t) } : { status: 'team' });
  }
}

export function editPublication(): void {
  const { reading } = useTeamStore.getState();
  if (reading) return location.assign(`/?report=${encodeURIComponent(reading.id)}&edit`);
  useUiStore.getState().setReportMode('edit');
  usePublishStore.setState({ status: 'editing' });
}
