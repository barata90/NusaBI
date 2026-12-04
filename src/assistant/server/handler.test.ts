import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { describe, expect, it } from 'vitest';
import { FUNCTION_SIGNATURES } from '../../engine/measure/compiler';
import { CONTRACT_VERSION, LIMITS, PROPOSAL_SCHEMA, type AssistantRequest, type AssistantResponse, type Proposal } from '../contract';
import { BETAS, buildParams, handleAssistantRequest, handleAssistantStatus, MODEL, type MessagesClient } from './handler';
import { PROMPT_FUNCTIONS, SYSTEM_PROMPT } from './prompt';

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

async function call(req: Request, c?: MessagesClient, env = {}): Promise<{ status: number; body: AssistantResponse }> {
  const res = await handleAssistantRequest(req, env, c);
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
  it('status: configured mengikuti keberadaan kunci API', async () => {
    expect(await handleAssistantStatus({}).json()).toEqual({ configured: false });
    expect(await handleAssistantStatus({ ANTHROPIC_API_KEY: 'x' }).json()).toEqual({ configured: true });
  });

  it('jawaban sukses: usulan, model, dan pemakaian token', async () => {
    const calls: MessageCreateParamsNonStreaming[] = [];
    const { status, body } = await call(post(request), client(message(), calls));
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, proposal, model: MODEL, usage: { inputTokens: 120, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 0 } });
    expect(calls).toHaveLength(1);
  });

  it('tanpa kunci API: 503 notConfigured tanpa memanggil model', async () => {
    expect(await call(post(request))).toEqual({ status: 503, body: { ok: false, code: 'notConfigured' } });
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
    expect((await call(post({ ...request, previous: { proposal: { status: 'ok' }, problems: [] } }), c)).body).toMatchObject({ code: 'badRequest', message: 'previous is malformed' });
    expect(await call(post({ ...request, context: 'x'.repeat(LIMITS.body) }), c)).toEqual({ status: 413, body: { ok: false, code: 'tooLarge' } });
    expect(calls).toHaveLength(0);
  });

  it('refusal, terpotong, dan keluaran yang tidak sesuai skema', async () => {
    const refusal = message({ stop_reason: 'refusal', content: [], stop_details: { type: 'refusal', category: null, explanation: 'Ditolak.' } } as unknown as Partial<BetaMessage>);
    expect(await call(post(request), client(refusal))).toEqual({ status: 422, body: { ok: false, code: 'refusal', message: 'Ditolak.' } });
    expect((await call(post(request), client(message({ stop_reason: 'max_tokens' })))).body).toEqual({ ok: false, code: 'truncated' });
    expect((await call(post(request), client(message({}, '{"status": "ok"')))).body).toEqual({ ok: false, code: 'invalidOutput' });
    expect((await call(post(request), client(message({}, JSON.stringify({ ...proposal, visual: { type: 'radar' } }))))).body).toEqual({ ok: false, code: 'invalidOutput' });
  });

  it('galat API bertipe dipetakan ke kode yang dapat dijelaskan di antarmuka', async () => {
    const err = (status: number, type: string) => Anthropic.APIError.generate(status, { type: 'error', error: { type, message: type } }, type, new Headers());
    expect((await call(post(request), client(err(429, 'rate_limit_error')))).status).toBe(429);
    expect((await call(post(request), client(err(401, 'authentication_error')))).body).toEqual({ ok: false, code: 'serverAuth' });
    expect((await call(post(request), client(err(529, 'overloaded_error')))).body).toMatchObject({ ok: false, code: 'unavailable' });
    expect((await call(post(request), client(err(400, 'invalid_request_error')))).body).toMatchObject({ ok: false, code: 'upstream' });
    expect((await call(post(request), client(new Anthropic.APIConnectionError({ message: 'putus' })))).body).toEqual({ ok: false, code: 'unavailable' });
  });
});
