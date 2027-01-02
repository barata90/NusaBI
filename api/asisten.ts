import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from '../src/assistant/server/handler.js';
import { createLimiter } from '../src/assistant/server/limit.js';

/**
 * Vercel Function untuk asisten agentik: GET dan POST /api/asisten (satu langkah model per POST), dengan handler yang sama
 * seperti Pages Function di functions/api/asisten.ts. Kunci API disimpan sebagai Environment Variable
 * proyek Vercel bertipe Sensitive: ANTHROPIC_API_KEY (Anthropic), DEEPSEEK_API_KEY (DeepSeek), dan/atau
 * OPENROUTER_API_KEY (model gratis OpenRouter); ASSISTANT_PROVIDER, DEEPSEEK_MODEL, dan OPENROUTER_MODEL
 * opsional (lihat docs/DEPLOY.md). Durasi maksimum diatur di vercel.json.
 *
 * DeepSeek lewat AI Gateway tidak membutuhkan kunci: Vercel mengirim token OIDC proyek bersama setiap permintaan.
 * AI_GATEWAY=off mematikannya.
 */

const limit = createLimiter();

function assistantEnv(request: Request): AssistantEnv {
  const e = process.env;
  const gateway = e.AI_GATEWAY?.trim().toLowerCase() !== 'off';
  return {
    ...(gateway ? { AI_GATEWAY_API_KEY: e.AI_GATEWAY_API_KEY, VERCEL_OIDC_TOKEN: request.headers.get('x-vercel-oidc-token') ?? e.VERCEL_OIDC_TOKEN, AI_GATEWAY_MODEL: e.AI_GATEWAY_MODEL } : {}),
    ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY,
    DEEPSEEK_API_KEY: e.DEEPSEEK_API_KEY,
    DEEPSEEK_MODEL: e.DEEPSEEK_MODEL,
    DEEPSEEK_URL: e.DEEPSEEK_URL,
    OPENROUTER_API_KEY: e.OPENROUTER_API_KEY,
    OPENROUTER_MODEL: e.OPENROUTER_MODEL,
    ASSISTANT_PROVIDER: e.ASSISTANT_PROVIDER,
  };
}

export default {
  fetch(request: Request): Response | Promise<Response> {
    const env = assistantEnv(request);
    return request.method === 'GET' ? handleAssistantStatus(env) : handleAssistantRequest(request, env, { limit });
  },
};
