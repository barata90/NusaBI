import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { describe, expect, it } from 'vitest';
import { FUNCTION_SIGNATURES } from '../../engine/measure/compiler';
import { CONTRACT_VERSION, LIMITS, parseProposal, PROPOSAL_SCHEMA, type AssistantRequest, type AssistantResponse, type Proposal } from '../contract';
import { buildClaudeParams as buildParams, CLAUDE_BETAS as BETAS, CLAUDE_MODEL as MODEL, type MessagesClient } from './claude';
import { CHAT_SYSTEM_PROMPT, fillDefaults, type FetchLike } from './chat';
import { buildDeepSeekBody, DEEPSEEK_DEFAULT_MODEL, DEEPSEEK_ENDPOINT, DEEPSEEK_SYSTEM_PROMPT } from './deepseek';
import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from './handler';
import { buildOpenRouterBody, OPENROUTER_DEFAULT_MODEL, OPENROUTER_ENDPOINT, openRouterModel } from './openrouter';
import { JSON_REPLY_PROMPT, PROMPT_FUNCTIONS, SYSTEM_PROMPT } from './prompt';

const proposal: Proposal = {
  status: 'ok',
  explanation: 'Total penjualan kategori Elektronik pada tahun 2024.',
  clarification: '',
  measures: [
    {
      name: 'Penjualan Elektronik 2024',
      expression: 'CALCULATE([Total Penjualan], Produk[kategori] = "Elektronik", Kalender[tahun] = 2024)',
      format: 'currency',
      table: 'Penjualan',
      description: 'Penjualan Elektronik tahun 2024.',
    },
  ],
  answer: 'Penjualan Elektronik 2024',
  visual: { type: 'card', title: 'Penjualan Elektronik 2024', category: [], series: [], values: ['Penjualan Elektronik 2024'] },
};

const request: AssistantRequest = {
  version: CONTRACT_VERSION,
  lang: 'id',
  question: 'Berapa penjualan kategori Elektronik tahun 2024?',
  context: '# Tables\nPenjualan: 12 rows\n  nilai_penjualan: integer',
};

function message(patch: Partial<BetaMessage> = {}, text = JSON.stringify(proposal)): BetaMessage {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: MODEL,
    content: [{ type: 'text', text, citations: null }],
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

const CLAUDE_ENV: AssistantEnv = { ANTHROPIC_API_KEY: 'test' };

async function call(req: Request, c?: MessagesClient, env: AssistantEnv = CLAUDE_ENV): Promise<{ status: number; body: AssistantResponse }> {
  const res = await handleAssistantRequest(req, env, { claude: c });
  return { status: res.status, body: (await res.json()) as AssistantResponse };
}

describe('parameter permintaan Claude', () => {
  it('model, beta fallback, effort, structured output, dan dua titik cache', () => {
    const p = buildParams(request);
    expect(p.model).toBe('claude-opus-5-5');
    expect(p.betas).toEqual(BETAS);
    expect(p.fallbacks).toBe('default');
    expect(p.output_config).toEqual({ effort: 'medium', format: { type: 'json_schema', schema: PROPOSAL_SCHEMA } });
    // Thinking pada model ini selalu aktif; parameter thinking tidak dikirim (disabled ditolak API).
    expect(p).not.toHaveProperty('thinking');
    expect(p).not.toHaveProperty('tool_choice');
    expect(p.system).toEqual([{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }]);
    const content = p.messages[0]!.content as Array<{ type: string; text: string; cache_control?: unknown }>;
    expect(p.messages).toHaveLength(1);
    expect(content[0]!.text).toBe(`<model>\n${request.context}\n</model>`);
    expect(content[0]!.cache_control).toEqual({ type: 'ephemeral' });
    expect(content[1]!.cache_control).toBeUndefined();
    expect(content[1]!.text).toContain('Indonesian');
    expect(content[1]!.text).toContain(request.question);
  });

  it('putaran perbaikan menyertakan usulan sebelumnya dan masalahnya tanpa mengubah awalan yang di-cache', () => {
    const p = buildParams({ ...request, lang: 'en', previous: { proposal, problems: ['"Kopi" was not found in Produk[kategori]; it exists in Produk[subkategori].'] } });
    const content = p.messages[0]!.content as Array<{ text: string }>;
    const first = buildParams(request).messages[0]!.content as Array<{ text: string }>;
    expect(content[0]!.text).toBe(first[0]!.text);
    expect(content[1]!.text).toContain('English');
    expect(content[1]!.text).toContain('<previous_proposal>');
    expect(content[1]!.text).toContain('- "Kopi" was not found in Produk[kategori]');
  });

  it('instruksi sistem tidak memuat penanda waktu atau data yang berubah, dan mencantumkan setiap fungsi yang didukung', () => {
    expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    for (const name of Object.keys(FUNCTION_SIGNATURES).filter((n) => n !== 'VAR')) {
      expect(PROMPT_FUNCTIONS, name).toMatch(new RegExp(`\\b${name}\\b`));
    }
    // Fungsi yang disebut di daftar harus dikenal kompilator.
    const listed = new Set(PROMPT_FUNCTIONS.match(/\b[A-Z]{2,}(?=\()/g));
    for (const name of listed) expect(Object.keys(FUNCTION_SIGNATURES), name).toContain(name);
  });

  it('skema usulan memenuhi syarat structured outputs: semua objek tertutup dan semua properti wajib', () => {
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (typeof node !== 'object' || node === null) return;
      const o = node as Record<string, unknown>;
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false);
        expect([...(o.required as string[])].sort()).toEqual(Object.keys(o.properties as object).sort());
      }
      for (const key of ['minimum', 'maximum', 'minLength', 'maxLength', 'pattern']) expect(o).not.toHaveProperty(key);
      Object.values(o).forEach(visit);
    };
    visit(PROPOSAL_SCHEMA);
  });
});

describe('handler /api/asisten', () => {
  it('status: penyedia mengikuti kunci API yang terpasang, penyedia utama dari ASSISTANT_PROVIDER', async () => {
    expect(await handleAssistantStatus({}).json()).toEqual({ configured: false, providers: [], default: null });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: ' ' }).json()).toEqual({ configured: false, providers: [], default: null });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: 'x' }).json()).toEqual({ configured: true, providers: ['claude'], default: 'claude' });
    expect(await handleAssistantStatus({ DEEPSEEK_API_KEY: 'y' }).json()).toEqual({ configured: true, providers: ['deepseek'], default: 'deepseek' });
    const both = { ANTHROPIC_API_KEY: 'x', DEEPSEEK_API_KEY: 'y' };
    expect(await handleAssistantStatus(both).json()).toEqual({ configured: true, providers: ['claude', 'deepseek'], default: 'claude' });
    expect(await handleAssistantStatus({ ...both, ASSISTANT_PROVIDER: ' DeepSeek ' }).json()).toMatchObject({ default: 'deepseek' });
    // Penyedia utama yang kuncinya tidak terpasang diabaikan.
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: 'x', ASSISTANT_PROVIDER: 'deepseek' }).json()).toMatchObject({ default: 'claude' });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: 'x', ASSISTANT_PROVIDER: 'gpt' }).json()).toMatchObject({ default: 'claude' });
    expect(await handleAssistantStatus({ OPENROUTER_API_KEY: 'z' }).json()).toEqual({ configured: true, providers: ['openrouter'], default: 'openrouter' });
    expect(await handleAssistantStatus({ ...both, OPENROUTER_API_KEY: 'z', ASSISTANT_PROVIDER: 'openrouter' }).json()).toEqual({
      configured: true,
      providers: ['claude', 'deepseek', 'openrouter'],
      default: 'openrouter',
    });
  });

  it('jawaban sukses: usulan, model, dan pemakaian token', async () => {
    const calls: MessageCreateParamsNonStreaming[] = [];
    const { status, body } = await call(post(request), client(message(), calls));
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, proposal, provider: 'claude', model: MODEL, usage: { inputTokens: 120, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 0 } });
    expect(calls).toHaveLength(1);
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
    expect((await call(post({ ...request, question: ' ' }), c)).body).toMatchObject({ code: 'badRequest', message: 'question is required' });
    expect((await call(post({ ...request, question: 'x'.repeat(LIMITS.question + 1) }), c)).body).toMatchObject({ code: 'badRequest' });
    expect((await call(post({ ...request, version: 99 }), c)).body).toMatchObject({ code: 'badRequest' });
    expect((await call(post({ ...request, lang: 'fr' }), c)).body).toMatchObject({ code: 'badRequest' });
    expect((await call(post({ ...request, provider: 'gpt' }), c)).body).toMatchObject({ code: 'badRequest', message: 'provider must be one of claude, deepseek, openrouter' });
    expect((await call(post({ ...request, previous: { proposal: { status: 'ok' }, problems: [] } }), c)).body).toMatchObject({ code: 'badRequest', message: 'previous is malformed' });
    expect(await call(post({ ...request, context: 'x'.repeat(LIMITS.body) }), c)).toEqual({ status: 413, body: { ok: false, code: 'tooLarge' } });
    expect(calls).toHaveLength(0);
  });

  it('refusal, terpotong, dan keluaran yang tidak sesuai skema', async () => {
    const refusal = message({ stop_reason: 'refusal', content: [], stop_details: { type: 'refusal', category: null, explanation: 'Ditolak.' } } as unknown as Partial<BetaMessage>);
    expect(await call(post(request), client(refusal))).toEqual({ status: 422, body: { ok: false, code: 'refusal', message: 'Ditolak.', provider: 'claude' } });
    expect((await call(post(request), client(message({ stop_reason: 'max_tokens' })))).body).toEqual({ ok: false, code: 'truncated', provider: 'claude' });
    expect((await call(post(request), client(message({}, '{"status": "ok"')))).body).toEqual({ ok: false, code: 'invalidOutput', provider: 'claude' });
    expect((await call(post(request), client(message({}, JSON.stringify({ ...proposal, visual: { type: 'radar' } }))))).body).toEqual({ ok: false, code: 'invalidOutput', provider: 'claude' });
  });

  it('galat API bertipe dipetakan ke kode yang dapat dijelaskan di antarmuka', async () => {
    const err = (status: number, type: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message: type } }, type, new Headers());
    expect((await call(post(request), client(err(429, 'rate_limit_error')))).status).toBe(429);
    expect((await call(post(request), client(err(401, 'authentication_error')))).body).toEqual({ ok: false, code: 'serverAuth', provider: 'claude' });
    expect((await call(post(request), client(err(529, 'overloaded_error')))).body).toMatchObject({ ok: false, code: 'unavailable' });
    expect((await call(post(request), client(err(400, 'invalid_request_error')))).body).toMatchObject({ ok: false, code: 'upstream' });
    expect((await call(post(request), client(new Anthropic.APIConnectionError({ message: 'putus' })))).body).toEqual({ ok: false, code: 'unavailable', provider: 'claude' });
  });
});

/** Jawaban Chat Completions DeepSeek tiruan. */
function completion(patch: { content?: string | null; finish_reason?: string; model?: string; usage?: Record<string, unknown> } = {}): Record<string, unknown> {
  return {
    id: 'cmpl_1',
    object: 'chat.completion',
    model: patch.model ?? 'deepseek-flash',
    choices: [{ index: 0, finish_reason: patch.finish_reason ?? 'stop', message: { role: 'assistant', content: patch.content === undefined ? JSON.stringify(proposal) : patch.content, reasoning_content: 'pertimbangan' } }],
    usage: patch.usage ?? { prompt_tokens: 5000, prompt_cache_hit_tokens: 4800, prompt_cache_miss_tokens: 200, completion_tokens: 900, completion_tokens_details: { reasoning_tokens: 600 } },
  };
}

interface FetchCall {
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
}

/** fetch tiruan: mencatat permintaan dan menjawab berurutan (Response, objek JSON, atau Error untuk koneksi putus). */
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

async function callDeepSeek(req: Request, f: FetchLike, env: AssistantEnv = DEEPSEEK_ENV): Promise<{ status: number; body: AssistantResponse }> {
  const res = await handleAssistantRequest(req, env, { fetch: f });
  return { status: res.status, body: (await res.json()) as AssistantResponse };
}

const errorBody = (status: number, message: string) => new Response(JSON.stringify({ error: { message, type: 'invalid_request_error' } }), { status, headers: { 'content-type': 'application/json' } });

describe('parameter permintaan DeepSeek', () => {
  it('model, thinking, mode JSON, dan urutan pesan yang menjaga awalan untuk context caching', () => {
    const body = buildDeepSeekBody(request, DEEPSEEK_DEFAULT_MODEL);
    expect(body).toMatchObject({ model: 'deepseek-flash', thinking: { type: 'enabled' }, reasoning_effort: 'high', response_format: { type: 'json_object' }, stream: false });
    expect(body.max_tokens).toBeGreaterThanOrEqual(16_000);
    expect(body).not.toHaveProperty('temperature');
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]).toEqual({ role: 'system', content: DEEPSEEK_SYSTEM_PROMPT });
    expect(body.messages[1]!.role).toBe('user');
    expect(body.messages[1]!.content.startsWith(`<model>\n${request.context}\n</model>\n\n`)).toBe(true);
    expect(body.messages[1]!.content).toContain('Indonesian');
    expect(body.messages[1]!.content).toContain(request.question);
    // Putaran perbaikan hanya menambah teks di akhir pesan pengguna.
    const repair = buildDeepSeekBody({ ...request, previous: { proposal, problems: ['Kolom Produk[warna] di visual tidak ada di model.'] } }, DEEPSEEK_DEFAULT_MODEL);
    expect(repair.messages[0]).toEqual(body.messages[0]);
    expect(repair.messages[1]!.content.startsWith(body.messages[1]!.content)).toBe(true);
    expect(repair.messages[1]!.content).toContain('<previous_proposal>');
  });

  it('instruksi sistem memuat kata json, skema usulan, dan contoh yang lolos parseProposal', () => {
    // Syarat mode JSON DeepSeek: kata "json" dan contoh bentuk jawaban ada di prompt.
    expect(DEEPSEEK_SYSTEM_PROMPT.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(DEEPSEEK_SYSTEM_PROMPT).toContain('json');
    expect(DEEPSEEK_SYSTEM_PROMPT).toContain(JSON.stringify(PROPOSAL_SCHEMA));
    expect(DEEPSEEK_SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    const example = JSON_REPLY_PROMPT.slice(JSON_REPLY_PROMPT.lastIndexOf('\n') + 1);
    expect(parseProposal(JSON.parse(example))).not.toBeNull();
  });

  it('fillDefaults hanya melengkapi properti yang tidak ada, bukan nilai bertipe salah', () => {
    const loose = { status: 'ok', explanation: 'x', measures: [{ name: 'A', expression: '1' }], answer: 'A', visual: { type: 'bar', title: 'A', category: ['Produk[kategori]', { column: 'Kalender[tahun]' }], values: ['A'] } };
    expect(parseProposal(loose)).toBeNull();
    expect(parseProposal(fillDefaults(loose))).toEqual({
      status: 'ok',
      explanation: 'x',
      clarification: '',
      measures: [{ name: 'A', expression: '1', format: 'auto', table: '', description: '' }],
      answer: 'A',
      visual: { type: 'bar', title: 'A', category: [{ column: 'Produk[kategori]', date_part: 'none' }, { column: 'Kalender[tahun]', date_part: 'none' }], series: [], values: ['A'] },
    });
    expect(parseProposal(fillDefaults({ ...proposal, measures: [{ ...proposal.measures[0], format: 'rupiah' }] }))).toBeNull();
    expect(parseProposal(fillDefaults({ ...proposal, visual: { ...proposal.visual, category: [{ column: 'x', date_part: 'minggu' }] } }))).toBeNull();
    expect(parseProposal(fillDefaults({ explanation: 'tanpa status' }))).toBeNull();
  });
});

describe('handler /api/asisten dengan DeepSeek', () => {
  it('jawaban sukses: endpoint, kunci di header, usulan, model, dan token cache', async () => {
    const calls: FetchCall[] = [];
    const { status, body } = await callDeepSeek(post(request), fakeFetch([completion()], calls));
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, proposal, provider: 'deepseek', model: 'deepseek-flash', usage: { inputTokens: 200, outputTokens: 900, cacheReadTokens: 4800, cacheWriteTokens: 0 } });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(DEEPSEEK_ENDPOINT);
    expect(calls[0]!.init.method).toBe('POST');
    expect(new Headers(calls[0]!.init.headers).get('authorization')).toBe('Bearer sk-test');
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[0]!.body).toEqual(JSON.parse(JSON.stringify(buildDeepSeekBody(request, 'deepseek-flash'))));
  });

  it('DEEPSEEK_MODEL mengganti model; baris kosong keep-alive sebelum JSON tidak mengganggu', async () => {
    const calls: FetchCall[] = [];
    const raw = new Response(`\n\n\n${JSON.stringify(completion({ model: 'deepseek-v4-pro', usage: { prompt_tokens: 300, completion_tokens: 50 } }))}`, { status: 200, headers: { 'content-type': 'application/json' } });
    const { body } = await callDeepSeek(post(request), fakeFetch([raw], calls), { ...DEEPSEEK_ENV, DEEPSEEK_MODEL: ' deepseek-v4-pro ' });
    expect(calls[0]!.body.model).toBe('deepseek-v4-pro');
    // Tanpa rincian cache: seluruh token masukan dihitung sebagai bukan-cache.
    expect(body).toMatchObject({ ok: true, model: 'deepseek-v4-pro', usage: { inputTokens: 300, cacheReadTokens: 0, outputTokens: 50 } });
  });

  it('pagar kode Markdown dibuang dan properti kosong dilengkapi', async () => {
    // clarification hilang (undefined tidak ikut JSON.stringify) dan dilengkapi "".
    const fenced = '```json\n' + JSON.stringify({ ...proposal, clarification: undefined }) + '\n```';
    expect((await callDeepSeek(post(request), fakeFetch([completion({ content: fenced })]))).body).toMatchObject({ ok: true, proposal });
  });

  it('finish_reason, isi kosong, dan JSON yang tidak sesuai kontrak', async () => {
    const answer = async (patch: Parameters<typeof completion>[0]) => (await callDeepSeek(post(request), fakeFetch([completion(patch)]))).body;
    expect(await answer({ finish_reason: 'length' })).toEqual({ ok: false, code: 'truncated', provider: 'deepseek' });
    expect(await answer({ finish_reason: 'content_filter' })).toEqual({ ok: false, code: 'refusal', provider: 'deepseek' });
    expect(await answer({ finish_reason: 'insufficient_system_resource' })).toEqual({ ok: false, code: 'unavailable', provider: 'deepseek' });
    // Dokumentasi DeepSeek: keluaran yang bukan JSON diganti spasi.
    expect(await answer({ content: '   ' })).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect(await answer({ content: null })).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect(await answer({ content: '{"status": "ok"' })).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect(await answer({ content: JSON.stringify({ ...proposal, visual: { type: 'radar' } }) })).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect((await callDeepSeek(post(request), fakeFetch([{ choices: [] }]))).body).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
    expect((await callDeepSeek(post(request), fakeFetch([new Response('<html>', { status: 200 })]))).body).toEqual({ ok: false, code: 'invalidOutput', provider: 'deepseek' });
  });

  it('kode galat HTTP DeepSeek dan koneksi putus dipetakan ke kode kontrak', async () => {
    const answer = async (res: Response | Error) => callDeepSeek(post(request), fakeFetch([res]));
    expect(await answer(errorBody(401, 'Authentication Fails'))).toEqual({ status: 500, body: { ok: false, code: 'serverAuth', provider: 'deepseek' } });
    expect(await answer(errorBody(402, 'Insufficient Balance'))).toEqual({ status: 502, body: { ok: false, code: 'quota', provider: 'deepseek' } });
    expect(await answer(errorBody(429, 'Rate Limit Reached'))).toEqual({ status: 429, body: { ok: false, code: 'rateLimited', provider: 'deepseek' } });
    expect(await answer(errorBody(422, 'Invalid Parameters: model'))).toEqual({ status: 502, body: { ok: false, code: 'upstream', message: 'Invalid Parameters: model', provider: 'deepseek' } });
    expect((await answer(errorBody(400, 'x'.repeat(1000)))).body).toMatchObject({ code: 'upstream', message: 'x'.repeat(300) });
    expect(await answer(new Response('Bad Gateway', { status: 500 }))).toEqual({ status: 503, body: { ok: false, code: 'unavailable', provider: 'deepseek' } });
    expect((await answer(errorBody(503, 'Server Overloaded'))).body).toEqual({ ok: false, code: 'unavailable', provider: 'deepseek' });
    expect((await answer(new TypeError('fetch failed'))).body).toEqual({ ok: false, code: 'unavailable', provider: 'deepseek' });
  });
});

/** Jawaban Chat Completions OpenRouter tiruan (router openrouter/free melaporkan model yang dipilih). */
function orCompletion(patch: { content?: string | null; finish_reason?: string; model?: string; usage?: Record<string, unknown>; choice?: Record<string, unknown> } = {}): Record<string, unknown> {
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
        message: { role: 'assistant', content: patch.content === undefined ? JSON.stringify(proposal) : patch.content, reasoning: 'pertimbangan' },
        ...patch.choice,
      },
    ],
    usage: patch.usage ?? { prompt_tokens: 5000, completion_tokens: 700, total_tokens: 5700, prompt_tokens_details: { cached_tokens: 4000 }, completion_tokens_details: { reasoning_tokens: 400 }, cost: 0 },
  };
}

const OPENROUTER_ENV: AssistantEnv = { OPENROUTER_API_KEY: 'sk-or-test' };

async function callOpenRouter(req: Request, f: FetchLike, env: AssistantEnv = OPENROUTER_ENV): Promise<{ status: number; body: AssistantResponse }> {
  const res = await handleAssistantRequest(req, env, { fetch: f });
  return { status: res.status, body: (await res.json()) as AssistantResponse };
}

const orErrorBody = (status: number, message: string, errorType?: string) =>
  new Response(JSON.stringify({ error: { code: status, message, ...(errorType ? { metadata: { error_type: errorType } } : {}) } }), { status, headers: { 'content-type': 'application/json' } });

describe('parameter permintaan OpenRouter (varian gratis)', () => {
  it('structured outputs dengan skema kontrak, hanya endpoint yang mendukung semua parameter, pesan sama dengan DeepSeek', () => {
    const body = buildOpenRouterBody(request, OPENROUTER_DEFAULT_MODEL);
    expect(body).toMatchObject({
      model: 'openrouter/free',
      response_format: { type: 'json_schema', json_schema: { name: 'nusabi_proposal', strict: true, schema: PROPOSAL_SCHEMA } },
      provider: { require_parameters: true },
      stream: false,
    });
    expect(body.max_tokens).toBeGreaterThanOrEqual(8_000);
    expect(body.messages).toEqual(buildDeepSeekBody(request, DEEPSEEK_DEFAULT_MODEL).messages);
    expect(body.messages[0]).toEqual({ role: 'system', content: CHAT_SYSTEM_PROMPT });
  });

  it('hanya model gratis yang diterima dari OPENROUTER_MODEL', () => {
    expect(openRouterModel({})).toBe('openrouter/free');
    expect(openRouterModel({ OPENROUTER_MODEL: ' nvidia/nemotron-3.5-super-vl:free ' })).toBe('nvidia/nemotron-3.5-super-vl:free');
    expect(openRouterModel({ OPENROUTER_MODEL: '~recursive/flint-latest:free' })).toBe('~recursive/flint-latest:free');
    // Model berbayar diabaikan agar varian ini tidak pernah menghabiskan saldo.
    expect(openRouterModel({ OPENROUTER_MODEL: 'mistralai/mistral-large' })).toBe('openrouter/free');
    expect(openRouterModel({ OPENROUTER_MODEL: 'deepseek/deepseek-v4:freemium' })).toBe('openrouter/free');
    expect(openRouterModel({ OPENROUTER_MODEL: ':free' })).toBe('openrouter/free');
  });
});

describe('handler /api/asisten dengan OpenRouter', () => {
  it('jawaban sukses: endpoint, kunci di header tanpa header atribusi, model yang dipilih router, dan token cache', async () => {
    const calls: FetchCall[] = [];
    const { status, body } = await callOpenRouter(post({ ...request, provider: 'openrouter' }), fakeFetch([orCompletion()], calls));
    expect(status).toBe(200);
    expect(body).toEqual({
      ok: true,
      proposal,
      provider: 'openrouter',
      model: 'nvidia/nemotron-3.5-super-vl:free',
      usage: { inputTokens: 1000, outputTokens: 700, cacheReadTokens: 4000, cacheWriteTokens: 0 },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(OPENROUTER_ENDPOINT);
    const headers = new Headers(calls[0]!.init.headers);
    expect(headers.get('authorization')).toBe('Bearer sk-or-test');
    // Header atribusi (HTTP-Referer, X-Title) akan mencantumkan aplikasi di peringkat publik OpenRouter.
    expect(headers.has('http-referer')).toBe(false);
    expect(headers.has('x-title')).toBe(false);
    expect(headers.has('x-openrouter-title')).toBe(false);
    expect(calls[0]!.body).toEqual(JSON.parse(JSON.stringify(buildOpenRouterBody({ ...request, provider: 'openrouter' }, 'openrouter/free'))));
  });

  it('OPENROUTER_MODEL menyematkan model gratis; tanpa model di jawaban dipakai model permintaan', async () => {
    const calls: FetchCall[] = [];
    const answer = { ...orCompletion({ usage: { prompt_tokens: 300, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 200 } } }), model: undefined };
    const { body } = await callOpenRouter(post(request), fakeFetch([answer], calls), { ...OPENROUTER_ENV, OPENROUTER_MODEL: 'google/gemma-4-31b-it:free' });
    expect(calls[0]!.body.model).toBe('google/gemma-4-31b-it:free');
    expect(body).toMatchObject({ ok: true, model: 'google/gemma-4-31b-it:free', usage: { inputTokens: 100, cacheWriteTokens: 200, cacheReadTokens: 0, outputTokens: 50 } });
  });

  it('galat di badan jawaban 200, finish_reason, dan isi yang tidak sesuai kontrak', async () => {
    const answer = async (data: Record<string, unknown> | Response) => (await callOpenRouter(post(request), fakeFetch([data]))).body;
    expect(await answer({ error: { code: 502, message: 'Provider returned error', metadata: { error_type: 'provider_unavailable' } } })).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect(await answer({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } })).toEqual({ ok: false, code: 'rateLimited', message: 'Rate limit exceeded: free-models-per-day', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'error', content: '{"status"', choice: { error: { code: 503, message: 'overloaded' } } }))).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'error' }))).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'length', content: '' }))).toEqual({ ok: false, code: 'truncated', provider: 'openrouter' });
    expect(await answer(orCompletion({ finish_reason: 'content_filter' }))).toEqual({ ok: false, code: 'refusal', provider: 'openrouter' });
    expect(await answer(orCompletion({ content: null }))).toEqual({ ok: false, code: 'invalidOutput', provider: 'openrouter' });
    expect(await answer(orCompletion({ content: 'Berikut usulannya: ...' }))).toEqual({ ok: false, code: 'invalidOutput', provider: 'openrouter' });
    expect(await answer({ choices: [] })).toEqual({ ok: false, code: 'invalidOutput', provider: 'openrouter' });
    expect(await answer(new Response('<html>', { status: 200 }))).toEqual({ ok: false, code: 'invalidOutput', provider: 'openrouter' });
    // Properti yang hilang dilengkapi seperti pada DeepSeek.
    expect(await answer(orCompletion({ content: '```json\n' + JSON.stringify({ ...proposal, clarification: undefined }) + '\n```' }))).toMatchObject({ ok: true, proposal });
  });

  it('kode galat HTTP OpenRouter dan koneksi putus dipetakan ke kode kontrak', async () => {
    const answer = async (res: Response | Error) => callOpenRouter(post(request), fakeFetch([res]));
    expect(await answer(orErrorBody(401, 'User not found.'))).toEqual({ status: 500, body: { ok: false, code: 'serverAuth', provider: 'openrouter' } });
    expect(await answer(orErrorBody(402, 'Insufficient credits'))).toEqual({ status: 502, body: { ok: false, code: 'quota', provider: 'openrouter' } });
    expect(await answer(orErrorBody(403, 'Input was flagged', 'content_policy_violation'))).toEqual({ status: 422, body: { ok: false, code: 'refusal', message: 'Input was flagged', provider: 'openrouter' } });
    expect(await answer(orErrorBody(404, 'No endpoints found that can handle the requested parameters.'))).toEqual({
      status: 502,
      body: { ok: false, code: 'upstream', message: 'No endpoints found that can handle the requested parameters.', provider: 'openrouter' },
    });
    expect((await answer(orErrorBody(400, 'x'.repeat(1000)))).body).toMatchObject({ code: 'upstream', message: 'x'.repeat(300) });
    expect(await answer(orErrorBody(408, 'Request timed out'))).toEqual({ status: 503, body: { ok: false, code: 'unavailable', provider: 'openrouter' } });
    expect(await answer(orErrorBody(429, 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day', 'rate_limit_exceeded'))).toEqual({
      status: 429,
      body: { ok: false, code: 'rateLimited', message: 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day', provider: 'openrouter' },
    });
    expect((await answer(orErrorBody(503, 'No available model provider'))).body).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect((await answer(new Response('Bad Gateway', { status: 502 }))).body).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
    expect((await answer(new TypeError('fetch failed'))).body).toEqual({ ok: false, code: 'unavailable', provider: 'openrouter' });
  });
});

describe('pemilihan penyedia', () => {
  const both: AssistantEnv = { ANTHROPIC_API_KEY: 'a', DEEPSEEK_API_KEY: 'd' };

  async function route(body: unknown, env: AssistantEnv) {
    const claudeCalls: MessageCreateParamsNonStreaming[] = [];
    const fetchCalls: FetchCall[] = [];
    const res = await handleAssistantRequest(post(body), env, { claude: client(message(), claudeCalls), fetch: fakeFetch([completion()], fetchCalls) });
    return { status: res.status, body: (await res.json()) as AssistantResponse, claude: claudeCalls.length, deepseek: fetchCalls.length };
  }

  it('permintaan memilih penyedia; tanpa pilihan dipakai penyedia utama', async () => {
    expect(await route({ ...request, provider: 'deepseek' }, both)).toMatchObject({ status: 200, body: { provider: 'deepseek' }, claude: 0, deepseek: 1 });
    expect(await route({ ...request, provider: 'claude' }, both)).toMatchObject({ status: 200, body: { provider: 'claude' }, claude: 1, deepseek: 0 });
    expect(await route(request, both)).toMatchObject({ body: { provider: 'claude' }, claude: 1, deepseek: 0 });
    expect(await route(request, { ...both, ASSISTANT_PROVIDER: 'deepseek' })).toMatchObject({ body: { provider: 'deepseek' }, claude: 0, deepseek: 1 });
    expect(await route(request, { DEEPSEEK_API_KEY: 'd' })).toMatchObject({ body: { provider: 'deepseek' }, claude: 0, deepseek: 1 });
  });

  it('openrouter memakai fetch ke endpoint OpenRouter dengan kuncinya sendiri', async () => {
    const calls: FetchCall[] = [];
    const res = await handleAssistantRequest(post({ ...request, provider: 'openrouter' }), { ...both, OPENROUTER_API_KEY: 'o' }, { claude: client(message()), fetch: fakeFetch([orCompletion()], calls) });
    expect(res.status).toBe(200);
    expect(calls.map((c) => [c.url, new Headers(c.init.headers).get('authorization')])).toEqual([[OPENROUTER_ENDPOINT, 'Bearer o']]);
    expect(await route({ ...request, provider: 'openrouter' }, both)).toEqual({ status: 503, body: { ok: false, code: 'notConfigured', provider: 'openrouter' }, claude: 0, deepseek: 0 });
  });

  it('penyedia yang kuncinya tidak terpasang: 503 notConfigured tanpa memanggil penyedia lain', async () => {
    expect(await route({ ...request, provider: 'deepseek' }, { ANTHROPIC_API_KEY: 'a' })).toEqual({ status: 503, body: { ok: false, code: 'notConfigured', provider: 'deepseek' }, claude: 0, deepseek: 0 });
    expect(await route({ ...request, provider: 'claude' }, { DEEPSEEK_API_KEY: 'd' })).toEqual({ status: 503, body: { ok: false, code: 'notConfigured', provider: 'claude' }, claude: 0, deepseek: 0 });
  });
});
