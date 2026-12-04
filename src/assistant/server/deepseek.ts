import { parseProposal, type AssistantRequest, type AssistantUsage } from '../contract';
import { contextText, JSON_REPLY_PROMPT, questionText, SYSTEM_PROMPT } from './prompt';
import { failReply, okReply, type ProviderReply } from './reply';

/**
 * Penyedia DeepSeek API, format Chat Completions (https://api-docs.deepseek.com/api/create-chat-completion).
 * Dipanggil dengan `fetch` standar tanpa SDK tambahan, sehingga berjalan sama di Workers, Node, dan test.
 * Kunci API dari secret DEEPSEEK_API_KEY; model dapat diganti lewat DEEPSEEK_MODEL karena nama model
 * DeepSeek berganti lebih sering (deepseek-chat dan deepseek-reasoner dipensiunkan pada Juli 2026).
 *
 * Perbedaan dengan Claude: DeepSeek hanya mendukung `response_format: json_object` (JSON yang dapat
 * diurai, tanpa skema), sehingga skema usulan ditulis di instruksi sistem dan jawaban diperiksa
 * `parseProposal` seperti biasa. Tidak ada *refusal fallback*; `content_filter` dilaporkan sebagai penolakan.
 */

export const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';
export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';
/** Termasuk token penalaran (thinking mode); bawaan API 64K, cukup dibatasi lebih rendah untuk usulan ini. */
const MAX_TOKENS = 32_000;
/** Server DeepSeek menutup koneksi bila inferensi belum mulai setelah 10 menit; kita berhenti lebih dulu. */
export const DEEPSEEK_TIMEOUT_MS = 240_000;
const MESSAGE_LIMIT = 300;

/** Instruksi sistem DeepSeek: instruksi bersama ditambah format JSON. Tetap, sehingga ikut context caching. */
export const DEEPSEEK_SYSTEM_PROMPT = `${SYSTEM_PROMPT}\n\n${JSON_REPLY_PROMPT}`;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface DeepSeekEnv {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
}

export const deepSeekModel = (env: DeepSeekEnv): string => env.DEEPSEEK_MODEL?.trim() || DEEPSEEK_DEFAULT_MODEL;

/** Isi permintaan ke DeepSeek. Diekspor untuk test (urutan pesan untuk cache, mode JSON, thinking). */
export function buildDeepSeekBody(req: AssistantRequest, model: string) {
  return {
    model,
    // Awalan yang sama (instruksi, lalu ringkasan model) dipakai ulang oleh context caching DeepSeek.
    messages: [
      { role: 'system', content: DEEPSEEK_SYSTEM_PROMPT },
      { role: 'user', content: `${contextText(req)}\n\n${questionText(req)}` },
    ],
    thinking: { type: 'enabled' },
    reasoning_effort: 'high',
    response_format: { type: 'json_object' },
    max_tokens: MAX_TOKENS,
    stream: false,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Kolom ditulis sebagai teks "Tabel[kolom]" atau objek tanpa date_part: dilengkapi menjadi bentuk kontrak. */
function fillField(v: unknown): unknown {
  if (typeof v === 'string') return { column: v, date_part: 'none' };
  if (isObj(v) && v.date_part === undefined) return { ...v, date_part: 'none' };
  return v;
}

/**
 * Mode `json_object` tidak menjamin skema, sehingga properti yang tidak ada diisi nilai kosong yang
 * dijelaskan instruksi ("" , [] atau null). Nilai yang ada tetapi bertipe salah tidak diubah, sehingga
 * tetap ditolak `parseProposal`; usulan yang lolos tetap diperiksa lengkap di browser.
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

/** Membaca jawaban Chat Completions menjadi jawaban kontrak. */
export function readCompletion(data: unknown, requestedModel: string): ProviderReply {
  const choice = isObj(data) && Array.isArray(data.choices) && isObj(data.choices[0]) ? data.choices[0] : null;
  if (!isObj(data) || !choice) return failReply(502, 'invalidOutput', undefined, 'deepseek');
  switch (choice.finish_reason) {
    case 'length':
      return failReply(502, 'truncated', undefined, 'deepseek');
    case 'content_filter':
      return failReply(422, 'refusal', undefined, 'deepseek');
    case 'insufficient_system_resource':
    case 'aborted':
      return failReply(503, 'unavailable', undefined, 'deepseek');
  }
  const content = isObj(choice.message) && typeof choice.message.content === 'string' ? stripFences(choice.message.content) : '';
  // Dokumentasi DeepSeek: keluaran yang tidak dikenali sebagai JSON diganti spasi, sehingga content tampak kosong.
  if (!content) return failReply(502, 'invalidOutput', undefined, 'deepseek');
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return failReply(502, 'invalidOutput', undefined, 'deepseek');
  }
  const proposal = parseProposal(fillDefaults(parsed));
  if (!proposal) return failReply(502, 'invalidOutput', undefined, 'deepseek');
  const u = isObj(data.usage) ? data.usage : {};
  const hit = num(u.prompt_cache_hit_tokens);
  const usage: AssistantUsage = {
    inputTokens: u.prompt_cache_miss_tokens !== undefined ? num(u.prompt_cache_miss_tokens) : Math.max(0, num(u.prompt_tokens) - hit),
    // Termasuk token penalaran (completion_tokens_details.reasoning_tokens), yang ditagih sebagai keluaran.
    outputTokens: num(u.completion_tokens),
    cacheReadTokens: hit,
    cacheWriteTokens: 0,
  };
  return okReply('deepseek', proposal, typeof data.model === 'string' && data.model ? data.model : requestedModel, usage);
}

/** Kode galat HTTP DeepSeek (https://api-docs.deepseek.com/quick_start/error_codes) ke kode kontrak. */
export function deepSeekError(status: number, message?: string): ProviderReply {
  const detail = message?.slice(0, MESSAGE_LIMIT);
  if (status === 401 || status === 403) return failReply(500, 'serverAuth', undefined, 'deepseek');
  if (status === 402) return failReply(502, 'quota', undefined, 'deepseek');
  if (status === 429) return failReply(429, 'rateLimited', undefined, 'deepseek');
  if (status >= 500) return failReply(503, 'unavailable', undefined, 'deepseek');
  return failReply(502, 'upstream', detail, 'deepseek');
}

async function errorMessage(res: Response): Promise<string | undefined> {
  try {
    const body = JSON.parse(await res.text()) as unknown;
    return isObj(body) && isObj(body.error) && typeof body.error.message === 'string' ? body.error.message : undefined;
  } catch {
    return undefined;
  }
}

export async function askDeepSeek(req: AssistantRequest, env: DeepSeekEnv, fetchFn?: FetchLike): Promise<ProviderReply> {
  const model = deepSeekModel(env);
  // fetch global dipanggil sebagai fungsi biasa (bukan metode objek) agar tidak "Illegal invocation" di Workers.
  const send: FetchLike = fetchFn ?? ((input, init) => fetch(input, init));
  let res: Response;
  let text: string;
  try {
    res = await send(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${env.DEEPSEEK_API_KEY?.trim() ?? ''}` },
      body: JSON.stringify(buildDeepSeekBody(req, model)),
      signal: AbortSignal.timeout(DEEPSEEK_TIMEOUT_MS),
    });
    if (!res.ok) return deepSeekError(res.status, await errorMessage(res));
    // Selama menunggu, DeepSeek mengirim baris kosong; JSON.parse mengabaikan spasi di awal.
    text = await res.text();
  } catch {
    return failReply(503, 'unavailable', undefined, 'deepseek');
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return failReply(502, 'invalidOutput', undefined, 'deepseek');
  }
  return readCompletion(data, model);
}
