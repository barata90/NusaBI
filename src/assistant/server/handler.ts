import {
  ASSISTANT_PROVIDERS,
  isAssistantProvider,
  LIMITS,
  PROVIDER_SECRETS,
  requestProblem,
  type AssistantErrorCode,
  type AgentRequest,
  type AssistantProvider,
} from '../contract.js';
import { askAnthropic, type MessagesClient } from './anthropic.js';
import type { FetchLike } from './chat.js';
import { askDeepSeek, type DeepSeekEnv } from './deepseek.js';
import { askOpenRouter, type OpenRouterEnv } from './openrouter.js';
import { failReply, jsonResponse, toResponse, type ProviderReply } from './reply.js';

/**
 * Handler `/api/asisten` (Cloudflare Pages Function di functions/api/asisten.ts, Vercel Function di
 * api/asisten.ts). Murni terhadap Request/Response Web standar sehingga dapat diuji dengan klien tiruan
 * dan dipasang di server dev Vite. Setiap POST adalah satu langkah agen (Sub-fase 3E): percakapan dan
 * alat ada di browser, server tidak menyimpan apa pun di antara langkah.
 *
 * Penyedia yang tersedia ditentukan oleh kunci yang terpasang: ANTHROPIC_API_KEY (Anthropic),
 * DEEPSEEK_API_KEY (DeepSeek), dan OPENROUTER_API_KEY (model gratis OpenRouter). Browser memilih
 * penyedia per permintaan; tanpa pilihan, dipakai ASSISTANT_PROVIDER bila kuncinya terpasang, selain itu
 * penyedia pertama menurut ASSISTANT_PROVIDERS.
 * Kunci hanya ada di server, dan server tidak menyimpan percakapan.
 */

export interface AssistantEnv extends DeepSeekEnv, OpenRouterEnv {
  ANTHROPIC_API_KEY?: string;
  /** Penyedia utama: "anthropic", "deepseek", atau "openrouter". */
  ASSISTANT_PROVIDER?: string;
}

/** Transport yang dapat diganti tiruan di test (tanpa jaringan). */
export interface AssistantDeps {
  anthropic?: MessagesClient;
  fetch?: FetchLike;
}

const hasKey = (v: string | undefined): v is string => Boolean(v?.trim());

const ASK: Record<AssistantProvider, (req: AgentRequest, env: AssistantEnv, deps: AssistantDeps) => Promise<ProviderReply>> = {
  anthropic: (req, env, deps) => askAnthropic(req, env.ANTHROPIC_API_KEY!.trim(), deps.anthropic),
  deepseek: (req, env, deps) => askDeepSeek(req, env, deps.fetch),
  openrouter: (req, env, deps) => askOpenRouter(req, env, deps.fetch),
};

export function configuredProviders(env: AssistantEnv): AssistantProvider[] {
  return ASSISTANT_PROVIDERS.filter((p) => hasKey(env[PROVIDER_SECRETS[p]]));
}

export function defaultProvider(env: AssistantEnv): AssistantProvider | null {
  const available = configuredProviders(env);
  const wanted = env.ASSISTANT_PROVIDER?.trim().toLowerCase();
  if (isAssistantProvider(wanted) && available.includes(wanted)) return wanted;
  return available[0] ?? null;
}

/** GET: penyedia yang tersedia (kuncinya terpasang) tanpa memanggil model. */
export function handleAssistantStatus(env: AssistantEnv): Response {
  const providers = configuredProviders(env);
  return jsonResponse(200, { configured: providers.length > 0, providers, default: defaultProvider(env) });
}

export async function handleAssistantRequest(request: Request, env: AssistantEnv, deps: AssistantDeps = {}): Promise<Response> {
  const fail = (status: number, code: AssistantErrorCode, message?: string, provider?: AssistantProvider) => toResponse(failReply(status, code, message, provider));
  if (request.method !== 'POST') return fail(405, 'badRequest', 'POST only');
  const available = configuredProviders(env);
  if (!available.length) return fail(503, 'notConfigured');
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
  const req = body as AgentRequest;
  const provider = req.provider ?? defaultProvider(env)!;
  if (!available.includes(provider)) return fail(503, 'notConfigured', undefined, provider);
  return toResponse(await ASK[provider](req, env, deps));
}
