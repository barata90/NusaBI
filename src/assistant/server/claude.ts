import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { parseProposal, PROPOSAL_SCHEMA, type AssistantRequest } from '../contract.js';
import { contextText, questionText, SYSTEM_PROMPT } from './prompt.js';
import { failReply, okReply, type ProviderReply } from './reply.js';

/**
 * Penyedia Claude API (Sub-fase 3C). Satu-satunya modul yang mengimpor `@anthropic-ai/sdk`; diimpor hanya
 * oleh handler server, sehingga SDK tidak masuk bundel klien. Kunci API dari secret ANTHROPIC_API_KEY.
 */

export const CLAUDE_MODEL = 'claude-opus-5-5';
/** Refusal fallbacks sisi server: permintaan yang ditolak classifier dijalankan ulang di model pengganti. */
export const CLAUDE_BETAS = ['server-side-fallback-2026-07-01'];
const MAX_TOKENS = 16_000;

/** Bagian klien SDK yang dipakai (diganti tiruan di test). */
export interface MessagesClient {
  create(params: MessageCreateParamsNonStreaming): Promise<BetaMessage>;
}

/** Parameter permintaan ke Claude. Diekspor untuk test (letak cache_control, beta, format). */
export function buildClaudeParams(req: AssistantRequest): MessageCreateParamsNonStreaming {
  return {
    model: CLAUDE_MODEL,
    max_tokens: MAX_TOKENS,
    betas: CLAUDE_BETAS,
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PROPOSAL_SCHEMA as unknown as Record<string, unknown> } },
    // Dua titik cache: instruksi (sama untuk semua laporan) dan ringkasan model (sama untuk semua pertanyaan atas laporan itu).
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: contextText(req), cache_control: { type: 'ephemeral' } },
          { type: 'text', text: questionText(req) },
        ],
      },
    ],
  };
}

/** Membaca jawaban model menjadi jawaban kontrak. */
export function readClaudeMessage(message: BetaMessage): ProviderReply {
  if (message.stop_reason === 'refusal') {
    const details = (message as { stop_details?: { explanation?: string | null } | null }).stop_details;
    return failReply(422, 'refusal', details?.explanation ?? undefined, 'claude');
  }
  if (message.stop_reason === 'max_tokens') return failReply(502, 'truncated', undefined, 'claude');
  const text = message.content
    .filter((b): b is Extract<BetaMessage['content'][number], { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failReply(502, 'invalidOutput', undefined, 'claude');
  }
  const proposal = parseProposal(parsed);
  if (!proposal) return failReply(502, 'invalidOutput', undefined, 'claude');
  const u = message.usage;
  return okReply('claude', proposal, message.model, {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  });
}

function claudeError(e: unknown): ProviderReply {
  // Dari yang paling khusus ke yang paling umum; semua kelas galat API turunan APIError.
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return failReply(500, 'serverAuth', undefined, 'claude');
  if (e instanceof Anthropic.RateLimitError) return failReply(429, 'rateLimited', undefined, 'claude');
  if (e instanceof Anthropic.BadRequestError) return failReply(502, 'upstream', e.message, 'claude');
  if (e instanceof Anthropic.APIConnectionError) return failReply(503, 'unavailable', undefined, 'claude');
  if (e instanceof Anthropic.APIError) {
    const server = e.status !== undefined && e.status >= 500;
    return failReply(server ? 503 : 502, server ? 'unavailable' : 'upstream', e.message, 'claude');
  }
  return failReply(500, 'upstream', undefined, 'claude');
}

export async function askClaude(req: AssistantRequest, apiKey: string, client?: MessagesClient): Promise<ProviderReply> {
  const messages = client ?? new Anthropic({ apiKey }).beta.messages;
  try {
    return readClaudeMessage(await messages.create(buildClaudeParams(req)));
  } catch (e) {
    return claudeError(e);
  }
}
