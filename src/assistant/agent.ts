import {
  CONTRACT_VERSION,
  LIMITS,
  MAX_STEPS,
  type AgentMessage,
  type AgentPermissions,
  type AgentRequest,
  type AgentResponse,
  type AgentToolCall,
  type AgentToolResultPart,
  type AgentTurn,
  type AssistantErrorCode,
  type AssistantProvider,
  type AssistantUsage,
} from './contract';
import type { ToolOutcome } from './tools';

/**
 * Loop agen di browser (Sub-fase 3E). Setiap langkah mengirim seluruh percakapan ke /api/asisten, menerima
 * satu langkah model, lalu menjalankan alat yang dipanggil model (dengan persetujuan pengguna bila perlu)
 * dan mengirim hasilnya pada langkah berikutnya, sampai model menjawab tanpa memanggil alat.
 *
 * Percakapan hanya bertambah di akhir (*append-only*): pesan yang sudah dikirim tidak pernah diubah atau
 * dihapus, syarat blok thinking Anthropic dan reasoning_content DeepSeek. Setiap pemanggilan alat selalu
 * mendapat hasil, termasuk saat pengguna menolak atau menghentikan giliran.
 */

export interface Conversation {
  provider: AssistantProvider;
  permissions: AgentPermissions;
  /** Ringkasan model saat percakapan dimulai. */
  context: string;
  messages: AgentMessage[];
}

export type AgentEvent =
  | { kind: 'turn'; turn: AgentTurn; usage: AssistantUsage; model: string; provider: AssistantProvider }
  | { kind: 'action'; call: AgentToolCall; outcome: ToolOutcome }
  | { kind: 'declined'; call: AgentToolCall; request: string };

export interface AgentDeps {
  send(req: AgentRequest, signal: AbortSignal): Promise<AgentResponse>;
  runTool(call: AgentToolCall): Promise<ToolOutcome>;
  /** Teks permintaan persetujuan, atau null bila alat boleh langsung dijalankan. */
  approvalNeeded(call: AgentToolCall): string | null;
  /** Meminta persetujuan pengguna; false bila ditolak atau giliran dihentikan. */
  approve(call: AgentToolCall, request: string, signal: AbortSignal): Promise<boolean>;
  /** Pesan ditambahkan ke percakapan (urutan kirim). */
  append(message: AgentMessage): void;
  onEvent(event: AgentEvent): void;
  /** Teks hasil alat untuk model saat pengguna menolak atau menghentikan giliran. */
  texts: { declined: string; cancelled: string };
}

export type TurnResult =
  | { kind: 'done' }
  | { kind: 'cancelled' }
  /** Batas langkah per giliran tercapai sebelum model selesai. */
  | { kind: 'stepLimit' }
  /** Percakapan melebihi batas ukuran permintaan; pengguna perlu memulai percakapan baru. */
  | { kind: 'tooLong' }
  | { kind: 'error'; code: AssistantErrorCode | 'network'; message?: string; provider?: AssistantProvider };

const encoder = new TextEncoder();

/** Ukuran permintaan dalam byte. */
export function requestBytes(req: AgentRequest): number {
  return encoder.encode(JSON.stringify(req)).length;
}

export async function runAgentTurn(conversation: Conversation, userText: string, deps: AgentDeps, signal: AbortSignal): Promise<TurnResult> {
  const messages = conversation.messages;
  const push = (m: AgentMessage) => {
    messages.push(m);
    deps.append(m);
  };
  push({ role: 'user', content: [{ type: 'text', text: userText }] });
  for (let step = 0; step < MAX_STEPS; step++) {
    if (signal.aborted) return { kind: 'cancelled' };
    const req: AgentRequest = {
      version: CONTRACT_VERSION,
      provider: conversation.provider,
      permissions: conversation.permissions,
      context: conversation.context,
      messages,
    };
    if (requestBytes(req) > LIMITS.body) return { kind: 'tooLong' };
    let res: AgentResponse;
    try {
      res = await deps.send(req, signal);
    } catch (e) {
      if (signal.aborted) return { kind: 'cancelled' };
      return { kind: 'error', code: 'network', message: e instanceof Error ? e.message : String(e), provider: conversation.provider };
    }
    if (!res.ok) return { kind: 'error', code: res.code, message: res.message, provider: res.provider ?? conversation.provider };
    const { turn } = res;
    push({ role: 'assistant', raw: turn.raw });
    deps.onEvent({ kind: 'turn', turn, usage: res.usage, model: res.model, provider: res.provider });
    if (turn.stop === 'end' || !turn.toolCalls.length) return { kind: 'done' };

    const results: AgentToolResultPart[] = [];
    for (const call of turn.toolCalls) {
      if (signal.aborted) {
        results.push({ type: 'tool_result', tool_call_id: call.id, content: deps.texts.cancelled, is_error: true });
        continue;
      }
      const request = deps.approvalNeeded(call);
      if (request && !(await deps.approve(call, request, signal))) {
        results.push({ type: 'tool_result', tool_call_id: call.id, content: signal.aborted ? deps.texts.cancelled : deps.texts.declined, is_error: true });
        if (!signal.aborted) deps.onEvent({ kind: 'declined', call, request });
        continue;
      }
      const outcome = await deps.runTool(call);
      results.push({ type: 'tool_result', tool_call_id: call.id, content: outcome.content, is_error: !outcome.ok });
      deps.onEvent({ kind: 'action', call, outcome });
    }
    push({ role: 'user', content: results });
  }
  return signal.aborted ? { kind: 'cancelled' } : { kind: 'stepLimit' };
}
