import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import {
  LIMITS,
  parseProposal,
  PROPOSAL_SCHEMA,
  requestProblem,
  type AssistantErrorCode,
  type AssistantRequest,
  type AssistantResponse,
} from '../contract';
import { LANG_NAMES, SYSTEM_PROMPT } from './prompt';

/**
 * Handler `/api/asisten` (Cloudflare Pages Function, lihat functions/api/asisten.ts). Murni terhadap
 * Request/Response Web standar sehingga dapat diuji dengan klien tiruan dan dipasang di server dev Vite.
 *
 * Kunci API hanya ada di server (secret ANTHROPIC_API_KEY). Permintaan yang diterima berisi pertanyaan
 * dan ringkasan model dari browser; server tidak menyimpan apa pun.
 */

export const MODEL = 'claude-opus-5-5';
/** Refusal fallbacks sisi server: permintaan yang ditolak classifier dijalankan ulang di model pengganti. */
export const BETAS = ['server-side-fallback-2026-07-01'];
const MAX_TOKENS = 16_000;

export interface AssistantEnv {
  ANTHROPIC_API_KEY?: string;
}

/** Bagian klien SDK yang dipakai handler (diganti tiruan di test). */
export interface MessagesClient {
  create(params: MessageCreateParamsNonStreaming): Promise<BetaMessage>;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function reply(status: number, body: AssistantResponse | { configured: boolean }): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function fail(status: number, code: AssistantErrorCode, message?: string): Response {
  return reply(status, { ok: false, code, ...(message ? { message } : {}) });
}

/** GET: memberi tahu klien apakah asisten tersedia (kunci API terpasang) tanpa memanggil model. */
export function handleAssistantStatus(env: AssistantEnv): Response {
  return reply(200, { configured: Boolean(env.ANTHROPIC_API_KEY) });
}

/** Parameter permintaan ke Claude. Diekspor untuk test (letak cache_control, beta, format). */
export function buildParams(req: AssistantRequest): MessageCreateParamsNonStreaming {
  const lines = [`Requested language for explanation, names, descriptions and titles: ${LANG_NAMES[req.lang]}.`, '', `Question: ${req.question.trim()}`];
  if (req.previous) {
    lines.push(
      '',
      'Your previous proposal for this question failed the checks in the browser.',
      '<previous_proposal>',
      JSON.stringify(req.previous.proposal),
      '</previous_proposal>',
      '<problems>',
      ...req.previous.problems.map((p) => `- ${p}`),
      '</problems>',
      'Return a corrected proposal.',
    );
  }
  return {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    betas: BETAS,
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PROPOSAL_SCHEMA as unknown as Record<string, unknown> } },
    // Dua titik cache: instruksi (sama untuk semua laporan) dan ringkasan model (sama untuk semua pertanyaan atas laporan itu).
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: `<model>\n${req.context.trim()}\n</model>`, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: lines.join('\n') },
        ],
      },
    ],
  };
}

/** Membaca jawaban model menjadi respons kontrak. */
export function readMessage(message: BetaMessage): Response {
  if (message.stop_reason === 'refusal') {
    const details = (message as { stop_details?: { explanation?: string | null } | null }).stop_details;
    return fail(422, 'refusal', details?.explanation ?? undefined);
  }
  if (message.stop_reason === 'max_tokens') return fail(502, 'truncated');
  const text = message.content
    .filter((b): b is Extract<BetaMessage['content'][number], { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail(502, 'invalidOutput');
  }
  const proposal = parseProposal(parsed);
  if (!proposal) return fail(502, 'invalidOutput');
  const u = message.usage;
  return reply(200, {
    ok: true,
    proposal,
    model: message.model,
    usage: {
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
    },
  });
}

function errorResponse(e: unknown): Response {
  // Dari yang paling khusus ke yang paling umum; semua kelas galat API turunan APIError.
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return fail(500, 'serverAuth');
  if (e instanceof Anthropic.RateLimitError) return fail(429, 'rateLimited');
  if (e instanceof Anthropic.BadRequestError) return fail(502, 'upstream', e.message);
  if (e instanceof Anthropic.APIConnectionError) return fail(503, 'unavailable');
  if (e instanceof Anthropic.APIError) return fail(e.status !== undefined && e.status >= 500 ? 503 : 502, e.status !== undefined && e.status >= 500 ? 'unavailable' : 'upstream', e.message);
  return fail(500, 'upstream');
}

export async function handleAssistantRequest(request: Request, env: AssistantEnv, client?: MessagesClient): Promise<Response> {
  if (request.method !== 'POST') return fail(405, 'badRequest', 'POST only');
  if (!env.ANTHROPIC_API_KEY && !client) return fail(503, 'notConfigured');
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) return fail(415, 'badRequest', 'expected application/json');
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > LIMITS.body) return fail(413, 'tooLarge');
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > LIMITS.body) return fail(413, 'tooLarge');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, 'badRequest', 'invalid JSON');
  }
  const problem = requestProblem(body);
  if (problem) return fail(400, 'badRequest', problem);
  const messages = client ?? new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }).beta.messages;
  try {
    const message = await messages.create(buildParams(body as AssistantRequest));
    return readMessage(message);
  } catch (e) {
    return errorResponse(e);
  }
}
