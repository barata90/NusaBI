import { handleAssistantRequest, handleAssistantStatus, type AssistantEnv } from '../../src/assistant/server/handler';

/**
 * Cloudflare Pages Function untuk asisten bahasa alami (Sub-fase 3C): POST /api/asisten.
 * Kunci API disimpan sebagai secret proyek Pages bernama ANTHROPIC_API_KEY (lihat docs/DEPLOY.md).
 * Tanpa secret itu, GET melaporkan `configured: false` dan POST menjawab 503 `notConfigured`.
 */

interface PagesContext {
  request: Request;
  env: AssistantEnv;
}

export const onRequestGet = ({ env }: PagesContext): Response => handleAssistantStatus(env);

export const onRequestPost = ({ request, env }: PagesContext): Promise<Response> => handleAssistantRequest(request, env);
