import { tableFromIPC } from 'apache-arrow';
import { create } from 'zustand';
import { remoteEngine } from '../engine/remote';
import { arrowToResult, type QueryResult } from '../engine/result';
import type { RuleResult } from '../govern/quality';
import { hasChosenLang, t, useLangStore, type Lang } from '../i18n';
import type { DatabaseSource } from '../model/types';
import { useModelStore } from '../model/store';
import type { ReportFile } from '../report/serialize';
import { useReportStore } from '../report/store';
import { clearHistory } from './history';
import { setQueryEngine } from './services';
import { TeamError } from './teamError';

export { TeamError, teamErrorText } from './teamError';

/**
 * Sisi browser dari server NusaBI (folder `server/`): masuk, daftar laporan, membaca lewat server, dan database. Bila aplikasi
 * dibuka sebagai situs biasa, semua ini tidak aktif dan tidak ada permintaan yang dikirim.
 */
export interface TeamInfo {
  title: string;
  lang: Lang;
  /** Nama penyedia akun perusahaan, mis. "Microsoft"; null bila hanya memakai kata sandi. */
  company: string | null;
  /** Server punya `look.css` sendiri: warna dan huruf perusahaan. */
  look?: boolean;
}

export interface Me {
  name: string;
  title: string;
  admin: boolean;
  edits: boolean;
  /** Kata sandi sekali pakai harus diganti dulu. */
  change: boolean;
  company: boolean;
  /** Laporan lewat email: alamat di akun ini, atau null bila server emailnya tidak diatur. */
  mail: { address: string | null } | null;
}

/** Permintaan laporan lewat email; lihat `server/src/mailer.ts`. */
export interface MailWish {
  attach: 'none' | 'pptx' | 'xlsx';
  page?: string;
  only?: { measure: string; than: 'above' | 'below'; value: number };
}

export interface MailView {
  wish: MailWish | null;
  pages: Array<{ id: string; name: string }>;
  figures: Array<{ id: string; name: string; percent: boolean }>;
}

export type Schedule = { at: string; days?: number[] } | { minutes: number };

export interface TeamReport {
  id: string;
  title: string;
  /** Saat data yang sekarang dipakai dibaca dari sumbernya. */
  at: string | null;
  running: boolean;
  role: string | null;
  rules: { ok: number; all: number } | null;
  /** Dikirim ke email orang ini. */
  mail: boolean;
  /** Hanya untuk penyusun laporan. */
  schedule?: Schedule | null;
  live?: number | null;
  next?: string | null;
  last?: { state: 'done' | 'held' | 'failed'; problems: number; at: string } | null;
}

export interface Problem {
  kind: 'rule' | 'source' | 'step' | 'values';
  what: string;
  text: string;
  stops: boolean;
}

export interface Run {
  id: string;
  started: string;
  seconds: number;
  state: 'done' | 'held' | 'failed';
  rows: number;
  /** Banyaknya baris yang dibaca dari sumbernya, bila baris lama tidak dibaca lagi. */
  read?: number;
  /** Pembaruan otomatis berturut-turut dengan hasil yang sama hari itu, dan kapan yang pertama. */
  times?: number;
  since?: string;
  by: string | null;
  rules: { ok: number; all: number };
  problems: Problem[];
}

export interface RunsView {
  title: string;
  schedule: Schedule | null;
  live: number | null;
  /** Ada tabel yang baris lamanya tidak dibaca setiap kali. */
  partly: boolean;
  running: boolean;
  runs: Run[];
  versions: Array<{ id: string; at: string; by: string }>;
  usage: { opened: number; people: number; last: string } | null;
}

export interface PersonRow {
  name: string;
  title: string;
  email?: string;
  admin: boolean;
  edits: boolean;
  reads: Record<string, string>;
  groups?: string[];
  change?: boolean;
  seen: string | null;
  company: boolean;
  rights: { admin: boolean; edits: boolean; reads: Record<string, string> };
}

export interface PeopleView {
  people: PersonRow[];
  reports: TeamReport[];
  roles: Record<string, Array<{ id: string; name: string }>>;
  company: string | null;
  /** Server dapat mengirim email. */
  mail: boolean;
}

export interface TableInfo {
  schema: string | null;
  name: string;
  kind: 'table' | 'view';
  rows: number | null;
}

interface TeamState {
  info: TeamInfo | null;
  me: Me | null;
  /** Kalimat di halaman masuk, mis. karena sesinya berakhir. */
  notice: string | null;
  /** Laporan yang sedang dibaca lewat server. `live`: datanya dibaca lagi setiap sekian menit selama ada yang membaca. */
  reading: { id: string; at: string; live: number | null; split: boolean; role: string | null; rules: Record<string, RuleResult | 'gone'> } | null;
  /** Berganti setiap kali ada komentar baru di laporan yang sedang dibaca. */
  comments: string | null;
  /** Laporan di server yang sedang dibuka di penyunting. */
  editing: { id: string; title: string; schedule: Schedule | null; live: number | null } | null;
  dialog: 'database' | 'publish' | null;
}

export const useTeamStore = create<TeamState>(() => ({ info: null, me: null, notice: null, reading: null, comments: null, editing: null, dialog: null }));

export const setTeamDialog = (dialog: TeamState['dialog']) => useTeamStore.setState({ dialog });

/** Halaman yang ditinggalkan tetap bertanya apakah datanya baru. Sesudah lima menit tanpa disentuh, sesinya tidak lagi diperpanjang. */
const IDLE = 300_000;
let touched = Date.now();

async function call(method: string, path: string, body?: BodyInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, { method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(Date.now() - touched > IDLE ? { 'x-nusabi-idle': '1' } : {}) }, body });
  } catch {
    throw new TeamError('offline');
  }
  if (response.ok) return response;
  const answer = (await response.json().catch(() => ({}))) as { error?: string; message?: string; limit?: number; seconds?: number };
  if (answer.error === 'signIn' && useTeamStore.getState().me) useTeamStore.setState({ me: null, notice: t('team.signIn.expired') });
  throw new TeamError(answer.error ?? 'other', { message: answer.message ?? `HTTP ${response.status}`, limit: answer.limit, seconds: answer.seconds });
}

export async function team<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  // Permintaan yang mengubah sesuatu selalu membawa JSON, sehingga halaman lain tidak dapat menirunya.
  return (await (await call(method, path, method === 'GET' ? undefined : JSON.stringify(body ?? {}))).json()) as T;
}

// ------------------------------------------------------------------ Masuk

/** Dipanggil saat aplikasi mengetahui bahwa ia dijalankan oleh server NusaBI. */
export async function startTeam(info: TeamInfo): Promise<void> {
  for (const kind of ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const) window.addEventListener(kind, () => void (touched = Date.now()), { passive: true, capture: true });
  if (!hasChosenLang()) useLangStore.getState().setLang(info.lang, false);
  document.title = info.title;
  if (info.look) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/look/look.css' }));
  const problem = new URLSearchParams(location.search).get('problem');
  useTeamStore.setState({ info, notice: problem ? t('team.signIn.companyFailed', { message: problem }) : null });
  try {
    useTeamStore.setState({ me: await team<Me>('GET', '/api/me') });
  } catch (e) {
    if (e instanceof TeamError && e.code === 'offline') useTeamStore.setState({ notice: t('team.signIn.offline') });
  }
}

export async function signIn(name: string, password: string): Promise<void> {
  useTeamStore.setState({ me: await team<Me>('POST', '/api/sign-in', { name, password }), notice: null });
}

export async function changePassword(old: string, next: string): Promise<void> {
  useTeamStore.setState({ me: await team<Me>('POST', '/api/password', { old, next }) });
}

export async function signOut(): Promise<void> {
  await team('POST', '/api/sign-out').catch(() => undefined);
  location.assign('/');
}

/** Masuk lewat perusahaan membuka halaman lain, lalu kembali ke alamat yang sama. */
export const companyAddress = () => {
  const back = new URL(location.href);
  back.searchParams.delete('problem');
  return `/api/company/start?back=${encodeURIComponent(back.pathname + back.search + back.hash)}`;
};

// ------------------------------------------------------------------ Membaca laporan

let stopWatching = () => undefined as void;

/** Bertanya terus selama halamannya terlihat. Begitu servernya memakai data baru, semua angka berganti sendiri. */
function watch(path: string, saw: (run: string | null) => void): void {
  stopWatching();
  let timer: ReturnType<typeof setTimeout>;
  const later = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void look(), ms);
  };
  const look = async () => {
    const now = document.visibilityState === 'visible' && useTeamStore.getState().me ? await team<{ run: string | null; running: boolean; comments: string }>('GET', `${path}/now`).catch(() => null) : null;
    saw(now?.run ?? null);
    if (now && now.comments !== useTeamStore.getState().comments) useTeamStore.setState({ comments: now.comments });
    later(now?.running ? 2_000 : 15_000);
  };
  const back = () => document.visibilityState === 'visible' && later(0);
  document.addEventListener('visibilitychange', back);
  stopWatching = () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', back);
  };
  later(1_000);
}

interface Opened {
  file: ReportFile;
  at: string;
  live: number | null;
  split: boolean;
  role: string | null;
  rules: Record<string, RuleResult | 'gone'>;
}

export async function openTeamReport(id: string): Promise<string> {
  const path = `/api/reports/${encodeURIComponent(id)}`;
  const opened = await team<Opened>('GET', path);
  const reading = ({ at, live, split, role, rules }: Opened) => useTeamStore.setState({ reading: { id, at, live, split, role, rules } });
  const ask = async (sql: string) => {
    const response = await call('POST', `${path}/query`, JSON.stringify({ sql }));
    return { result: (await response.json()) as QueryResult, data: response.headers.get('x-nusabi-data') };
  };
  const engine = remoteEngine(ask, () => {
    void team<Opened>('GET', path).then((o) => {
      reading(o);
      useModelStore.getState().replaceAll(o.file.model);
    }, () => undefined);
  });
  setQueryEngine(engine);
  watch(path, engine.saw);
  reading(opened);
  useModelStore.getState().replaceAll(opened.file.model);
  useReportStore.getState().replaceAll(opened.file.report);
  clearHistory();
  return opened.file.name;
}

export const teamSource = async (id: string, version?: string): Promise<string> => (await call('GET', `/api/reports/${encodeURIComponent(id)}/source${version ? `?version=${encodeURIComponent(version)}` : ''}`)).text();

/** Mengirim berkas laporan; `id` untuk versi baru dari laporan yang sudah ada. */
export async function publishReport(file: Blob, title: string, schedule: Schedule | null, live: number | null, id?: string): Promise<{ id: string; title: string }> {
  const q = new URLSearchParams({ title, schedule: JSON.stringify(schedule), live: JSON.stringify(live), ...(id ? { id } : {}) });
  return (await (await call('POST', `/api/reports?${q.toString()}`, file)).json()) as { id: string; title: string };
}

// ------------------------------------------------------------------ Database

/** Baris dari database sebagai aliran Arrow, siap dimuat mesin di browser. */
export async function readDatabase(source: DatabaseSource, limit = source.limit): Promise<Uint8Array> {
  const { connection, table, sql } = source;
  const response = await call('POST', `/api/databases/${encodeURIComponent(connection)}/read`, JSON.stringify({ ...(sql ? { sql } : { table }), ...(limit === undefined ? {} : { limit }) }));
  return new Uint8Array(await response.arrayBuffer());
}

export const previewDatabase = async (source: DatabaseSource, rows: number): Promise<QueryResult> => arrowToResult(tableFromIPC(await readDatabase(source, rows)));

export const sourceLabel = (s: DatabaseSource) => (s.table ? [s.table.schema, s.table.name].filter(Boolean).join('.') : 'SELECT');
