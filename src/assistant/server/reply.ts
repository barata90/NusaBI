import type { AgentResponse, AgentTurn, AssistantErrorCode, AssistantProvider, AssistantStatusBody, AssistantUsage } from '../contract.js';

/**
 * Jawaban server asisten sebelum dibungkus menjadi `Response`. Penyedia (anthropic.ts, deepseek.ts, openrouter.ts)
 * mengembalikan bentuk ini sehingga handler dan test tidak bergantung pada format API masing-masing.
 */
export interface ProviderReply {
  status: number;
  body: AgentResponse;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function jsonResponse(status: number, body: AgentResponse | AssistantStatusBody): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export function okReply(provider: AssistantProvider, turn: AgentTurn, model: string, usage: AssistantUsage): ProviderReply {
  return { status: 200, body: { ok: true, provider, model, usage, turn } };
}

export function failReply(status: number, code: AssistantErrorCode, message?: string, provider?: AssistantProvider): ProviderReply {
  return { status, body: { ok: false, code, ...(message ? { message } : {}), ...(provider ? { provider } : {}) } };
}

export const toResponse = (reply: ProviderReply): Response => jsonResponse(reply.status, reply.body);
