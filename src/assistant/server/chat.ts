import type { AgentRequest, AgentToolCall, AgentTurn } from '../contract.js';
import { agentTools } from '../toolSchemas.js';
import { AGENT_SYSTEM_PROMPT, contextText } from './prompt.js';

/**
 * Bagian bersama penyedia berformat Chat Completions (DeepSeek dan OpenRouter) untuk agen: konversi
 * percakapan netral ke pesan Chat Completions, daftar alat berformat `function`, pemanggilan `fetch`,
 * dan pembacaan pesan model menjadi satu langkah agen. Pemetaan galat, finish_reason, dan penghitungan
 * token berbeda per penyedia sehingga tetap di deepseek.ts dan openrouter.ts.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Batas panjang pesan galat penyedia yang diteruskan ke browser. */
export const MESSAGE_LIMIT = 300;

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Awalan hasil alat yang gagal: format Chat Completions tidak memiliki penanda galat untuk pesan `tool`. */
export const TOOL_ERROR_PREFIX = 'Error: ';

/**
 * Pesan Chat Completions: instruksi sistem, lalu percakapan. Hasil alat menjadi pesan `tool` (urutan
 * pemanggilan), teks pengguna menjadi pesan `user`, dan pesan asisten dikirim kembali apa adanya
 * (termasuk `reasoning_content` DeepSeek, yang wajib dikirim ulang bila ada pemanggilan alat).
 */
export function chatMessages(req: AgentRequest): unknown[] {
  const out: unknown[] = [{ role: 'system', content: AGENT_SYSTEM_PROMPT }];
  req.messages.forEach((m, i) => {
    if (m.role === 'assistant') {
      out.push(m.raw);
      return;
    }
    for (const p of m.content) {
      if (p.type === 'tool_result') out.push({ role: 'tool', tool_call_id: p.tool_call_id, content: p.is_error ? `${TOOL_ERROR_PREFIX}${p.content}` : p.content });
    }
    const texts = m.content.flatMap((p) => (p.type === 'text' ? [p.text] : []));
    if (i === 0) texts.unshift(contextText(req.context));
    if (texts.length) out.push({ role: 'user', content: texts.join('\n\n') });
  });
  return out;
}

/** Alat berformat `function` Chat Completions; skema sama dengan Anthropic. Urutan tetap agar awalan dapat di-*cache*. */
export function chatTools(req: Pick<AgentRequest, 'permissions'>) {
  return agentTools(req.permissions).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
}

/** Pesan asisten dari browser harus berupa objek pesan `assistant`; selain itu permintaan ditolak sebelum memanggil API. */
export function chatRawProblem(req: AgentRequest): string | null {
  for (const [i, m] of req.messages.entries()) {
    if (m.role === 'assistant' && (!isObj(m.raw) || m.raw.role !== 'assistant')) return `messages[${i}].raw must be an assistant message object`;
  }
  return null;
}

function parseArguments(v: unknown): unknown {
  if (isObj(v)) return v;
  if (typeof v !== 'string') return null;
  if (!v.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(v);
    return isObj(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Pesan model menjadi satu langkah agen; null bila bentuknya tidak dikenali. Argumen alat yang bukan JSON
 * menjadi `input: null`, sehingga browser mengembalikan galat ke model dan model dapat mengulanginya.
 */
export function chatTurn(message: unknown): AgentTurn | null {
  if (!isObj(message)) return null;
  const text = typeof message.content === 'string' ? message.content.trim() : '';
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const toolCalls: AgentToolCall[] = [];
  for (const c of calls) {
    if (!isObj(c) || !isObj(c.function) || !str(c.id) || !str(c.function.name)) return null;
    toolCalls.push({ id: c.id as string, name: c.function.name as string, input: parseArguments(c.function.arguments) });
  }
  if (!text && !toolCalls.length) return null;
  // Beberapa penyedia tidak menyertakan role; pesan yang dikirim kembali harus tetap berperan assistant.
  const raw = { ...message, role: 'assistant' };
  return { text, updates: [], toolCalls, raw, stop: toolCalls.length ? 'tool_use' : 'end' };
}

/** Galat dalam bentuk `{"error": {...}}` yang dipakai DeepSeek dan OpenRouter. */
export interface ChatError {
  message?: string;
  /** OpenRouter: error.metadata.error_type; DeepSeek: error.type. */
  type?: string;
  /** OpenRouter: error.code (sama dengan status HTTP untuk galat permintaan). */
  code?: number;
}

export function readChatError(v: unknown): ChatError {
  if (!isObj(v)) return {};
  const meta = isObj(v.metadata) ? v.metadata : {};
  return { message: str(v.message), type: str(meta.error_type) ?? str(v.type), code: typeof v.code === 'number' ? v.code : undefined };
}

export type ChatResult =
  /** Koneksi gagal, waktu habis, atau badan jawaban tidak terbaca. */
  | { kind: 'network' }
  /** Status HTTP bukan 2xx. */
  | { kind: 'http'; status: number; error: ChatError }
  /** Status 2xx; `data` undefined bila badan bukan JSON. */
  | { kind: 'body'; data: unknown };

/** POST JSON ke endpoint Chat Completions dengan kunci di header Authorization. */
export async function postChat(url: string, apiKey: string, body: unknown, timeoutMs: number, fetchFn?: FetchLike): Promise<ChatResult> {
  // fetch global dipanggil sebagai fungsi biasa (bukan metode objek) agar tidak "Illegal invocation" di Workers.
  const send: FetchLike = fetchFn ?? ((input, init) => fetch(input, init));
  let res: Response;
  let text: string;
  try {
    res = await send(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await res.text();
  } catch {
    return { kind: 'network' };
  }
  let data: unknown;
  try {
    // Baris kosong keep-alive sebelum JSON diabaikan JSON.parse.
    data = JSON.parse(text);
  } catch {
    data = undefined;
  }
  if (!res.ok) return { kind: 'http', status: res.status, error: readChatError(isObj(data) ? data.error : undefined) };
  return { kind: 'body', data };
}
