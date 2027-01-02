import {
  acceptsOwnKey,
  ASSISTANT_PROVIDERS,
  isAssistantProvider,
  isKeyShaped,
  LIMITS,
  OWN_KEY_HEADER,
  PROVIDER_SECRETS,
  requestProblem,
  type AssistantErrorCode,
  type AgentRequest,
  type AssistantProvider,
} from '../contract.js';
import { askAnthropic, type MessagesClient } from './anthropic.js';
import type { FetchLike } from './chat.js';
import { askDeepSeek, DEEPSEEK_ENDPOINT, deepSeekEndpoint, type DeepSeekEnv } from './deepseek.js';
import { askGateway, gatewayKey, type GatewayEnv } from './gateway.js';
import type { Limiter } from './limit.js';
import { askOpenRouter, type OpenRouterEnv } from './openrouter.js';
import { failReply, jsonResponse, toResponse, type ProviderReply } from './reply.js';

/**
 * Handler `/api/asisten` (Cloudflare Pages Function di functions/api/asisten.ts, Vercel Function di
 * api/asisten.ts). Murni terhadap Request/Response Web standar sehingga dapat diuji dengan klien tiruan
 * dan dipasang di server dev Vite. Setiap POST adalah satu langkah agen (Sub-fase 3E): percakapan dan
 * alat ada di browser, server tidak menyimpan apa pun di antara langkah.
 *
 * Penyedia yang tersedia ditentukan oleh kunci yang terpasang: ANTHROPIC_API_KEY (Anthropic),
 * DEEPSEEK_API_KEY (DeepSeek), OPENROUTER_API_KEY (model gratis OpenRouter), dan AI Gateway (DeepSeek dari
 * kredit gratis Vercel: token OIDC proyek atau AI_GATEWAY_API_KEY). Browser memilih penyedia per permintaan;
 * tanpa pilihan, dipakai ASSISTANT_PROVIDER bila kuncinya terpasang, selain itu penyedia pertama menurut
 * ASSISTANT_PROVIDERS. Pengguna juga dapat memakai kuncinya sendiri (OWN_KEY_HEADER); kunci itu hanya
 * diteruskan ke penyedianya. Server tidak menyimpan kunci pengguna maupun percakapan.
 */

export interface AssistantEnv extends DeepSeekEnv, OpenRouterEnv, GatewayEnv {
  ANTHROPIC_API_KEY?: string;
  /** Penyedia utama: "anthropic", "deepseek", "gateway", atau "openrouter". */
  ASSISTANT_PROVIDER?: string;
}

/** Transport yang dapat diganti tiruan di test (tanpa jaringan). */
export interface AssistantDeps {
  anthropic?: MessagesClient;
  fetch?: FetchLike;
  /** Pembatas permintaan yang memakai kunci milik situs (lihat limit.ts). */
  limit?: Limiter;
}

const hasKey = (v: string | undefined): v is string => Boolean(v?.trim());

const ASK: Record<AssistantProvider, (req: AgentRequest, env: AssistantEnv, deps: AssistantDeps) => Promise<ProviderReply>> = {
  anthropic: (req, env, deps) => askAnthropic(req, env.ANTHROPIC_API_KEY!.trim(), deps.anthropic),
  deepseek: (req, env, deps) => askDeepSeek(req, env, deps.fetch),
  gateway: (req, env, deps) => askGateway(req, env, deps.fetch),
  openrouter: (req, env, deps) => askOpenRouter(req, env, deps.fetch),
};

function configured(p: AssistantProvider, env: AssistantEnv): boolean {
  if (p === 'gateway') return hasKey(gatewayKey(env));
  // Model milik sendiri (DEEPSEEK_URL, mis. Ollama) tidak membutuhkan kunci.
  return hasKey(env[PROVIDER_SECRETS[p]]) || (p === 'deepseek' && deepSeekEndpoint(env) !== DEEPSEEK_ENDPOINT);
}

export function configuredProviders(env: AssistantEnv): AssistantProvider[] {
  return ASSISTANT_PROVIDERS.filter((p) => configured(p, env));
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
  return jsonResponse(200, { configured: providers.length > 0, providers, default: defaultProvider(env), ownKey: true });
}

export async function handleAssistantRequest(request: Request, env: AssistantEnv, deps: AssistantDeps = {}): Promise<Response> {
  const fail = (status: number, code: AssistantErrorCode, message?: string, provider?: AssistantProvider) => toResponse(failReply(status, code, message, provider));
  if (request.method !== 'POST') return fail(405, 'badRequest', 'POST only');
  const available = configuredProviders(env);
  const own = request.headers.get(OWN_KEY_HEADER)?.trim();
  if (own && !isKeyShaped(own)) return fail(400, 'badRequest', 'malformed key');
  if (!available.length && !own) return fail(503, 'notConfigured');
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
  const provider = req.provider ?? defaultProvider(env);
  if (!provider) return fail(503, 'notConfigured');
  // Kunci pengguna hanya boleh sampai ke penyedianya sendiri, jadi alamat pengganti milik pengelola tidak dipakai.
  if (own && acceptsOwnKey(provider)) return toResponse(await ASK[provider](req, { ...env, DEEPSEEK_URL: undefined, [PROVIDER_SECRETS[provider]]: own }, deps));
  if (!available.includes(provider)) return fail(503, 'notConfigured', undefined, provider);
  if (deps.limit && !deps.limit(request)) return fail(429, 'rateLimited', undefined, provider);
  return toResponse(await ASK[provider](req, env, deps));
}
