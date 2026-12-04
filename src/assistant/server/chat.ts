import { parseProposal, type AssistantRequest, type Proposal } from '../contract.js';
import { contextText, JSON_REPLY_PROMPT, questionText, SYSTEM_PROMPT } from './prompt.js';

/**
 * Bagian bersama penyedia berformat Chat Completions (DeepSeek dan OpenRouter): pesan, pemanggilan
 * `fetch`, dan pembacaan isi jawaban menjadi usulan kontrak. Pemetaan galat, finish_reason, dan
 * penghitungan token berbeda per penyedia sehingga tetap di deepseek.ts dan openrouter.ts.
 */

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Instruksi sistem bersama ditambah format JSON. Tetap, sehingga awalan pesan dapat di-*cache* penyedia. */
export const CHAT_SYSTEM_PROMPT = `${SYSTEM_PROMPT}\n\n${JSON_REPLY_PROMPT}`;

/** Batas panjang pesan galat penyedia yang diteruskan ke browser. */
export const MESSAGE_LIMIT = 300;

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Instruksi lalu pesan pengguna (ringkasan model, lalu pertanyaan); putaran perbaikan hanya menambah teks di akhir. */
export function chatMessages(req: AssistantRequest) {
  return [
    { role: 'system', content: CHAT_SYSTEM_PROMPT },
    { role: 'user', content: `${contextText(req)}\n\n${questionText(req)}` },
  ];
}

/** Kolom ditulis sebagai teks "Tabel[kolom]" atau objek tanpa date_part: dilengkapi menjadi bentuk kontrak. */
function fillField(v: unknown): unknown {
  if (typeof v === 'string') return { column: v, date_part: 'none' };
  if (isObj(v) && v.date_part === undefined) return { ...v, date_part: 'none' };
  return v;
}

/**
 * Mode JSON tanpa skema (atau model yang tidak menaati skema) dapat menghilangkan properti, sehingga
 * properti yang tidak ada diisi nilai kosong yang dijelaskan instruksi ("" , [] atau null). Nilai yang ada
 * tetapi bertipe salah tidak diubah, sehingga tetap ditolak `parseProposal`; usulan yang lolos tetap
 * diperiksa lengkap di browser.
 */
export function fillDefaults(v: unknown): unknown {
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = { explanation: '', clarification: '', measures: [], answer: '', visual: null, ...v };
  if (Array.isArray(out.measures)) out.measures = out.measures.map((m) => (isObj(m) ? { format: 'auto', table: '', description: '', ...m } : m));
  if (isObj(out.visual)) {
    const x: Record<string, unknown> = { title: '', category: [], series: [], values: [], ...out.visual };
    if (Array.isArray(x.category)) x.category = x.category.map(fillField);
    if (Array.isArray(x.series)) x.series = x.series.map(fillField);
    out.visual = x;
  }
  return out;
}

/** Membuang pagar kode Markdown bila model tetap menulisnya. */
function stripFences(text: string): string {
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return m ? m[1]! : text.trim();
}

/** Isi pesan model menjadi usulan kontrak; null bila kosong, bukan JSON, atau tidak sesuai kontrak. */
export function proposalFromContent(content: unknown): Proposal | null {
  const text = typeof content === 'string' ? stripFences(content) : '';
  if (!text) return null;
  try {
    return parseProposal(fillDefaults(JSON.parse(text)));
  } catch {
    return null;
  }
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
