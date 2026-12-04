import {
  ASSISTANT_PROVIDERS,
  isAssistantProvider,
  LIMITS,
  PROVIDER_SECRETS,
  requestProblem,
  type AssistantErrorCode,
  type AssistantProvider,
  type AssistantRequest,
} from '../contract';
import { askClaude, type MessagesClient } from './claude';
import { askDeepSeek, type DeepSeekEnv, type FetchLike } from './deepseek';
import { failReply, jsonResponse, toResponse } from './reply';

/**
 * Handler `/api/asisten` (Cloudflare Pages Function, lihat functions/api/asisten.ts). Murni terhadap
 * Request/Response Web standar sehingga dapat diuji dengan klien tiruan dan dipasang di server dev Vite.
 *
 * Penyedia yang tersedia ditentukan oleh kunci yang terpasang: ANTHROPIC_API_KEY (Claude) dan
 * DEEPSEEK_API_KEY (DeepSeek). Browser memilih penyedia per permintaan; tanpa pilihan, dipakai
 * ASSISTANT_PROVIDER bila kuncinya terpasang, selain itu penyedia pertama menurut ASSISTANT_PROVIDERS.
 * Kunci hanya ada di server, dan server tidak menyimpan pertanyaan maupun jawaban.
 */

export interface AssistantEnv extends DeepSeekEnv {
  ANTHROPIC_API_KEY?: string;
  /** Penyedia utama: "claude" atau "deepseek". */
  ASSISTANT_PROVIDER?: string;
}

/** Transport yang dapat diganti tiruan di test (tanpa jaringan). */
export interface AssistantDeps {
  claude?: MessagesClient;
  fetch?: FetchLike;
}

const hasKey = (v: string | undefined): v is string => Boolean(v?.trim());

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
  const req = body as AssistantRequest;
  const provider = req.provider ?? defaultProvider(env)!;
  if (!available.includes(provider)) return fail(503, 'notConfigured', undefined, provider);
  const reply = provider === 'claude' ? await askClaude(req, env.ANTHROPIC_API_KEY!.trim(), deps.claude) : await askDeepSeek(req, env, deps.fetch);
  return toResponse(reply);
}
