import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { describe, expect, it } from 'vitest';
import { FUNCTION_SIGNATURES } from '../../engine/measure/compiler';
import { CONTRACT_VERSION, LIMITS, OWN_KEY_HEADER, type AgentMessage, type AgentRequest, type AgentResponse } from '../contract';
import { agentTools } from '../toolSchemas';
import { buildAnthropicParams, ANTHROPIC_BETAS, ANTHROPIC_MODEL, anthropicTools, readAnthropicMessage, type MessagesClient } from './anthropic';
import { chatMessages, chatTools, chatTurn, TOOL_ERROR_PREFIX, type FetchLike } from './chat';
import { buildDeepSeekBody, DEEPSEEK_DEFAULT_MODEL, DEEPSEEK_ENDPOINT } from './deepseek';
import { GATEWAY_DEFAULT_MODEL, GATEWAY_ENDPOINT } from './gateway';
import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from './handler';
import { createLimiter } from './limit';
import { buildOpenRouterBody, OPENROUTER_DEFAULT_MODEL, OPENROUTER_ENDPOINT, openRouterModel } from './openrouter';
import { AGENT_SYSTEM_PROMPT, contextText, MEASURE_LANGUAGE, PROMPT_FUNCTIONS } from './prompt';

/** Sub-fase 3E: server agen tanpa jaringan (klien Anthropic dan fetch tiruan). Satu POST = satu langkah model. */

const CONTEXT = '# Tables\nPenjualan: 12 rows\n  nilai_penjualan: integer';
const STATE = '<state>Interface language: Indonesian. Active page: "Ringkasan" (id pg_1).</state>';
const QUESTION = `${STATE}\nBuat kartu total penjualan 2024`;

const userText = (text: string): AgentMessage => ({ role: 'user', content: [{ type: 'text', text }] });

const request: AgentRequest = { version: CONTRACT_VERSION, permissions: { aggregates: false }, context: CONTEXT, messages: [userText(QUESTION)] };

/** Isi pesan Anthropic untuk langkah dengan pemanggilan alat (thinking bertanda tangan, catatan kemajuan, tool_use). */
const ANTHROPIC_TOOL_CONTENT = [
  { type: 'thinking', thinking: 'Membaca struktur laporan.', signature: 'sig_1' },
  { type: 'tool_use', id: 'toolu_1', name: 'get_report', input: {} },
];

/** Percakapan tiga pesan: pertanyaan, langkah alat Anthropic, hasil alat. */
const anthropicFollowUp: AgentRequest = {
  ...request,
  messages: [
    userText(QUESTION),
    { role: 'assistant', raw: ANTHROPIC_TOOL_CONTENT },
    { role: 'user', content: [{ type: 'tool_result', tool_call_id: 'toolu_1', content: 'Grid: 24 columns.', is_error: false }] },
  ],
};

function message(patch: Partial<BetaMessage> = {}, content: unknown[] = [{ type: 'text', text: 'Kartu sudah dibuat.', citations: null }]): BetaMessage {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: ANTHROPIC_MODEL,
    content,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 120, output_tokens: 300, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 },
    ...patch,
  } as unknown as BetaMessage;
}

function client(result: BetaMessage | Error, calls: MessageCreateParamsNonStreaming[] = []): MessagesClient {
  return {
    create: async (params) => {
      calls.push(params);
      if (result instanceof Error) throw result;
      return result;
    },
  };
}

function post(body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }): Request {
  return new Request('http://localhost/api/asisten', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

const ANTHROPIC_ENV: AssistantEnv = { ANTHROPIC_API_KEY: 'test' };

async function call(req: Request, c?: MessagesClient, env: AssistantEnv = ANTHROPIC_ENV): Promise<{ status: number; body: AgentResponse }> {
  const res = await handleAssistantRequest(req, env, { anthropic: c });
  return { status: res.status, body: (await res.json()) as AgentResponse };
}

describe('instruksi sistem', () => {
  it('stabil (tanpa tanggal) dan mencantumkan setiap fungsi yang didukung kompilator', () => {
    expect(AGENT_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(AGENT_SYSTEM_PROMPT.endsWith(MEASURE_LANGUAGE)).toBe(true);
    for (const name of Object.keys(FUNCTION_SIGNATURES).filter((n) => n !== 'VAR')) {
      expect(PROMPT_FUNCTIONS, name).toMatch(new RegExp(`\\b${name}\\b`));
    }
    const listed = new Set(PROMPT_FUNCTIONS.match(/\b[A-Z]{2,}(?:\.[A-Z]+)?(?=\()/g));
    for (const name of listed) expect(Object.keys(FUNCTION_SIGNATURES), name).toContain(name);
    // Setiap alat yang disebut instruksi memang ada.
    for (const name of AGENT_SYSTEM_PROMPT.match(/\b[a-z]+_[a-z_]+\b/g) ?? []) {
      if (['date_part', 'block_binding'].includes(name)) continue;
      expect(agentTools({ aggregates: true }).map((t) => t.name), name).toContain(name);
    }
  });
});

describe('parameter permintaan Anthropic', () => {
  it('model, beta, fallback, thinking dengan catatan kemajuan, effort, alat strict, dan tiga titik cache', () => {
    const p = buildAnthropicParams(request);
    expect(p.model).toBe(ANTHROPIC_MODEL);
    expect(p.betas).toEqual(ANTHROPIC_BETAS);
    expect(p.fallbacks).toBe('default');
    expect(p.thinking).toEqual({ type: 'adaptive', display: 'updates', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
    expect(p.output_config).toEqual({ effort: 'medium' });
    // tool_choice yang memaksa alat ditolak model ini; bawaan auto.
    expect(p).not.toHaveProperty('tool_choice');
    expect(p.tools!.map((t) => (t as { name: string }).name)).toEqual(agentTools({ aggregates: false }).map((t) => t.name));
    expect(p.tools!.every((t) => (t as { strict?: boolean }).strict === true)).toBe(true);
    expect(anthropicTools({ permissions: { aggregates: true } }).map((t) => t.name)).toContain('query');
    expect(p.system).toEqual([{ type: 'text', text: AGENT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }]);
    expect(p.cache_control).toEqual({ type: 'ephemeral' });
    expect(p.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: contextText(CONTEXT), cache_control: { type: 'ephemeral' } },
          { type: 'text', text: QUESTION },
        ],
      },
    ]);
  });

  it('isi pesan asisten dikirim kembali apa adanya; hasil alat menjadi blok tool_result', () => {
    const p = buildAnthropicParams({
      ...anthropicFollowUp,
      messages: [
        ...anthropicFollowUp.messages.slice(0, 2),
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_call_id: 'toolu_1', content: 'Unknown tool.', is_error: true },
            { type: 'text', text: 'Lanjutkan' },
          ],
        },
      ],
    });
    expect(p.messages[1]).toEqual({ role: 'assistant', content: ANTHROPIC_TOOL_CONTENT });
    expect(p.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_1', content: 'Unknown tool.', is_error: true },
        { type: 'text', text: 'Lanjutkan' },
      ],
    });
    // Awalan sama dengan langkah pertama (prompt caching dan pemeriksaan awalan blok thinking).
    expect(p.messages[0]).toEqual(buildAnthropicParams(request).messages[0]);
    expect(p.system).toEqual(buildAnthropicParams(request).system);
    expect(p.tools).toEqual(buildAnthropicParams(request).tools);
  });

  it('pesan pengguna berurutan sesudah giliran yang terhenti digabung menjadi satu pesan', () => {
    const p = buildAnthropicParams({
      ...anthropicFollowUp,
      messages: [
        ...anthropicFollowUp.messages.slice(0, 2),
        { role: 'user', content: [{ type: 'tool_result', tool_call_id: 'toolu_1', content: 'Dihentikan.', is_error: true }] },
        { role: 'user', content: [{ type: 'text', text: 'Lanjutkan' }] },
      ],
    });
    expect(p.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(p.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'toolu_1', content: 'Dihentikan.', is_error: true },
        { type: 'text', text: 'Lanjutkan' },
      ],
    });
    // Giliran pertama yang gagal sebelum model menjawab: dua pesan teks pengguna menjadi satu pesan.
    const first = buildAnthropicParams({ ...request, messages: [request.messages[0]!, { role: 'user', content: [{ type: 'text', text: 'Coba lagi' }] }] });
    expect(first.messages).toHaveLength(1);
    expect((first.messages[0]!.content as { text: string }[]).map((b) => b.text)).toEqual([contextText(CONTEXT), QUESTION, 'Coba lagi']);
  });

  it('membaca langkah model: teks, catatan kemajuan, pemanggilan alat, dan isi mentah', () => {
    const content = [{ type: 'thinking', thinking: '', signature: 'sig_0' }, { type: 'text', text: 'Saya periksa dulu.', citations: null }, ...ANTHROPIC_TOOL_CONTENT];
    const reply = readAnthropicMessage(message({ stop_reason: 'tool_use' }, content));
    expect(reply).toEqual({
      status: 200,
      body: {
        ok: true,
        provider: 'anthropic',
        model: ANTHROPIC_MODEL,
        usage: { inputTokens: 120, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 0 },
        turn: { text: 'Saya periksa dulu.', updates: ['Membaca struktur laporan.'], toolCalls: [{ id: 'toolu_1', name: 'get_report', input: {} }], raw: content, stop: 'tool_use' },
      },
    });
    expect(readAnthropicMessage(message({ stop_reason: 'tool_use' }))).toEqual({ status: 502, body: { ok: false, code: 'invalidOutput', provider: 'anthropic' } });
    expect(readAnthropicMessage(message({ stop_reason: 'model_context_window_exceeded' }))).toEqual({ status: 502, body: { ok: false, code: 'truncated', provider: 'anthropic' } });
  });
});

describe('handler /api/asisten', () => {
  it('status: penyedia mengikuti kunci API yang terpasang, penyedia utama dari ASSISTANT_PROVIDER', async () => {
    expect(await handleAssistantStatus({}).json()).toEqual({ configured: false, providers: [], default: null, ownKey: true });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: ' ' }).json()).toEqual({ configured: false, providers: [], default: null, ownKey: true });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: 'x' }).json()).toEqual({ configured: true, providers: ['anthropic'], default: 'anthropic', ownKey: true });
    const both = { ANTHROPIC_API_KEY: 'x', DEEPSEEK_API_KEY: 'y' };
    expect(await handleAssistantStatus(both).json()).toEqual({ configured: true, providers: ['anthropic', 'deepseek'], default: 'anthropic', ownKey: true });
    expect(await handleAssistantStatus({ ...both, ASSISTANT_PROVIDER: ' DeepSeek ' }).json()).toMatchObject({ default: 'deepseek' });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: 'x', ASSISTANT_PROVIDER: 'deepseek' }).json()).toMatchObject({ default: 'anthropic' });
    expect(await handleAssistantStatus({ ...both, OPENROUTER_API_KEY: 'z', ASSISTANT_PROVIDER: 'openrouter' }).json()).toEqual({
      configured: true,
      providers: ['anthropic', 'deepseek', 'openrouter'],
      default: 'openrouter',
      ownKey: true,
    });
    // Token OIDC Vercel cukup untuk DeepSeek lewat AI Gateway; model milik sendiri tidak membutuhkan kunci.
    expect(await handleAssistantStatus({ VERCEL_OIDC_TOKEN: 'ey.test' }).json()).toMatchObject({ providers: ['gateway'], default: 'gateway' });
    expect(await handleAssistantStatus({ DEEPSEEK_URL: 'http://localhost:11434/v1/chat/completions' }).json()).toMatchObject({ providers: ['deepseek'] });
    expect(await handleAssistantStatus({ DEEPSEEK_URL: 'bukan alamat' }).json()).toMatchObject({ providers: [] });
  });

  it('jawaban sukses: satu langkah, model, dan pemakaian token', async () => {
    const calls: MessageCreateParamsNonStreaming[] = [];
    const { status, body } = await call(post(anthropicFollowUp), client(message(), calls));
    expect(status).toBe(200);
    expect(body).toEqual({
      ok: true,
      provider: 'anthropic',
      model: ANTHROPIC_MODEL,
      usage: { inputTokens: 120, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 0 },
      turn: { text: 'Kartu sudah dibuat.', updates: [], toolCalls: [], raw: [{ type: 'text', text: 'Kartu sudah dibuat.', citations: null }], stop: 'end' },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.messages).toHaveLength(3);
  });

  it('tanpa kunci API: 503 notConfigured tanpa memanggil model', async () => {
    const calls: MessageCreateParamsNonStreaming[] = [];
    expect(await call(post(request), client(message(), calls), {})).toEqual({ status: 503, body: { ok: false, code: 'notConfigured' } });
    expect(calls).toHaveLength(0);
  });

  it('permintaan tidak valid ditolak sebelum memanggil model', async () => {
    const calls: MessageCreateParamsNonStreaming[] = [];
    const c = client(message(), calls);
    expect((await call(new Request('http://localhost/api/asisten'), c)).status).toBe(405);
    expect((await call(post(request, { 'content-type': 'text/plain' }), c)).status).toBe(415);
    expect((await call(post('{bukan json'), c)).body).toMatchObject({ code: 'badRequest', message: 'invalid JSON' });
    expect((await call(post({ ...request, messages: [userText(' ')] }), c)).body).toMatchObject({ code: 'badRequest', message: 'messages[0] has an empty text part' });
    expect((await call(post({ ...request, messages: [userText('x'.repeat(LIMITS.message * 2 + 1))] }), c)).body).toMatchObject({ code: 'badRequest' });
    expect((await call(post({ ...request, messages: anthropicFollowUp.messages.slice(0, 2) }), c)).body).toMatchObject({ message: 'the last message must come from the user' });
    expect((await call(post({ ...request, version: 2 }), c)).body).toMatchObject({ code: 'badRequest', message: `version must be ${CONTRACT_VERSION}` });
    expect((await call(post({ ...request, permissions: undefined }), c)).body).toMatchObject({ code: 'badRequest' });
    expect((await call(post({ ...request, provider: 'gpt' }), c)).body).toMatchObject({ code: 'badRequest', message: 'provider must be one of anthropic, deepseek, gateway, openrouter' });
    // Pesan asisten berformat Chat Completions tidak dapat dikirim ke Anthropic.
    const chatRaw = { ...anthropicFollowUp, messages: [userText(QUESTION), { role: 'assistant', raw: { role: 'assistant', content: 'x' } }, userText('lagi')] };
    expect(await call(post(chatRaw), c)).toEqual({ status: 400, body: { ok: false, code: 'badRequest', message: 'messages[1].raw must be a list of Anthropic content blocks', provider: 'anthropic' } });
    expect(await call(post({ ...request, context: 'x'.repeat(LIMITS.body) }), c)).toEqual({ status: 413, body: { ok: false, code: 'tooLarge' } });
    expect(calls).toHaveLength(0);
  });

  it('refusal dan keluaran terpotong', async () => {
    const refusal = message({ stop_reason: 'refusal', content: [], stop_details: { type: 'refusal', category: null, explanation: 'Ditolak.' } } as unknown as Partial<BetaMessage>);
    expect(await call(post(request), client(refusal))).toEqual({ status: 422, body: { ok: false, code: 'refusal', message: 'Ditolak.', provider: 'anthropic' } });
    expect((await call(post(request), client(message({ stop_reason: 'max_tokens' })))).body).toEqual({ ok: false, code: 'truncated', provider: 'anthropic' });
  });

  it('galat API bertipe dipetakan ke kode yang dapat dijelaskan di antarmuka', async () => {
    const err = (status: number, type: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message: type } }, type, new Headers());
    expect((await call(post(request), client(err(429, 'rate_limit_error')))).status).toBe(429);
    expect((await call(post(request), client(err(401, 'authentication_error')))).body).toEqual({ ok: false, code: 'serverAuth', provider: 'anthropic' });
    expect((await call(post(request), client(err(529, 'overloaded_error')))).body).toMatchObject({ ok: false, code: 'unavailable' });
    expect((await call(post(request), client(err(400, 'invalid_request_error')))).body).toMatchObject({ ok: false, code: 'upstream' });
    expect((await call(post(request), client(new Anthropic.APIConnectionError({ message: 'putus' })))).body).toEqual({ ok: false, code: 'unavailable', provider: 'anthropic' });
  });
});

// -----------------------------------------------------------------------------
// Penyedia Chat Completions

/** Pesan asisten Chat Completions dengan pemanggilan alat dan reasoning_content (DeepSeek thinking mode). */
const CHAT_TOOL_MESSAGE = {
  role: 'assistant',
  content: '',
  reasoning_content: 'Perlu id halaman.',
  tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_report', arguments: '{}' } }],
};

const chatFollowUp: AgentRequest = {
  ...request,
  provider: 'deepseek',
  messages: [
    userText(QUESTION),
    { role: 'assistant', raw: CHAT_TOOL_MESSAGE },
    { role: 'user', content: [{ type: 'tool_result', tool_call_id: 'call_1', content: 'Grid: 24 columns.', is_error: false }] },
  ],
};

function completion(patch: { message?: Record<string, unknown> | null; finish_reason?: string; model?: string; usage?: Record<string, unknown> } = {}): Record<string, unknown> {
  return {
    id: 'cmpl_1',
    object: 'chat.completion',
    model: patch.model ?? 'deepseek-flash',
    choices: [{ index: 0, finish_reason: patch.finish_reason ?? 'stop', message: patch.message === undefined ? { role: 'assistant', content: 'Kartu sudah dibuat.', reasoning_content: 'pertimbangan' } : patch.message }],
    usage: patch.usage ?? { prompt_tokens: 5000, prompt_cache_hit_tokens: 4800, prompt_cache_miss_tokens: 200, completion_tokens: 900, completion_tokens_details: { reasoning_tokens: 600 } },
  };
}

interface FetchCall {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

function fakeFetch(answers: Array<Response | Record<string, unknown> | Error>, calls: FetchCall[] = []): FetchLike {
  return async (url, init) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    const next = answers.shift() ?? new Error('tidak ada jawaban tiruan');
    if (next instanceof Error) throw next;
    if (next instanceof Response) return next;
    return new Response(JSON.stringify(next), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

const DEEPSEEK_ENV: AssistantEnv = { DEEPSEEK_API_KEY: 'sk-test' };

async function callChat(req: Request, f: FetchLike, env: AssistantEnv): Promise<{ status: number; body: AgentResponse }> {
  const res = await handleAssistantRequest(req, env, { fetch: f });
  return { status: res.status, body: (await res.json()) as AgentResponse };
}

const errorBody = (status: number, message: string) => new Response(JSON.stringify({ error: { message, type: 'invalid_request_error' } }), { status, headers: { 'content-type': 'application/json' } });

describe('percakapan berformat Chat Completions', () => {
  it('instruksi sistem, ringkasan model di pesan pertama, pesan asisten apa adanya, dan hasil alat sebagai pesan tool', () => {
    const errored: AgentRequest = {
      ...chatFollowUp,
      messages: [
        ...chatFollowUp.messages.slice(0, 2),
        {
          role: 'user',
          content: [
            { type: 'tool_result', tool_call_id: 'call_1', content: 'Unknown tool.', is_error: true },
            { type: 'text', text: 'Lanjutkan' },
          ],
        },
      ],
    };
    expect(chatMessages(errored)).toEqual([
      { role: 'system', content: AGENT_SYSTEM_PROMPT },
      { role: 'user', content: `${contextText(CONTEXT)}\n\n${QUESTION}` },
      CHAT_TOOL_MESSAGE,
      { role: 'tool', tool_call_id: 'call_1', content: `${TOOL_ERROR_PREFIX}Unknown tool.` },
      { role: 'user', content: 'Lanjutkan' },
    ]);
    // Percakapan hanya bertambah di akhir: pesan langkah sebelumnya adalah awalan (context caching).
    const first = chatMessages(request);
    expect(chatMessages(chatFollowUp).slice(0, first.length)).toEqual(first);
    expect(chatTools(request).map((t) => t.function.name)).toEqual(agentTools({ aggregates: false }).map((t) => t.name));
    expect(chatTools(request)[0]).toEqual({ type: 'function', function: { name: 'get_report', description: agentTools({ aggregates: false })[0]!.description, parameters: agentTools({ aggregates: false })[0]!.input_schema } });
  });

  it('chatTurn: argumen JSON, argumen rusak, teks saja, dan bentuk yang tidak dikenali', () => {
    expect(chatTurn(CHAT_TOOL_MESSAGE)).toEqual({ text: '', updates: [], toolCalls: [{ id: 'call_1', name: 'get_report', input: {} }], raw: CHAT_TOOL_MESSAGE, stop: 'tool_use' });
    const broken = { content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'add_page', arguments: '{"name": ' } }] };
    expect(chatTurn(broken)).toMatchObject({ toolCalls: [{ id: 'c', name: 'add_page', input: null }], raw: { ...broken, role: 'assistant' } });
    expect(chatTurn({ role: 'assistant', content: '  Selesai. ' })).toMatchObject({ text: 'Selesai.', toolCalls: [], stop: 'end' });
    expect(chatTurn({ role: 'assistant', content: '' })).toBeNull();
    expect(chatTurn({ role: 'assistant', content: null, tool_calls: [{ id: 'c', function: {} }] })).toBeNull();
    expect(chatTurn('teks')).toBeNull();
  });
});

describe('DeepSeek', () => {
  it('isi permintaan: alat, thinking, effort, tanpa mode JSON', () => {
    const body = buildDeepSeekBody(chatFollowUp, DEEPSEEK_DEFAULT_MODEL);
    expect(body).toMatchObject({ model: 'deepseek-flash', tool_choice: 'auto', thinking: { type: 'enabled' }, reasoning_effort: 'high', stream: false });
    expect(body.max_tokens).toBeGreaterThanOrEqual(16_000);
    expect(body).not.toHaveProperty('response_format');
    expect(body).not.toHaveProperty('temperature');
    expect(body.messages).toEqual(chatMessages(chatFollowUp));
    expect(body.tools).toEqual(chatTools(chatFollowUp));
  });

  it('jawaban sukses: endpoint, kunci di header, langkah dengan pemanggilan alat, dan token cache', async () => {
    const calls: FetchCall[] = [];
    const { status, body } = await callChat(post(chatFollowUp), fakeFetch([completion({ message: CHAT_TOOL_MESSAGE, finish_reason: 'tool_calls' })], calls), DEEPSEEK_ENV);
    expect(status).toBe(200);
    expect(body).toEqual({
      ok: true,
      provider: 'deepseek',
      model: 'deepseek-flash',
      usage: { inputTokens: 200, outputTokens: 900, cacheReadTokens: 4800, cacheWriteTokens: 0 },
      turn: { text: '', updates: [], toolCalls: [{ id: 'call_1', name: 'get_report', input: {} }], raw: CHAT_TOOL_MESSAGE, stop: 'tool_use' },
    });
    expect(calls[0]!.url).toBe(DEEPSEEK_ENDPOINT);
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer sk-test');
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]!.body).toEqual(JSON.parse(JSON.stringify(buildDeepSeekBody(chatFollowUp, 'deepseek-flash'))));
  });

  it('DEEPSEEK_MODEL mengganti model; baris kosong keep-alive sebelum JSON tidak mengganggu', async () => {
    const calls: FetchCall[] = [];
    const raw = new Response(`\n\n\n${JSON.stringify(completion({ model: 'deepseek-v4-pro', usage: { prompt_tokens: 300, completion_tokens: 50 } }))}`, { status: 200, headers: { 'content-type': 'application/json' } });
    const { body } = await callChat(post(chatFollowUp), fakeFetch([raw], calls), { ...DEEPSEEK_ENV, DEEPSEEK_MODEL: ' deepseek-v4-pro ' });
    expect(calls[0]!.body.model).toBe('deepseek-v4-pro');
    expect(body).toMatchObject({ ok: true, model: 'deepseek-v4-pro', usage: { inputTokens: 300, cacheReadTokens: 0, outputTokens: 50 } });
  });

  it('finish_reason, isi kosong, dan pesan asisten berformat Anthropic', async () => {
    const answer = async (patch: Parameters<typeof completion>[0]) => (await callChat(post(chatFollowUp), fakeFetch([completion(patch)]), DEEPSEEK_ENV)).body;
    expect(await answer({ finish_reason: 'length' })).toEqual({ ok: false, code: 'truncated', provider: 'deepseek' });
    expect(await answer({ finish_reason: 'content_filter' })).toEqual({ ok: false, code: 'refusal', provider: 'deepseek' });
    expect(await answer({ finish_reason: 'insufficient_system_resource' })).toEqual({ ok: false, code: 'unavailable', provider: 'deepseek' });
    expect(await answer({ message: { role: 'assistant', content: '   ' } })).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect(await answer({ message: null })).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect((await callChat(post(chatFollowUp), fakeFetch([{ choices: [] }]), DEEPSEEK_ENV)).body).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect((await callChat(post(chatFollowUp), fakeFetch([new Response('<html>', { status: 200 })]), DEEPSEEK_ENV)).body).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    const calls: FetchCall[] = [];
    expect(await callChat(post({ ...anthropicFollowUp, provider: 'deepseek' }), fakeFetch([], calls), DEEPSEEK_ENV)).toEqual({
      status: 400,
      body: { ok: false, code: 'badRequest', message: 'messages[1].raw must be an assistant message object', provider: 'deepseek' },
    });
    expect(calls).toHaveLength(0);
  });

  it('kode galat HTTP DeepSeek dan koneksi putus dipetakan ke kode kontrak', async () => {
    const answer = async (res: Response | Error) => callChat(post(chatFollowUp), fakeFetch([res]), DEEPSEEK_ENV);
    expect(await answer(errorBody(401, 'Authentication Fails'))).toEqual({ status: 500, body: { ok: false, code: 'serverAuth', provider: 'deepseek' } });
    expect(await answer(errorBody(402, 'Insufficient Balance'))).toEqual({ status: 502, body: { ok: false, code: 'quota', provider: 'deepseek' } });
    expect(await answer(errorBody(429, 'Rate Limit Reached'))).toEqual({ status: 429, body: { ok: false, code: 'rateLimited', provider: 'deepseek' } });
    expect(await answer(errorBody(422, 'Invalid Parameters: tools'))).toEqual({ status: 502, body: { ok: false, code: 'upstream', message: 'Invalid Parameters: tools', provider: 'deepseek' } });
    expect((await answer(errorBody(400, 'x'.repeat(1000)))).body).toMatchObject({ code: 'upstream', message: 'x'.repeat(300) });
    expect(await answer(new Response('Bad Gateway', { status: 500 }))).toEqual({ status: 503, body: { ok: false, code: 'unavailable', provider: 'deepseek' } });
    expect((await answer(new TypeError('fetch failed'))).body).toEqual({ ok: false, code: 'unavailable', provider: 'deepseek' });
  });
});

function orCompletion(patch: { message?: Record<string, unknown> | null; finish_reason?: string; model?: string; usage?: Record<string, unknown>; choice?: Record<string, unknown> } = {}): Record<string, unknown> {
  return {
    id: 'gen-1',
    object: 'chat.completion',
    model: patch.model ?? 'nvidia/nemotron-3.5-super-vl:free',
    provider: 'Nvidia',
    choices: [
      {
        index: 0,
        finish_reason: patch.finish_reason ?? 'stop',
        native_finish_reason: 'stop',
        message: patch.message === undefined ? { role: 'assistant', content: 'Kartu sudah dibuat.', reasoning: 'pertimbangan' } : patch.message,
        ...patch.choice,
      },
    ],
    usage: patch.usage ?? { prompt_tokens: 5000, completion_tokens: 700, total_tokens: 5700, prompt_tokens_details: { cached_tokens: 4000 }, completion_tokens_details: { reasoning_tokens: 400 }, cost: 0 },
  };
}

const OPENROUTER_ENV: AssistantEnv = { OPENROUTER_API_KEY: 'sk-or-test' };
const orRequest: AgentRequest = { ...chatFollowUp, provider: 'openrouter' };

const orErrorBody = (status: number, message: string, errorType?: string) =>
  new Response(JSON.stringify({ error: { code: status, message, ...(errorType ? { metadata: { error_type: errorType } } : {}) } }), { status, headers: { 'content-type': 'application/json' } });

describe('OpenRouter (varian gratis)', () => {
  it('isi permintaan: alat di setiap permintaan, hanya endpoint yang mendukung semua parameter, pesan sama dengan DeepSeek', () => {
    const body = buildOpenRouterBody(orRequest, OPENROUTER_DEFAULT_MODEL);
    expect(body).toMatchObject({ model: 'openrouter/free', tool_choice: 'auto', provider: { require_parameters: true }, stream: false });
    expect(body).not.toHaveProperty('response_format');
    expect(body.tools).toEqual(chatTools(orRequest));
    expect(body.messages).toEqual(buildDeepSeekBody(orRequest, DEEPSEEK_DEFAULT_MODEL).messages);
  });

  it('hanya model gratis yang diterima dari OPENROUTER_MODEL', () => {
    expect(openRouterModel({})).toBe('openrouter/free');
    expect(openRouterModel({ OPENROUTER_MODEL: ' nvidia/nemotron-3.5-super-vl:free ' })).toBe('nvidia/nemotron-3.5-super-vl:free');
    expect(openRouterModel({ OPENROUTER_MODEL: '~recursive/flint-latest:free' })).toBe('~recursive/flint-latest:free');
    expect(openRouterModel({ OPENROUTER_MODEL: 'mistralai/mistral-large' })).toBe('openrouter/free');
    expect(openRouterModel({ OPENROUTER_MODEL: 'deepseek/deepseek-v4:freemium' })).toBe('openrouter/free');
  });

  it('jawaban sukses tanpa header atribusi; model yang dipilih router dilaporkan', async () => {
    const calls: FetchCall[] = [];
    const { status, body } = await callChat(post(orRequest), fakeFetch([orCompletion({ message: CHAT_TOOL_MESSAGE, finish_reason: 'tool_calls' })], calls), OPENROUTER_ENV);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      provider: 'openrouter',
      model: 'nvidia/nemotron-3.5-super-vl:free',
      usage: { inputTokens: 1000, outputTokens: 700, cacheReadTokens: 4000, cacheWriteTokens: 0 },
      turn: { toolCalls: [{ id: 'call_1', name: 'get_report', input: {} }], stop: 'tool_use' },
    });
    expect(calls[0]!.url).toBe(OPENROUTER_ENDPOINT);
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get('authorization')).toBe('Bearer sk-or-test');
    expect(headers.has('http-referer')).toBe(false);
    expect(headers.has('x-title')).toBe(false);
  });

  it('galat di badan jawaban 200, finish_reason, dan isi yang tidak dikenali', async () => {
    const answer = async (data: Record<string, unknown> | Response) => (await callChat(post(orRequest), fakeFetch([data]), OPENROUTER_ENV)).body;
    expect(await answer({ error: { code: 502, message: 'Provider returned error', metadata: { error_type: 'provider_unavailable' } } })).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect(await answer({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } })).toEqual({ ok: false, code: 'rateLimited', message: 'Rate limit exceeded: free-models-per-day', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'error' }))).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'length', message: { role: 'assistant', content: '' } }))).toEqual({ ok: false, code: 'truncated', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'content_filter' }))).toEqual({ ok: false, code: 'refusal', provider: 'openrouter' });
    expect(await answer(orCompletion({ message: { role: 'assistant', content: null } }))).toEqual({ ok: false, code: 'invalidOutput', provider: 'openrouter' });
    expect(await answer({ choices: [] })).toEqual({ ok: false, code: 'invalidOutput', provider: 'openrouter' });
  });

  it('kode galat HTTP OpenRouter dipetakan ke kode kontrak', async () => {
    const answer = async (res: Response | Error) => callChat(post(orRequest), fakeFetch([res]), OPENROUTER_ENV);
    expect(await answer(orErrorBody(401, 'User not found.'))).toEqual({ status: 500, body: { ok: false, code: 'serverAuth', provider: 'openrouter' } });
    expect(await answer(orErrorBody(402, 'Insufficient credits'))).toEqual({ status: 502, body: { ok: false, code: 'quota', provider: 'openrouter' } });
    expect(await answer(orErrorBody(403, 'Input was flagged', 'content_policy_violation'))).toEqual({ status: 422, body: { ok: false, code: 'refusal', message: 'Input was flagged', provider: 'openrouter' } });
    expect(await answer(orErrorBody(404, 'No endpoints found that support tool use.'))).toEqual({
      status: 502,
      body: { ok: false, code: 'upstream', message: 'No endpoints found that support tool use.', provider: 'openrouter' },
    });
    expect(await answer(orErrorBody(408, 'Request timed out'))).toEqual({ status: 503, body: { ok: false, code: 'unavailable', provider: 'openrouter' } });
    expect((await answer(new TypeError('fetch failed'))).body).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
  });
});

describe('pemilihan penyedia', () => {
  const both: AssistantEnv = { ANTHROPIC_API_KEY: 'a', DEEPSEEK_API_KEY: 'd' };

  async function route(body: AgentRequest, env: AssistantEnv) {
    const anthropicCalls: MessageCreateParamsNonStreaming[] = [];
    const fetchCalls: FetchCall[] = [];
    const res = await handleAssistantRequest(post(body), env, { anthropic: client(message(), anthropicCalls), fetch: fakeFetch([completion()], fetchCalls) });
    return { status: res.status, body: (await res.json()) as AgentResponse, anthropic: anthropicCalls.length, chat: fetchCalls.length };
  }

  it('permintaan memilih penyedia; tanpa pilihan dipakai penyedia utama', async () => {
    expect(await route({ ...request, provider: 'deepseek' }, both)).toMatchObject({ status: 200, body: { provider: 'deepseek' }, anthropic: 0, chat: 1 });
    expect(await route({ ...request, provider: 'anthropic' }, both)).toMatchObject({ status: 200, body: { provider: 'anthropic' }, anthropic: 1, chat: 0 });
    expect(await route(request, both)).toMatchObject({ body: { provider: 'anthropic' }, anthropic: 1, chat: 0 });
    expect(await route(request, { ...both, ASSISTANT_PROVIDER: 'deepseek' })).toMatchObject({ body: { provider: 'deepseek' }, anthropic: 0, chat: 1 });
  });

  it('penyedia yang kuncinya tidak terpasang: 503 notConfigured tanpa memanggil penyedia lain', async () => {
    expect(await route({ ...request, provider: 'deepseek' }, { ANTHROPIC_API_KEY: 'a' })).toEqual({ status: 503, body: { ok: false, code: 'notConfigured', provider: 'deepseek' }, anthropic: 0, chat: 0 });
    expect(await route({ ...request, provider: 'openrouter' }, both)).toEqual({ status: 503, body: { ok: false, code: 'notConfigured', provider: 'openrouter' }, anthropic: 0, chat: 0 });
  });
});

describe('DeepSeek lewat Vercel AI Gateway', () => {
  const env: AssistantEnv = { VERCEL_OIDC_TOKEN: 'ey.test' };
  const ask: AgentRequest = { ...request, provider: 'gateway' };

  it('memakai token OIDC, model DeepSeek, dan alat yang sama; model selain DeepSeek diabaikan', async () => {
    const calls: FetchCall[] = [];
    const answer = { ...completion(), model: 'deepseek/deepseek-v4-flash', usage: { prompt_tokens: 900, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 600 } } };
    const { status, body } = await callChat(post(ask), fakeFetch([answer, answer], calls), env);
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, provider: 'gateway', model: 'deepseek/deepseek-v4-flash', usage: { inputTokens: 300, outputTokens: 40, cacheReadTokens: 600, cacheWriteTokens: 0 } });
    expect(calls[0]!.url).toBe(GATEWAY_ENDPOINT);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer ey.test');
    expect(calls[0]!.body.model).toBe(GATEWAY_DEFAULT_MODEL);
    expect((calls[0]!.body.tools as Array<{ function: { name: string } }>).map((t) => t.function.name)).toEqual(agentTools({ aggregates: false }).map((t) => t.name));
    await callChat(post(ask), fakeFetch([answer], calls), { ...env, AI_GATEWAY_MODEL: 'openai/gpt-6' });
    expect(calls[1]!.body.model).toBe(GATEWAY_DEFAULT_MODEL);
    await callChat(post(ask), fakeFetch([answer], calls), { ...env, AI_GATEWAY_MODEL: 'deepseek/deepseek-v4-pro' });
    expect(calls[2]!.body.model).toBe('deepseek/deepseek-v4-pro');
  });

  it('kredit habis, batas laju, dan token yang ditolak menjadi kode yang dapat dijelaskan', async () => {
    const answer = async (res: Response | Error) => (await callChat(post(ask), fakeFetch([res]), env)).body;
    expect(await answer(errorBody(402, 'Insufficient funds'))).toEqual({ ok: false, code: 'quota', message: 'Insufficient funds', provider: 'gateway' });
    expect(await answer(errorBody(403, 'Free tier does not include this model'))).toMatchObject({ code: 'quota' });
    expect(await answer(errorBody(429, 'Rate limited'))).toMatchObject({ code: 'rateLimited' });
    expect(await answer(errorBody(401, 'Invalid token'))).toEqual({ ok: false, code: 'serverAuth', provider: 'gateway' });
    expect(await answer(errorBody(500, 'x'))).toMatchObject({ code: 'unavailable' });
    expect(await answer(new TypeError('fetch failed'))).toMatchObject({ code: 'unavailable' });
  });
});

describe('kunci milik pengguna sendiri dan pembatas', () => {
  const own = { 'content-type': 'application/json', [OWN_KEY_HEADER]: 'sk-pengguna-0123456789' };

  it('dipakai untuk penyedianya saja, tanpa kunci server, dan tidak pernah ke alamat pengganti pengelola', async () => {
    const calls: FetchCall[] = [];
    const f = fakeFetch([completion(), completion()], calls);
    expect((await callChat(post({ ...request, provider: 'deepseek' }, own), f, {})).status).toBe(200);
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-pengguna-0123456789');
    await callChat(post({ ...request, provider: 'deepseek' }, own), f, { DEEPSEEK_API_KEY: 'sk-server', DEEPSEEK_URL: 'http://localhost:11434/v1/chat/completions' });
    expect(calls[1]!.url).toBe(DEEPSEEK_ENDPOINT);
    expect((calls[1]!.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-pengguna-0123456789');
    // AI Gateway memakai kredit situs, jadi kunci pengguna tidak berlaku di sana.
    expect((await callChat(post({ ...request, provider: 'gateway' }, own), f, {})).body).toMatchObject({ code: 'notConfigured' });
    expect((await callChat(post(request, { ...own, [OWN_KEY_HEADER]: 'dua kata yang bukan kunci' }), f, {})).body).toMatchObject({ code: 'badRequest' });
    expect(calls).toHaveLength(2);
  });

  it('permintaan dengan kunci situs dibatasi per alamat; kunci pengguna sendiri tidak', async () => {
    let at = 0;
    const limit = createLimiter({ max: 2, windowMs: 1000, now: () => at });
    const send = async (headers: Record<string, string>, ip = '10.0.0.1') => {
      const res = await handleAssistantRequest(post({ ...request, provider: 'deepseek' }, { ...headers, 'x-forwarded-for': `${ip}, 10.9.9.9` }), DEEPSEEK_ENV, { limit, fetch: fakeFetch([completion()]) });
      return res.status;
    };
    const plain = { 'content-type': 'application/json' };
    expect([await send(plain), await send(plain), await send(plain)]).toEqual([200, 200, 429]);
    expect(await send(own)).toBe(200);
    expect(await send(plain, '10.0.0.2')).toBe(200);
    at = 1001;
    expect(await send(plain)).toBe(200);
  });
});
