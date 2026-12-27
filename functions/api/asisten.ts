import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from '../../src/assistant/server/handler.js';

/**
 * Cloudflare Pages Function untuk asisten agentik (Sub-fase 3E): POST /api/asisten menjalankan satu langkah model.
 * Kunci API disimpan sebagai secret proyek Pages: ANTHROPIC_API_KEY (Anthropic), DEEPSEEK_API_KEY (DeepSeek),
 * dan/atau OPENROUTER_API_KEY (model gratis OpenRouter); variabel biasa ASSISTANT_PROVIDER, DEEPSEEK_MODEL,
 * dan OPENROUTER_MODEL bersifat opsional (lihat docs/DEPLOY.md). Untuk Vercel, lihat api/asisten.ts.
 * Tanpa kunci apa pun, GET melaporkan `configured: false` dan POST menjawab 503 `notConfigured`.
 */

interface PagesContext {
  request: Request;
  env: AssistantEnv;
}

export const onRequestGet = ({ env }: PagesContext): Response => handleAssistantStatus(env);

export const onRequestPost = ({ request, env }: PagesContext): Promise<Response> => handleAssistantRequest(request, env);
