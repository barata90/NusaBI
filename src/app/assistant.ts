import { create } from 'zustand';
import { runAgentTurn, type Conversation, type TurnResult } from '../assistant/agent';
import { buildModelContext, type SampleValues } from '../assistant/context';
import {
  ASSISTANT_ERROR_CODES,
  ASSISTANT_PATH,
  isAssistantProvider,
  LIMITS,
  OWN_KEY_HEADER,
  type AgentPermissions,
  type AgentRequest,
  type AgentResponse,
  type AgentToolCall,
  type AssistantErrorCode,
  type AssistantProvider,
  type AssistantUsage,
} from '../assistant/contract';
import { collectSamples } from '../assistant/data';
import { approvalNeeded, READ_TOOLS, runTool, type ToolOutcome } from '../assistant/tools';
import { isAgentToolName } from '../assistant/toolSchemas';
import { t, useLangStore } from '../i18n';
import { modelSnapshot, newId, useModelStore } from '../model/store';
import { useReportStore } from '../report/store';
import { describeError } from '../ui/errors';
import { ownKey } from './assistantKeys';
import { useComposerStore } from './composer';
import { beginHistoryGroup, endHistoryGroup, onHistoryCleared, topHistoryGroup, undo } from './history';
import { runQuery } from './services';

/**
 * Aksi aplikasi untuk asisten agentik (Sub-fase 3E). Permintaan dikirim ke /api/asisten di origin yang
 * sama, sehingga CSP `connect-src 'self'` tidak berubah dan kunci API milik situs tidak pernah ada di browser
 * (kunci pengguna sendiri, bila dipakai, dikirim di header; lihat assistantKeys.ts). Alat dijalankan di sini terhadap laporan yang terbuka; semua perubahan satu giliran menjadi satu langkah undo.
 */

export type AssistantStatus = 'ready' | 'notConfigured' | 'unavailable';

export interface AssistantAvailability {
  status: AssistantStatus;
  /** Penyedia yang kuncinya terpasang di server, dalam urutan server. */
  providers: AssistantProvider[];
  /** Penyedia utama server (dipakai bila pengguna belum pernah memilih). */
  defaultProvider: AssistantProvider | null;
  /** Server menerima kunci milik pengguna. */
  ownKey: boolean;
}

/** Memeriksa ketersediaan asisten tanpa memanggil model. Hosting statis tanpa Functions: `unavailable`. */
export async function assistantStatus(signal?: AbortSignal): Promise<AssistantAvailability> {
  const none = (status: AssistantStatus, ownKey = false): AssistantAvailability => ({ status, providers: [], defaultProvider: null, ownKey });
  try {
    const res = await fetch(ASSISTANT_PATH, { method: 'GET', headers: { Accept: 'application/json' }, signal });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return none('unavailable');
    const body = (await res.json()) as { configured?: unknown; providers?: unknown; default?: unknown; ownKey?: unknown };
    const own = body.ownKey === true;
    if (body.configured !== true) return none('notConfigured', own);
    const providers = Array.isArray(body.providers) ? body.providers.filter(isAssistantProvider) : [];
    if (!providers.length) return none('notConfigured', own);
    const defaultProvider = isAssistantProvider(body.default) && providers.includes(body.default) ? body.default : providers[0]!;
    return { status: 'ready', providers, defaultProvider, ownKey: own };
  } catch {
    return none('unavailable');
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Membaca jawaban server; bentuk yang tidak sesuai kontrak menjadi galat `invalidOutput`. */
export function readAgentResponse(body: unknown, requested: AssistantProvider): AgentResponse {
  if (!isObj(body)) return { ok: false, code: 'invalidOutput', provider: requested };
  const provider = isAssistantProvider(body.provider) ? body.provider : requested;
  if (body.ok === true) {
    const turn = body.turn;
    if (!isObj(turn) || typeof turn.text !== 'string' || !Array.isArray(turn.toolCalls) || (turn.stop !== 'tool_use' && turn.stop !== 'end') || turn.raw === null || typeof turn.raw !== 'object') {
      return { ok: false, code: 'invalidOutput', provider };
    }
    const toolCalls = turn.toolCalls.filter((c): c is AgentToolCall => isObj(c) && typeof c.id === 'string' && typeof c.name === 'string');
    if (toolCalls.length !== turn.toolCalls.length) return { ok: false, code: 'invalidOutput', provider };
    const updates = Array.isArray(turn.updates) ? turn.updates.filter((u): u is string => typeof u === 'string') : [];
    const u = isObj(body.usage) ? body.usage : {};
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return {
      ok: true,
      provider,
      model: String(body.model ?? ''),
      usage: { inputTokens: n(u.inputTokens), outputTokens: n(u.outputTokens), cacheReadTokens: n(u.cacheReadTokens), cacheWriteTokens: n(u.cacheWriteTokens) },
      turn: { text: turn.text, updates, toolCalls: toolCalls.map((c) => ({ id: c.id, name: c.name, input: c.input ?? null })), raw: turn.raw, stop: turn.stop },
    };
  }
  const code = ASSISTANT_ERROR_CODES.find((c) => c === body.code) ?? 'upstream';
  return { ok: false, code, ...(typeof body.message === 'string' ? { message: body.message } : {}), provider };
}

async function send(req: AgentRequest, signal: AbortSignal): Promise<AgentResponse> {
  const res = await fetch(ASSISTANT_PATH, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(useAgentStore.getState().conversation?.own && ownKey(req.provider) ? { [OWN_KEY_HEADER]: ownKey(req.provider)! } : {}) },
    body: JSON.stringify(req),
    signal,
  });
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) return { ok: false, code: 'unavailable', provider: req.provider };
  return readAgentResponse(await res.json(), req.provider!);
}

/** Contoh nilai kolom teks (hanya atas izin pengguna). */
export function assistantSamples(): Promise<SampleValues> {
  return collectSamples(modelSnapshot(), runQuery);
}

/** Teks ringkasan model yang akan dikirim, untuk ditampilkan kepada pengguna sebelum percakapan dimulai. */
export function assistantContext(samples?: SampleValues): string {
  return buildModelContext(modelSnapshot(), samples);
}

// -----------------------------------------------------------------------------
// Percakapan

export type AgentEntry =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'reply'; text: string; updates: string[] }
  | { id: string; kind: 'action'; tool: string; outcome: ToolOutcome; write: boolean }
  | { id: string; kind: 'approval'; request: string; state: 'pending' | 'approved' | 'declined' }
  | { id: string; kind: 'error'; code: AssistantErrorCode | 'network' | 'contextTooLarge'; message?: string; provider?: AssistantProvider; own?: boolean }
  | { id: string; kind: 'notice'; notice: 'stepLimit' | 'cancelled' | 'tooLong' };

export interface AgentUsage extends AssistantUsage {
  requests: number;
  model: string;
}

interface AgentState {
  /** `own`: percakapan ini memakai kunci milik pengguna sendiri. */
  conversation: (Conversation & { own?: boolean }) | null;
  entries: AgentEntry[];
  running: boolean;
  usage: AgentUsage;
  /** Grup riwayat giliran terakhir yang mengubah laporan (untuk "Urungkan giliran ini"). */
  turnGroup: string | null;
}

const EMPTY_USAGE: AgentUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, requests: 0, model: '' };

export const useAgentStore = create<AgentState>(() => ({ conversation: null, entries: [], running: false, usage: EMPTY_USAGE, turnGroup: null }));

let controller: AbortController | null = null;
let created = new Set<string>();
const approvals = new Map<string, (ok: boolean) => void>();
/** Laporan atau model diubah pengguna sejak giliran agen terakhir (disampaikan ke model di catatan keadaan). */
let changedOutside = false;
let watching = false;

function watchStores(): void {
  if (watching) return;
  watching = true;
  useReportStore.subscribe((s, prev) => {
    if (!useAgentStore.getState().running && (s.pages !== prev.pages || s.filters !== prev.filters)) changedOutside = true;
  });
  useModelStore.subscribe((s, prev) => {
    if (!useAgentStore.getState().running && (s.measures !== prev.measures || s.relationships !== prev.relationships || s.tables !== prev.tables)) changedOutside = true;
  });
}

const addEntry = (entry: AgentEntry) => useAgentStore.setState((s) => ({ entries: [...s.entries, entry] }));

/** Catatan keadaan di awal setiap pesan pengguna: bahasa antarmuka, halaman aktif, perubahan di luar agen. */
export function stateNote(lang: 'id' | 'en', changed: boolean): string {
  const r = useReportStore.getState();
  const page = r.pages.find((p) => p.id === r.activePageId);
  const parts = [`Interface language: ${lang === 'id' ? 'Indonesian' : 'English'}.`];
  if (page) parts.push(`Active page: ${JSON.stringify(page.name)} (id ${page.id}).`);
  if (changed) parts.push('The user changed the report or the model since your last turn; call get_report or get_model before relying on earlier ids.');
  return `<state>${parts.join(' ')}</state>`;
}

/** Memulai percakapan baru: penyedia, izin, dan ringkasan model ditetapkan untuk seluruh percakapan. */
export async function startConversation(provider: AssistantProvider, permissions: AgentPermissions, includeSamples: boolean, own = false): Promise<boolean> {
  const samples = includeSamples ? await assistantSamples() : undefined;
  const context = assistantContext(samples);
  if (context.length > LIMITS.context) {
    addEntry({ id: newId('ent'), kind: 'error', code: 'contextTooLarge', provider });
    return false;
  }
  created = new Set();
  changedOutside = false;
  useAgentStore.setState({ conversation: { provider, permissions, context, messages: [], ...(own ? { own } : {}) }, entries: [], usage: EMPTY_USAGE, turnGroup: null });
  watchStores();
  return true;
}

export function resetConversation(): void {
  stopAgent();
  created = new Set();
  useAgentStore.setState({ conversation: null, entries: [], usage: EMPTY_USAGE, turnGroup: null });
}

// Laporan diganti (baru, dibuka, contoh, template): ringkasan model dan id di percakapan tidak lagi berlaku,
// dan riwayat undo giliran agen sudah dikosongkan, sehingga percakapan dimulai ulang.
// Agen yang sedang membuat dashboard juga mengosongkan riwayat (tabel tanggal ditambahkan); percakapannya berlanjut.
onHistoryCleared(() => {
  const { conversation, running } = useAgentStore.getState();
  if (!conversation || (running && useComposerStore.getState().step === 'design')) return;
  resetConversation();
});

export function answerApproval(entryId: string, approved: boolean): void {
  const resolve = approvals.get(entryId);
  if (!resolve) return;
  approvals.delete(entryId);
  useAgentStore.setState((s) => ({ entries: s.entries.map((e) => (e.id === entryId && e.kind === 'approval' ? { ...e, state: approved ? 'approved' : 'declined' } : e)) }));
  resolve(approved);
}

export function stopAgent(): void {
  controller?.abort();
  for (const id of [...approvals.keys()]) answerApproval(id, false);
}

/** Mengurungkan semua perubahan giliran terakhir, bila langkah itu masih yang teratas di riwayat. */
export async function undoAgentTurn(): Promise<void> {
  const group = useAgentStore.getState().turnGroup;
  if (!group || topHistoryGroup() !== group) return;
  await undo();
}

function noticeFor(result: TurnResult): AgentEntry | null {
  switch (result.kind) {
    case 'done':
      return null;
    case 'error':
      return { id: newId('ent'), kind: 'error', code: result.code, message: result.message, provider: result.provider, own: useAgentStore.getState().conversation?.own };
    default:
      return { id: newId('ent'), kind: 'notice', notice: result.kind };
  }
}

/** Satu giliran pengguna: pesan dikirim, alat dijalankan sampai model selesai. */
export async function sendAgentMessage(text: string): Promise<void> {
  const state = useAgentStore.getState();
  const conversation = state.conversation;
  const message = text.trim().slice(0, LIMITS.message);
  if (!conversation || state.running || !message) return;
  const ctrl = new AbortController();
  controller = ctrl;
  const group = newId('agent');
  const note = stateNote(useLangStore.getState().lang, changedOutside && conversation.messages.length > 0);
  changedOutside = false;
  useAgentStore.setState({ running: true });
  addEntry({ id: newId('ent'), kind: 'user', text: message });
  beginHistoryGroup(group);
  let wrote = false;
  let result: TurnResult;
  try {
    result = await runAgentTurn(
      conversation,
      `${note}\n\n${message}`,
      {
        send,
        runTool: (call) => {
          if (isAgentToolName(call.name) && !READ_TOOLS.has(call.name)) wrote = true;
          return runTool(call, { permissions: conversation.permissions, query: runQuery, newId, created, t, describeError: (e) => describeError(e, t) }, LIMITS.toolResult);
        },
        approvalNeeded: (call) => approvalNeeded(call, { created, t }),
        approve: (_call, request, signal) =>
          new Promise<boolean>((resolve) => {
            const id = newId('ent');
            approvals.set(id, resolve);
            addEntry({ id, kind: 'approval', request, state: 'pending' });
            signal.addEventListener('abort', () => answerApproval(id, false), { once: true });
          }),
        append: () => undefined,
        onEvent: (event) => {
          if (event.kind === 'turn') {
            const { turn, usage, model } = event;
            useAgentStore.setState((s) => ({
              usage: {
                inputTokens: s.usage.inputTokens + usage.inputTokens,
                outputTokens: s.usage.outputTokens + usage.outputTokens,
                cacheReadTokens: s.usage.cacheReadTokens + usage.cacheReadTokens,
                cacheWriteTokens: s.usage.cacheWriteTokens + usage.cacheWriteTokens,
                requests: s.usage.requests + 1,
                model,
              },
            }));
            if (turn.text || turn.updates.length) addEntry({ id: newId('ent'), kind: 'reply', text: turn.text, updates: turn.updates });
          } else if (event.kind === 'action') {
            const write = isAgentToolName(event.call.name) && !READ_TOOLS.has(event.call.name);
            addEntry({ id: newId('ent'), kind: 'action', tool: event.call.name, outcome: event.outcome, write });
          }
        },
        texts: { declined: t('agent.declinedResult'), cancelled: t('agent.cancelledResult') },
      },
      ctrl.signal,
    );
  } catch (e) {
    result = { kind: 'error', code: 'network', message: describeError(e, t), provider: conversation.provider };
  } finally {
    endHistoryGroup();
    controller = null;
  }
  const notice = noticeFor(result);
  if (notice) addEntry(notice);
  useAgentStore.setState((s) => ({ running: false, conversation: { ...conversation }, turnGroup: wrote && topHistoryGroup() === group ? group : s.turnGroup }));
}
