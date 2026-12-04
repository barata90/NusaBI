import type { AssistantRequest, AssistantUsage } from '../contract.js';
import { chatMessages, CHAT_SYSTEM_PROMPT, isObj, MESSAGE_LIMIT, num, postChat, proposalFromContent, type FetchLike } from './chat.js';
import { failReply, okReply, type ProviderReply } from './reply.js';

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

/** Instruksi sistem DeepSeek: sama dengan penyedia Chat Completions lain. Tetap, sehingga ikut context caching. */
export const DEEPSEEK_SYSTEM_PROMPT = CHAT_SYSTEM_PROMPT;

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
    messages: chatMessages(req),
    thinking: { type: 'enabled' },
    reasoning_effort: 'high',
    response_format: { type: 'json_object' },
    max_tokens: MAX_TOKENS,
    stream: false,
  };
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
  // Dokumentasi DeepSeek: keluaran yang tidak dikenali sebagai JSON diganti spasi, sehingga content tampak kosong.
  const proposal = proposalFromContent(isObj(choice.message) ? choice.message.content : undefined);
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

export async function askDeepSeek(req: AssistantRequest, env: DeepSeekEnv, fetchFn?: FetchLike): Promise<ProviderReply> {
  const model = deepSeekModel(env);
  const result = await postChat(DEEPSEEK_ENDPOINT, env.DEEPSEEK_API_KEY?.trim() ?? '', buildDeepSeekBody(req, model), DEEPSEEK_TIMEOUT_MS, fetchFn);
  if (result.kind === 'network') return failReply(503, 'unavailable', undefined, 'deepseek');
  if (result.kind === 'http') return deepSeekError(result.status, result.error.message);
  return readCompletion(result.data, model);
}
