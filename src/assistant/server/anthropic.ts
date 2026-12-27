import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaTool,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type { AgentRequest, AgentToolCall, AgentUserMessage } from '../contract.js';
import { agentTools } from '../toolSchemas.js';
import { AGENT_SYSTEM_PROMPT, contextText } from './prompt.js';
import { failReply, okReply, type ProviderReply } from './reply.js';

/**
 * Penyedia Anthropic API untuk agen (Sub-fase 3E). Satu-satunya modul yang mengimpor `@anthropic-ai/sdk`;
 * diimpor hanya oleh handler server, sehingga SDK tidak masuk bundel klien. Kunci API dari secret
 * ANTHROPIC_API_KEY.
 *
 * Satu permintaan = satu langkah model (Messages API, pola *manual loop*): browser menjalankan alat dan
 * mengirim hasilnya pada langkah berikutnya. Isi pesan asisten dikirim kembali apa adanya, termasuk blok
 * thinking beserta tanda tangannya, karena blok thinking terikat pada awalan percakapan.
 */

export const ANTHROPIC_MODEL = 'claude-opus-5-5';
/**
 * - server-side-fallback: permintaan yang ditolak classifier dijalankan ulang di model pengganti.
 * - thinking-display-updates: catatan kemajuan di antara pemanggilan alat dikembalikan sebagai teks.
 * - thinking-binding-controls: blok thinking yang tidak lolos pemeriksaan awalan dibuang (bukan galat 400),
 *   misalnya setelah instruksi sistem diperbarui di tengah percakapan yang masih terbuka di browser.
 */
export const ANTHROPIC_BETAS = ['server-side-fallback-2026-07-01', 'thinking-display-updates-2026-08-18', 'thinking-binding-controls-2026-08-01'];
const MAX_TOKENS = 16_000;

/** Bagian klien SDK yang dipakai (diganti tiruan di test). */
export interface MessagesClient {
  create(params: MessageCreateParamsNonStreaming): Promise<BetaMessage>;
}

/** Alat dengan *strict tool use*: argumen dijamin sesuai skema. Urutan tetap (bagian awalan yang di-cache). */
export function anthropicTools(req: Pick<AgentRequest, 'permissions'>): BetaTool[] {
  return agentTools(req.permissions).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as BetaTool.InputSchema, strict: true }));
}

function userContent(m: AgentUserMessage): BetaContentBlockParam[] {
  return m.content.map((p) =>
    p.type === 'tool_result' ? { type: 'tool_result', tool_use_id: p.tool_call_id, content: p.content, is_error: p.is_error } : { type: 'text', text: p.text },
  );
}

/** Parameter permintaan ke Anthropic. Diekspor untuk test (letak cache_control, beta, alat, urutan pesan). */
export function buildAnthropicParams(req: AgentRequest): MessageCreateParamsNonStreaming {
  const messages: BetaMessageParam[] = [];
  req.messages.forEach((m, i) => {
    if (m.role === 'assistant') {
      messages.push({ role: 'assistant', content: m.raw as BetaContentBlockParam[] });
      return;
    }
    const content = userContent(m);
    // Ringkasan model di awal pesan pertama, dengan titik cache sendiri (sama untuk semua giliran percakapan).
    if (i === 0) content.unshift({ type: 'text', text: contextText(req.context), cache_control: { type: 'ephemeral' } });
    const prev = messages[messages.length - 1];
    // Pesan pengguna berurutan (giliran sebelumnya berhenti karena galat atau dihentikan) digabung menjadi
    // satu pesan, sehingga hasil alat tetap berada di awal pesan sesudah pemanggilan alat.
    if (prev?.role === 'user') (prev.content as BetaContentBlockParam[]).push(...content);
    else messages.push({ role: 'user', content });
  });
  return {
    model: ANTHROPIC_MODEL,
    max_tokens: MAX_TOKENS,
    betas: ANTHROPIC_BETAS,
    fallbacks: 'default',
    thinking: { type: 'adaptive', display: 'updates', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
    output_config: { effort: 'medium' },
    tools: anthropicTools(req),
    // Titik cache: instruksi (bersama daftar alat di depannya), ringkasan model, dan cache otomatis blok terakhir.
    system: [{ type: 'text', text: AGENT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    cache_control: { type: 'ephemeral' },
    messages,
  };
}

type Block = BetaMessage['content'][number];

/** Membaca satu langkah model menjadi jawaban kontrak. */
export function readAnthropicMessage(message: BetaMessage): ProviderReply {
  if (message.stop_reason === 'refusal') {
    const details = (message as { stop_details?: { explanation?: string | null } | null }).stop_details;
    return failReply(422, 'refusal', details?.explanation ?? undefined, 'anthropic');
  }
  if (message.stop_reason === 'max_tokens' || message.stop_reason === 'model_context_window_exceeded') return failReply(502, 'truncated', undefined, 'anthropic');
  const content = message.content;
  const text = content
    .filter((b): b is Extract<Block, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  // Dengan display "updates", blok thinking yang berisi teks adalah catatan kemajuan; penalaran tetap tersembunyi.
  const updates = content
    .filter((b): b is Extract<Block, { type: 'thinking' }> => b.type === 'thinking')
    .map((b) => b.thinking.trim())
    .filter(Boolean);
  const toolCalls: AgentToolCall[] = content
    .filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use')
    .map((b) => ({ id: b.id, name: b.name, input: b.input ?? null }));
  const stop = message.stop_reason === 'tool_use' ? 'tool_use' : 'end';
  if (stop === 'tool_use' && !toolCalls.length) return failReply(502, 'invalidOutput', undefined, 'anthropic');
  const u = message.usage;
  return okReply('anthropic', { text, updates, toolCalls, raw: content, stop }, message.model, {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    cacheReadTokens: u.cache_read_input_tokens ?? 0,
    cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
  });
}

function anthropicError(e: unknown): ProviderReply {
  // Dari yang paling khusus ke yang paling umum; semua kelas galat API turunan APIError.
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return failReply(500, 'serverAuth', undefined, 'anthropic');
  if (e instanceof Anthropic.RateLimitError) return failReply(429, 'rateLimited', undefined, 'anthropic');
  if (e instanceof Anthropic.BadRequestError) return failReply(502, 'upstream', e.message, 'anthropic');
  if (e instanceof Anthropic.APIConnectionError) return failReply(503, 'unavailable', undefined, 'anthropic');
  if (e instanceof Anthropic.APIError) {
    const server = e.status !== undefined && e.status >= 500;
    return failReply(server ? 503 : 502, server ? 'unavailable' : 'upstream', e.message, 'anthropic');
  }
  return failReply(500, 'upstream', undefined, 'anthropic');
}

/** Isi pesan asisten dari browser harus berupa daftar blok; selain itu permintaan ditolak sebelum memanggil API. */
export function anthropicRawProblem(req: AgentRequest): string | null {
  for (const [i, m] of req.messages.entries()) {
    if (m.role !== 'assistant') continue;
    if (!Array.isArray(m.raw) || !m.raw.every((b) => typeof b === 'object' && b !== null && typeof (b as { type?: unknown }).type === 'string')) {
      return `messages[${i}].raw must be a list of Anthropic content blocks`;
    }
  }
  return null;
}

export async function askAnthropic(req: AgentRequest, apiKey: string, client?: MessagesClient): Promise<ProviderReply> {
  const problem = anthropicRawProblem(req);
  if (problem) return failReply(400, 'badRequest', problem, 'anthropic');
  const messages = client ?? new Anthropic({ apiKey }).beta.messages;
  try {
    return readAnthropicMessage(await messages.create(buildAnthropicParams(req)));
  } catch (e) {
    return anthropicError(e);
  }
}
