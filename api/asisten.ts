import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from '../src/assistant/server/handler.js';

/**
 * Vercel Function untuk asisten agentik: GET dan POST /api/asisten (satu langkah model per POST), dengan handler yang sama
 * seperti Pages Function di functions/api/asisten.ts. Kunci API disimpan sebagai Environment Variable
 * proyek Vercel bertipe Sensitive: ANTHROPIC_API_KEY (Anthropic), DEEPSEEK_API_KEY (DeepSeek), dan/atau
 * OPENROUTER_API_KEY (model gratis OpenRouter); ASSISTANT_PROVIDER, DEEPSEEK_MODEL, dan OPENROUTER_MODEL
 * opsional (lihat docs/DEPLOY.md). Durasi maksimum diatur di vercel.json.
 */

function assistantEnv(): AssistantEnv {
  const e = process.env;
  return {
    ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY,
    DEEPSEEK_API_KEY: e.DEEPSEEK_API_KEY,
    DEEPSEEK_MODEL: e.DEEPSEEK_MODEL,
    OPENROUTER_API_KEY: e.OPENROUTER_API_KEY,
    OPENROUTER_MODEL: e.OPENROUTER_MODEL,
    ASSISTANT_PROVIDER: e.ASSISTANT_PROVIDER,
  };
}

export default {
  fetch(request: Request): Response | Promise<Response> {
    return request.method === 'GET' ? handleAssistantStatus(assistantEnv()) : handleAssistantRequest(request, assistantEnv());
  },
};
