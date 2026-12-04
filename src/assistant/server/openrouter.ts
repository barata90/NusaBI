import { PROPOSAL_SCHEMA, type AssistantRequest, type AssistantUsage } from '../contract.js';
import { chatMessages, isObj, MESSAGE_LIMIT, num, postChat, proposalFromContent, readChatError, str, type ChatError, type FetchLike } from './chat.js';
import { failReply, okReply, type ProviderReply } from './reply.js';

/**
 * Penyedia gratis: model `:free` di OpenRouter, format Chat Completions
 * (https://openrouter.ai/docs/api/reference/overview). Kunci API dari secret OPENROUTER_API_KEY.
 *
 * Model bawaan `openrouter/free` memilih secara acak satu model gratis yang mendukung fitur permintaan
 * (di sini structured outputs), sehingga tetap berjalan walaupun daftar model gratis berganti. Model
 * yang dipakai dilaporkan di `model` jawaban. OPENROUTER_MODEL dapat menyematkan satu model, tetapi
 * hanya model gratis (berakhiran `:free`) yang diterima; nilai lain diabaikan agar varian ini tidak
 * pernah memakai model berbayar walaupun akun memiliki saldo.
 *
 * Batas akun gratis menurut dokumentasi OpenRouter: 20 permintaan per menit dan 50 per hari
 * (1.000 per hari bila akun pernah membeli kredit minimal 10). Batas harian dilaporkan sebagai 429.
 */

export const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_DEFAULT_MODEL = 'openrouter/free';
/** Mencakup token penalaran model yang berpikir sebelum menjawab. */
const MAX_TOKENS = 16_000;
/** Model gratis dapat lambat atau sedang dimuat; tetap di bawah batas durasi fungsi Vercel Hobby (300 detik). */
export const OPENROUTER_TIMEOUT_MS = 240_000;

export interface OpenRouterEnv {
  OPENROUTER_API_KEY?: string;
  OPENROUTER_MODEL?: string;
}

/** Model gratis: router `openrouter/free` atau varian `:free` sebuah model. */
export const isFreeModel = (id: string): boolean => id === OPENROUTER_DEFAULT_MODEL || /^~?[\w.-]+\/[\w.:-]+:free$/.test(id);

export function openRouterModel(env: OpenRouterEnv): string {
  const wanted = env.OPENROUTER_MODEL?.trim();
  return wanted && isFreeModel(wanted) ? wanted : OPENROUTER_DEFAULT_MODEL;
}

/** Isi permintaan ke OpenRouter. Diekspor untuk test. */
export function buildOpenRouterBody(req: AssistantRequest, model: string) {
  return {
    model,
    messages: chatMessages(req),
    // Skema yang sama dengan Claude; skema juga tertulis di instruksi untuk model yang hanya menganggapnya petunjuk.
    response_format: { type: 'json_schema', json_schema: { name: 'nusabi_proposal', strict: true, schema: PROPOSAL_SCHEMA } },
    // Tanpa ini, parameter yang tidak didukung model diabaikan diam-diam; dengan ini hanya endpoint yang
    // mendukung semua parameter (termasuk structured outputs) yang dipilih.
    provider: { require_parameters: true },
    max_tokens: MAX_TOKENS,
    stream: false,
  };
}

/** Kode galat OpenRouter (https://openrouter.ai/docs/api/reference/errors-and-debugging) ke kode kontrak. */
export function openRouterError(status: number, error: ChatError = {}): ProviderReply {
  const detail = error.message?.slice(0, MESSAGE_LIMIT);
  if (status === 401) return failReply(500, 'serverAuth', undefined, 'openrouter');
  if (status === 402) return failReply(502, 'quota', undefined, 'openrouter');
  // 403: penolakan moderasi atau guardrail; alasannya diteruskan.
  if (status === 403) return failReply(422, 'refusal', detail, 'openrouter');
  // Batas harian model gratis juga 429; pesannya membedakan batas per menit dan per hari.
  if (status === 429) return failReply(429, 'rateLimited', detail, 'openrouter');
  if (status === 408 || status >= 500) return failReply(503, 'unavailable', undefined, 'openrouter');
  // 400 dan 404 (misalnya model tidak ada, atau tidak ada endpoint yang memenuhi parameter dan kebijakan data akun).
  return failReply(502, 'upstream', detail, 'openrouter');
}

/** Status dari galat di badan jawaban 200 (galat setelah model mulai menjawab); bawaan 502. */
const bodyErrorStatus = (e: ChatError): number => (e.code && e.code >= 400 && e.code < 600 ? e.code : 502);

/** Membaca jawaban Chat Completions OpenRouter menjadi jawaban kontrak. */
export function readOpenRouterCompletion(data: unknown, requestedModel: string): ProviderReply {
  if (!isObj(data)) return failReply(502, 'invalidOutput', undefined, 'openrouter');
  // Galat yang terjadi saat model menghasilkan keluaran dikirim dengan status 200.
  if (isObj(data.error)) {
    const e = readChatError(data.error);
    return openRouterError(bodyErrorStatus(e), e);
  }
  const choice = Array.isArray(data.choices) && isObj(data.choices[0]) ? data.choices[0] : null;
  if (!choice) return failReply(502, 'invalidOutput', undefined, 'openrouter');
  if (isObj(choice.error) || choice.finish_reason === 'error') {
    const e = readChatError(choice.error);
    return openRouterError(bodyErrorStatus(e), e);
  }
  if (choice.finish_reason === 'length') return failReply(502, 'truncated', undefined, 'openrouter');
  if (choice.finish_reason === 'content_filter') return failReply(422, 'refusal', undefined, 'openrouter');
  const proposal = proposalFromContent(isObj(choice.message) ? choice.message.content : undefined);
  if (!proposal) return failReply(502, 'invalidOutput', undefined, 'openrouter');
  const u = isObj(data.usage) ? data.usage : {};
  const details = isObj(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
  const cached = num(details.cached_tokens);
  const written = num(details.cache_write_tokens);
  const usage: AssistantUsage = {
    // prompt_tokens mencakup token yang dibaca dari atau ditulis ke cache.
    inputTokens: Math.max(0, num(u.prompt_tokens) - cached - written),
    // Termasuk token penalaran (completion_tokens_details.reasoning_tokens).
    outputTokens: num(u.completion_tokens),
    cacheReadTokens: cached,
    cacheWriteTokens: written,
  };
  // Dengan router openrouter/free, `model` berisi model gratis yang benar-benar menjawab.
  return okReply('openrouter', proposal, str(data.model) ?? requestedModel, usage);
}

export async function askOpenRouter(req: AssistantRequest, env: OpenRouterEnv, fetchFn?: FetchLike): Promise<ProviderReply> {
  const model = openRouterModel(env);
  const result = await postChat(OPENROUTER_ENDPOINT, env.OPENROUTER_API_KEY?.trim() ?? '', buildOpenRouterBody(req, model), OPENROUTER_TIMEOUT_MS, fetchFn);
  if (result.kind === 'network') return failReply(503, 'unavailable', undefined, 'openrouter');
  if (result.kind === 'http') return openRouterError(result.status, result.error);
  return readOpenRouterCompletion(result.data, model);
}
