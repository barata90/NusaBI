import type { AgentRequest, AssistantUsage } from '../contract.js';
import { chatMessages, chatRawProblem, chatTools, chatTurn, isObj, MESSAGE_LIMIT, num, postChat, str, type ChatError, type FetchLike } from './chat.js';
import { failReply, okReply, type ProviderReply } from './reply.js';

/**
 * DeepSeek lewat Vercel AI Gateway (https://vercel.com/docs/ai-gateway), format Chat Completions. Di Vercel tidak perlu kunci
 * apa pun: fungsi membuktikan dirinya dengan token OIDC proyeknya sendiri, dan pemakaiannya diambil dari kredit gratis bulanan
 * tim Vercel. Bila kreditnya habis, Gateway menjawab 402 dan asisten menyatakannya; mesin bawaan tetap bekerja tanpa ini.
 *
 * Hanya model DeepSeek yang diterima, karena nama itulah yang dipilih pengguna di panel.
 */

export const GATEWAY_ENDPOINT = 'https://ai-gateway.vercel.sh/v1/chat/completions';
export const GATEWAY_DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';
const MAX_TOKENS = 16_000;
/** Di bawah batas durasi fungsi Vercel Hobby (300 detik). */
export const GATEWAY_TIMEOUT_MS = 240_000;

export interface GatewayEnv {
  /** Kunci AI Gateway, untuk hosting di luar Vercel. */
  AI_GATEWAY_API_KEY?: string;
  /** Token OIDC proyek Vercel, dikirim Vercel bersama setiap permintaan ke fungsi. */
  VERCEL_OIDC_TOKEN?: string;
  AI_GATEWAY_MODEL?: string;
}

export const gatewayKey = (env: GatewayEnv): string => env.AI_GATEWAY_API_KEY?.trim() || env.VERCEL_OIDC_TOKEN?.trim() || '';

export function gatewayModel(env: GatewayEnv): string {
  const wanted = env.AI_GATEWAY_MODEL?.trim();
  return wanted && /^deepseek\/[\w.-]+$/.test(wanted) ? wanted : GATEWAY_DEFAULT_MODEL;
}

/** Isi permintaan ke AI Gateway. Diekspor untuk test. */
export function buildGatewayBody(req: AgentRequest, model: string) {
  return { model, messages: chatMessages(req), tools: chatTools(req), tool_choice: 'auto', max_tokens: MAX_TOKENS, stream: false };
}

/** Kode galat AI Gateway ke kode kontrak. */
export function gatewayError(status: number, error: ChatError = {}): ProviderReply {
  const detail = error.message?.slice(0, MESSAGE_LIMIT);
  if (status === 401) return failReply(500, 'serverAuth', undefined, 'gateway');
  // 402: kredit gratis habis; 403: kredit belum aktif atau model tidak termasuk tingkat gratis.
  if (status === 402 || status === 403) return failReply(502, 'quota', detail, 'gateway');
  if (status === 429) return failReply(429, 'rateLimited', detail, 'gateway');
  if (status === 408 || status >= 500) return failReply(503, 'unavailable', undefined, 'gateway');
  return failReply(502, 'upstream', detail, 'gateway');
}

/** Membaca jawaban Chat Completions AI Gateway menjadi jawaban kontrak. */
export function readGatewayCompletion(data: unknown, requestedModel: string): ProviderReply {
  const choice = isObj(data) && Array.isArray(data.choices) && isObj(data.choices[0]) ? data.choices[0] : null;
  if (!isObj(data) || !choice) return failReply(502, 'invalidOutput', undefined, 'gateway');
  if (choice.finish_reason === 'length') return failReply(502, 'truncated', undefined, 'gateway');
  if (choice.finish_reason === 'content_filter') return failReply(422, 'refusal', undefined, 'gateway');
  const turn = chatTurn(choice.message);
  if (!turn) return failReply(502, 'invalidOutput', undefined, 'gateway');
  const u = isObj(data.usage) ? data.usage : {};
  const details = isObj(u.prompt_tokens_details) ? u.prompt_tokens_details : {};
  const cached = num(details.cached_tokens);
  const usage: AssistantUsage = { inputTokens: Math.max(0, num(u.prompt_tokens) - cached), outputTokens: num(u.completion_tokens), cacheReadTokens: cached, cacheWriteTokens: 0 };
  return okReply('gateway', turn, str(data.model) ?? requestedModel, usage);
}

export async function askGateway(req: AgentRequest, env: GatewayEnv, fetchFn?: FetchLike): Promise<ProviderReply> {
  const problem = chatRawProblem(req);
  if (problem) return failReply(400, 'badRequest', problem, 'gateway');
  const model = gatewayModel(env);
  const result = await postChat(GATEWAY_ENDPOINT, gatewayKey(env), buildGatewayBody(req, model), GATEWAY_TIMEOUT_MS, fetchFn);
  if (result.kind === 'network') return failReply(503, 'unavailable', undefined, 'gateway');
  if (result.kind === 'http') return gatewayError(result.status, result.error);
  return readGatewayCompletion(result.data, model);
}
