/**
 * Kontrak asisten agentik (Sub-fase 3E), dipakai bersama oleh klien dan server (/api/asisten).
 *
 * Browser memegang percakapan dan menjalankan semua alat; server hanya meneruskan satu langkah model
 * per permintaan (tanpa status), sehingga kunci API tetap di server dan isi laporan tetap di browser.
 * Percakapan disimpan dalam bentuk netral penyedia: pesan pengguna berisi teks dan hasil alat, pesan
 * asisten berisi jawaban asli penyedia (`raw`) yang dikirim kembali apa adanya pada langkah berikutnya.
 * Dengan begitu blok penalaran (thinking Anthropic, reasoning_content DeepSeek) dan urutan percakapan
 * tidak pernah diubah, sesuai syarat API masing-masing penyedia.
 */

export const ASSISTANT_PATH = '/api/asisten';
/** Versi 4: agen dapat membuat dashboard, relasi, dan tema; DeepSeek lewat AI Gateway; kunci milik pengguna sendiri. */
export const CONTRACT_VERSION = 4;

/** Penyedia model bahasa, dalam urutan pilihan bawaan bila server tidak menetapkan penyedia utama. */
export const ASSISTANT_PROVIDERS = ['anthropic', 'deepseek', 'gateway', 'openrouter'] as const;
export type AssistantProvider = (typeof ASSISTANT_PROVIDERS)[number];

export const isAssistantProvider = (v: unknown): v is AssistantProvider => typeof v === 'string' && (ASSISTANT_PROVIDERS as readonly string[]).includes(v);

/** Nama secret (variabel lingkungan server) yang mengaktifkan setiap penyedia. */
export const PROVIDER_SECRETS = { anthropic: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY', gateway: 'AI_GATEWAY_API_KEY', openrouter: 'OPENROUTER_API_KEY' } as const satisfies Record<AssistantProvider, string>;

/**
 * Kunci milik pengguna sendiri dikirim di header ini bersama setiap permintaan. Server meneruskannya ke penyedia dan tidak
 * menyimpan atau mencatatnya, sehingga CSP aplikasi tetap hanya mengizinkan alamatnya sendiri.
 */
export const OWN_KEY_HEADER = 'x-assistant-key';
/** Penyedia yang menerima kunci pengguna sendiri. */
export const OWN_KEY_PROVIDERS = ['deepseek', 'openrouter', 'anthropic'] as const satisfies readonly AssistantProvider[];
export const acceptsOwnKey = (p: AssistantProvider): boolean => (OWN_KEY_PROVIDERS as readonly string[]).includes(p);
/** Bentuk kunci API: karakter ASCII tanpa spasi. */
export const isKeyShaped = (key: string): boolean => /^[\x21-\x7e]{16,256}$/.test(key);

/** Jawaban GET /api/asisten: penyedia yang kuncinya terpasang di server. */
export interface AssistantStatusBody {
  configured: boolean;
  providers: AssistantProvider[];
  /** Penyedia yang dipakai bila permintaan tidak menyebut penyedia; null bila tidak ada yang terpasang. */
  default: AssistantProvider | null;
  /** Server menerima kunci milik pengguna (OWN_KEY_HEADER). */
  ownKey: boolean;
}

/** Batas ukuran (karakter, kecuali `body`), diperiksa di klien dan di server. */
export const LIMITS = {
  /** Satu pesan pengguna. */
  message: 2000,
  /** Ringkasan model di awal percakapan. */
  context: 60_000,
  /** Satu hasil alat yang dikirim ke model. */
  toolResult: 30_000,
  /** Jumlah pesan dalam satu percakapan. */
  messages: 600,
  /** Ukuran badan permintaan maksimum (byte) yang diterima server. Batas Vercel Functions 4,5 MB. */
  body: 3 * 1024 * 1024,
} as const;

/** Langkah model maksimum dalam satu giliran pengguna (satu langkah = satu permintaan ke server). */
export const MAX_STEPS = 24;

export type AssistantLang = 'id' | 'en';

/** Izin yang dipilih pengguna di awal percakapan dan tetap selama percakapan itu. */
export interface AgentPermissions {
  /** Model boleh membaca hasil agregat (alat `query` dan nilai total measure). */
  aggregates: boolean;
}

export interface AgentTextPart {
  type: 'text';
  text: string;
}

export interface AgentToolResultPart {
  type: 'tool_result';
  tool_call_id: string;
  content: string;
  is_error: boolean;
}

export type AgentUserPart = AgentTextPart | AgentToolResultPart;

export interface AgentUserMessage {
  role: 'user';
  /** Hasil alat lebih dulu (urutan pemanggilan), lalu teks. */
  content: AgentUserPart[];
}

export interface AgentAssistantMessage {
  role: 'assistant';
  /** Jawaban asli penyedia (konten pesan Anthropic atau objek pesan Chat Completions), dikirim kembali apa adanya. */
  raw: unknown;
}

export type AgentMessage = AgentUserMessage | AgentAssistantMessage;

export interface AgentRequest {
  version: number;
  /** Penyedia percakapan; tetap sejak pesan pertama karena `raw` berformat penyedia. */
  provider?: AssistantProvider;
  permissions: AgentPermissions;
  /** Ringkasan model saat percakapan dimulai (lihat context.ts); tetap sepanjang percakapan agar dapat di-*cache*. */
  context: string;
  messages: AgentMessage[];
}

export interface AgentToolCall {
  id: string;
  name: string;
  /** Argumen yang sudah diurai; null bila model menulis JSON yang tidak dapat diurai. */
  input: unknown;
}

/** Satu langkah model. */
export interface AgentTurn {
  /** Teks untuk pengguna (dapat kosong saat model langsung memanggil alat). */
  text: string;
  /** Catatan kemajuan singkat di antara pemanggilan alat (Anthropic: thinking.display "updates"). */
  updates: string[];
  toolCalls: AgentToolCall[];
  raw: unknown;
  /** `tool_use`: menunggu hasil alat; `end`: giliran selesai. */
  stop: 'tool_use' | 'end';
}

export interface AssistantUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type AssistantErrorCode =
  | 'notConfigured'
  | 'badRequest'
  | 'tooLarge'
  | 'rateLimited'
  | 'quota'
  | 'serverAuth'
  | 'refusal'
  | 'truncated'
  | 'invalidOutput'
  | 'unavailable'
  | 'upstream';

export const ASSISTANT_ERROR_CODES: readonly AssistantErrorCode[] = [
  'notConfigured',
  'badRequest',
  'tooLarge',
  'rateLimited',
  'quota',
  'serverAuth',
  'refusal',
  'truncated',
  'invalidOutput',
  'unavailable',
  'upstream',
];

export type AgentResponse =
  | { ok: true; provider: AssistantProvider; model: string; usage: AssistantUsage; turn: AgentTurn }
  | { ok: false; code: AssistantErrorCode; message?: string; provider?: AssistantProvider };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function userMessageProblem(m: Record<string, unknown>, index: number): string | null {
  if (!Array.isArray(m.content) || m.content.length === 0) return `messages[${index}].content must be a non-empty array`;
  let text = false;
  for (const part of m.content) {
    if (!isObj(part)) return `messages[${index}] has a malformed part`;
    if (part.type === 'text') {
      if (!isStr(part.text) || !part.text.trim()) return `messages[${index}] has an empty text part`;
      if (part.text.length > LIMITS.message * 2) return `messages[${index}] text exceeds ${LIMITS.message * 2} characters`;
      text = true;
    } else if (part.type === 'tool_result') {
      // Hasil alat selalu mendahului teks (syarat urutan Anthropic: tool_result di awal pesan pengguna).
      if (text) return `messages[${index}] has a tool result after text`;
      if (!isStr(part.tool_call_id) || !part.tool_call_id || !isStr(part.content) || typeof part.is_error !== 'boolean') return `messages[${index}] has a malformed tool result`;
      if (part.content.length > LIMITS.toolResult) return `messages[${index}] tool result exceeds ${LIMITS.toolResult} characters`;
    } else return `messages[${index}] has an unknown part type`;
  }
  return null;
}

/** Memeriksa bentuk dan ukuran permintaan; mengembalikan pesan galat atau null. */
export function requestProblem(v: unknown): string | null {
  if (!isObj(v)) return 'body must be a JSON object';
  if (v.version !== CONTRACT_VERSION) return `version must be ${CONTRACT_VERSION}`;
  if (v.provider !== undefined && !isAssistantProvider(v.provider)) return `provider must be one of ${ASSISTANT_PROVIDERS.join(', ')}`;
  if (!isObj(v.permissions) || typeof v.permissions.aggregates !== 'boolean') return 'permissions.aggregates must be a boolean';
  if (!isStr(v.context) || !v.context.trim()) return 'context is required';
  if (v.context.length > LIMITS.context) return `context exceeds ${LIMITS.context} characters`;
  const messages = v.messages;
  if (!Array.isArray(messages) || messages.length === 0) return 'messages must be a non-empty array';
  if (messages.length > LIMITS.messages) return `messages exceed ${LIMITS.messages}`;
  for (const [i, m] of messages.entries()) {
    if (!isObj(m)) return `messages[${i}] must be an object`;
    if (m.role === 'user') {
      const problem = userMessageProblem(m, i);
      if (problem) return problem;
    } else if (m.role === 'assistant') {
      if (m.raw === undefined || m.raw === null || typeof m.raw !== 'object') return `messages[${i}].raw must be an object or array`;
    } else return `messages[${i}].role must be "user" or "assistant"`;
  }
  if (messages[0].role !== 'user') return 'the first message must come from the user';
  if (messages[messages.length - 1].role !== 'user') return 'the last message must come from the user';
  return null;
}
