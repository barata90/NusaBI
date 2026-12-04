import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from '../../src/assistant/server/handler';

/**
 * Cloudflare Pages Function untuk asisten bahasa alami (Sub-fase 3C): POST /api/asisten.
 * Kunci API disimpan sebagai secret proyek Pages: ANTHROPIC_API_KEY (Claude) dan/atau DEEPSEEK_API_KEY
 * (DeepSeek); variabel biasa ASSISTANT_PROVIDER dan DEEPSEEK_MODEL bersifat opsional (lihat docs/DEPLOY.md).
 * Tanpa kunci apa pun, GET melaporkan `configured: false` dan POST menjawab 503 `notConfigured`.
 */

interface PagesContext {
  request: Request;
  env: AssistantEnv;
}

export const onRequestGet = ({ env }: PagesContext): Response => handleAssistantStatus(env);

export const onRequestPost = ({ request, env }: PagesContext): Promise<Response> => handleAssistantRequest(request, env);
