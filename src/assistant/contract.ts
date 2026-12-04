/**
 * Kontrak asisten bahasa alami (Sub-fase 3C), dipakai bersama oleh klien dan Pages Function.
 *
 * Klien mengirim pertanyaan dan ringkasan model (nama tabel, kolom, relasi, measure); baris data tidak
 * pernah dikirim. Server meneruskannya ke penyedia yang dipilih (Claude atau DeepSeek) dan mengembalikan
 * usulan berbentuk JSON menurut skema yang sama. Usulan selalu diperiksa ulang di browser sebelum dipakai.
 */

export const ASSISTANT_PATH = '/api/asisten';
/** Versi 2: pilihan penyedia di permintaan, daftar penyedia di status, penyedia di jawaban. */
export const CONTRACT_VERSION = 2;

/** Penyedia model bahasa, dalam urutan pilihan bawaan bila server tidak menetapkan penyedia utama. */
export const ASSISTANT_PROVIDERS = ['claude', 'deepseek', 'openrouter'] as const;
export type AssistantProvider = (typeof ASSISTANT_PROVIDERS)[number];

export const isAssistantProvider = (v: unknown): v is AssistantProvider => typeof v === 'string' && (ASSISTANT_PROVIDERS as readonly string[]).includes(v);

/** Nama secret (variabel lingkungan server) yang mengaktifkan setiap penyedia. */
export const PROVIDER_SECRETS = { claude: 'ANTHROPIC_API_KEY', deepseek: 'DEEPSEEK_API_KEY', openrouter: 'OPENROUTER_API_KEY' } as const satisfies Record<AssistantProvider, string>;

/** Jawaban GET /api/asisten: penyedia yang kuncinya terpasang di server. */
export interface AssistantStatusBody {
  configured: boolean;
  providers: AssistantProvider[];
  /** Penyedia yang dipakai bila permintaan tidak menyebut penyedia; null bila tidak ada yang terpasang. */
  default: AssistantProvider | null;
}

/** Batas ukuran permintaan (karakter), diperiksa di klien dan di server. */
export const LIMITS = {
  question: 500,
  context: 60_000,
  previous: 20_000,
  /** Ukuran badan permintaan maksimum (byte) yang diterima server. */
  body: 128 * 1024,
} as const;

export type AssistantLang = 'id' | 'en';

export const PROPOSAL_FORMATS = ['auto', 'number', 'currency', 'percent'] as const;
export type ProposalFormat = (typeof PROPOSAL_FORMATS)[number];

export const PROPOSAL_VISUALS = ['card', 'bar', 'column', 'line', 'area', 'pie', 'table', 'matrix'] as const;
export type ProposalVisualType = (typeof PROPOSAL_VISUALS)[number];

export const PROPOSAL_DATE_PARTS = ['none', 'year', 'quarter', 'month', 'day'] as const;
export type ProposalDatePart = (typeof PROPOSAL_DATE_PARTS)[number];

export interface ProposalMeasure {
  name: string;
  expression: string;
  format: ProposalFormat;
  /** Tabel rumah measure (nama tabel model). */
  table: string;
  description: string;
}

export interface ProposalField {
  /** Referensi kolom berbentuk Tabel[kolom] atau 'Nama Tabel'[kolom]. */
  column: string;
  date_part: ProposalDatePart;
}

export interface ProposalVisual {
  type: ProposalVisualType;
  title: string;
  /** Sumbu/kategori (grafik), kolom (tabel), atau baris (matriks). */
  category: ProposalField[];
  /** Legenda (grafik) atau kolom matriks; kosong bila tidak dipakai. */
  series: ProposalField[];
  /** Nama measure (baru atau yang sudah ada). */
  values: string[];
}

export interface Proposal {
  status: 'ok' | 'unclear' | 'unsupported';
  /** Penjelasan singkat dalam bahasa antarmuka. */
  explanation: string;
  /** Pertanyaan balik bila status `unclear`; selain itu string kosong. */
  clarification: string;
  measures: ProposalMeasure[];
  /** Measure yang menjawab pertanyaan (baru atau yang sudah ada); kosong bila tidak ada. */
  answer: string;
  visual: ProposalVisual | null;
}

export interface AssistantRequest {
  version: number;
  lang: AssistantLang;
  /** Penyedia yang diminta; bila tidak ada, server memakai penyedia utamanya. */
  provider?: AssistantProvider;
  question: string;
  /** Ringkasan model dalam teks (lihat context.ts); ditampilkan apa adanya kepada pengguna. */
  context: string;
  /** Putaran perbaikan: usulan sebelumnya dan masalah yang ditemukan pemeriksaan di browser. */
  previous?: { proposal: Proposal; problems: string[] };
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

export type AssistantResponse =
  | { ok: true; proposal: Proposal; provider: AssistantProvider; model: string; usage: AssistantUsage }
  | { ok: false; code: AssistantErrorCode; message?: string; provider?: AssistantProvider };

const fieldSchema = {
  type: 'object',
  properties: {
    column: { type: 'string', description: "Column reference such as Table[column] or 'Table Name'[column]." },
    date_part: { type: 'string', enum: [...PROPOSAL_DATE_PARTS], description: 'Date part for date columns; "none" otherwise.' },
  },
  required: ['column', 'date_part'],
  additionalProperties: false,
} as const;

/**
 * Skema JSON usulan. Claude menerimanya lewat `output_config.format` (*structured outputs*, tanpa batasan
 * angka/panjang yang tidak didukung); DeepSeek menerimanya sebagai teks di instruksi sistem.
 */
export const PROPOSAL_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'unclear', 'unsupported'] },
    explanation: { type: 'string' },
    clarification: { type: 'string' },
    measures: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          expression: { type: 'string' },
          format: { type: 'string', enum: [...PROPOSAL_FORMATS] },
          table: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['name', 'expression', 'format', 'table', 'description'],
        additionalProperties: false,
      },
    },
    answer: { type: 'string' },
    visual: {
      anyOf: [
        {
          type: 'object',
          properties: {
            type: { type: 'string', enum: [...PROPOSAL_VISUALS] },
            title: { type: 'string' },
            category: { type: 'array', items: fieldSchema },
            series: { type: 'array', items: fieldSchema },
            values: { type: 'array', items: { type: 'string' } },
          },
          required: ['type', 'title', 'category', 'series', 'values'],
          additionalProperties: false,
        },
        { type: 'null' },
      ],
    },
  },
  required: ['status', 'explanation', 'clarification', 'measures', 'answer', 'visual'],
  additionalProperties: false,
} as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => isStr(v) && (list as readonly string[]).includes(v);

function parseField(v: unknown): ProposalField | null {
  if (!isObj(v) || !isStr(v.column) || !oneOf(PROPOSAL_DATE_PARTS, v.date_part)) return null;
  return { column: v.column, date_part: v.date_part };
}

function parseFields(v: unknown): ProposalField[] | null {
  if (!Array.isArray(v)) return null;
  const out = v.map(parseField);
  return out.every((f): f is ProposalField => f !== null) ? out : null;
}

/**
 * Memeriksa bentuk usulan (dari server atau dari putaran sebelumnya). Structured outputs sudah
 * menjamin skema, tetapi data dari jaringan tetap diperiksa sebelum dipakai.
 */
export function parseProposal(v: unknown): Proposal | null {
  if (!isObj(v)) return null;
  if (!oneOf(['ok', 'unclear', 'unsupported'] as const, v.status)) return null;
  if (!isStr(v.explanation) || !isStr(v.clarification) || !isStr(v.answer) || !Array.isArray(v.measures)) return null;
  const measures: ProposalMeasure[] = [];
  for (const m of v.measures) {
    if (!isObj(m) || !isStr(m.name) || !isStr(m.expression) || !oneOf(PROPOSAL_FORMATS, m.format) || !isStr(m.table) || !isStr(m.description)) return null;
    measures.push({ name: m.name, expression: m.expression, format: m.format, table: m.table, description: m.description });
  }
  let visual: ProposalVisual | null = null;
  if (v.visual !== null) {
    const x = v.visual;
    if (!isObj(x) || !oneOf(PROPOSAL_VISUALS, x.type) || !isStr(x.title) || !Array.isArray(x.values) || !x.values.every(isStr)) return null;
    const category = parseFields(x.category);
    const series = parseFields(x.series);
    if (!category || !series) return null;
    visual = { type: x.type, title: x.title, category, series, values: x.values };
  }
  return { status: v.status, explanation: v.explanation, clarification: v.clarification, measures, answer: v.answer, visual };
}

/** Memeriksa bentuk dan ukuran permintaan; mengembalikan pesan galat atau null. */
export function requestProblem(v: unknown): string | null {
  if (!isObj(v)) return 'body must be a JSON object';
  if (v.version !== CONTRACT_VERSION) return `version must be ${CONTRACT_VERSION}`;
  if (v.lang !== 'id' && v.lang !== 'en') return 'lang must be "id" or "en"';
  if (v.provider !== undefined && !isAssistantProvider(v.provider)) return `provider must be one of ${ASSISTANT_PROVIDERS.join(', ')}`;
  if (!isStr(v.question) || !v.question.trim()) return 'question is required';
  if (v.question.length > LIMITS.question) return `question exceeds ${LIMITS.question} characters`;
  if (!isStr(v.context) || !v.context.trim()) return 'context is required';
  if (v.context.length > LIMITS.context) return `context exceeds ${LIMITS.context} characters`;
  if (v.previous !== undefined) {
    const p = v.previous;
    if (!isObj(p) || !parseProposal(p.proposal) || !Array.isArray(p.problems) || !p.problems.every(isStr)) return 'previous is malformed';
    if (JSON.stringify(p).length > LIMITS.previous) return `previous exceeds ${LIMITS.previous} characters`;
  }
  return null;
}
